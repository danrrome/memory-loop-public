import test from "node:test";
import assert from "node:assert/strict";
import type { RichNode } from "../src/cards/types";
import { localPresentation } from "../src/personal/presentation";
import { markExample } from "../src/personal/example-highlight";

const text = (nodes: RichNode[]): string => nodes.map(n => n.type === "text" ? n.text :
  n.type === "element" ? text(n.children) : "").join("");
function highlights(nodes: RichNode[]): string[] {
  return nodes.flatMap(n => n.type !== "element" ? [] : n.tag === "mark" ? [text(n.children)] : highlights(n.children));
}
test("separated targets share recognition and answer highlights without leaking into typing", () => {
  for (const sentence of ["We <b>rely</b> entirely <b>on</b> evidence.", "We rely entirely on evidence."]) {
    for (const ord of [1, 3]) {
      const view = localPresentation({id:"7",version:1,ord}, {
        id:"5", version:1, deck_id:"1", note_type:"english_context", media:[],
        fields:{word:"rely on", meaning_ru:"полагаться на", sentence}
      }, "English", [], {}, {units:[]});
      const front = view.front.blocks.find(b => b.role === "context")!.nodes;
      const back = view.back.blocks.find(b => b.role === "context")!.nodes;
      assert.deepEqual(highlights(back), ["rely","on"]);
      assert.equal(text(back), "We rely entirely on evidence.");
      assert.deepEqual(highlights(front), ord === 1 ? ["rely","on"] : []);
      assert.equal(text(front), ord === 1 ? text(back) : "We […] entirely […] evidence.");
    }
  }
});
test("plain and additional examples keep the word boundaries, case, and punctuation", () => {
  for (const [source,masked,word,marked] of [
    ["Go away, please!", "[…], please!", "go away", ["Go away"]],
    ["The board is on board.", "The […] is on […].", "board", ["board","board"]],
    ["I wonder whether he will get on with her.", "I wonder whether he will […] her.", "get on with", ["get on with"]],
    ["They had a quarrel.", "They had a […].", "row", []],
    ["The boardwalk is dry.", "The boardwalk is dry.", "board", []],
  ] as const) {
    const result = markExample([{type:"text",text:source}], masked, word);
    assert.equal(text(result),source);
    assert.deepEqual(highlights(result),marked);
  }
  const specific = {ru:"совет",en:"a committee",pos:"noun",example:"The board has seven members."};
  const view = localPresentation({id:"9",version:1,ord:3},{
    id:"1",version:1,deck_id:"1",note_type:"english_context",media:[],
    fields:{word:"board",meaning_ru:"доска",sentence:"A board lies on the floor."},
  },"English",[],{},{units:[specific],specific});
  const back = view.back.blocks.find(b => b.role === "context")!.nodes;
  assert.equal(text(back),specific.example);
  assert.deepEqual(highlights(back),["board"]);
});
