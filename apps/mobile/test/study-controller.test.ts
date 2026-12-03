import test from "node:test";
import assert from "node:assert/strict";
import { StudyController } from "../src/study/controller";
import { memoryPendingStore } from "../src/study/review-action";
import type { AuthenticatedClient } from "../src/api/authenticated-client";
import { ProductApiFailure } from "../src/api/authenticated-client";
const card = {
  id: "1",
  version: 1,
  note_id: "2",
  note_version: 1,
  state: "new",
  template_key: "english_cloze",
  presentation: {
    format_version: 1,
    card_id: "1",
    card_version: 1,
    note_version: 1,
    note_type: "english_context",
    template_key: "english_cloze",
    front: { blocks: [] },
    back: { blocks: [] },
  },
  grade_options: [],
};

test('typing correct answers save Easy once; giving up retains the complete back until Continue',async()=>{
  for (const giveUp of [false,true]) {
    const typingCard={...card,template_key:'english_typing',presentation:{...card.presentation,template_key:'english_typing',typing:{answer:'go to'}}};
    let posts=0;
    const store=memoryPendingStore();
    const api={request:async(_owner:string,path:string,_v:unknown,intent?:{body:any})=>{
      if(path.startsWith('/study'))return {...queue,card:posts?null:typingCard,empty_reason:posts?'finished':null};
      posts++;assert.deepEqual(intent!.body.typing,{answer:giveUp?'':'GO TO',give_up:giveUp});
      return {review_id:intent!.body.review_id,card_id:'1',card_version:2,answered_at:new Date().toISOString(),due:new Date().toISOString(),rating:giveUp?1:4,replayed:false};
    }} as unknown as AuthenticatedClient;
    const c=new StudyController('a',{deck_id:'1',include_children:false},api,store,()=> '122d685c-7e2a-4536-8a15-523ef311239a');
    await c.start();c.reveal();assert.equal(c.snapshot().status,'front');await c.grade(4);assert.equal(posts,0);
    await c.gradeTyping(giveUp?'':'GO TO',giveUp);assert.equal(posts,1);assert.equal(c.snapshot().answered,1);assert.equal(await store.read('a'),null);
    if(giveUp){assert.equal(c.snapshot().status,'answered');assert.deepEqual(c.snapshot().revealedAnswer,typingCard.presentation);await c.load();}
    assert.equal(c.snapshot().status,'complete');assert.equal(posts,1);c.stop();
  }
});

test('a rejected typing answer clears only its pending intent and keeps the same question',async()=>{
  const typingCard={...card,template_key:'english_typing',presentation:{...card.presentation,template_key:'english_typing',typing:{answer:'go to'}}};
  const store=memoryPendingStore();
  const api={request:async(_o:string,path:string)=>{if(path.startsWith('/study'))return {...queue,card:typingCard};throw new ProductApiFailure('WRONG_ANSWER',false)}} as unknown as AuthenticatedClient;
  const c=new StudyController('a',{deck_id:'1',include_children:false},api,store,()=> '122d685c-7e2a-4536-8a15-523ef311239a');
  await c.start();await c.gradeTyping('wrong',false);assert.equal(c.snapshot().status,'front');assert.equal(c.snapshot().error,'WRONG_ANSWER');assert.equal(c.snapshot().answered,0);assert.equal(await store.read('a'),null);assert.equal(c.snapshot().queue?.card?.id,'1');c.stop();
});
const queue = {
  card,
  server_time: new Date().toISOString(),
  study_date: "2026-10-13",
  study_time_zone: "UTC",
  counters: { new: 1, learn: 0, due: 0 },
  empty_reason: null,
  next_due_at: null,
};
test("grading requires reveal and serializes double taps under one immutable action", async () => {
  const bodies: unknown[] = [],
    store = memoryPendingStore();
  let release!: (r: unknown) => void;
  const api = {
    request: async (
      _owner: string,
      path: string,
      _validate: unknown,
      intent?: { body: unknown },
    ) => {
      if (path.startsWith("/study")) return queue;
      bodies.push(intent!.body);
      assert.ok(await store.read("a"));
      return new Promise((r) => (release = r));
    },
  } as unknown as AuthenticatedClient;
  const id = "122d685c-7e2a-4536-8a15-523ef311239a",
    c = new StudyController(
      "a",
      { deck_id: "1", include_children: false },
      api,
      store,
      () => id,
    );
  await c.start();
  await c.grade(3);
  assert.equal(bodies.length, 0);
  c.reveal();
  const first = c.grade(3);
  await c.grade(4);
  await new Promise((r) => setImmediate(r));
  assert.equal(bodies.length, 1);
  release({
    review_id: id,
    card_id: "1",
    card_version: 2,
    answered_at: new Date().toISOString(),
    due: new Date().toISOString(),
    rating: 3,
    replayed: false,
  });
  await first;
  assert.equal(c.snapshot().answered, 1);
  assert.equal(await store.read("a"), null);
});
test("network retry preserves the original action while a definitive stale response requires a new question", async () => {
  const bodies: unknown[] = [],
    store = memoryPendingStore();
  let posts = 0;
  const api = {
    request: async (
      _owner: string,
      path: string,
      _v: unknown,
      intent?: { body: unknown },
    ) => {
      if (path.startsWith("/study")) return queue;
      bodies.push(intent!.body);
      throw new ProductApiFailure(
        ++posts === 1 ? "NETWORK" : "STALE_VERSION",
        posts === 1,
      );
    },
  } as unknown as AuthenticatedClient;
  const c = new StudyController(
    "a",
    { deck_id: "1", include_children: false },
    api,
    store,
    () => "122d685c-7e2a-4536-8a15-523ef311239a",
  );
  await c.start();
  c.reveal();
  await c.grade(1);
  assert.equal(c.snapshot().status, "uncertain");
  await c.grade(4);
  assert.equal(bodies.length, 1);
  await c.send();
  assert.deepEqual(bodies[0], bodies[1]);
  assert.equal(c.snapshot().status, "conflict");
  assert.equal(await store.read("a"), null);
  assert.equal(c.snapshot().answered, 0);
  await c.send();
  assert.equal(bodies.length, 2);
  await c.load();
  assert.equal(c.snapshot().status, "front");
});
test("a receipt for a different card never clears the pending review or advances counters", async () => {
  const store = memoryPendingStore(),
    id = "122d685c-7e2a-4536-8a15-523ef311239a";
  const api = {
    request: async (_o: string, path: string) =>
      path.startsWith("/study")
        ? queue
        : {
            review_id: id,
            card_id: "99",
            card_version: 2,
            rating: 3,
            answered_at: new Date().toISOString(),
            due: new Date().toISOString(),
            replayed: true,
          },
  } as unknown as AuthenticatedClient;
  const c = new StudyController(
    "a",
    { deck_id: "1", include_children: false },
    api,
    store,
    () => id,
  );
  await c.start();
  c.reveal();
  await c.grade(3);
  assert.equal(c.snapshot().status, "uncertain");
  assert.ok(await store.read("a"));
  assert.equal(c.snapshot().answered, 0);
});
test("offline grading never creates a new pending action, including a disconnect before send", async () => {
  for (const initiallyOnline of [false, true]) {
    const store = memoryPendingStore();
    let ids = 0,
      posts = 0;
    const api = {
      canWrite: () => initiallyOnline,
      request: async (_o: string, path: string) => {
        if (path.startsWith("/study")) return queue;
        posts++;
        throw new ProductApiFailure("OFFLINE");
      },
    } as unknown as AuthenticatedClient;
    const c = new StudyController(
      "a",
      { deck_id: "1", include_children: false },
      api,
      store,
      () => {
        ids++;
        return "122d685c-7e2a-4536-8a15-523ef311239a";
      },
    );
    await c.start();
    c.reveal();
    await c.grade(3);
    assert.equal(await store.read("a"), null);
    assert.equal(c.snapshot().status, "back");
    assert.equal(c.snapshot().error, "OFFLINE");
    assert.equal(ids, initiallyOnline ? 1 : 0);
    assert.equal(posts, initiallyOnline ? 1 : 0);
  }
});

test('uses the confirmed review continuation without a second queue request',async()=>{
 const second={...card,id:'3',note_id:'4',presentation:{...card.presentation,card_id:'3'}};
 let reads=0;const api={request:async(_owner:string,path:string,_validate:unknown,intent?:{body:any})=>{
  if(path.startsWith('/study')){reads++;return{...queue,review_continuation:true};}
  assert.match(path,/^\/reviews\?next=true&deck_id=1&include_children=false$/);
  return{review_id:intent!.body.review_id,card_id:'1',card_version:2,answered_at:new Date().toISOString(),due:new Date().toISOString(),rating:4,replayed:false,next:{...queue,card:second}};
 }}as unknown as AuthenticatedClient;
 const c=new StudyController('a',{deck_id:'1',include_children:false},api,memoryPendingStore(),()=> '122d685c-7e2a-4536-8a15-523ef311239a');
 await c.start();c.reveal();await c.grade(4);assert.equal(reads,1);assert.equal(c.snapshot().status,'front');assert.equal(c.snapshot().queue?.card?.id,'3');assert.equal(c.snapshot().answered,1);c.stop();
});
