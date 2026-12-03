# Hiragana and katakana: sources and usage boundaries

Assembly date: 2026-09-26. This is Memory Loop's own compilation, not an imported ready-made Anki deck.

## Learning material

- The basic 46 characters, 20 dakuten variants, 5 handakuten variants and 33 yoon combinations for each script were checked against Japan Foundation MARUGOTO+:
  - https://a1.marugotoweb.jp/en/hiragana.php
  - https://a1.marugotoweb.jp/en/katakana.php
- Extended katakana includes all additional combinations in tables 1/2 of the Agency for Cultural Affairs (文化庁), plus ten explicitly marked rare variants from the notes:
  - https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/gairai/honbun01.html
  - https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/gairai/honbun02.html
  - https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/gairai/honbun06.html
- Reading rules were also checked against Tofugu:
  - https://www.tofugu.com/japanese/learn-hiragana/
  - https://www.tofugu.com/japanese/learn-katakana/
- Russian wording and teaching examples were prepared for Memory Loop. They are adaptations, not official Russian texts from the Japan Foundation. Romaji supports beginners; it is not an exact rendering of Japanese sounds in Russian letters.
- The 132 Hiragana and 167 Katakana cards cover the modern set and special rules. Historical ゐ/ゑ/ヰ/ヱ, hentaigana and Ainu extensions are excluded. Rare ぢゃ/ぢゅ/ぢょ and their katakana equivalents are labelled as rare, rather than distinct new modern sounds.

## Audio and fonts

- Main set: MARUGOTO+ recordings. Copyright The Japan Foundation, Japanese-Language Institute, Kansai. Source/Courtesy of The Japan Foundation, Japanese-Language Institute, Kansai. The policy permits private use and does not provide a general public-redistribution license: https://marugotoweb.jp/en/site_policy.php.
- Some extensions use recordings from Tofugu's Learn Katakana article. No open redistribution license has been established. They are used only in the private protected app; do not publish the media or deck as an open package without a separate rights review.
- An existing Kaishi 1.5k recording is reused when the learning word and reading match exactly. Original files remain unchanged; provenance is recorded separately.
- When no ready-made recording exists, the existing OpenAI text-to-speech feature generates Japanese speech with `gpt-4o-mini-tts`. The card labels it as AI-generated Japanese speech, and `audio_meta` records `synthetic=true`. It is not presented as a recording of a real native speaker; rare sound combinations may need listening review.
- Small characters, long vowels and particles use an example word or sentence, with an explicit label describing what is spoken. Small っ/ッ is not pronounced as a full tsu.
- The Japanese font is reused from the installed Kiku RU package; distribution details are recorded in `resources/KIKU_LICENSE.md`.

## Technical boundary

Learning material: `src/kana-data.mjs`. Template: `src/kana-template.mjs`, `ord=101`, `note_type=japanese_kana`. Preparation, audit and import: `scripts/import-kana.mjs`. Each note creates one card. English templates 0–2 and Japanese Kiku 100 are not replaced. Source links and metadata are stored in the prepared payload and `notes.audio_meta`, without bulky attribution captions on the study card.
