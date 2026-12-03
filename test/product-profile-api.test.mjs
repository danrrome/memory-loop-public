import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
import { randomUUID } from "node:crypto";
test(
  "profile API returns only its verified owner and rejects owner overrides",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      await f.admin.query(
        "UPDATE product.profiles SET display_name=CASE user_id WHEN $1 THEN 'Owner A' ELSE 'Owner B' END WHERE user_id IN($1,$2)",
        [f.a.context.userId, f.b.context.userId],
      );
      for (const token of ["a", "b"]) {
        const r = await apiRequest(f, "GET", "/api/v1/me", { token });
        assert.equal(r.status, 200);
        assert.equal(r.json().id, f[token].context.userId);
        assert.equal(r.json().display_name, `Owner ${token.toUpperCase()}`);
      }
      const attack = await apiRequest(
        f,
        "GET",
        `/api/v1/me?user_id=${f.b.context.userId}`,
      );
      assert.equal(attack.status, 400);
      assert.equal(attack.data.includes(Buffer.from("Owner B")), false);
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/me", { token: null })).status,
        401,
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "profile mutation owns settings and has versioned idempotent results",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const body = {
          expected_version: 1,
          display_name: "Changed A",
          study_time_zone: "Asia/Tokyo",
          study_languages: ["en", "ja"],
        },
        key = randomUUID();
      const first = await apiRequest(f, "PATCH", "/api/v1/me", {
        body,
        headers: { "idempotency-key": key },
      });
      assert.equal(first.status, 200);
      assert.equal(first.json().version, 2);
      const repeated = await apiRequest(f, "PATCH", "/api/v1/me", {
        body,
        headers: { "idempotency-key": key },
      });
      assert.deepEqual(repeated.json(), first.json());
      assert.equal(
        (
          await apiRequest(f, "PATCH", "/api/v1/me", {
            body: { ...body, display_name: "different" },
            headers: { "idempotency-key": key },
          })
        ).status,
        409,
      );
      const other = await apiRequest(f, "GET", "/api/v1/me", { token: "b" });
      assert.equal(other.json().version, 1);
      assert.notEqual(other.json().study_time_zone, "Asia/Tokyo");
      assert.equal(
        (
          await apiRequest(f, "PATCH", "/api/v1/me", {
            body: {
              expected_version: 2,
              user_id: f.b.context.userId,
              display_name: "attack",
            },
          })
        ).status,
        400,
      );
    } finally {
      await f.close();
    }
  },
);

test(
  "onboarding completion is personal, durable and cannot be reset",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const before = await apiRequest(f, "GET", "/api/v1/me");
      assert.equal(before.json().onboarding_completed, false);
      const changed = await apiRequest(f, "PATCH", "/api/v1/me", {
        body: {
          expected_version: 1,
          interface_language: "en",
          translation_language: "ru",
          onboarding_completed: true,
        },
        headers: { "idempotency-key": randomUUID() },
      });
      assert.equal(changed.status, 200);
      assert.equal(changed.json().onboarding_completed, true);
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/me")).json().onboarding_completed,
        true,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/me", { token: "b" })).json()
          .onboarding_completed,
        false,
      );
      assert.equal(
        (
          await apiRequest(f, "PATCH", "/api/v1/me", {
            body: { expected_version: 2, onboarding_completed: false },
            headers: { "idempotency-key": randomUUID() },
          })
        ).status,
        400,
      );
    } finally {
      await f.close();
    }
  },
);

test('review frequency is personal, validates presets and does not reschedule existing cards', {skip:!isolationConfigured}, async()=>{
 const f=await isolationFixture();
 try{
  await seedCollection(f, f.a);
  const before=await apiRequest(f,'GET','/api/v1/me');assert.equal(before.json().request_retention,0.9);
  const original=(await f.admin.query("SELECT user_id,study_timezone,again_delay_minutes,fsrs_parameters FROM product.user_settings WHERE user_id=$1",[f.a.context.userId])).rows[0];
  // Используем настоящие строки карточек фикстуры: настройка не вправе их менять.
  const cardsBefore=(await f.admin.query('SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id',[f.a.context.userId])).rows;
  let version=before.json().version;
  for(const value of [0.85,0.875,0.9,0.925,0.95]){
   const body={expected_version:version,request_retention:value},key=randomUUID();
   const changed=await apiRequest(f,'PATCH','/api/v1/me',{body,headers:{'idempotency-key':key}});assert.equal(changed.status,200);assert.equal(changed.json().request_retention,value);version=changed.json().version;
   const repeated=await apiRequest(f,'PATCH','/api/v1/me',{body,headers:{'idempotency-key':key}});assert.deepEqual(repeated.json(),changed.json());
   const other=await apiRequest(f,'GET','/api/v1/me',{token:'b'});assert.equal(other.json().request_retention,0.9);
   const stored=(await f.admin.query('SELECT fsrs_parameters,again_delay_minutes,study_timezone FROM product.user_settings WHERE user_id=$1',[f.a.context.userId])).rows[0];
   assert.deepEqual(stored.fsrs_parameters,{...original.fsrs_parameters,request_retention:value});assert.equal(stored.again_delay_minutes,original.again_delay_minutes);assert.equal(stored.study_timezone,original.study_timezone);
   assert.deepEqual((await f.admin.query('SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id',[f.a.context.userId])).rows,cardsBefore);
  }
  for(const value of [null,'0.9',0.86,0.975,90])assert.equal((await apiRequest(f,'PATCH','/api/v1/me',{body:{expected_version:version,request_retention:value},headers:{'idempotency-key':randomUUID()}})).status,400);
  assert.equal((await apiRequest(f,'GET','/api/v1/me')).json().version,version);
 }finally{await f.close();}
});
