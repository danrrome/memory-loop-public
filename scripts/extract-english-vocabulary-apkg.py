#!/usr/bin/env python3
"""Extract the user-selected 4000 EEW notes and only their referenced media."""

from __future__ import annotations

import hashlib
import html
import json
import re
import sqlite3
import sys
import tempfile
import zipfile
from pathlib import Path


NOTE_TYPE = "4K-EEW-M4RAM-R"
MEDIA_PREFIX = "english/vocabulary"
EXPECTED_FIELDS = [
    "ID", "Word", "Definition", "Class", "Register", "CEFR Level", "IPA",
    "Image", "Example", "Cambridge Examples", "Audio", "Definition Audio",
    "Example Audio", "Explanation", "Morphology", "Etymology", "Connected Words",
    "Hint",
]


def plain_text(value: str) -> str:
    text = re.sub(r"<br\s*/?>", " ", str(value or ""), flags=re.IGNORECASE)
    text = re.sub(r"<[^>]*>", "", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def selected_words(path: Path) -> list[str]:
    values = []
    seen = set()
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        value = line.strip()
        key = value.casefold()
        if value and key not in seen:
            seen.add(key)
            values.append(value)
    if not values:
        raise RuntimeError("После очистки TXT не осталось слов.")
    return values


def rewrite_media(value: str, available: set[str], referenced: set[str]) -> str:
    def sound(match):
        filename = match.group(1).strip()
        validate_media(filename, available)
        referenced.add(filename)
        return f"[sound:{MEDIA_PREFIX}/{filename}]"

    def image(match):
        filename = match.group(2).strip()
        if re.match(r"^(?:https?:|data:|blob:|/)", filename, flags=re.IGNORECASE):
            return match.group(0)
        validate_media(filename, available)
        referenced.add(filename)
        return f'{match.group(1)}{MEDIA_PREFIX}/{filename}{match.group(3)}'

    rewritten = re.sub(r"\[sound:([^\]]+)]", sound, str(value or ""), flags=re.IGNORECASE)
    return re.sub(r'(<img\b[^>]*\bsrc=["\'])([^"\']+)(["\'])', image, rewritten, flags=re.IGNORECASE)


def validate_media(filename: str, available: set[str]) -> None:
    if not filename or Path(filename).name != filename or filename not in available:
        raise RuntimeError(f"Небезопасная или отсутствующая media-ссылка: {filename!r}")


def main() -> None:
    if len(sys.argv) != 5:
        raise SystemExit(
            "Usage: extract-english-vocabulary-apkg.py <deck.apkg> <selected.txt> <payload.json> <media-dir>"
        )
    package_path = Path(sys.argv[1]).resolve()
    selected_path = Path(sys.argv[2]).resolve()
    payload_path = Path(sys.argv[3]).resolve()
    media_root = Path(sys.argv[4]).resolve()
    words = selected_words(selected_path)

    with zipfile.ZipFile(package_path) as package, tempfile.TemporaryDirectory() as temporary:
        collection_name = "collection.anki2"
        if collection_name not in package.namelist():
            raise RuntimeError("Пакет не содержит collection.anki2.")
        collection_path = Path(temporary) / collection_name
        collection_path.write_bytes(package.read(collection_name))
        media_map = json.loads(package.read("media"))
        by_filename = {str(filename): str(index) for index, filename in media_map.items()}

        with sqlite3.connect(collection_path) as database:
            models = json.loads(database.execute("SELECT models FROM col").fetchone()[0])
            model = next((item for item in models.values() if item["name"] == NOTE_TYPE), None)
            if model is None:
                raise RuntimeError(f"В пакете нет типа заметки {NOTE_TYPE}.")
            field_names = [field["name"] for field in model["flds"]]
            if field_names != EXPECTED_FIELDS:
                raise RuntimeError(f"Неожиданные поля: {field_names}")
            source_rows = database.execute(
                "SELECT guid, flds FROM notes WHERE mid = ? ORDER BY id",
                (model["id"],),
            ).fetchall()

        by_word = {}
        duplicate_source_words = []
        for guid, packed_fields in source_rows:
            fields = dict(zip(field_names, packed_fields.split("\x1f")))
            key = plain_text(fields["Word"]).casefold()
            if key in by_word:
                duplicate_source_words.append(plain_text(fields["Word"]))
                continue
            by_word[key] = {"guid": guid, "fields": fields}

        missing = [word for word in words if word.casefold() not in by_word]
        if missing:
            raise RuntimeError(f"В исходной колоде не найдены слова: {missing[:20]}")

        referenced = set()
        notes = []
        for order, selected_word in enumerate(words):
            source = by_word[selected_word.casefold()]
            fields = {
                name: rewrite_media(value, set(by_filename), referenced)
                for name, value in source["fields"].items()
            }
            notes.append({
                "sourceGuid": source["guid"],
                "sourceOrder": order,
                "fields": fields,
            })

        target_root = media_root / MEDIA_PREFIX
        target_root.mkdir(parents=True, exist_ok=True)
        media_bytes = 0
        for filename in sorted(referenced):
            content = package.read(by_filename[filename])
            (target_root / filename).write_bytes(content)
            media_bytes += len(content)

    payload = {
        "format": 1,
        "noteType": "english_context",
        "deckPath": "English::Vocabulary",
        "source": {
            "name": "4000 Essential English Words — front and back",
            "ankiWebId": "413429709",
            "packageSha256": hashlib.sha256(package_path.read_bytes()).hexdigest(),
            "selectedSha256": hashlib.sha256(selected_path.read_bytes()).hexdigest(),
            "selectedWords": len(words),
            "sourceNotes": len(source_rows),
            "duplicateSourceWordsSkipped": sorted(set(duplicate_source_words), key=str.casefold),
            "mediaFiles": len(referenced),
            "mediaBytes": media_bytes,
        },
        "notes": notes,
    }
    payload_path.parent.mkdir(parents=True, exist_ok=True)
    payload_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(payload["source"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
