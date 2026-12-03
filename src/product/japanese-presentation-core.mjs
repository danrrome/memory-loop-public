import { japaneseStudyTextFields } from "../japanese-study-text.mjs";
import { richContent, richText } from "./rich-content.mjs";
import { mediaResolver, imageNodes, audioNodes } from "./presentation-media.mjs";
import { block, textNode, redactAnswer } from "./english-presentation.mjs";

export function furiganaContent(value, assets = []) {
  const nodes = richContent(value, { resolveMedia: mediaResolver(assets) });
  function visit(list) {
    return list.flatMap((n) => {
      if (n.type !== "text")
        return [
          n.type === "element" ? { ...n, children: visit(n.children) } : n,
        ];
      const result = [],
        pattern =
          /([\u3400-\u4DBF\u4E00-\u9FFF々〇〆ヵヶ0-9０-９]+)\[([^\]\r\n]+)\]/g;
      let previous = 0;
      for (const match of n.text.matchAll(pattern)) {
        if (match.index > previous)
          result.push(textNode(n.text.slice(previous, match.index)));
        result.push({
          type: "element",
          tag: "ruby",
          children: [
            textNode(match[1]),
            { type: "element", tag: "rt", children: [textNode(match[2])] },
          ],
        });
        previous = match.index + match[0].length;
      }
      if (previous < n.text.length)
        result.push(textNode(n.text.slice(previous)));
      return result;
    });
  }
  return visit(nodes);
}
function withoutReading(value) {
  function strip(nodes) {
    return nodes.flatMap((n) =>
      n.type === "text"
        ? [n]
        : n.type === "element" && n.tag !== "rt" && n.tag !== "rp"
          ? strip(n.children)
          : [],
    );
  }
  return richText(strip(furiganaContent(value))).trim();
}
export function japaneseSides(type, note, assets = [], annotatedStudy = note.personal_study || {}) {
  let f = {};
  try {
    f = JSON.parse(note.fields_json || "{}");
  } catch {}
  const field = (name) => (typeof f[name] === "string" ? f[name] : "");
  const front = { blocks: [] },
    back = { blocks: [] };
  const put = (side, role, value) => {
    const nodes = furiganaContent(value, assets);
    if (
      richText(nodes).trim() ||
      nodes.some((n) => n.type === "image" || n.type === "audio")
    )
      side.blocks.push(block(role, nodes));
  };
  if (type === "japanese_mining") {
    const text = japaneseStudyTextFields(f);
    const annotated = annotatedStudy;
    put(front, "frequency", field("Frequency"));
    put(front, "prompt", withoutReading(field("Expression") || note.word));
    put(front, "context", withoutReading(field("Sentence") || note.sentence));
    put(
      back,
      "word",
      annotated.StudyWord || field("ExpressionFurigana") || field("Expression") || note.word,
    );
    put(back, "reading", field("ExpressionReading") || note.transcription);
    put(back, "meaning", text.StudyDefinition);
    put(back, "context", annotated.StudySentence || field("SentenceFurigana") || field("Sentence"));
    put(back, "translation", text.StudySentenceTranslation);
    put(back, "notes", text.StudyNotes);
    if (field("Notes")) back.blocks.push(block("notes", [{type:"element",tag:"details",children:[{type:"element",tag:"summary",children:[textNode("Исходная заметка Kaishi")]},...furiganaContent(field("Notes"), assets)]}]));
    for (const [role, name] of [
      ["pitch", "PitchAccent"],
      ["notes", "PitchAccentNotes"],
      ["kanji", "KanjiDetails"],
      ["related", "RelatedWords"],
      ["frequency", "Frequency"],
    ])
      put(back, role, field(name));
    const image = imageNodes(field("Picture"), assets);
    if (image.length) back.blocks.push(block("image", image));
    for (const [name, label] of [
      ["ExpressionAudio", "word"],
      ["SentenceAudio", "sentence"],
    ]) {
      const audio = audioNodes(field(name), assets, label);
      if (audio.length) back.blocks.push(block("pronunciation", audio));
    }
  } else {
    put(front, "category", field("ScriptTitle"));
    put(front, "category", field("Category"));
    put(back, "category", field("ScriptTitle"));
    put(back, "category", field("Category"));
    put(front, "prompt", withoutReading(note.word || field("Word")));
    const question = redactAnswer(
      note.transcription,
      withoutReading(field("Question")),
    );
    if (question) front.blocks.push(block("hint", [textNode(question)]));
    put(back, "word", note.word || field("Word"));
    put(back, "reading", note.transcription || field("Transcription"));
    put(back, "meaning", note.meaning_ru || field("MeaningRU"));
    put(back, "context", note.sentence || field("Sentence"));
    put(back, "notes", note.extra || field("Extra"));
    const audio = audioNodes(note.audio || field("Audio"), assets);
    if (audio.length) back.blocks.push(block("pronunciation", [
      ...(field('AudioLabel') ? richContent(field('AudioLabel')) : []), ...audio,
      ...(field('VoiceLabel') ? richContent(field('VoiceLabel')) : []),
    ]));
  }
  if (type === 'japanese_mining') {
    const ranks = {frequency:0,word:1,reading:2,pitch:4,image:5,meaning:6,context:7,translation:8,notes:10,kanji:11,related:12};
    const rank = b => b.role === 'pronunciation' ? (b.nodes.some(n=>n.type==='audio' && n.label==='sentence') ? 9 : 3) : (ranks[b.role] ?? 13);
    back.blocks.sort((a,b)=>rank(a)-rank(b));
  }
  return { front, back };
}
