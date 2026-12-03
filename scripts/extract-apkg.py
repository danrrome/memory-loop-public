#!/usr/bin/env python3
"""Extract the user's Anki note type, notes, and media into a JSON import payload."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path


TRANSCRIPTION_BLOCK = (
    "\n{{#Transcription}}"
    '<div class="transcription">{{Transcription}}</div>'
    "{{/Transcription}}"
)

TRANSCRIPTION_CSS = """

/* Phonetic transcription added for English Movies SRS. */
.transcription {
    color: #a6e3a1;
    font-family: "Segoe UI", "Noto Sans", Arial, sans-serif;
    font-size: 17px;
    font-weight: 500;
    letter-spacing: 0.02em;
    margin: -4px 0 12px;
}
"""


def read_varint(data: bytes, offset: int) -> tuple[int, int]:
    value = 0
    shift = 0
    while True:
        if offset >= len(data):
            raise ValueError("Unexpected end of protobuf varint")
        byte = data[offset]
        offset += 1
        value |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return value, offset
        shift += 7
        if shift > 70:
            raise ValueError("Invalid protobuf varint")


def protobuf_fields(data: bytes):
    offset = 0
    while offset < len(data):
        tag, offset = read_varint(data, offset)
        number, wire_type = tag >> 3, tag & 7
        if wire_type == 0:
            value, offset = read_varint(data, offset)
        elif wire_type == 1:
            value = data[offset : offset + 8]
            offset += 8
        elif wire_type == 2:
            length, offset = read_varint(data, offset)
            value = data[offset : offset + length]
            offset += length
        elif wire_type == 5:
            value = data[offset : offset + 4]
            offset += 4
        else:
            raise ValueError(f"Unsupported protobuf wire type: {wire_type}")
        yield number, wire_type, value


def protobuf_text(data: bytes, number: int) -> str:
    for field_number, wire_type, value in protobuf_fields(data):
        if field_number == number and wire_type == 2:
            return value.decode("utf-8")
    return ""


def zstd_decompress(data: bytes) -> bytes:
    try:
        return subprocess.run(
            ["zstd", "-d", "-c"],
            input=data,
            check=True,
            capture_output=True,
        ).stdout
    except FileNotFoundError as error:
        raise RuntimeError("Для импорта современного .apkg требуется команда zstd.") from error


def open_collection(package: zipfile.ZipFile, temporary_directory: Path) -> Path:
    destination = temporary_directory / "collection.sqlite"
    names = set(package.namelist())
    if "collection.anki21b" in names:
        destination.write_bytes(zstd_decompress(package.read("collection.anki21b")))
    elif "collection.anki21" in names:
        destination.write_bytes(package.read("collection.anki21"))
    elif "collection.anki2" in names:
        destination.write_bytes(package.read("collection.anki2"))
    else:
        raise RuntimeError("В пакете не найдена коллекция Anki.")
    return destination


def parse_media_manifest(data: bytes):
    entries = []
    for number, wire_type, value in protobuf_fields(data):
        if number != 1 or wire_type != 2:
            continue
        entry = {"name": "", "size": 0, "sha1": b"", "legacy_index": None}
        for entry_number, entry_wire_type, entry_value in protobuf_fields(value):
            if entry_number == 1 and entry_wire_type == 2:
                entry["name"] = entry_value.decode("utf-8")
            elif entry_number == 2 and entry_wire_type == 0:
                entry["size"] = entry_value
            elif entry_number == 3 and entry_wire_type == 2:
                entry["sha1"] = entry_value
            elif entry_number == 255 and entry_wire_type == 0:
                entry["legacy_index"] = entry_value
        entries.append(entry)
    return entries


def extract_media(package: zipfile.ZipFile, destination: Path) -> int:
    destination.mkdir(parents=True, exist_ok=True)
    raw_manifest = package.read("media")
    modern = raw_manifest.startswith(b"\x28\xb5\x2f\xfd")
    if modern:
        entries = parse_media_manifest(zstd_decompress(raw_manifest))
    else:
        mapping = json.loads(raw_manifest.decode("utf-8"))
        entries = [
            {"name": mapping[str(index)], "size": 0, "sha1": b"", "legacy_index": index}
            for index in sorted(map(int, mapping))
        ]

    extracted = 0
    for position, entry in enumerate(entries):
        filename = entry["name"]
        if not filename or Path(filename).name != filename:
            raise RuntimeError(f"Небезопасное имя медиафайла в пакете: {filename!r}")
        archive_name = str(entry["legacy_index"] if entry["legacy_index"] is not None else position)
        content = package.read(archive_name)
        if modern:
            content = zstd_decompress(content)
        if entry["size"] and len(content) != entry["size"]:
            raise RuntimeError(f"Неверный размер медиафайла {filename}")
        if entry["sha1"] and hashlib.sha1(content).digest() != entry["sha1"]:
            raise RuntimeError(f"Неверная контрольная сумма медиафайла {filename}")
        (destination / filename).write_bytes(content)
        extracted += 1
    return extracted


def add_transcription(template: str) -> str:
    marker = "{{Word}}</div>"
    if "{{Transcription}}" in template or marker not in template:
        return template
    return template.replace(marker, marker + TRANSCRIPTION_BLOCK)


def build_payload(database: sqlite3.Connection, media_count: int):
    database.row_factory = sqlite3.Row
    notetypes = database.execute("SELECT id, name, config FROM notetypes").fetchall()
    target = next((row for row in notetypes if row["name"] == "Context Card"), None)
    if target is None:
        raise RuntimeError("Тип заметки 'Context Card' не найден.")

    note_type_id = target["id"]
    field_names = [
        row["name"]
        for row in database.execute(
            "SELECT name FROM fields WHERE ntid = ? ORDER BY ord", (note_type_id,)
        )
    ]
    expected_fields = [
        "Word",
        "MeaningEN",
        "MeaningRU",
        "Sentence",
        "Audio",
        "Image",
        "Source",
        "Extra",
        "Synonyms",
    ]
    if field_names != expected_fields:
        raise RuntimeError(f"Неожиданный набор полей Context Card: {field_names}")

    template_rows = database.execute(
        "SELECT ord, name, config FROM templates WHERE ntid = ? ORDER BY ord",
        (note_type_id,),
    ).fetchall()
    if len(template_rows) != 3:
        raise RuntimeError(f"Ожидалось 3 шаблона, найдено {len(template_rows)}")

    css = protobuf_text(target["config"], 3)
    if not css:
        raise RuntimeError("Не удалось извлечь CSS типа заметки.")
    if ".transcription" not in css:
        css += TRANSCRIPTION_CSS

    templates = []
    for row in template_rows:
        front = add_transcription(protobuf_text(row["config"], 1))
        back = add_transcription(protobuf_text(row["config"], 2))
        templates.append(
            {"ord": row["ord"], "name": row["name"], "front": front, "back": back}
        )

    deck_row = database.execute(
        """
        SELECT d.name
        FROM decks d
        JOIN cards c ON c.did = d.id
        JOIN notes n ON n.id = c.nid
        WHERE n.mid = ?
        GROUP BY d.id
        ORDER BY COUNT(*) DESC
        LIMIT 1
        """,
        (note_type_id,),
    ).fetchone()
    if deck_row is None:
        raise RuntimeError("Для Context Card не найдена колода.")
    deck_name = deck_row["name"].replace("\x1f", "::")

    notes = []
    for row in database.execute(
        "SELECT guid, flds FROM notes WHERE mid = ? ORDER BY id", (note_type_id,)
    ):
        values = row["flds"].split("\x1f")
        source = dict(zip(field_names, values))
        notes.append(
            {
                "sourceGuid": row["guid"],
                "fields": {
                    "word": source["Word"],
                    "transcription": "",
                    "meaning_en": source["MeaningEN"],
                    "meaning_ru": source["MeaningRU"],
                    "sentence": source["Sentence"],
                    "audio": source["Audio"],
                    "image": source["Image"],
                    "source": source["Source"],
                    "extra": source["Extra"],
                    "synonyms": source["Synonyms"],
                },
            }
        )

    review_count = database.execute("SELECT COUNT(*) FROM revlog").fetchone()[0]
    return {
        "deckName": deck_name,
        "templateSet": {
            "name": target["name"],
            "fields": expected_fields + ["Transcription"],
            "css": css,
            "templates": templates,
        },
        "notes": notes,
        "source": {
            "noteCount": len(notes),
            "cardCount": len(notes) * 3,
            "reviewCount": review_count,
            "mediaCount": media_count,
        },
    }


def main():
    if len(sys.argv) != 4:
        raise SystemExit("Usage: extract-apkg.py <deck.apkg> <output.json> <media-dir>")
    archive_path = Path(sys.argv[1]).resolve()
    output_path = Path(sys.argv[2]).resolve()
    media_directory = Path(sys.argv[3]).resolve()
    if not archive_path.is_file():
        raise SystemExit(f"Файл не найден: {archive_path}")

    with zipfile.ZipFile(archive_path) as package, tempfile.TemporaryDirectory() as tmp:
        collection_path = open_collection(package, Path(tmp))
        media_count = extract_media(package, media_directory)
        with sqlite3.connect(collection_path) as database:
            payload = build_payload(database, media_count)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(payload["source"], ensure_ascii=False))


if __name__ == "__main__":
    main()
