// A Russian loanword can give away the spelling in a typing exercise.
// Keep the original translation on the answer side and in the editor.
// Match whole tokens and a second sense-specific word where needed.
// Never change a clue just because it sounds similar to English.
type Rule = [answer: string, loan: string, context: string, clue: string];
import translations from "../locales/typing-clues.ru.json";
const rules = translations as Rule[];

const byAnswer = new Map<string, Rule[]>();
for (const rule of rules) {
  const key = rule[0];
  const entries = byAnswer.get(key) ?? [];
  entries.push(rule);
  byAnswer.set(key, entries);
}

export function typingClue(answer: string, translation: string): string {
  const options = byAnswer.get(answer.trim().toLowerCase());
  if (!options) return translation;
  const words = new Set(translation.toLowerCase().replace(/(твин)[ -](сет)/g, "$1$2").match(/[а-яё]+/gu));
  const matches = options.filter(([, loan, context]) => words.has(loan) && (!context || words.has(context)));
  // A combined or unfamiliar sense needs editorial review, not a guess.
  return matches.length === 1 ? matches[0][3] : translation;
}
