#!/usr/bin/env python3
"""Build a validated Memory Loop payload from official Kaishi and Kiku RU packages."""

from __future__ import annotations

import gzip
import html
import importlib.util
import json
import re
import shutil
import sqlite3
import sys
import tarfile
import tempfile
import zipfile
from collections import defaultdict
from pathlib import Path


KAISHI_FIELDS = [
    "Word",
    "Word Reading",
    "Word Meaning",
    "Word Furigana",
    "Word Audio",
    "Sentence",
    "Sentence Meaning",
    "Sentence Furigana",
    "Sentence Audio",
    "Notes",
    "Pitch Accent",
    "Pitch Accent Notes",
    "Frequency",
    "Picture",
]
KAISHI_MEDIA_PREFIX = "japanese/kaishi"
KIKU_MEDIA_PREFIX = "japanese/kiku"
KIKU_FONT_FILES = ["_kiku_inter.ttf", "_kiku_noto_sans_jp.ttf", "_kiku_noto_serif_jp.ttf"]
KANJI_PATTERN = re.compile(r"[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]")


def load_apkg_helpers():
    helper_path = Path(__file__).with_name("extract-apkg.py")
    spec = importlib.util.spec_from_file_location("memory_loop_apkg_helpers", helper_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("Не удалось загрузить общие функции импорта APKG.")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


HELPERS = load_apkg_helpers()


def extract_kaishi(archive_path: Path, media_root: Path):
    media_target = media_root / KAISHI_MEDIA_PREFIX
    with zipfile.ZipFile(archive_path) as package, tempfile.TemporaryDirectory() as temporary:
        collection_path = HELPERS.open_collection(package, Path(temporary))
        media_count = HELPERS.extract_media(package, media_target)
        with sqlite3.connect(collection_path) as database:
            database.row_factory = sqlite3.Row
            note_type = database.execute("SELECT id, name FROM notetypes").fetchone()
            if note_type is None or note_type["name"] != "Kaishi 1.5k":
                raise RuntimeError("В пакете не найден официальный тип заметки Kaishi 1.5k.")
            field_names = [
                row["name"]
                for row in database.execute(
                    "SELECT name FROM fields WHERE ntid = ? ORDER BY ord",
                    (note_type["id"],),
                )
            ]
            if field_names != KAISHI_FIELDS:
                raise RuntimeError(f"Неожиданные поля Kaishi: {field_names}")
            rows = database.execute(
                """
                SELECT n.guid, n.flds, c.due
                FROM notes n
                JOIN cards c ON c.nid = n.id
                WHERE n.mid = ?
                ORDER BY c.due, c.id
                """,
                (note_type["id"],),
            ).fetchall()

    media_names = {path.name for path in media_target.iterdir() if path.is_file()}
    notes = []
    intro_skipped = 0
    for row in rows:
        source = dict(zip(field_names, row["flds"].split("\x1f")))
        if plain_text(source["Word"]).startswith("Welcome to Kaishi 1.5k!"):
            intro_skipped += 1
            continue
        notes.append({
            "sourceGuid": row["guid"],
            "sourceOrder": int(row["due"]),
            "fields": {
                "Expression": source["Word"],
                "ExpressionReading": source["Word Reading"],
                "ExpressionFurigana": source["Word Furigana"],
                "ExpressionAudio": rewrite_sounds(source["Word Audio"], media_names),
                "MainDefinition": source["Word Meaning"],
                "Sentence": source["Sentence"],
                "SentenceFurigana": source["Sentence Furigana"],
                "SentenceTranslation": source["Sentence Meaning"],
                "SentenceAudio": rewrite_sounds(source["Sentence Audio"], media_names),
                "Picture": rewrite_images(source["Picture"], media_names),
                "Notes": source["Notes"],
                "PitchAccent": source["Pitch Accent"],
                "PitchAccentNotes": source["Pitch Accent Notes"],
                "Frequency": source["Frequency"],
            },
        })
    return notes, media_count, intro_skipped


def extract_kiku_data(archive_path: Path, media_root: Path):
    with zipfile.ZipFile(archive_path) as package, tempfile.TemporaryDirectory() as temporary:
        extracted = Path(temporary) / "media"
        HELPERS.extract_media(package, extracted)
        target = media_root / KIKU_MEDIA_PREFIX
        target.mkdir(parents=True, exist_ok=True)
        for filename in KIKU_FONT_FILES:
            source = extracted / filename
            if not source.is_file():
                raise RuntimeError(f"В Kiku RU отсутствует обязательный шрифт {filename}.")
            shutil.copy2(source, target / filename)
        database_tar = extracted / "_kiku_db_main.tar"
        with tarfile.open(database_tar) as archive:
            member = archive.getmember("kiku_db_kanji_compact.json.gz")
            compressed = archive.extractfile(member)
            if compressed is None:
                raise RuntimeError("Kiku RU не содержит русскую базу кандзи.")
            with gzip.GzipFile(fileobj=compressed) as stream:
                kanji_database = json.loads(stream.read().decode("utf-8"))
    return kanji_database


def enrich_kanji_fields(notes, kanji_database):
    index = defaultdict(list)
    for note in notes:
        for character in unique_kanji(plain_text(note["fields"]["Expression"])):
            index[character].append(note)

    for note in notes:
        fields = note["fields"]
        characters = unique_kanji(plain_text(fields["Expression"]))[:4]
        fields["KanjiDetails"] = render_kanji_details(characters, kanji_database)
        fields["RelatedWords"] = render_related_words(characters, note, index, kanji_database)


def render_kanji_details(characters, database):
    cards = []
    for character in characters:
        data = database.get(character)
        if not isinstance(data, list) or len(data) < 8:
            continue
        keyword = str(data[4] or data[2] or "Значение не указано")
        readings = []
        for item in data[5] if isinstance(data[5], list) else []:
            if not isinstance(item, dict) or not item.get("reading"):
                continue
            suffix = f" {item['percentage']}" if item.get("percentage") else ""
            readings.append(f"{item['reading']}{suffix}")
            if len(readings) == 4:
                break
        components = " · ".join(map(str, data[0][:5])) if isinstance(data[0], list) else ""
        meta = " · ".join(filter(None, [str(data[6] or ""), str(data[7] or "")]))
        cards.append(
            '<article class="kiku-kanji-card">'
            f'<div class="kiku-kanji-heading"><b lang="ja">{html.escape(character)}</b>'
            f'<span>{html.escape(keyword)}</span></div>'
            + (f'<div class="kiku-kanji-reading">{html.escape(" · ".join(readings))}</div>' if readings else "")
            + (f'<div class="kiku-kanji-components">Состав: {html.escape(components)}</div>' if components else "")
            + (f'<small>{html.escape(meta)}</small>' if meta else "")
            + "</article>"
        )
    return "".join(cards)


def render_related_words(characters, current, index, database):
    groups = []
    for character in characters:
        items = []
        seen = set()
        for candidate in index.get(character, []):
            if candidate["sourceGuid"] == current["sourceGuid"]:
                continue
            fields = candidate["fields"]
            key = (plain_text(fields["Expression"]), plain_text(fields["ExpressionReading"]))
            if key in seen:
                continue
            seen.add(key)
            items.append(
                '<li><span class="kiku-related-expression" lang="ja">'
                f'{html.escape(key[0])}</span><span class="kiku-related-reading" lang="ja">'
                f'{html.escape(key[1])}</span><span class="kiku-related-meaning">'
                f'{html.escape(plain_text(fields["MainDefinition"]))}</span></li>'
            )
            if len(items) == 6:
                break
        if not items:
            continue
        data = database.get(character)
        keyword = str(data[4] or data[2] or "") if isinstance(data, list) and len(data) > 4 else ""
        title = f"{character} · {keyword}" if keyword else character
        groups.append(
            '<section class="kiku-related-group">'
            f'<h4 lang="ja">{html.escape(title)}</h4><ul>{"".join(items)}</ul></section>'
        )
    return "".join(groups)


def rewrite_sounds(value, media_names):
    def replace(match):
        filename = match.group(1).strip()
        validate_reference(filename, media_names)
        return f"[sound:{KAISHI_MEDIA_PREFIX}/{filename}]"

    return re.sub(r"\[sound:([^\]]+)]", replace, str(value or ""), flags=re.IGNORECASE)


def rewrite_images(value, media_names):
    def replace(match):
        source = match.group(2).strip()
        if re.match(r"^(?:https?:|data:|blob:|/)", source, flags=re.IGNORECASE):
            return match.group(0)
        validate_reference(source, media_names)
        return f'{match.group(1)}{KAISHI_MEDIA_PREFIX}/{source}{match.group(3)}'

    return re.sub(r'(<img\b[^>]*\bsrc=["\'])([^"\']+)(["\'])', replace, str(value or ""), flags=re.IGNORECASE)


def validate_reference(filename, media_names):
    if not filename or Path(filename).name != filename or filename not in media_names:
        raise RuntimeError(f"Kaishi ссылается на отсутствующий или небезопасный media: {filename!r}")


def unique_kanji(value):
    return list(dict.fromkeys(KANJI_PATTERN.findall(value)))


def plain_text(value):
    text = re.sub(r"<br\s*/?>", " ", str(value or ""), flags=re.IGNORECASE)
    return html.unescape(re.sub(r"<[^>]*>", "", text)).strip()


def main():
    if len(sys.argv) != 5:
        raise SystemExit(
            "Usage: extract-japanese-apkg.py <kaishi.apkg> <kiku-ru.apkg> <payload.json> <media-dir>"
        )
    kaishi_path = Path(sys.argv[1]).resolve()
    kiku_path = Path(sys.argv[2]).resolve()
    payload_path = Path(sys.argv[3]).resolve()
    media_root = Path(sys.argv[4]).resolve()
    for path in [kaishi_path, kiku_path]:
        if not path.is_file():
            raise SystemExit(f"Файл не найден: {path}")

    notes, kaishi_media_count, intro_skipped = extract_kaishi(kaishi_path, media_root)
    kanji_database = extract_kiku_data(kiku_path, media_root)
    enrich_kanji_fields(notes, kanji_database)
    payload = {
        "format": 1,
        "noteType": "japanese_kiku",
        "deckPath": "Japanese::Kaishi 1.5k",
        "notes": notes,
        "source": {
            "name": "Kaishi 1.5k",
            "version": "2.4.2",
            "noteCount": len(notes),
            "introSkipped": intro_skipped,
            "kaishiMediaCount": kaishi_media_count,
            "kikuFontCount": len(KIKU_FONT_FILES),
        },
    }
    payload_path.parent.mkdir(parents=True, exist_ok=True)
    payload_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(payload["source"], ensure_ascii=False))


if __name__ == "__main__":
    main()
