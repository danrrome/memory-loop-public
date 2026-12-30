export type PresentationType =
  | "english_cloze"
  | "english_recognition"
  | "english_reverse"
  | "english_typing"
  | "japanese_mining"
  | "kana_reading";
export type RichTag =
  | "p"
  | "div"
  | "span"
  | "strong"
  | "em"
  | "u"
  | "s"
  | "mark"
  | "br"
  | "h3"
  | "h4"
  | "ul"
  | "ol"
  | "li"
  | "blockquote"
  | "ruby"
  | "rt"
  | "details"
  | "summary"
  | "a";
export type AssetNode =
  | {
      type: "image";
      asset_id: string;
      mime_type: string;
      ai_generated?: boolean;
    }
  | {
      type: "audio";
      asset_id: string;
      mime_type: string;
      ai_generated?: boolean;
      label?: "word" | "sentence";
    };
export type RichNode =
  | AssetNode
  | { type: "text"; text: string }
  | { type: "element"; tag: RichTag; children: RichNode[]; href?: string };
export type CardBlock = {
  role:
    | "prompt"
    | "hint"
    | "word"
    | "transcription"
    | "meaning"
    | "translation"
    | "context"
    | "usage"
    | "synonyms"
    | "source"
    | "reading"
    | "notes"
    | "image"
    | "pronunciation"
    | "pitch"
    | "kanji"
    | "related"
    | "frequency"
    | "category";
  nodes: RichNode[];
};
export type CardSide = { blocks: CardBlock[] };
export type CardPresentation = {
  format_version: 1;
  card_id: string;
  card_version: number;
  note_version: number;
  note_type: "english_context" | "japanese_kiku" | "japanese_kana";
  template_key: PresentationType;
  front: CardSide;
  back: CardSide;
  typing?: { answer: string; hints?: boolean };
  automaticity?: number;
};
