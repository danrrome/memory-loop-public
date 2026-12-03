import {
  readFile,
  lstat,
  realpath,
  symlink,
  rename,
  writeFile,
  readlink,
  open,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { environmentLayout } from "./environments.mjs";
import { configurationReadiness } from "./preflight.mjs";
import { productReleaseConfig } from "../auth/config.mjs";
import { createProductRuntimePool } from "../runtime-role.mjs";
import { assertSchemaCompatible } from "./compatibility.mjs";
import { isOwnerRelease, assertOwnerAccount,readOwnerProviderProof } from './owner-release.mjs';
import { assertCompletedProductUpdate, assertOriginalImportReceipt } from './product-update-proof.mjs';
import {
  cutoverBlockers,
  assertFrozenSnapshot,
  advanceCutover,
} from "./cutover-plan.mjs";
export async function readEnvironment(path) {
  const text = await readFile(path, "utf8"),
    values = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 1) throw Error("INVALID_ENV_FILE");
    const key = line.slice(0, i),
      raw = line.slice(i + 1);
    values[key] = raw.startsWith('"') ? JSON.parse(raw) : raw;
  }
  return values;
}
const run = (command, args) =>
  new Promise((yes, no) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "ignore", "ignore"],
    });
    child.on("error", () => no(Error("SERVICE_ACTION_FAILED")));
    child.on("close", (code) =>
      code === 0 ? yes() : no(Error("SERVICE_ACTION_FAILED")),
    );
  });
async function sourceIsStopped() {
  return new Promise((yes, no) => {
    const child = spawn(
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
    let output = "";
    child.stdout.on("data", (b) => {
      output += b.toString();
      if (output.length > 2048) child.kill();
    });
    child.on("error", () => no(Error("SOURCE_STATE_UNKNOWN")));
    child.on("close", (code) => {
      const fields = Object.fromEntries(
        output
          .trim()
          .split("\n")
          .map((line) => line.split("=")),
      );
      yes(
        code === 0 &&
          ["loaded", "masked"].includes(fields.LoadState) &&
          fields.ActiveState === "inactive" &&
          ["disabled", "masked"].includes(fields.UnitFileState),
      );
    });
  });
}
export function isClosedOwnerBootstrap(api) {
  return api.PRODUCT_WRITE_MODE === "bootstrap" && productReleaseConfig(api).audience === "owner_test";
}
export function activationConfiguration(api, worker, otherEnv = {}) {
  const bootstrap = isClosedOwnerBootstrap(api), owner = isOwnerRelease(api), blockers = [];
  for (const [name, values] of (bootstrap ? [["api", api]] : [["api", api], ["worker", worker]]))
    blockers.push(...configurationReadiness(values, name, { allowPaused: true }).blockers.map(key => name + ":" + key));
  if ((api.PRODUCT_WRITE_MODE || "bootstrap") !== (worker.PRODUCT_WRITE_MODE || "bootstrap")) blockers.push("WRITE_MODE_MISMATCH");
  if ((!bootstrap || worker.SUPABASE_URL) && api.SUPABASE_URL !== worker.SUPABASE_URL) blockers.push("PROVIDER_PROJECT_MISMATCH");
  if ((!bootstrap && !owner && !otherEnv.SUPABASE_URL) || (otherEnv.SUPABASE_URL && otherEnv.SUPABASE_URL === api.SUPABASE_URL)) blockers.push("SEPARATE_AUTH_PROJECTS_REQUIRED");
  if (owner && (!isOwnerRelease(worker) || worker.PRODUCT_OWNER_AUTH_SUBJECT !== api.PRODUCT_OWNER_AUTH_SUBJECT)) blockers.push('OWNER_WORKER_SCOPE_MISMATCH');
  return { bootstrap, owner, blockers };
}
export async function verifyProviderKeys(api, worker, fetcher = fetch, { apiOnly = false } = {}) {
  if (apiOnly && !isClosedOwnerBootstrap(api) && !isOwnerRelease(api)) throw Error("OWNER_BOOTSTRAP_REQUIRED");
  const probes = [
    ["/auth/v1/settings", api.SUPABASE_PUBLISHABLE_KEY],
  ];
  if (!apiOnly) probes.push(["/auth/v1/admin/users?page=1&per_page=1", worker.SUPABASE_SECRET_KEY]);
  for (const [path, key] of probes) {
    const response = await fetcher(api.SUPABASE_URL + path, {
      headers: { apikey: key },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    if (!response.ok) throw Error("PROVIDER_KEYS_UNAVAILABLE");
  }
  return true;
}
export async function activationReport(
  environment,
  revision,
  { planPath } = {},
) {
  if (!["staging", "production"].includes(environment))
    throw Error("INVALID_ENVIRONMENT");
  if (!/^[a-f0-9]{40}$/.test(revision || "")) throw Error("INVALID_RELEASE");
  const config = "/etc/memory-loop-" + environment,
    api = await readEnvironment(config + "/api.env"),
    worker = await readEnvironment(config + "/worker.env");
  const layout = environmentLayout(
      environment,
      new URL(api.PRODUCT_PUBLIC_API_URL).hostname,
    ),
    release = join(layout.root, "releases", revision),
    blockers = [];
  if ((await realpath(release)) !== release)
    throw Error("RELEASE_SYMLINK_REFUSED");
  const installed = JSON.parse(
      await readFile(join(release, "INSTALLED.json"), "utf8"),
    ),
    manifest = JSON.parse(
      await readFile(join(release, "RELEASE_MANIFEST.json"), "utf8"),
    );
  if (installed.revision !== revision || manifest.revision !== revision)
    throw Error("RELEASE_ID_MISMATCH");
  const other =
    "/etc/memory-loop-" +
    (environment === "production" ? "staging" : "production") +
    "/api.env";
  const otherEnv = await readEnvironment(other).catch(() => ({}));
  const readiness = activationConfiguration(api, worker, otherEnv);
  blockers.push(...readiness.blockers);
  if (readiness.bootstrap) {
    // The admin credential is unnecessary for authentication-only provisioning.
    // A running worker or normal writes still require the complete release gates.
    const workerState = await new Promise((yes, no) => {
      const child = spawn("systemctl", ["show", layout.service + "-worker.service", "--property=ActiveState", "--value"], { stdio: ["ignore", "pipe", "ignore"] });
      let value = "";
      child.stdout.on("data", b => { value += b; });
      child.on("error", no);
      child.on("close", code => yes(code === 0 && value.trim() === "inactive"));
    }).catch(() => false);
    if (!workerState) blockers.push("BOOTSTRAP_WORKER_MUST_BE_INACTIVE");
  }
  if (!blockers.length)
    try {
      await verifyProviderKeys(api, worker, fetch, { apiOnly: readiness.bootstrap || readiness.owner });
    } catch {
      blockers.push("PROVIDER_KEYS_UNAVAILABLE");
    }
  let plan = null, productUpdate = false;
  if (planPath) {
    if (planPath !== join(layout.root, "cutover-plan.json"))
      throw Error("PRIVATE_PLAN_REQUIRED");
    const stat = await lstat(planPath);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size > 65536 ||
      stat.mode & 0o077
    )
      throw Error("PRIVATE_PLAN_REQUIRED");
    plan = JSON.parse(await readFile(planPath, "utf8"));
    if (readiness.owner !== (plan.scope === 'owner_native')) blockers.push('CUTOVER_SCOPE_MISMATCH');
    blockers.push(...cutoverBlockers(plan));
    if (plan.phase === "verified") {
      try {
        const state = JSON.parse(await readFile(join(layout.root, "activation-state.json"), "utf8"));
        const current = await readlink(join(layout.root, "current"));
        assertCompletedProductUpdate(plan, state, current, api.PRODUCT_WRITE_MODE);
        const frozen = await lstat("/etc/memory-loop-production/legacy-source-frozen");
        if (!frozen.isFile() || frozen.isSymbolicLink() || frozen.uid !== 0 || frozen.mode & 0o022) throw Error("LEGACY_FREEZE_REQUIRED");
        productUpdate = true;
      } catch { blockers.push("COMPLETED_PRODUCT_UPDATE_NOT_VERIFIED"); }
    } else if (plan.revision !== revision || plan.phase !== "import_verified") {
      blockers.push("VERIFIED_IMPORT_REQUIRED");
    }
  }
  if (
    environment === "production" &&
    ["normal","owner"].includes(api.PRODUCT_WRITE_MODE) &&
    !plan
  )
    blockers.push("CUTOVER_PLAN_REQUIRED");
  if (
    environment === "production" &&
    ["normal","owner"].includes(api.PRODUCT_WRITE_MODE) &&
    plan &&
    !blockers.length
  ) {
    let migrationPool;
    try {
      if (!(await sourceIsStopped())) throw Error("LEGACY_STILL_ACTIVE");
      let prepared;
      if (!productUpdate) {
        assertFrozenSnapshot(plan.snapshot);
        if (!plan.snapshot_directory?.startsWith("/opt/english-srs/backups/data/"))
          throw Error("FROZEN_SOURCE_PATH_REQUIRED");
        const { prepareSnapshotDirectory } = await import("./legacy-snapshot.mjs");
        prepared = await prepareSnapshotDirectory(plan.snapshot_directory);
        if (prepared.manifest.database_sha256 !== plan.snapshot.database_sha256 || prepared.prepared.sourceDigest !== plan.import_digest)
          throw Error("FINAL_SOURCE_MISMATCH");
      }
      const { verifyLegacyCollection } = await import("../legacy-verify.mjs");
      const { materializeLegacyMedia } = await import("./legacy-media.mjs");
      const { maintenanceTarget } = await import("./maintenance-target.mjs");
      const { createProductPool, withProductTransaction } =
        await import("../database.mjs");
      const maintenance = await readEnvironment(config + "/maintenance.env");
      migrationPool = createProductPool(maintenance);
      const target = maintenanceTarget(environment, layout.hostname);
      await withProductTransaction(
        migrationPool,
        async (c) => {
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
          if (productUpdate) {
            const receipt = (await c.query("SELECT source_sha256,source_digest FROM product.legacy_imports WHERE user_id=$1", [plan.owner])).rows[0];
            assertOriginalImportReceipt(plan, receipt);
          }
          if (readiness.owner) {
            const receipt = JSON.parse(await readFile('/var/lib/private/memory-loop-registration/confirmed-owner.json','utf8'));
            await assertOwnerAccount(c,plan.owner,api,receipt,await readOwnerProviderProof());
          } else {
          const response = await fetch(
            api.SUPABASE_URL + "/auth/v1/admin/users/" + owner.auth_subject,
            {
              headers: {
                apikey: worker.SUPABASE_SECRET_KEY,
              },
              redirect: "error",
              signal: AbortSignal.timeout(10000),
            },
          );
          if (!response.ok) throw Error("LIVE_OWNER_REQUIRED");
          const providerUser = await response.json();
          if (
            providerUser.id !== owner.auth_subject ||
            !providerUser.email_confirmed_at
          )
            throw Error("LIVE_OWNER_REQUIRED");
          }
        },
        { readOnly: true },
      );
      if (!productUpdate) {
      await verifyLegacyCollection(
        migrationPool,
        prepared.prepared,
        plan.owner,
        { target },
      );
      await materializeLegacyMedia(
        migrationPool,
        prepared.prepared,
        plan.owner,
        layout.mediaRoot,
        { target, verifyOnly: true },
      );
      await run("runuser", [
        "-u",
        layout.user,
        "--",
        "python3",
        "-c",
        'import os,sys; from pathlib import Path; [(Path(d)/n).open("rb").close() for d,_,ns in os.walk(sys.argv[1]) for n in ns]',
        join(layout.mediaRoot, "private", plan.owner),
      ]);
      if (
        plan.source_database !== "/opt/english-srs/data/english-srs.sqlite" ||
        plan.source_media !== "/opt/english-srs/data/media"
      )
        throw Error("SOURCE_TARGET_MISMATCH");
      const { prepareLegacyImport } = await import("../legacy-import.mjs");
      const live = await prepareLegacyImport({
        sqlitePath: plan.source_database,
        mediaRoot: plan.source_media,
      });
      if (
        live.sourceDigest !== prepared.prepared.sourceDigest ||
        live.mediaDigest !== prepared.prepared.mediaDigest
      )
        throw Error("LEGACY_CHANGED_AFTER_FREEZE");
      }
    } catch {
      blockers.push("FINAL_IMPORT_NOT_VERIFIED");
    } finally {
      await migrationPool?.end();
    }
  }

  let pool;
  try {
    pool = createProductRuntimePool(api);
    await assertSchemaCompatible(pool);
  } catch {
    blockers.push("DATABASE_SCHEMA_NOT_READY");
  } finally {
    await pool?.end();
  }
  return {
    ok: !blockers.length,
    blockers: [...new Set(blockers)],
    layout,
    release,
    write_mode: api.PRODUCT_WRITE_MODE || "bootstrap",
    plan,
    product_update: productUpdate,
  };
}
export async function activatePreparedRelease(
  environment,
  revision,
  { apply = false, planPath, backupManifest } = {},
) {
  const report = await activationReport(environment, revision, { planPath });
  if (!apply)
    return {
      ...report,
      layout: undefined,
      release: report.release,
      plan: undefined,
    };
  if (!report.ok)
    throw Object.assign(Error("ACTIVATION_NOT_READY"), {
      blockers: report.blockers,
    });
  if (process.getuid?.() !== 0) throw Error("ROOT_REQUIRED");
  // Activation is a remote-edit action under the existing auto-backup workflow.
  if (
    !backupManifest ||
    !backupManifest.startsWith(report.layout.root + "/backups/") ||
    !backupManifest.endsWith("/MANIFEST.md") ||
    resolve(backupManifest) !== backupManifest ||
    (await realpath(backupManifest)) !== backupManifest
  )
    throw Error("AUTO_BACKUP_REQUIRED");
  const backup = await lstat(backupManifest);
  if (
    !backup.isFile() ||
    backup.isSymbolicLink() ||
    Date.now() - backup.mtimeMs > 3600000 ||
    backup.mtimeMs > Date.now() + 300000
  )
    throw Error("RECENT_AUTO_BACKUP_REQUIRED");
  const backupText = await readFile(backupManifest, "utf8");
  if (
    !backupText.includes(report.layout.root + "/current") ||
    !backupText.includes(report.layout.root + "/activation-state.json")
  )
    throw Error("ACTIVATION_BACKUP_INCOMPLETE");
  const current = join(report.layout.root, "current"),
    state = join(report.layout.root, "activation-state.json"),
    old = await readlink(current).catch((e) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
  const backupRoot = resolve(backupManifest, "..");
  if (old) {
    if ((await readlink(join(backupRoot, "current.bak"))) !== old)
      throw Error("ACTIVE_RELEASE_CHANGED_AFTER_BACKUP");
  } else if (!(await lstat(join(backupRoot, "current.bak.missing"))).isFile())
    throw Error("ACTIVATION_BACKUP_INCOMPLETE");
  if (old && !old.startsWith("releases/"))
    throw Error("UNKNOWN_ACTIVE_RELEASE");
  if (report.plan && !report.product_update && ["normal","owner"].includes(report.write_mode)) {
    const next = advanceCutover(report.plan, "activated");
    const path = planPath + ".pending";
    await writeFile(path, JSON.stringify(next, null, 2), {
      mode: 0o600,
      flag: "wx",
    });
    const f = await open(path, "r");
    try {
      await f.sync();
    } finally {
      await f.close();
    }
    await rename(path, planPath);
    report.plan = next;
  }
  await writeFile(
    state,
    JSON.stringify({
      previous: old,
      next: "releases/" + revision,
      at: new Date().toISOString(),
      environment,
      write_mode: report.write_mode,
    }),
    { mode: 0o600 },
  );
  const pending = join(report.layout.root, ".activate-" + revision);
  await symlink("releases/" + revision, pending);
  await rename(pending, current);
  try {
    await run("systemctl", ["restart", report.layout.service + ".service"]);
    if (["normal","owner"].includes(report.write_mode))
      await run("systemctl", [
        "restart",
        report.layout.service + "-worker.service",
      ]);
    let ready = null;
    for (let i = 0; i < 15; i++) {
      try {
        const response = await fetch(
          `http://127.0.0.1:${report.layout.port}/api/v1/ready`,
          { signal: AbortSignal.timeout(1500) },
        );
        if (response.ok) {
          ready = await response.json();
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!ready || ready.write_mode !== report.write_mode)
      throw Error("READINESS_FAILED");
    await run("systemctl", ["enable", report.layout.service + ".service"]);
    if (["normal","owner"].includes(report.write_mode))
      await run("systemctl", [
        "enable",
        report.layout.service + "-worker.service",
      ]);
    return { ok: true, environment, revision, write_mode: report.write_mode };
  } catch (e) {
    // Never silently return to an old writable database after new writes may exist.
    await run("systemctl", ["stop", report.layout.service + ".service"]).catch(
      () => {},
    );
    await run("systemctl", [
      "stop",
      report.layout.service + "-worker.service",
    ]).catch(() => {});
    throw Error("ACTIVATION_FAILED_SERVICES_STOPPED_REVIEW_STATE");
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [environment, revision, ...rest] = process.argv.slice(2);
    if (!["staging", "production"].includes(environment)) throw Error();
    const report = await activatePreparedRelease(environment, revision, {
      apply: rest.includes("--apply"),
      planPath: process.env.PRODUCT_CUTOVER_PLAN,
      backupManifest: process.env.PRODUCT_ACTIVATION_BACKUP_MANIFEST,
    });
    console.log(JSON.stringify(report));
    if (!report.ok) process.exitCode = 2;
  } catch (e) {
    console.error(
      JSON.stringify({
        ok: false,
        code: /^[A-Z0-9_]+$/.test(e.message)
          ? e.message
          : "ACTIVATION_CHECK_FAILED",
        blockers: e.blockers || [],
      }),
    );
    process.exitCode = 1;
  }
}
