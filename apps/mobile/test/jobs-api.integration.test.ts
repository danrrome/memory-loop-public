import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { AuthSessionController } from "../src/auth/session-controller";
import { establishProductSession } from "../src/auth/session-api";
import { AuthenticatedClient } from "../src/api/authenticated-client";
import { isJob, isJobPage } from "../src/jobs/types";
import { isNote } from "../src/notes/types";
import { isPresentation } from "../src/cards/validate";
test(
  "mobile binary upload recovers a lost response and background results survive another device session",
  { skip: !process.env.PRODUCT_WORKER_TEST_ROLE },
  async () => {
    const load = (path: string) =>
      import(new URL("../../../" + path, import.meta.url).href);
    const { cardFixture, virtualFetch, virtualApi } = await load(
        "test/helpers/product-card-fixture.mjs",
      ),
      server = await cardFixture();
    const { configureProductWorkerRole, createProductWorkerPool } = await load(
      "src/product/worker-role.mjs",
    );
    let worker: any;
    const controllers: AuthSessionController[] = [];
    try {
      await configureProductWorkerRole(
        server.f.admin,
        process.env.PRODUCT_WORKER_TEST_ROLE,
      );
      const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL!);
      url.username = process.env.PRODUCT_WORKER_TEST_ROLE!;
      worker = createProductWorkerPool({
        ...process.env,
        PRODUCT_WORKER_DATABASE_URL: url.toString(),
      });
      const clients = [];
      let lose = true;
      const binaryKeys: string[] = [];
      for (const token of server.tokens) {
        const auth = new AuthSessionController(
          {
            getSession: async () => ({
              data: { session: { access_token: token } },
            }),
            onAuthStateChange: () => ({
              data: { subscription: { unsubscribe() {} } },
            }),
            startAutoRefresh() {},
            stopAutoRefresh() {},
            signOut: async () => ({}),
          },
          true,
          (t) =>
            establishProductSession(
              { environment: "development", apiBaseUrl: server.base },
              t,
            ),
        );
        await auth.start();
        controllers.push(auth);
        const fetcher: typeof fetch = async (input, init) => {
          const r = await virtualFetch(server)(input, init);
          if (
            init?.method === "POST" &&
            String(input) === virtualApi + "/media"
          ) {
            binaryKeys.push(new Headers(init.headers).get("Idempotency-Key")!);
            if (lose) {
              lose = false;
              throw Error("lost response");
            }
          }
          return r;
        };
        clients.push({
          auth,
          owner: auth.snapshot().profile!.id,
          api: new AuthenticatedClient(virtualApi, auth, fetcher),
        });
      }
      const [a, second, b] = clients,
        { syntheticApkg } = await load("test/helpers/anki-fixture.mjs"),
        bytes = new Uint8Array(await syntheticApkg(server.mediaRoot, "legacy"));
      const intent = {
          method: "POST" as const,
          path: "/media",
          key: randomUUID(),
        },
        isAsset = (v: unknown): v is { id: string } =>
          !!v && typeof (v as { id?: unknown }).id === "string";
      await assert.rejects(
        a.api.request(a.owner, "/media", isAsset, intent, { upload: bytes }),
        { code: "NETWORK", uncertain: true },
      );
      await a.auth.retry();
      const asset = await a.api.request(a.owner, "/media", isAsset, intent, {
        upload: bytes,
      });
      assert.equal(binaryKeys[0], binaryKeys[1]);
      const job = await a.api.request(a.owner, "/imports", isJob, {
        method: "POST",
        path: "/imports",
        key: randomUUID(),
        body: { deck_id: server.collections.a.deck.id, asset_id: asset.id },
      });
      const { runWorkerOnce } = await load("src/product/worker-queue.mjs"),
        { ankiImportHandler } = await load("src/product/anki-import.mjs");
      assert.equal(
        (
          await runWorkerOnce(worker, {
            jobId: job.id,
            handlers: {
              import: ankiImportHandler({ mediaRoot: server.mediaRoot }),
            },
            clock: () => new Date(Date.now() + 100),
          })
        ).status,
        "completed",
      );
      const done = await second.api.request(
        second.owner,
        "/jobs/" + job.id,
        isJob,
      );
      assert.equal(done.status, "succeeded");
      assert.equal(done.result?.imported, 1);
      await assert.rejects(b.api.request(b.owner, "/jobs/" + job.id, isJob), {
        code: "NOT_FOUND",
      });
      assert.equal(
        (await b.api.request(b.owner, "/jobs", isJobPage)).items.length,
        0,
      );
      const note = await a.api.request(a.owner, "/notes", isNote, {
        method: "POST",
        path: "/notes",
        key: randomUUID(),
        body: {
          deck_id: server.collections.a.deck.id,
          note_type: "english_context",
          fields: { word: "synthetic" },
        },
      });
      const imageJob = await a.api.request(a.owner, "/jobs", isJob, {
          method: "POST",
          path: "/jobs",
          key: randomUUID(),
          body: {
            kind: "image",
            note_id: note.id,
            expected_version: note.version,
          },
        }),
        { generationHandlers } = await load(
          "src/product/generation-handlers.mjs",
        );
      await runWorkerOnce(worker, {
        jobId: imageJob.id,
        clock: () => new Date(Date.now() + 100),
        handlers: generationHandlers({
          mediaRoot: server.mediaRoot,
          providers: {
            image: async (_n: unknown, ctx: any) => {
              await ctx.beginExternal();
              return {
                bytes: server.image,
                mime: "image/png",
                model: "synthetic",
                usage: { images: 1 },
              };
            },
          },
        }),
      });
      const card = (
        await server.f.admin.query(
          "SELECT id::text FROM product.cards WHERE user_id=$1 AND note_id=$2 LIMIT 1",
          [a.owner, note.id],
        )
      ).rows[0];
      const presentation = await a.api.request(
        a.owner,
        "/cards/" + card.id + "/presentation",
        isPresentation,
      );
      assert.match(JSON.stringify(presentation), /"ai_generated":true/);
    } finally {
      for (const c of controllers) c.stop();
      await worker?.end();
      await server.close();
    }
  },
);
