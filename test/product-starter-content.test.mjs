import test from "node:test";
import assert from "node:assert/strict";
import {
  allowedPack,
  listStarterPacks,
  packDigest,
} from "../src/product/starter/catalog.mjs";
import { buildPresentation } from "../src/product/presentation.mjs";
import { answerLeaks } from "../src/vocabulary-hint.mjs";
import { richText } from "../src/product/rich-content.mjs";
import {
  isolationFixture,
  isolationConfigured,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
const pack = allowedPack("english-everyday", "1.0.0");
test("original starter content has complete senses, IPA, references and no recall-front answer leak", () => {
  assert.equal(pack.items.length, 8);
  for (const item of pack.items) {
    const f = item.fields;
    assert.match(f.transcription, /^\/.+\/$/);
    assert.ok(
      item.review.references.every((r) =>
        r.startsWith("https://dictionary.cambridge.org/"),
      ),
    );
    assert.ok(f.sentence.toLowerCase().includes(`<b>${f.word}</b>`));
    assert.equal(answerLeaks(f.word, f.HintEN).length, 0, item.id);
    const note = {
      ...f,
      note_type: "english_context",
      version: 1,
      fields_json: JSON.stringify({ HintEN: f.HintEN }),
    };
    for (const ord of [0, 1, 2]) {
      const p = buildPresentation(
        { id: 1, version: 1, template_ord: ord },
        note,
      );
      const front = p.front.blocks.map((b) => richText(b.nodes)).join(" ");
      if (ord === 1) {
        assert.equal(richText(p.front.blocks.find(b=>b.role==='prompt').nodes), f.word);
        assert.equal(richText(p.front.blocks.find(b=>b.role==='transcription').nodes), f.transcription);
        assert.ok(!front.includes(f.meaning_en));
      } else
        assert.equal(answerLeaks(f.word, front).length, 0, `${item.id}:${ord}`);
      assert.ok(p.back.blocks.some((b) => b.role === "transcription"));
      if (ord === 0) {
        assert.match(front, /\[…\]/);
        assert.ok(p.front.blocks.some((b) => b.role === "hint"));
      }
    }
  }
  for (const id of ["depend-on", "capable-of", "look-for", "in-spite-of"])
    assert.ok(pack.items.find((i) => i.id === id).fields.extra.length > 100);
});
test(
  "published pack installs from selected digest, retries and cannot accept client-authored material",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const body = { version: pack.version, sha256: packDigest(pack) };
      const path = "/api/v1/starter-packs/english-everyday/install";
      assert.equal(
        (
          await apiRequest(f, "POST", path, {
            body: { ...body, sha256: "0".repeat(64) },
          })
        ).status,
        409,
      );
      assert.equal(
        (await apiRequest(f, "POST", path, { body: { ...body, items: [] } }))
          .status,
        400,
      );
      const first = await apiRequest(f, "POST", path, { body });
      assert.equal(first.status, 200, first.data.toString());
      assert.equal(first.json().added, 8);
      assert.equal(
        (await apiRequest(f, "POST", path, { body })).json().already_installed,
        true,
      );
      assert.equal(
        (
          await f.admin.query("SELECT * FROM product.cards WHERE user_id=$1", [
            f.a.context.userId,
          ])
        ).rowCount,
        32,
      );
      assert.equal(
        (await apiRequest(f, "GET", "/api/v1/starter-packs")).json().installed
          .length,
        1,
      );
      assert.equal(
        (
          await apiRequest(f, "GET", "/api/v1/starter-packs", { token: "b" })
        ).json().installed.length,
        0,
      );
    } finally {
      await f.close();
    }
  },
);
