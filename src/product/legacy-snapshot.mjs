import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { open, lstat, readdir, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, extname } from 'node:path';
import { legacyTables, legacyAuxiliaryTables } from './legacy-schema.mjs';
import { ProductDatabaseError } from './database.mjs';

export function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+stableJson(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
export const digest = value => createHash('sha256').update(stableJson(value)).digest('hex');

export async function hashFile(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new ProductDatabaseError('INVALID_SOURCE_FILE');
    const sha256 = createHash('sha256');
    // Постоянный буфер не загружает крупный медиафайл целиком в память.
    const buffer = Buffer.alloc(256 * 1024);
    let position = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      sha256.update(buffer.subarray(0, bytesRead)); position += bytesRead;
    }
    const after = await handle.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || position !== after.size) {
      throw new ProductDatabaseError('SOURCE_FILE_CHANGED');
    }
    return { sha256: sha256.digest('hex'), byte_size: position };
  } finally { await handle.close(); }
}

export async function readLegacySnapshot(path) {
  const resolved = await realpath(path);
  if ((await lstat(path)).isSymbolicLink()) throw new ProductDatabaseError('SOURCE_SYMLINK');
  try {
    if ((await lstat(resolved+'-wal')).size > 0) throw new ProductDatabaseError('SNAPSHOT_HAS_ACTIVE_WAL');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const { sha256 } = await hashFile(resolved);
  const db = new DatabaseSync(resolved, { readOnly: true });
  const tables = {}, auxiliaryTables = {};
  try {
    db.exec('BEGIN');
    if (db.prepare('PRAGMA integrity_check').all().some(r => Object.values(r)[0] !== 'ok') || db.prepare('PRAGMA foreign_key_check').all().length) {
      throw new ProductDatabaseError('INVALID_SQLITE_SNAPSHOT');
    }
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name).sort();
    if (Object.keys(legacyTables).some(name => !names.includes(name)) || names.some(name => !Object.hasOwn(legacyTables,name) && !Object.hasOwn(legacyAuxiliaryTables,name))) throw new ProductDatabaseError('UNKNOWN_LEGACY_SCHEMA');
    for (const [name, spec] of Object.entries({...legacyTables,...legacyAuxiliaryTables})) {
      if (!names.includes(name)) continue;
      const columns = db.prepare(`PRAGMA table_info(${name})`).all().map(r => r.name).sort();
      if (stableJson(columns) !== stableJson(Object.keys(spec.columns).sort())) throw new ProductDatabaseError('UNKNOWN_LEGACY_SCHEMA');
      const target = Object.hasOwn(legacyTables,name) ? tables : auxiliaryTables;
      target[name] = db.prepare(`SELECT * FROM ${name} ORDER BY ${spec.key}`).all().map(row => ({ ...row }));
    }
    db.exec('COMMIT');
  } finally { db.close(); }
  if ((await hashFile(resolved)).sha256 !== sha256) throw new ProductDatabaseError('SOURCE_FILE_CHANGED');
  return { databaseSha256: sha256, tables, auxiliaryTables };
}

const mime = { '.mp3':'audio/mpeg', '.ogg':'audio/ogg', '.oga':'audio/ogg', '.opus':'audio/ogg', '.wav':'audio/wav', '.flac':'audio/flac', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.gif':'image/gif', '.svg':'image/svg+xml', '.ttf':'font/ttf', '.otf':'font/otf' };
export async function inventoryMedia(root) {
  if ((await lstat(root)).isSymbolicLink()) throw new ProductDatabaseError('SOURCE_SYMLINK');
  const resolved = await realpath(root), files = [];
  async function walk(relative = '') {
    for (const entry of (await readdir(join(resolved, relative), { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
      const name = relative ? relative+'/'+entry.name : entry.name;
      if (entry.isSymbolicLink()) throw new ProductDatabaseError('SOURCE_SYMLINK');
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) files.push({ legacy_path: name, ...await hashFile(join(resolved,name)), mime_type: mime[extname(name).toLowerCase()] || 'application/octet-stream' });
      else throw new ProductDatabaseError('INVALID_SOURCE_FILE');
    }
  }
  await walk();
  return files.sort((a,b) => a.legacy_path < b.legacy_path ? -1 : a.legacy_path > b.legacy_path ? 1 : 0);
}

function unescapeAttribute(s) {
  return s.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, entity => {
    const named = { '&amp;':'&', '&quot;':'"', '&apos;':"'", '&lt;':'<', '&gt;':'>' };
    if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
    return String.fromCodePoint(entity[2].toLowerCase()==='x' ? parseInt(entity.slice(3,-1),16) : parseInt(entity.slice(2,-1),10));
  });
}
export function localMediaPath(value) {
  let path = unescapeAttribute(value.trim());
  if (/^(?:https?:|data:|\/\/)/i.test(path)) return null;
  if (path.startsWith('/media/')) {
    try { path = decodeURIComponent(path.slice(7)); } catch { throw new ProductDatabaseError('INVALID_MEDIA_REFERENCE'); }
  }
  if (!path || path.startsWith('/') || path.includes('\\') || path.includes('\0') || path.split('/').some(p => !p || p==='.' || p==='..') || /^[a-z][a-z0-9+.-]*:/i.test(path)) {
    throw new ProductDatabaseError('INVALID_MEDIA_REFERENCE');
  }
  return path;
}
export function noteMediaReferences(note) {
  const refs = new Map();
  const add = (value,role) => { const path=localMediaPath(value); if(path) refs.set(role+'\0'+path,{ path,role }); };
  function extract(value, fallback = null) {
    if (!value || typeof value !== 'string') return;
    let found = false;
    for (const m of value.matchAll(/\[sound:([^\]]+)\]/gi)) { add(m[1], 'audio'); found=true; }
    for (const m of value.matchAll(/<(img|audio|source)\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      add(m[2] ?? m[3] ?? m[4], m[1].toLowerCase()==='img'?'image':'audio'); found=true;
    }
    if (!found && fallback && !/[<>\[\]]/.test(value)) add(value,fallback);
  }
  extract(note.audio,'audio'); extract(note.image,'image');
  let fields;
  try { fields=JSON.parse(note.fields_json); } catch { throw new ProductDatabaseError('INVALID_NOTE_FIELDS'); }
  for (const [key,value] of Object.entries(fields)) extract(value, /Audio$/i.test(key)?'audio':/^(Picture|ImageFile)$/i.test(key)?'image':null);
  return [...refs.values()].sort((a,b)=>(a.role+'\0'+a.path).localeCompare(b.role+'\0'+b.path,'en'));
}
