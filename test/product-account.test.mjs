import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import {
  establishProductSession,
  getActiveProductSession,
  revokeProductSession,
} from "../src/product/auth/accounts.mjs";

test(
  "confirmed account provisioning is idempotent under the restricted runtime role",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    const identity = { ...f.a.identity, email: "private-email@example.test" };
    try {
      const [first, repeated] = await Promise.all([
        establishProductSession(f.api, identity),
        establishProductSession(f.api, identity),
      ]);
      assert.equal(first.id, repeated.id);
      assert.equal(first.display_name, "Ученик");
      assert.deepEqual(first.study_languages, ["en"]);
      assert.equal(JSON.stringify(first).includes(identity.email), false);
      const {
        rows: [counts],
      } = await f.admin.query(
        `SELECT
   (SELECT count(*)::int FROM product.users WHERE auth_issuer=$1 AND auth_subject=$2) AS users,
   (SELECT count(*)::int FROM product.profiles WHERE user_id=$3) AS profiles,
   (SELECT count(*)::int FROM product.user_settings WHERE user_id=$3) AS settings,
   (SELECT count(*)::int FROM product.sessions WHERE user_id=$3) AS sessions`,
        [identity.issuer, identity.subject, first.id],
      );
      assert.deepEqual(counts, {
        users: 1,
        profiles: 1,
        settings: 1,
        sessions: 1,
      });
      const anotherDevice = { ...identity, sessionId: randomUUID() };
      await establishProductSession(f.api, anotherDevice);
      await revokeProductSession(f.api, identity);
      assert.equal(
        (await getActiveProductSession(f.api, anotherDevice)).id,
        first.id,
      );
      await assert.rejects(establishProductSession(f.api, identity), {
        code: "SESSION_UNAVAILABLE",
      });
      await assert.rejects(getActiveProductSession(f.api, identity), {
        code: "SESSION_UNAVAILABLE",
      });
    } finally {
      await f.close();
    }
  },
);

test(
  "unconfirmed, expired and malformed identities cannot create accounts",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture(),
      base = { ...f.a.identity, subject: randomUUID() };
    try {
      await assert.rejects(
        establishProductSession(f.api, {
          ...base,
          emailConfirmedAt: undefined,
        }),
        { code: "INVALID_AUTH_IDENTITY" },
      );
      await assert.rejects(
        establishProductSession(f.api, {
          ...base,
          expiresAt: new Date(Date.now() - 1).toISOString(),
        }),
        { code: "INVALID_AUTH_IDENTITY" },
      );
      await assert.rejects(
        establishProductSession(f.api, { ...base, subject: "not-a-uuid" }),
        { code: "INVALID_AUTH_IDENTITY" },
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int AS n FROM product.users WHERE auth_issuer=$1 AND auth_subject=$2",
            [base.issuer, base.subject],
          )
        ).rows[0].n,
        0,
      );
    } finally {
      await f.close();
    }
  },
);
