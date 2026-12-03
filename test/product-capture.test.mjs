import {reviewedFixture} from "./helpers/reviewed-vocabulary.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { webcrypto, randomUUID } from "node:crypto";
import { clientFixture } from "./helpers/product-client-fixture.mjs";
import {
  isolationConfigured,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import {
  configureProductWorkerRole,
  createProductWorkerPool,
} from "../src/product/worker-role.mjs";
import { runWorkerOnce } from "../src/product/worker-queue.mjs";
import { generationHandlers } from "../src/product/generation-handlers.mjs";
const configured =
  isolationConfigured && !!process.env.PRODUCT_WORKER_TEST_ROLE;
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6phsAAAAASUVORK5CYII=";
function area() {
  const data = {};
  return {
    data,
    async get(keys) {
      return Object.fromEntries(
        (Array.isArray(keys) ? keys : [keys]).map((k) => [k, data[k]]),
      );
    },
    async set(v) {
      Object.assign(data, structuredClone(v));
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
    async setAccessLevel() {},
  };
}
test(
  "extension capture survives lost upload/capture replies and worker restart, then appears to the owner mobile session",
  { skip: !configured },
  async () => {
    const h = await clientFixture();
    let worker;
    try {
      const a = await seedCollection(h.f, h.f.a),
        b = await seedCollection(h.f, h.f.b);
      await configureProductWorkerRole(
        h.f.admin,
        process.env.PRODUCT_WORKER_TEST_ROLE,
      );
      const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);
      url.username = process.env.PRODUCT_WORKER_TEST_ROLE;
      worker = createProductWorkerPool({
        ...process.env,
        PRODUCT_WORKER_DATABASE_URL: url.toString(),
      });
      const context = vm.createContext({
        URL,
        crypto: webcrypto,
        AbortSignal,
        fetch,
        atob,
        Uint8Array,
      });
      for (const name of ["account.js", "capture-store.js"])
        vm.runInContext(
          await readFile(
            new URL("../extension-chrome/" + name, import.meta.url),
            "utf8",
          ),
          context,
        );
      const session = area(),
        webext = { storage: { local: area(), session } };
      let loseUpload = true,
        loseCapture = true;
      const account = context.MemoryLoopAccount.create({
        webext,
        fetcher: async (url, init) => {
          const r = await fetch(url, {
            ...init,
            headers: { ...init.headers, Origin: h.extensionOrigins[0] },
          });
          if (String(url).endsWith("/media") && loseUpload) {
            loseUpload = false;
            throw Error("lost upload response");
          }
          if (String(url).endsWith("/captures") && loseCapture) {
            loseCapture = false;
            throw Error("lost capture response");
          }
          return r;
        },
      });
      await account.login({
        serverUrl: h.origin,
        email: "a@example.test",
        password: "synthetic-password",
      });
      let captures = context.MemoryLoopCaptures.create({ webext, account }),
        record = await captures.begin(
          { word: "appeal", deckId: a.deck.id, assist: "ai" },
          {
            id: 7,
            windowId: 3,
            url: "https://video.example.test/episode",
            title: "Synthetic episode",
          },
        );
      await assert.rejects(captures.selection(record.id, 8, 0));
      await assert.rejects(captures.selection(record.id, 7, 1));
      assert.equal((await captures.selection(record.id, 7, 0)).id, record.id);
      const subtitleContext={version:1,time:10,source:'player-dom',language:'en',cues:[{text:'An appeal for help.',start:null,end:null,relation:'current'}]};
      await assert.rejects(
        captures.complete(
          record,
          "data:image/png;base64," + png,
          "Synthetic original title",
          subtitleContext,
        ),
      );
      captures = context.MemoryLoopCaptures.create({ webext, account });
      await assert.rejects(captures.retry());
      assert.equal((await captures.status()).pending, true);
      const saved = await captures.retry();
      assert.equal(saved.card_count, 4);
      const queuedStatus=await h.request('/captures/'+saved.job_id,{bearer:session.data.productAccount.token});
      assert.equal(queuedStatus.status,200);assert.equal((await queuedStatus.json()).status,'queued');
      const badContext=await h.request('/captures',{method:'POST',bearer:session.data.productAccount.token,headers:{'Idempotency-Key':randomUUID()},body:{deck_id:a.deck.id,word:'bad',subtitle_context:{version:1,cues:Array(9).fill({text:'oversized'})}}});
      assert.equal(badContext.status,400);

      assert.equal((await captures.status()).pending, false);
      const ownerToken = await h.token(h.f.a.identity),
        otherToken = await h.token(h.f.b.identity),
        note = await (
          await h.request("/notes/" + saved.note_id, { bearer: ownerToken })
        ).json();
      assert.match(note.fields.source, /Synthetic original title/);
      assert.equal(
        (await h.request("/notes/" + saved.note_id, { bearer: otherToken }))
          .status,
        404,
      );
      const cards = (
        await h.f.admin.query(
          "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
          [saved.note_id],
        )
      ).rows;
      assert.equal(cards.length, 4);
      let providerCalls = 0;
      const handlers = generationHandlers({
        mediaRoot: h.mediaRoot,
        providers: {
          dictionary: async (input, ctx) => {
            providerCalls++;
            assert.deepEqual(input.subtitleContext,subtitleContext);
            assert.equal(input.imageDataUrl, "data:image/png;base64," + png);
            await ctx.beginExternal();
            const checked=reviewedFixture({word:'appeal',meaning_en:'A request',sentence:'An <b>appeal</b> for help.'});
            return {...checked,HintEN:checked.hint_en,reviewed_fields:checked,quality_review:JSON.parse(checked.fields_json).QualityReview,sources:['Synthetic'],ai_used:true,usage:{input_tokens:12,output_tokens:8}};
          },
        },
      });
      const done = await runWorkerOnce(worker, {
        jobId: saved.job_id,
        handlers,
        clock: () => new Date(Date.now() + 100),
      });
      assert.equal(done.status, "completed", JSON.stringify(done));
      assert.equal(done.result.applied, true);
      assert.equal(providerCalls, 1);
      assert.equal(JSON.stringify(done.result).includes(png), false);
      assert.deepEqual(
        (
          await h.f.admin.query(
            "SELECT * FROM product.cards WHERE note_id=$1 ORDER BY id",
            [saved.note_id],
          )
        ).rows,
        cards,
      );
      const readyStatus=await h.request('/captures/'+saved.job_id,{bearer:session.data.productAccount.token});
      const receipt=await readyStatus.json();assert.equal(receipt.status,'succeeded');assert.equal(receipt.inactive_reason,'');
      assert.equal(receipt.result,undefined);assert.equal(receipt.word,undefined);
      assert.equal((await h.request('/captures/'+saved.job_id,{bearer:otherToken})).status,404);
      assert.equal((await h.request('/jobs/'+saved.job_id,{bearer:session.data.productAccount.token})).status,403);
      const genericJob=randomUUID();await h.f.admin.query("INSERT INTO product.jobs(id,user_id,kind,deck_id,payload,idempotency_key)VALUES($1,$2,'dictionary',$3,'{}',$1)",[genericJob,h.f.a.context.userId,a.deck.id]);
      assert.equal((await h.request('/captures/'+genericJob,{bearer:session.data.productAccount.token})).status,404);
      const updated = await (
        await h.request("/notes/" + saved.note_id, { bearer: ownerToken })
      ).json();
      assert.equal(updated.fields.meaning_en, "A request");
      assert.equal(updated.fields.sentence, "An <b>appeal</b> for help.");
      assert.equal(updated.inactive_reason, "");
      const forbidden = await h.request("/captures", {
        method: "POST",
        bearer: session.data.productAccount.token,
        body: { deck_id: b.deck.id, word: "foreign" },
        headers: { "Idempotency-Key": randomUUID() },
      });
      assert.equal(forbidden.status, 404);
      assert.equal(
        (
          await h.f.admin.query(
            "SELECT count(*)::int AS n FROM product.notes WHERE user_id=$1 AND word='appeal'",
            [h.f.a.context.userId],
          )
        ).rows[0].n,
        1,
      );
      await account.logout();
      assert.equal(session.data.productCaptures, undefined);
    } finally {
      await worker?.end();
      await h.close();
    }
  },
);
