import test from "node:test";
import assert from "node:assert/strict";
import { isPresentation } from "../src/cards/validate";
const p = {
  format_version: 1,
  card_id: "1",
  card_version: 1,
  note_version: 1,
  note_type: "english_context",
  template_key: "english_cloze",
  front: {
    blocks: [{ role: "prompt", nodes: [{ type: "text", text: "Question" }] }],
  },
  back: { blocks: [] },
};
test("presentation accepts only controlled structures and rejects executable nodes", () => {
  assert.equal(isPresentation(p), true);
  assert.equal(
    isPresentation({
      ...p,
      front: {
        blocks: [
          {
            role: "prompt",
            nodes: [{ type: "element", tag: "script", children: [] }],
          },
        ],
      },
    }),
    false,
  );
  assert.equal(isPresentation({ ...p, format_version: 2 }), false);
});

test("links allow deliberate HTTPS navigation without credentials", async () => {
  const { safeLink } = await import("../src/cards/links");
  assert.equal(
    safeLink("https://example.test/help"),
    "https://example.test/help",
  );
  for (const url of [
    "javascript:alert(1)",
    "data:text/html,x",
    "http://example.test",
    "https://u:p@example.test",
  ])
    assert.equal(safeLink(url), null);
  assert.equal(
    isPresentation({
      ...p,
      front: {
        blocks: [
          {
            role: "prompt",
            nodes: [
              {
                type: "element",
                tag: "a",
                href: "javascript:alert(1)",
                children: [],
              },
            ],
          },
        ],
      },
    }),
    false,
  );
});
