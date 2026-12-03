// Initial cutover import only. It never stops the source or guesses an account.
import {
  readFile,
  writeFile,
  lstat,
  rename,
  copyFile,
  mkdir,
  open,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createProductPool, withProductTransaction } from "../database.mjs";
import { importLegacyCollection } from "../legacy-import.mjs";
import { verifyLegacyCollection } from "../legacy-verify.mjs";
import { prepareSnapshotDirectory } from "./legacy-snapshot.mjs";
import { materializeLegacyMedia } from "./legacy-media.mjs";
import {
  maintenanceTarget,
  assertMaintenanceDatabase,
} from "./maintenance-target.mjs";
import {
  assertCutoverReady,
  assertFrozenSnapshot,
  advanceCutover,
} from "./cutover-plan.mjs";
import { readEnvironment, activationReport } from "./activation.mjs";
import { assertOwnerAccount,readOwnerProviderProof } from './owner-release.mjs';
const run = (command, args) =>
  new Promise((yes, no) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "ignore", "ignore"],
    });
    child.on("error", () => no(Error("SYSTEM_ACTION_FAILED")));
    child.on("close", (c) =>
      c === 0 ? yes() : no(Error("SYSTEM_ACTION_FAILED")),
    );
  });
async function save(path, value) {
  const temporary = path + ".pending";
  await writeFile(temporary, value, { mode: 0o600, flag: "wx" });
  const handle = await open(temporary, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
}
const planPath = "/opt/memory-loop-production/cutover-plan.json";
let pool;
try {
  if (process.getuid?.() !== 0 || !process.argv.includes("--apply"))
    throw Error("EXPLICIT_ROOT_APPLY_REQUIRED");
  const stat = await lstat(planPath);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.size > 65536 ||
    stat.mode & 0o077
  )
    throw Error("PRIVATE_PLAN_REQUIRED");
  const plan = JSON.parse(await readFile(planPath, "utf8"));
  assertCutoverReady(plan);
  if (plan.phase !== "snapshot_verified")
    throw Error("VERIFIED_SNAPSHOT_REQUIRED");
  const config = "/etc/memory-loop-production",
    api = await readEnvironment(config + "/api.env"),
    worker = await readEnvironment(config + "/worker.env"),
    maintenance = await readEnvironment(config + "/maintenance.env");
  if (
    api.PRODUCT_WRITE_MODE !== "bootstrap" ||
    worker.PRODUCT_WRITE_MODE !== "bootstrap"
  )
    throw Error("BOOTSTRAP_MODE_REQUIRED");
  const target = maintenanceTarget(
    "production",
    maintenance.PRODUCT_DEPLOY_HOSTNAME,
  );
  const ready = await activationReport("production", plan.revision);
  if (!ready.ok) throw Error("LIVE_CONFIGURATION_REQUIRED");
  if (!plan.snapshot_directory?.startsWith("/opt/english-srs/backups/data/"))
    throw Error("FROZEN_SOURCE_PATH_REQUIRED");
  const { prepared, manifest } = await prepareSnapshotDirectory(
    plan.snapshot_directory,
  );
  assertFrozenSnapshot(manifest);
  if (manifest.database_sha256 !== plan.snapshot?.database_sha256)
    throw Error("SNAPSHOT_PLAN_MISMATCH");
  // Source status must be explicitly inactive; failures are not treated as stopped.
  const state = await new Promise((yes, no) => {
    let text = "";
    const c = spawn(
      "systemctl",
      [
        "show",
        "english-srs.service",
        "--property=LoadState",
        "--property=ActiveState",
        "--property=UnitFileState",
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    c.stdout.on("data", (b) => (text += b));
    c.on("error", no);
    c.on("close", (code) =>
      code === 0 ? yes(text) : no(Error("SOURCE_STATE_UNKNOWN")),
    );
  });
  if (
    !state.includes("LoadState=loaded") ||
    !state.includes("ActiveState=inactive") ||
    !/^UnitFileState=(disabled|masked)$/m.test(state)
  )
    throw Error("LEGACY_SOURCE_NOT_STOPPED");
  pool = createProductPool(maintenance);
  await withProductTransaction(
    pool,
    async (c) => {
      await assertMaintenanceDatabase(c, target);
      await c.query("SELECT set_config('memory_loop.user_id',$1,true)", [
        plan.owner,
      ]);
      const owner = (
        await c.query(
          "SELECT status,auth_issuer,auth_subject FROM product.users WHERE id=$1",
          [plan.owner],
        )
      ).rows[0];
      if (
        !owner ||
        owner.status !== "active" ||
        owner.auth_issuer !== api.SUPABASE_URL + "/auth/v1" ||
        !owner.auth_subject
      )
        throw Error("LIVE_OWNER_REQUIRED");
      if (plan.scope === 'owner_native') {
        const receipt=JSON.parse(await readFile('/var/lib/private/memory-loop-registration/confirmed-owner.json','utf8'));
        await assertOwnerAccount(c,plan.owner,{...api,PRODUCT_WRITE_MODE:'owner',PRODUCT_ACCOUNT_DELETION_ENABLED:'false'},receipt,await readOwnerProviderProof());
      } else {
      const r = await fetch(
        api.SUPABASE_URL + "/auth/v1/admin/users/" + owner.auth_subject,
        {
          headers: {
            apikey: worker.SUPABASE_SECRET_KEY,
          },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!r.ok) throw Error("LIVE_OWNER_REQUIRED");
      const u = await r.json();
      if (u.id !== owner.auth_subject || !u.email_confirmed_at)
        throw Error("LIVE_OWNER_REQUIRED");
      }
    },
    { readOnly: true },
  );
  await importLegacyCollection(pool, prepared, plan.owner, { target });
  await materializeLegacyMedia(pool, prepared, plan.owner, target.mediaRoot, {
    target,
  });
  await run("chown", [
    target.user + ":" + target.user,
    join(target.mediaRoot, "private"),
  ]);
  await run("chown", [
    "-R",
    "--no-dereference",
    target.user + ":" + target.user,
    join(target.mediaRoot, "private", plan.owner),
  ]);
  await verifyLegacyCollection(pool, prepared, plan.owner, { target });
  await materializeLegacyMedia(pool, prepared, plan.owner, target.mediaRoot, {
    target,
    verifyOnly: true,
  });
  const next = advanceCutover(plan, "import_verified", {
    snapshot: manifest,
    sourceDigest: prepared.sourceDigest,
  });
  const backup = "/var/backups/memory-loop-host/cutover-env-" + plan.id;
  await mkdir(backup, { mode: 0o700 });
  for (const name of ["api.env", "worker.env"])
    await copyFile(config + "/" + name, backup + "/" + name);
  await writeFile(
    backup + "/MANIFEST.json",
    JSON.stringify({
      sensitive: true,
      format: "memory-loop-cutover-environment",
      plan: plan.id,
      rollback:
        "Restore only after checking post-activation writes. Protected env copies stay on the server.",
    }),
    { mode: 0o600 },
  );
  await save(planPath, JSON.stringify(next, null, 2));
  for (const [name, values] of [
    ["api", api],
    ["worker", worker],
  ]) {
    values.PRODUCT_WRITE_MODE = plan.scope === 'owner_native' ? 'owner' : 'normal';
    if (plan.scope === 'owner_native') values.PRODUCT_ACCOUNT_DELETION_ENABLED = 'false';
    await save(
      config + "/" + name + ".env",
      Object.entries(values)
        .map(([k, v]) => k + "=" + JSON.stringify(v))
        .join("\n") + "\n",
    );
  }
  console.log(
    JSON.stringify({
      ok: true,
      phase: "import_verified",
      counts: prepared.counts,
      activation_required: true,
      backup,
    }),
  );
} catch (e) {
  console.error(
    JSON.stringify({
      ok: false,
      code: /^[A-Z0-9_]+$/.test(e.message) ? e.message : "FINAL_IMPORT_FAILED",
    }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
