import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  workerConfigured,
  workerFixture,
} from "./helpers/product-worker-fixture.mjs";
import { seedCollection } from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import { generationHandlers, generationProviders, suggestionResult } from "../src/product/generation-handlers.mjs";
import { runWorkerOnce } from "../src/product/worker-queue.mjs";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6phsAAAAASUVORK5CYII=",
  "base64",
);
test(
  "background generation returns private suggestions and adds media only to the unchanged owned note",
  { skip: !workerConfigured },
  async () => {
    const f = await workerFixture(),
      root = await mkdtemp(join(tmpdir(), "generation-test-"));
    f.mediaRoot = root;
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      let calls = 0;
      const providers = {
        dictionary: async (input, ctx) => {
          calls++;
          await ctx.beginExternal();
          return {
            meaning_en: "<b>A request</b>",
            sources: ["AI made"],
            ai_used: true,
            usage: { input_tokens: 12, output_tokens: 8 },
          };
        },
        image: async (note, ctx) => {
          calls++;
          await ctx.beginExternal();
          return {
            bytes: png,
            mime: "image/png",
            model: "synthetic",
            usage: { images: 1 },
          };
        },
      };
      const handlers = generationHandlers({ mediaRoot: root, providers }),
        run = (id) =>
          runWorkerOnce(f.worker, {
            jobId: id,
            handlers,
            clock: () => new Date(Date.now() + 100),
          });
      const body = {
          kind: "dictionary",
          word: "appeal",
          mode: "ai",
          deck_id: a.deck.id,
        },
        headers = { "idempotency-key": randomUUID() };
      const first = await apiRequest(f, "POST", "/api/v1/jobs", {
        body,
        headers,
      });
      assert.equal(first.status, 202);
      assert.deepEqual(
        (await apiRequest(f, "POST", "/api/v1/jobs", { body, headers })).json(),
        first.json(),
      );
      const result = await run(first.json().id);
      assert.equal(result.result.fields.meaning_en, "A request");
      assert.equal(calls, 1);
      assert.equal(
        (
          await apiRequest(f, "GET", "/api/v1/jobs/" + first.json().id, {
            token: "b",
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/jobs", {
            body: { kind: "image", note_id: b.note.id, expected_version: 1 },
          })
        ).status,
        404,
      );
      const cards = (
        await f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [f.a.context.userId],
        )
      ).rows;
      const job = await apiRequest(f, "POST", "/api/v1/jobs", {
        body: { kind: "image", note_id: a.note.id, expected_version: 1 },
      });
      assert.equal(job.status, 202);
      const image = await run(job.json().id);
      assert.equal(image.status, "completed", JSON.stringify(image));
      assert.equal(
        (
          await apiRequest(f, "POST", "/api/v1/jobs", {
            body: { kind: "image", note_id: a.note.id, expected_version: 2 },
          })
        ).status,
        409,
      );
      assert.deepEqual(
        (
          await f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
            [f.a.context.userId],
          )
        ).rows,
        cards,
      );
      assert.equal(
        (
          await apiRequest(f, "GET", "/api/v1/media/" + image.result.asset_id, {
            token: "b",
          })
        ).status,
        404,
      );
      const presentation = await apiRequest(
        f,
        "GET",
        "/api/v1/cards/" + cards[0].id + "/presentation",
      );
      assert.match(presentation.data.toString(), /"ai_generated":true/);
      const stale = await apiRequest(f, "POST", "/api/v1/jobs", {
        body: { kind: "audio", note_id: a.note.id, expected_version: 2 },
      });
      await f.admin.query(
        "UPDATE product.notes SET word='edited',version=3 WHERE id=$1",
        [a.note.id],
      );
      assert.equal((await run(stale.json().id)).error_code, "STALE_VERSION");
      assert.equal(calls, 2);
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('AI suggestions require the complete independently reviewed pipeline and retain the safe hint',async()=>{
 const{reviewedFixture}=await import('./helpers/reviewed-vocabulary.mjs');
 const candidate=reviewedFixture({word:'meticulous',meaning_en:'Showing great care and attention.',meaning_ru:'Очень тщательный.'});
 candidate.quality_review=JSON.parse(candidate.fields_json).QualityReview;
 let started=0;
 const provider=generationProviders({OPENAI_API_KEY:'synthetic',PRODUCT_NOTE_AI_ENABLED:'true'},{enrich:async options=>{assert.equal(options.requireComplete,true);assert.equal(options.useAi,true);return candidate;}});
 const result=await provider.dictionary({word:'meticulous',sentence:'',source:'',mode:'ai'},{beginExternal:async()=>started++,signal:new AbortController().signal});
 const suggestion=suggestionResult(result,{word:'meticulous'});assert.equal(started,1);assert.equal(suggestion.fields.HintEN,candidate.hint_en);assert.equal(suggestion.fields.word,'meticulous');assert.equal(suggestion.quality_review.status,'approved');assert.ok(suggestion.reviewed_fields.sentence.includes('<b>'));
 const rejected=generationProviders({OPENAI_API_KEY:'synthetic',PRODUCT_NOTE_AI_ENABLED:'true'},{enrich:async()=>({...candidate,quality_review:undefined})});
 await assert.rejects(rejected.dictionary({word:'meticulous',mode:'ai'},{beginExternal:async()=>{},signal:new AbortController().signal}));
});

test('media providers preserve free-form style and label British synthetic speech',async()=>{
  let imageRequest, speechRequest;
  const provider=generationProviders({OPENAI_API_KEY:'synthetic',PRODUCT_AUDIO_ENABLED:'true',PRODUCT_IMAGE_ENABLED:'true'},{makeClient:()=>({
    images:{generate:async body=>{imageRequest=body;return {data:[{b64_json:png.toString('base64')}],usage:{}};}},
    audio:{speech:{create:async body=>{speechRequest=body;return {arrayBuffer:async()=>new ArrayBuffer(4)};}}},
  })});
  const ctx={job:{payload:{style:'В стиле аниме Naruto, тушь и акварель'}},beginExternal:async()=>{},signal:new AbortController().signal};
  await provider.image({word:'orchard',meaning_en:'An area planted with fruit trees.',sentence:'We visit the orchard.'},ctx);
  assert.match(imageRequest.prompt,/Naruto/);assert.match(imageRequest.prompt,/orchard/);
  assert.equal(imageRequest.n,1);assert.equal(imageRequest.model,'gpt-image-1.5');
  await provider.audio({word:'orchard'},ctx);
  assert.equal(speechRequest.input,'orchard');assert.match(speechRequest.instructions,/British English/);
});

test('image replacement preserves the old asset on failure, applies atomically and rejects Movies', {skip:!workerConfigured},async()=>{
 const f=await workerFixture(),root=await mkdtemp(join(tmpdir(),'image-replacement-'));f.mediaRoot=root;
 try{
  const a=await seedCollection(f,f.a);
  const handlers=generationHandlers({mediaRoot:root,providers:{image:async()=>({bytes:png,mime:'image/png',model:'synthetic'})}});
  const run=id=>runWorkerOnce(f.worker,{jobId:id,handlers,clock:()=>new Date(Date.now()+100)});
  const request=body=>apiRequest(f,'POST','/api/v1/jobs',{body:{kind:'image',note_id:String(a.note.id),...body}});
  const first=await request({expected_version:1,style:'Renaissance'});assert.equal(first.status,202);
  const saved=await run(first.json().id);assert.equal(saved.status,'completed');
  const old=saved.result.asset_id;
  const replacement=await request({expected_version:2,style:'Naruto',replace:true});assert.equal(replacement.status,202);
  assert.ok((await f.admin.query('SELECT image FROM product.notes WHERE id=$1',[a.note.id])).rows[0].image.includes(old));
  const next=await run(replacement.json().id);assert.equal(next.status,'completed');assert.notEqual(next.result.asset_id,old);
  const links=await f.admin.query("SELECT asset_id FROM product.note_media WHERE note_id=$1 AND role='image'",[a.note.id]);
  assert.deepEqual(links.rows.map(r=>r.asset_id),[next.result.asset_id]);
  assert.equal((await f.admin.query('SELECT count(*)::int n FROM product.media_assets WHERE id=$1',[old])).rows[0].n,1);
  const failed=await request({expected_version:3,replace:true});assert.equal(failed.status,202);
  const failureHandlers=generationHandlers({mediaRoot:root,providers:{image:async()=>{throw Error('synthetic provider outage');}}});
  const failure=await runWorkerOnce(f.worker,{jobId:failed.json().id,handlers:failureHandlers,clock:()=>new Date(Date.now()+100)});
  assert.equal(failure.status,'failed');
  assert.ok((await f.admin.query('SELECT image FROM product.notes WHERE id=$1',[a.note.id])).rows[0].image.includes(next.result.asset_id));
  await f.admin.query("UPDATE product.decks SET path='English::Movies' WHERE id=$1",[a.deck.id]);
  assert.equal((await request({expected_version:3,replace:true})).status,409);
 }finally{await f.close();await rm(root,{recursive:true,force:true});}
});


test('screenshot enrichment refuses invented context when no subtitles are visible',async()=>{
 const{reviewedFixture}=await import('./helpers/reviewed-vocabulary.mjs');
 const candidate=reviewedFixture({word:'orchard'});candidate.quality_review=JSON.parse(candidate.fields_json).QualityReview;
 const provider=generationProviders({OPENAI_API_KEY:'synthetic',PRODUCT_NOTE_AI_ENABLED:'true'},{enrich:async()=>({...candidate,observed_subtitle:'',sentence_origin:'generated_example'})});
 await assert.rejects(provider.dictionary({word:'orchard',mode:'ai',asset_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'},{beginExternal:async()=>{},signal:new AbortController().signal}),{code:'CONTEXT_REQUIRED'});
});
