export const JAPANESE_NOTE_TYPE = "japanese_kiku";
export const JAPANESE_TEMPLATE_ORD = 100;

export const JAPANESE_TEMPLATE = {
  ord: JAPANESE_TEMPLATE_ORD,
  name: "Kiku RU · Майнинг",
  front: `
<article class="kiku-shell kiku-front" lang="ja">
  <header class="kiku-topbar">
    <span class="kiku-brand"><b>菊</b><span>Kiku RU</span></span>
    {{#Frequency}}<span class="kiku-frequency" title="Частотный ранг слова в источнике Kaishi, не число твоих повторений">частотный ранг #{{Frequency}}</span>{{/Frequency}}
  </header>
  <main class="kiku-front-main">
    <div class="kiku-expression">{{Expression}}</div>
    {{#Sentence}}<div class="kiku-front-sentence">{{Sentence}}</div>{{/Sentence}}
  </main>
  <footer class="kiku-front-hint">Вспомни чтение и значение</footer>
</article>`,
  back: `
<article class="kiku-shell kiku-back {{#ShowRomaji}}romaji-on{{/ShowRomaji}}">
  <header class="kiku-topbar">
    <span class="kiku-brand"><b>菊</b><span>Kiku RU</span></span>
    {{#Frequency}}<span class="kiku-frequency" title="Частотный ранг слова в источнике Kaishi, не число твоих повторений">частотный ранг #{{Frequency}}</span>{{/Frequency}}
  </header>

  <section class="kiku-answer-hero">
    <div class="kiku-expression-column" lang="ja">
      <div class="kiku-expression kiku-expression-answer">
        {{#StudyWord}}{{StudyWord}}{{/StudyWord}}
        {{^StudyWord}}{{#ExpressionFurigana}}{{furigana:ExpressionFurigana}}{{/ExpressionFurigana}}{{^ExpressionFurigana}}{{Expression}}{{/ExpressionFurigana}}{{/StudyWord}}
      </div>
      {{^StudyWord}}{{^ExpressionFurigana}}{{#ExpressionReading}}<div class="kiku-reading">{{ExpressionReading}}</div>{{/ExpressionReading}}{{/ExpressionFurigana}}{{/StudyWord}}
      {{#ExpressionAudio}}<div class="kiku-audio"><span>Слово</span>{{ExpressionAudio}}</div>{{/ExpressionAudio}}
      {{#PitchAccent}}<details class="kiku-pitch-help"><summary>Высота тона при произношении</summary><p>Это то же слово, записанное катаканой для схемы. Линия сверху отмечает более высокий участок голоса. Это не ещё одно чтение и не русское силовое ударение.</p><div class="kiku-pitch" aria-label="Схема высоты тона">{{PitchAccent}}</div><p>Пока можно просто слушать запись и повторять; разбирать схему на каждом ответе не обязательно.</p></details>{{/PitchAccent}}
    </div>
    {{#Picture}}<div class="kiku-picture">{{Picture}}</div>{{/Picture}}
  </section>

  {{#MainDefinition}}
  <section class="kiku-panel kiku-definition">
    <h3>Значение</h3>
    <div>{{#StudyDefinition}}{{StudyDefinition}}{{/StudyDefinition}}{{^StudyDefinition}}{{MainDefinition}}{{/StudyDefinition}}</div>
    {{#MeaningRU}}<div class="kiku-definition-ru">{{MeaningRU}}</div>{{/MeaningRU}}
  </section>
  {{/MainDefinition}}

  {{#Sentence}}
  <section class="kiku-panel kiku-context">
    <h3>Контекст</h3>
    <p class="kiku-help">Над кандзи показана хирагана. Золотистая верхняя строка — ромадзи; её можно отключить переключателем над карточкой.</p>
    <div class="kiku-sentence" lang="ja">
      {{#StudySentence}}{{StudySentence}}{{/StudySentence}}
      {{^StudySentence}}{{#SentenceFurigana}}{{furigana:SentenceFurigana}}{{/SentenceFurigana}}{{^SentenceFurigana}}{{Sentence}}{{/SentenceFurigana}}{{/StudySentence}}
    </div>
    {{#StudySentenceTranslation}}<div class="kiku-translation">{{StudySentenceTranslation}}</div>{{/StudySentenceTranslation}}
    {{^StudySentenceTranslation}}{{#SentenceTranslation}}<div class="kiku-translation">{{SentenceTranslation}}</div>{{/SentenceTranslation}}{{/StudySentenceTranslation}}
    {{#SentenceAudio}}<div class="kiku-audio"><span>Фраза</span>{{SentenceAudio}}</div>{{/SentenceAudio}}
  </section>
  {{/Sentence}}

  {{#Notes}}
  <section class="kiku-panel kiku-notes"><h3>Пояснение к слову</h3><div>{{StudyNotes}}</div><details class="kiku-reference"><summary>Исходная заметка Kaishi (англ.)</summary><div>{{Notes}}</div></details></section>
  {{/Notes}}

  {{#PitchAccentNotes}}
  <details class="kiku-panel kiku-details">
    <summary>Пояснение питч-акцента</summary>
    <div>{{PitchAccentNotes}}</div>
  </details>
  {{/PitchAccentNotes}}

  {{#KanjiDetails}}
  <section class="kiku-panel">
    <h3>Как устроен кандзи</h3>
    <p class="kiku-help">Сначала запомни слово, его чтение и значение. Следующий блок — справочная помощь, а не список всего, что нужно выучить прямо сейчас.</p>
    <div class="kiku-kanji-grid">{{#StudyKanji}}{{StudyKanji}}{{/StudyKanji}}{{^StudyKanji}}{{KanjiDetails}}{{/StudyKanji}}</div>
  </section>
  {{/KanjiDetails}}

  {{#RelatedWords}}
  <section class="kiku-panel">
    <h3>Другие слова с теми же кандзи</h3>
    <p class="kiku-help">Посмотри, как знакомый знак используется в других словах. Общий кандзи выделен цветом. Оценивай знание основного слова карточки — все примеры сразу заучивать не нужно.</p>
    <div class="kiku-related-grid">{{#StudyRelated}}{{StudyRelated}}{{/StudyRelated}}{{^StudyRelated}}{{RelatedWords}}{{/StudyRelated}}</div>
  </section>
  {{/RelatedWords}}

  <footer class="kiku-attribution">
    Данные: <a href="https://github.com/donkuri/Kaishi" target="_blank" rel="noopener noreferrer">Kaishi 1.5k</a>
    · дизайн и русские данные кандзи: <a href="https://github.com/ganqqwerty/kiku" target="_blank" rel="noopener noreferrer">Kiku RU</a>
    · личная адаптация Memory Loop
  </footer>
</article>`,
  css: `
@font-face {
  font-family: "Kiku Inter";
  src: url("/media/japanese/kiku/_kiku_inter.ttf") format("truetype");
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
}
@font-face {
  font-family: "Kiku Noto Sans JP";
  src: url("/media/japanese/kiku/_kiku_noto_sans_jp.ttf") format("truetype");
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
}
@font-face {
  font-family: "Kiku Noto Serif JP";
  src: url("/media/japanese/kiku/_kiku_noto_serif_jp.ttf") format("truetype");
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
}
:root {
  color-scheme: dark;
  --kiku-bg: #171925;
  --kiku-surface: #222638;
  --kiku-surface-soft: #292e43;
  --kiku-line: rgba(214, 220, 255, 0.13);
  --kiku-ink: #f2f3f8;
  --kiku-muted: #aab0c4;
  --kiku-primary: #91a0ff;
  --kiku-primary-soft: rgba(145, 160, 255, 0.14);
  --kiku-pink: #f0a6ca;
  --kiku-mint: #8ed7c6;
  --kiku-gold: #e8c47c;
}
html, body { min-height: 100%; }
body.card {
  margin: 0;
  background: var(--kiku-bg);
  color: var(--kiku-ink);
  font-family: "Kiku Inter", "Kiku Noto Sans JP", system-ui, sans-serif;
  text-align: left;
}
.kiku-shell {
  min-height: 100vh;
  padding: 18px;
  background:
    radial-gradient(circle at 92% 4%, rgba(240, 166, 202, 0.12), transparent 28%),
    radial-gradient(circle at 6% 94%, rgba(142, 215, 198, 0.08), transparent 30%),
    var(--kiku-bg);
}
.kiku-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--kiku-muted);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.kiku-brand { display: inline-flex; align-items: center; gap: 8px; }
.kiku-brand b {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(240, 166, 202, 0.45);
  border-radius: 50%;
  color: var(--kiku-pink);
  font-family: "Kiku Noto Serif JP", serif;
  font-size: 16px;
  box-shadow: 0 0 24px rgba(240, 166, 202, 0.12);
}
.kiku-frequency {
  padding: 5px 9px;
  border: 1px solid var(--kiku-line);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.025);
}
.kiku-front { display: flex; flex-direction: column; }
.kiku-front-main {
  flex: 1;
  min-height: 320px;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 28px;
  padding: 36px 16px;
  text-align: center;
}
.kiku-expression {
  color: var(--kiku-primary);
  font-family: "Kiku Noto Serif JP", serif;
  font-size: clamp(54px, 12vw, 88px);
  font-weight: 650;
  line-height: 1.2;
  letter-spacing: 0.04em;
  text-shadow: 0 10px 38px rgba(85, 105, 230, 0.22);
}
.kiku-front-sentence {
  max-width: 760px;
  color: #daddE8;
  font-family: "Kiku Noto Sans JP", sans-serif;
  font-size: clamp(20px, 4vw, 30px);
  line-height: 1.7;
}
.kiku-front-sentence b, .kiku-sentence b { color: var(--kiku-pink); }
.kiku-front-hint {
  padding: 14px 0 2px;
  border-top: 1px solid var(--kiku-line);
  color: var(--kiku-muted);
  font-size: 12px;
  text-align: center;
}
.kiku-answer-hero {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(180px, 0.85fr);
  gap: 18px;
  margin: 18px 0;
}
.kiku-expression-column, .kiku-picture, .kiku-panel {
  border: 1px solid var(--kiku-line);
  border-radius: 18px;
  background: linear-gradient(145deg, rgba(255,255,255,0.035), rgba(255,255,255,0.012));
  box-shadow: 0 14px 40px rgba(0,0,0,0.14);
}
.kiku-expression-column {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 28px 20px;
  text-align: center;
}
.kiku-expression-answer { font-size: clamp(42px, 9vw, 70px); }
ruby { ruby-position: over; }
rt {
  color: var(--kiku-mint);
  font-family: "Kiku Noto Sans JP", sans-serif;
  font-size: 0.36em;
  font-weight: 550;
  user-select: none;
}
.kiku-reading { margin-top: 8px; color: var(--kiku-mint); font-size: 20px; }
.kiku-pitch {
  margin-top: 14px;
  padding: 8px 13px;
  border-radius: 10px;
  background: var(--kiku-primary-soft);
  color: var(--kiku-primary);
  font-family: "Kiku Noto Sans JP", sans-serif;
  font-size: 22px;
  line-height: 1.35;
}
.kiku-pitch span[style*="royalblue"] { color: #8fb8ff !important; }
.kiku-pitch span[style*="red"] { color: #ff849e !important; }
.kiku-picture {
  min-height: 230px;
  display: grid;
  place-items: center;
  overflow: hidden;
  padding: 12px;
}
.kiku-picture img {
  display: block;
  width: 100%;
  max-width: 440px;
  max-height: 330px;
  object-fit: contain;
  border-radius: 12px;
}
.kiku-panel { margin: 14px 0; padding: 18px; }
.kiku-panel h3 {
  margin: 0 0 12px;
  color: var(--kiku-muted);
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.kiku-definition { border-color: rgba(142, 215, 198, 0.26); font-size: 22px; line-height: 1.55; }
.kiku-definition-ru { margin-top: 8px; color: var(--kiku-mint); font-size: 18px; }
.kiku-context { border-color: rgba(240, 166, 202, 0.24); }
.kiku-sentence {
  color: var(--kiku-ink);
  font-family: "Kiku Noto Sans JP", sans-serif;
  font-size: clamp(22px, 4.5vw, 32px);
  line-height: 1.8;
}
.kiku-translation { margin-top: 10px; color: #c8ccda; font-size: 17px; line-height: 1.55; }
.kiku-audio {
  width: 100%;
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  color: var(--kiku-muted);
  font-size: 11px;
  text-transform: uppercase;
}
.kiku-audio audio { width: 100%; height: 38px; }
.kiku-notes { color: #daddE8; line-height: 1.6; }
.kiku-details summary { color: var(--kiku-gold); cursor: pointer; font-weight: 700; }
.kiku-details > div { margin-top: 12px; color: #daddE8; line-height: 1.6; }
.kiku-kanji-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 10px;
}
.kiku-kanji-card {
  padding: 14px;
  border: 1px solid rgba(145, 160, 255, 0.17);
  border-radius: 13px;
  background: var(--kiku-surface);
}
.kiku-kanji-heading { display: flex; align-items: center; gap: 12px; }
.kiku-kanji-heading b { color: var(--kiku-primary); font-family: "Kiku Noto Serif JP", serif; font-size: 34px; }
.kiku-kanji-heading span { color: var(--kiku-ink); font-weight: 700; }
.kiku-kanji-reading { margin-top: 8px; color: var(--kiku-mint); font-family: "Kiku Noto Sans JP", sans-serif; }
.kiku-kanji-components { margin-top: 7px; color: #c9cddd; }
.kiku-kanji-card small { display: block; margin-top: 8px; color: var(--kiku-muted); }
.kiku-related-grid { display: grid; gap: 12px; }
.kiku-related-group {
  padding: 14px;
  border-radius: 13px;
  background: var(--kiku-surface);
}
.kiku-related-group h4 { margin: 0 0 10px; color: var(--kiku-pink); font-size: 17px; }
.kiku-related-group ul { display: grid; gap: 7px; margin: 0; padding: 0; list-style: none; }
.kiku-related-group li {
  display: grid;
  grid-template-columns: minmax(76px, auto) minmax(90px, auto) 1fr;
  gap: 10px;
  align-items: baseline;
  padding-top: 7px;
  border-top: 1px solid var(--kiku-line);
}
.kiku-related-expression { color: var(--kiku-primary); font-family: "Kiku Noto Serif JP", serif; font-size: 20px; }
.kiku-related-reading { color: var(--kiku-mint); font-family: "Kiku Noto Sans JP", sans-serif; font-size: 14px; }
.kiku-related-meaning { color: #c9cddd; font-size: 13px; }
.kiku-attribution {
  margin-top: 20px;
  padding: 14px 4px 4px;
  border-top: 1px solid var(--kiku-line);
  color: #777f99;
  font-size: 10px;
  line-height: 1.5;
  text-align: center;
}
.kiku-attribution a { color: #9eaae9; }
.kiku-romaji{display:none;color:#f3c67d;font-family:"Kiku Inter",system-ui,sans-serif;font-size:.85em;font-weight:500;line-height:1.25}
.romaji-on .kiku-romaji{display:block}
.kiku-annot{display:inline-grid;grid-template-rows:auto auto;vertical-align:bottom;text-align:center;white-space:nowrap;margin:0 .08em;line-height:1.35}
.kiku-annot rb{display:block;grid-row:2;grid-column:1;line-height:1.35}
.kiku-literal{display:inline-block;vertical-align:bottom;line-height:1.35}
.kiku-annot rt{display:block;grid-row:1;grid-column:1;font-family:"Kiku Noto Sans JP",sans-serif;font-size:.34em;line-height:1.3;font-weight:400;padding-bottom:3px}
.kiku-furigana{display:block;color:var(--kiku-mint)}
.kiku-reading-stack{display:inline-flex;flex-direction:column;align-items:center;vertical-align:bottom}
.kiku-back:not(.romaji-on) .kiku-kana-annot rt{display:none}
.kiku-sentence{line-height:2.65;padding-top:15px;overflow-wrap:anywhere}
.kiku-sentence .kiku-annot rt,.kiku-related-full .kiku-annot rt,.kiku-related-context .kiku-annot rt{font-size:12px}
.kiku-sentence .kiku-romaji,.kiku-related-full .kiku-romaji,.kiku-related-context .kiku-romaji{font-size:11px}
.kiku-expression-answer{padding-top:24px}
.kiku-help{color:var(--kiku-muted);font-size:14px;line-height:1.65}
.kiku-pitch-help{width:100%;text-align:left;margin-top:16px;font-family:"Kiku Inter","Kiku Noto Sans JP",system-ui,sans-serif;font-size:14px;line-height:1.65;color:var(--kiku-muted)}
.kiku-pitch-help summary,.kiku-reference summary{cursor:pointer;color:var(--kiku-gold);font-size:14px;line-height:1.5}
.kiku-reference{margin-top:14px;border-top:1px solid var(--kiku-line);padding-top:12px;font-size:14px;line-height:1.7;color:#c7cada}
.kiku-kanji-card p{font-size:15px;line-height:1.7;margin:10px 0}
.kiku-kanji-heading{align-items:flex-start}.kiku-kanji-heading span{font-size:16px}
.kiku-components{border-top:1px solid var(--kiku-line);padding-top:12px;font-size:15px}.kiku-components>span{font-size:24px}
.kiku-reading-item{display:block}.kiku-related-word{margin:10px 0;padding:12px;border:1px solid var(--kiku-line);border-radius:10px}
.kiku-related-word summary{color:var(--kiku-primary);cursor:pointer;font-size:17px;line-height:1.6}
.kiku-related-word p{font-size:14px;line-height:1.7;margin:8px 0}
.kiku-related-full{font-family:"Kiku Noto Sans JP",sans-serif;font-size:26px;padding-top:24px;line-height:2.4}
.kiku-related-context{margin-top:12px;padding:12px;background:var(--kiku-surface-soft);border-radius:9px;font-size:13px}
.kiku-related-context>div{font-family:"Kiku Noto Sans JP",sans-serif;font-size:21px;line-height:2.7;margin-top:14px}
.kiku-related-context small{display:block;margin-top:8px;line-height:1.6;color:var(--kiku-muted)}
.kiku-annot mark{color:var(--kiku-pink);background:rgba(240,166,202,.1);border-radius:4px}
@media (max-width: 640px) {
  .kiku-shell { padding: 12px; }
  .kiku-front-main { min-height: 250px; padding: 28px 8px; }
  .kiku-answer-hero { grid-template-columns: 1fr; gap: 10px; margin: 12px 0; }
  .kiku-expression-column { padding: 22px 12px; }
  .kiku-picture { min-height: 160px; }
  .kiku-panel { margin: 10px 0; padding: 14px; border-radius: 14px; }
  .kiku-related-group li { grid-template-columns: minmax(70px, auto) 1fr; gap: 5px 10px; }
  .kiku-related-meaning { grid-column: 1 / -1; }
}
`,
};
