// Отдельный шаблон распознавания каны. Номер 101 не пересекается с английскими
// 0–2 и японским Kiku 100, поэтому существующие карточки не меняют оформление.
export const KANA_NOTE_TYPE = "japanese_kana";
export const KANA_TEMPLATE_ORD = 101;
export const KANA_TEMPLATE = {
  ord: KANA_TEMPLATE_ORD,
  name: "Кана · чтение",
  front: `
<article class="kana-shell kana-front">
  <header><span>{{ScriptTitle}}</span><span class="kana-badge">{{Category}}</span></header>
  <main class="kana-prompt">
    <div class="kana-symbol" lang="ja">{{Word}}</div>
    <p>{{Question}}</p>
  </main>
  <footer>Сначала произнеси ответ вслух</footer>
</article>`,
  back: `
<article class="kana-shell">
  <header><span>{{ScriptTitle}}</span><span class="kana-badge">{{Category}}</span></header>
  <section class="kana-answer">
    <div class="kana-symbol" lang="ja">{{Word}}</div>
    <div class="kana-reading">{{Transcription}}</div>
  </section>
  {{#Audio}}<section class="kana-audio"><div class="kana-caption">{{AudioLabel}}</div>{{Audio}}<small>{{VoiceLabel}}</small></section>{{/Audio}}
  {{#MeaningRU}}<section class="kana-panel"><h3>Как читать</h3><div>{{MeaningRU}}</div></section>{{/MeaningRU}}
  {{#Sentence}}<section class="kana-panel kana-example"><h3>Пример</h3><div lang="ja">{{Sentence}}</div></section>{{/Sentence}}
  {{#Extra}}<section class="kana-panel kana-note"><h3>Обрати внимание</h3><div>{{Extra}}</div></section>{{/Extra}}
</article>`,
  css: `
@font-face{font-family:KanaJP;src:url("/media/japanese/kiku/_kiku_noto_sans_jp.ttf") format("truetype");font-display:swap}
:root{color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:#121026;color:#eeeaff}
body.card{font-family:system-ui,-apple-system,sans-serif;text-align:left;line-height:1.55}
.kana-shell{padding:20px;min-height:100vh;background:radial-gradient(ellipse at 100% 0%,#34204c55,transparent 65%)}
.kana-shell header{display:flex;align-items:center;justify-content:space-between;gap:10px;color:#b4a7d3;font-size:12px;flex-wrap:wrap}
.kana-badge{padding:4px 9px;border:1px solid #66508880;border-radius:99px;color:#c7bcdf}
.kana-front{display:flex;flex-direction:column}
.kana-prompt{flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:36px 0;gap:20px;min-height:240px}
.kana-symbol{font-family:KanaJP,"Noto Sans CJK JP",sans-serif;font-size:clamp(48px,20vw,112px);line-height:1.35;font-weight:500;color:#bdabff;overflow-wrap:anywhere;text-align:center}
.kana-prompt p{font-size:16px;max-width:32em;color:#bdb3d1;margin:0}
.kana-shell footer{font-size:12px;text-align:center;color:#9d91b3;border-top:1px solid #534364;padding-top:12px}
.kana-answer{padding:20px 0 12px;text-align:center}
.kana-reading{font-size:clamp(22px,6vw,32px);color:#9ed9b2;margin-top:10px;overflow-wrap:anywhere}
.kana-audio{text-align:center;margin:4px 0 18px}
.kana-audio audio{display:block;width:100%;max-width:420px;margin:8px auto;height:44px}
.kana-caption{color:#d3c7e7;font-size:13px}
.kana-audio small{font-size:11px;color:#9a8eac}
.kana-panel{padding:16px;margin-top:12px;background:#193d30;border:1px solid #3d685380;border-radius:14px;color:#c3e3ce;font-size:17px;overflow-wrap:anywhere}
.kana-panel h3{font-size:11px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:#95bea8;margin:0 0 8px}
.kana-example{background:#25213c;border-color:#60527980;color:#e0d7ef}
.kana-example [lang=ja]{font-family:KanaJP,sans-serif;font-size:24px;line-height:1.7}
.kana-example small{font-family:system-ui,sans-serif;font-size:15px;color:#b8adca;display:block}
.kana-note{background:#17162b;color:#bfb6d2;border-color:#51446980;font-size:15px}
.kana-note h3{color:#b5a6cf}
@media(max-width:380px){.kana-shell{padding:16px}.kana-panel{padding:13px}.kana-symbol{font-size:clamp(44px,20vw,92px)}}
`,
};
