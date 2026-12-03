import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { clientFixture } from "./helpers/product-client-fixture.mjs";
import {
  createProductBridge,
  renderProductSide,
} from "../public/product/bridge.js";
test(
  "existing web operations use owner API, retain stale versions and retry a lost review once",
  { skip: !isolationConfigured },
  async () => {
    const h = await clientFixture();
    try {
      const a = await seedCollection(h.f, h.f.a, "appeal"),
        b = await seedCollection(h.f, h.f.b, "private-other"),
        session = await h.login();
      let loseReview = true;
      const request = async (path, options = {}) => {
        const r = await h.request(path.slice("/api/v1".length), {
          ...options,
          cookie: session.cookie,
          csrf: session.csrf,
          headers: options.key ? { "Idempotency-Key": options.key } : {},
        });
        const value = r.status === 204 ? null : await r.json();
        if (!r.ok)
          throw Object.assign(Error(value.error?.message), {
            code: value.error?.code,
            uncertain: r.status >= 500,
          });
        if (path === "/api/v1/reviews" && loseReview) {
          loseReview = false;
          throw Object.assign(Error("Synthetic lost response"), {
            uncertain: true,
          });
        }
        return value;
      };
      const bridge = createProductBridge({ request });
      const decks = (await bridge.request("/api/decks")).decks;
      assert.equal(decks.length, 1);
      assert.equal(decks[0].id, a.deck.id);
      await bridge.request("/api/decks", {
        method: "POST",
        body: JSON.stringify({ name: "Child", parentId: a.deck.id }),
      });
      await bridge.request("/api/decks");
      const list = await bridge.request("/api/cards?deckId=" + a.deck.id);
      assert.equal(list.cards.length, 3);
      const detail = await bridge.request("/api/cards/" + list.cards[0].id);
      assert.equal(detail.card.fields.Word, "appeal");
      assert.equal(detail.card.frontDocument.includes("private-other"), false);
      const before = (
        await h.f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [a.note.user_id],
        )
      ).rows;
      await bridge.request("/api/notes/" + a.note.id, {
        method: "PUT",
        body: JSON.stringify({
          deckId: a.deck.id,
          fields: { word: "appeal", meaning_ru: "ручная правка" },
        }),
      });
      assert.deepEqual(
        (
          await h.f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
            [a.note.user_id],
          )
        ).rows,
        before,
      );
      await assert.rejects(
        bridge.request("/api/notes/" + a.note.id, {
          method: "PUT",
          body: JSON.stringify({
            deckId: a.deck.id,
            fields: { word: "stale" },
          }),
        }),
        { code: "STALE_VERSION" },
      );
      await bridge.request("/api/cards/" + list.cards[0].id);
      const next = await bridge.request("/api/study/next?deckId=" + a.deck.id);
      assert.ok(next.card);
      assert.equal(next.card.frontDocument.includes("private-other"), false);
      const path = "/api/cards/" + next.card.id + "/review";
      await assert.rejects(
        bridge.request(path, {
          method: "POST",
          body: JSON.stringify({ rating: 3 }),
        }),
      );
      await bridge.request(path, {
        method: "POST",
        body: JSON.stringify({ rating: 4 }),
      });
      assert.equal(
        (
          await h.f.admin.query(
            "SELECT count(*)::int AS n FROM product.review_log WHERE user_id=$1",
            [a.note.user_id],
          )
        ).rows[0].n,
        1,
      );
      const stats = (await bridge.request("/api/stats?period=7")).statistics;
      assert.equal(stats.today.answers, 1);
      assert.equal(stats.collection.notes, 1);
      await assert.rejects(bridge.request("/api/cards/" + b.cards[0].id), {
        code: "NOT_FOUND",
      });
      const manual = await bridge.request("/api/notes", {
        method: "POST",
        body: JSON.stringify({
          deckId: a.deck.id,
          fields: { word: "manual", meaning_en: "A <tag>" },
        }),
      });
      assert.equal(manual.note.fields.meaning_en, "A &lt;tag&gt;");
    } finally {
      await h.close();
    }
  },
);
test("product card HTML renders only bounded trusted nodes and no imported scripts or unsafe links", () => {
  const html = renderProductSide(
    {
      blocks: [
        {
          role: "prompt",
          nodes: [
            { type: "text", text: "<script>attack()</script>" },
            {
              type: "element",
              tag: "script",
              children: [{ type: "text", text: "bad()" }],
            },
            {
              type: "element",
              tag: "a",
              href: "javascript:bad()",
              children: [{ type: "text", text: "link" }],
            },
            { type: "image", asset_id: "one", ai_generated: true },
          ],
        },
      ],
    },
    new Map([["one", "blob:synthetic"]]),
  );
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("javascript:"), false);
  assert.doesNotMatch(html, /Создано ИИ/);
  assert.match(html, /<img alt="Иллюстрация" src="blob:synthetic">/);
  assert.match(html, /&lt;script&gt;/);
});
