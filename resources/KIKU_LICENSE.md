# Kiku RU attribution and licenses

The Japanese Memory Loop template is a server-compatible personal adaptation
inspired by Kiku RU 2.1.0. It uses the Russian kanji data and bundled fonts from
the official Kiku RU release.

- Kiku RU: https://github.com/ganqqwerty/kiku
- Original Kiku: https://github.com/youyoumu/kiku
- Release asset: https://github.com/ganqqwerty/kiku/releases/download/v2.1.0-ru.1/Kiku_RU_v2.1.0.apkg
- SHA-256: `bc5a1c8bdc8a14335005275231acf78009bd6d4964bbfe81be9bb500f499215b`

Kiku source code is distributed under the MIT License, copyright (c) 2025
youyoumu. The full MIT notice remains available in the upstream repository.

The bundled Inter and Noto Japanese fonts are distributed under the SIL Open
Font License. Their exact OFL text is included in the Kiku RU APKG source
package. Memory Loop copies only the three TTF files needed to render private
cards and does not claim ownership of them.

Memory Loop is not an official Kiku or Kaishi release and is not endorsed by
their authors.

## Beginner reading aids (2026-09-26)

The server uses Kuromoji.js 0.1.2 (Apache-2.0; bundled IPADIC notices remain
inside the installed package) and WanaKana 5.3.1 (MIT) to annotate supplied
readings with romaji. No tokenizer dictionary is downloaded to the phone.

- https://github.com/takuyaa/kuromoji.js
- https://github.com/WaniKani/WanaKana

The original Kaishi notes, kanji readings, percentages and audio remain stored
unchanged. Russian explanatory notes are a personal Memory Loop adaptation,
not an official translation endorsed by the authors.

The reading percentages and graphical components for 私 were cross-checked
against https://jpdb.io/kanji/私. The distinction between わたし and the more
formal わたくし, and the group suffix たち, was checked against Japan Foundation:
https://www.kyozai.jpf.go.jp/kyozai/material/BTS00016/ja/render.do.

Component labels are visual memory aids, not historical etymological claims.
Reading percentages are source-specific reference data, not personal learning
progress and not a rule for choosing a reading in an arbitrary word.
