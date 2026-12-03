// Ограниченный снимок соседних субтитров. Ссылки на дорожки, HTML страницы,
// история просмотра и учётные данные в этот контракт не входят.
const LIMITS = {cues:8, text:600, total:4000, window:45};
const clean = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim();
function seconds(value, optional = false) {
  if (optional && value == null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 864000) throw new RangeError('Некорректное время контекста субтитров.');
  return value;
}
export function normalizeSubtitleContext(input) {
  if (input == null) return null;
  if (typeof input !== 'object' || Array.isArray(input) || input.version !== 1 || !Array.isArray(input.cues) || input.cues.length > LIMITS.cues) throw new RangeError('Некорректный контекст субтитров.');
  const time = seconds(input.time, true);
  const source = ['text-track','player-dom'].includes(input.source) ? input.source : 'player-dom';
  const language = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(input.language || '') ? input.language.toLowerCase() : '';
  let total = 0;
  const cues = [], seen = new Set();
  for (const raw of input.cues) {
    if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string') throw new RangeError('Некорректная реплика в контексте субтитров.');
    const text = clean(raw.text);
    if (!text) continue;
    if (text.length > LIMITS.text || (total += text.length) > LIMITS.total) throw new RangeError('Контекст субтитров слишком длинный.');
    const start = seconds(raw.start, true), end = seconds(raw.end, true);
    if (start != null && end != null && end < start) throw new RangeError('Некорректный интервал субтитров.');
    if (time != null && start != null && (start > time + LIMITS.window || (end ?? start) < time - LIMITS.window)) continue;
    let relation = ['previous','current','next'].includes(raw.relation) ? raw.relation : 'current';
    if (time != null && start != null && end != null) relation = start > time ? 'next' : end <= time ? 'previous' : 'current';
    const key = JSON.stringify([text,start,end,relation]);
    if (seen.has(key)) continue;
    seen.add(key);cues.push({text,start,end,relation});
  }
  return cues.length ? {version:1,time,source,language,cues} : null;
}
export function subtitleContextOf(note) {
  if (note?.subtitle_context != null) return normalizeSubtitleContext(note.subtitle_context);
  let fields = {};try {fields = JSON.parse(note?.fields_json || '{}');} catch {}
  return normalizeSubtitleContext(fields?.SubtitleContext);
}
export function subtitleContextText(context) {
  return (context?.cues || []).map(cue => cue.text).join('\n');
}
export function pickSubtitleSentence(context, matches) {
  if (!context) return '';
  // Текущий кадр приоритетен. Прошлую реальную реплику можно использовать как
  // предоставленный пример, а будущие реплики помогают только выбрать смысл.
  const current = context.cues.filter(cue => cue.relation === 'current');
  const previous = context.cues.filter(cue => cue.relation === 'previous').reverse();
  return [...current,...previous].find(cue => matches(cue.text))?.text || '';
}
