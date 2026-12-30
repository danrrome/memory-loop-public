import type { RichNode } from "../cards/types";
import { normalizeTypedAnswer } from "../../../../src/typing-card-core.mjs";

// Reuse the typing gaps so a particle is coloured only where it belongs
// to the answer. Preserve every visible character and existing rich tag.
export function markExample(nodes: RichNode[], prompt: string, answer: string): RichNode[] {
  if (!answer || !prompt.includes("[…]")) return nodes;
  const flatten = (list: RichNode[]): string => list.map(n => n.type === "text" ? n.text :
    n.type !== "element" ? "" : n.tag === "br" ? " " : flatten(n.children)).join("");
  const source = flatten(nodes);
  // A prompt has normalised spaces. Map each character back to the
  // original text so non-breaking spaces and inline emphasis survive.
  const offsets: number[] = [];
  let text = "";
  for (const m of source.matchAll(/\s+|\S/g)) {
    if (!text && !m[0].trim()) continue;
    offsets.push(m.index!);
    text += m[0].trim() ? m[0] : " ";
  }
  offsets.push(source.length);
  const pieces = prompt.split("[…]");
  const target = normalizeTypedAnswer(answer);
  if (!target || !text.startsWith(pieces[0])) return nodes;
  const spans: [number, number][] = [];
  // Match in order, using the next literal as an anchor. A single answer
  // may be split by an adverb, or appear more than once in the sentence.
  let cursor = pieces[0].length, consumed = "";
  for (let i = 1; i < pieces.length; i++) {
    const literal = pieces[i];
    let end = cursor;
    while (++end <= text.length) {
      const part = normalizeTypedAnswer(text.slice(cursor, end));
      if (!target.startsWith(consumed + part)) return nodes;
      if (!part || !text.startsWith(literal, end)) continue;
      const complete = consumed + part === target;
      if (i === pieces.length - 1 && (!complete || text.slice(end + literal.length).trim())) continue;
      consumed = complete ? "" : consumed + part;
      spans.push([offsets[cursor], offsets[end]]);
      cursor = end + literal.length;
      break;
    }
    if (end > text.length) return nodes;
  }
  if (consumed || !spans.length) return nodes;

  let index = 0;
  function visit(list: RichNode[]): RichNode[] {
    return list.flatMap((node): RichNode[] => {
      if (node.type === "element") {
        if (node.tag === "br") { index++; return [node]; }
        return [{ ...node, children: visit(node.children) }];
      }
      if (node.type !== "text") return [node];
      const base = index;
      index += node.text.length;
      const result: RichNode[] = [];
      let start = base;
      for (const [left, right] of spans) {
        if (right <= base || left >= index) continue;
        if (left > start) result.push({ type: "text", text: source.slice(start, left) });
        const end = Math.min(right, index);
        result.push({ type: "element", tag: "mark",
          children: [{ type: "text", text: source.slice(Math.max(left, base), end) }] });
        start = end;
      }
      if (start < index) result.push({ type: "text", text: source.slice(start, index) });
      return result;
    });
  }
  return visit(nodes);
}
