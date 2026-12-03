import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { deviceServer } from "./product-device-server.mjs";
import { seedCollection } from "./product-isolation-fixture.mjs";
export const virtualApi = "https://api.example.test/api/v1";
function crc(bytes) {
  let x = 0xffffffff;
  for (const byte of bytes) {
    x ^= byte;
    for (let b = 0; b < 8; b++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1;
  }
  return (x ^ 0xffffffff) >>> 0;
}
function png() {
  const width = 160,
    height = 90,
    header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const off = y * (width * 3 + 1) + 1 + x * 3;
      raw[off] = x < 80 ? 70 : 160;
      raw[off + 1] = y < 45 ? 190 : 90;
      raw[off + 2] = 210;
    }
  function chunk(type, data) {
    const name = Buffer.from(type),
      size = Buffer.alloc(4),
      sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc(Buffer.concat([name, data])));
    return Buffer.concat([size, name, data, sum]);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
function wav() {
  const rate = 8000,
    count = rate * 10,
    buffer = Buffer.alloc(44 + count * 2);
  buffer.write("RIFF");
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++)
    buffer.writeInt16LE(
      Math.round(Math.sin((i * 2 * Math.PI * 440) / rate) * 1800),
      44 + i * 2,
    );
  return buffer;
}
export async function cardFixture({ noteSuggestions, privacy } = {}) {
  const root = await mkdtemp(join(tmpdir(), "memory-loop-card-assets-"));
  let server;
  try {
    server = await deviceServer({
      mediaRoot: root,
      publicApiUrl: virtualApi,
      noteSuggestions,
      privacy,
    });
    const { f } = server,
      image = png(),
      audio = wav(),
      collections = {};
    for (const [name, who] of [
      ["a", f.a],
      ["b", f.b],
    ]) {
      await f.admin.query(
        "UPDATE product.profiles SET onboarding_completed=true WHERE user_id=$1",
        [who.profile.id],
      );
      await f.admin.query(
        "UPDATE product.user_settings SET interface_language='en',external_ai_allowed=true,ai_consent_version='2026-10-19',ai_consent_at=now() WHERE user_id=$1",
        [who.profile.id],
      );
      const c = await seedCollection(
        f,
        who,
        name === "a" ? "frustrate" : "other-word",
      );
      collections[name] = c;
      await f.admin.query(
        "UPDATE product.decks SET name='English',path='English' WHERE id=$1",
        [c.deck.id],
      );
      await f.admin.query(
        "UPDATE product.notes SET sentence='It <b>frustrates</b> me.',meaning_en='To prevent somebody from succeeding.',meaning_ru='расстраивать',transcription='/frʌˈstreɪt/',extra=$2,image=$3,audio='[sound:word.wav]',source='Synthetic series' WHERE id=$1",
        [
          c.note.id,
          "<h4>Patterns</h4><p>frustrate somebody — употребление.</p>" +
            "<p>A long explanation with examples and constructions.</p>".repeat(
              70,
            ),
          '<img src="context.png" onerror="window.pwned=1"><img src="https://tracker.test/pixel">',
        ],
      );
      c.assets = [];
      const privateDir = join(root, "private", who.profile.id);
      await mkdir(privateDir, { recursive: true });
      for (const [file, bytes, mime, role] of [
        ["context.png", image, "image/png", "image"],
        ["word.wav", audio, "audio/wav", "audio"],
      ]) {
        const id = randomUUID();
        await writeFile(join(privateDir, file), bytes);
        await f.admin.query(
          "INSERT INTO product.media_assets(id,user_id,storage_key,legacy_path,byte_size,sha256,mime_type) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            id,
            who.profile.id,
            `private/${who.profile.id}/${file}`,
            file,
            bytes.length,
            createHash("sha256").update(bytes).digest("hex"),
            mime,
          ],
        );
        await f.admin.query(
          "INSERT INTO product.note_media(user_id,note_id,asset_id,role) VALUES($1,$2,$3,$4)",
          [who.profile.id, c.note.id, id, role],
        );
        c.assets.push({ asset_id: id, mime_type: mime, type: role });
      }
    }
    const owner = f.a.profile.id;
    for (const [path, type, ord, fields, word, reading] of [
      [
        "Japanese",
        "japanese_kiku",
        100,
        {
          Expression: "猫",
          ExpressionFurigana: "猫[ねこ]",
          ExpressionReading: "ねこ",
          MainDefinition: "кот",
          Sentence: "猫がいる。",
          SentenceFurigana: "猫[ねこ]がいる。",
          SentenceTranslation: "Здесь есть кот.",
          Notes: "Japanese-private-note",
        },
        "猫",
        "ねこ",
      ],
      [
        "Kana",
        "japanese_kana",
        101,
        {
          ScriptTitle: "Хирагана",
          Category: "Сочетания",
          Question: "Прочитай знак вслух",
        },
        "きゃ",
        "kya",
      ],
    ]) {
      const {
        rows: [deck],
      } = await f.admin.query(
        "INSERT INTO product.decks(user_id,name,path) VALUES($1,$2,$2) RETURNING id::text",
        [owner, path],
      );
      await f.admin.query(
        "INSERT INTO product.templates(user_id,ord,name,front,back,css) VALUES($1,$2,'Synthetic','{{Word}}','{{Sentence}}','') ON CONFLICT DO NOTHING",
        [owner, ord],
      );
      const {
        rows: [note],
      } = await f.admin.query(
        "INSERT INTO product.notes(user_id,deck_id,word,transcription,note_type,fields_json,meaning_ru) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id::text",
        [owner, deck.id, word, reading, type, JSON.stringify(fields), "кя"],
      );
      const {
        rows: [card],
      } = await f.admin.query(
        "INSERT INTO product.cards(user_id,note_id,template_ord,due) VALUES($1,$2,$3,now()) RETURNING id::text",
        [owner, note.id, ord],
      );
      collections[path] = { deck, note, cards: [card] };
    }
    return {
      ...server,
      mediaRoot: root,
      collections,
      image,
      audio,
      async close() {
        await server.close();
        await rm(root, { recursive: true, force: true });
      },
    };
  } catch (e) {
    await server?.close();
    await rm(root, { recursive: true, force: true });
    throw e;
  }
}
export function virtualFetch(server) {
  return async (input, init) => {
    const url = String(input);
    if (!url.startsWith(virtualApi + "/")) throw Error("Unexpected origin");
    const response = await fetch(
      server.base + url.slice(virtualApi.length),
      init,
    );
    Object.defineProperty(response, "url", { value: url });
    return response;
  };
}
