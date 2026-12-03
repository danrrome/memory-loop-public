import { buildTypingCard, plainTypingText, normalizeTypedAnswer } from '../typing-card-core.mjs';
import { richContent } from './rich-content.mjs';
import { block, textNode, redactAnswer } from './english-presentation.mjs';
import { imageNodes } from './presentation-media.mjs';

export { normalizeTypedAnswer };
export function productTyping(note) {
  try { return buildTypingCard(note); }
  catch {
    // Manual notes without a contextual example can still be studied by meaning.
    // Never invent a quotation or alter the source note during presentation.
    const answer = plainTypingText(note.word);
    if (!normalizeTypedAnswer(answer) || normalizeTypedAnswer(answer).length > 200) throw Error('INVALID_TYPING_NOTE');
    return {answer, promptHtml:'[…] ', hintHtml:'', source:'word'};
  }
}
export function typingFront(note, assets) {
  const typing = productTyping(note), blocks = [];
  const image = imageNodes(note.image, assets);
  if (image.length) blocks.push(block('image',image));
  blocks.push(block('prompt',richContent(typing.promptHtml)));
  if (typing.hintHtml) blocks.push(block('hint',richContent(typing.hintHtml)));
  else if (typing.source === 'word') {
    const hint = redactAnswer(note.word,plainTypingText(note.meaning_en || note.meaning_ru));
    if (hint) blocks.push(block('hint',[textNode(hint)]));
  }
  return {front:{blocks},typing:{answer:typing.answer}};
}
