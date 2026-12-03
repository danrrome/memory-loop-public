import { ProductDatabaseError } from './database.mjs';

/** Сравниваем моменты, а не формат Z/+00, не теряя микросекунды. */
export function timestampMicros(value) {
  if (value === null) return null;
  const m = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d(?::?\d\d)?)$/.exec(value);
  if (!m) throw new ProductDatabaseError('INVALID_LEGACY_TIMESTAMP');
  const base = m[1]+'T'+m[2], millis = Date.parse(base+'Z');
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0,19)!==base) throw new ProductDatabaseError('INVALID_LEGACY_TIMESTAMP');
  let offset = 0;
  if (m[4] !== 'Z') {
    const digits = m[4].slice(1).replace(':','');
    const hours = Number(digits.slice(0,2)), minutes = Number(digits.slice(2)||0);
    if (hours>23 || minutes>59) throw new ProductDatabaseError('INVALID_LEGACY_TIMESTAMP');
    offset = (hours*60+minutes)*(m[4][0]==='+'?1:-1);
  }
  return (BigInt(millis)*1000n+BigInt((m[3]||'').padEnd(6,'0'))-BigInt(offset)*60000000n).toString();
}
export function canonicalValue(value, type) {
  if (value === null) return null;
  if (type==='timestamptz') return timestampMicros(value);
  if (['bigint','integer','smallint'].includes(type)) {
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw new ProductDatabaseError('UNSAFE_LEGACY_INTEGER');
    return number;
  }
  if (type==='double precision') {
    if (typeof value!=='number' || !Number.isFinite(value)) throw new ProductDatabaseError('INVALID_LEGACY_NUMBER');
    return value;
  }
  if (typeof value!=='string' || value.includes('\0')) throw new ProductDatabaseError('INVALID_LEGACY_TEXT');
  return value;
}
