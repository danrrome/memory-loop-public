// Настройки текущей личной коллекции: одна серверная база для всех её клиентов.
export const DEFAULT_AGAIN_DELAY_MINUTES = 1;
export function validateAgainDelayMinutes(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1440) throw new RangeError('Укажите целое число минут от 1 до 1440.');
  return value;
}
export function initializeAppSettings(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    again_delay_minutes INTEGER NOT NULL CHECK (typeof(again_delay_minutes) = 'integer' AND again_delay_minutes BETWEEN 1 AND 1440)
  )`);
}
export function getAppSettings(db) {
  const row = db.prepare('SELECT again_delay_minutes FROM app_settings WHERE id = 1').get();
  return {againDelayMinutes:row ? validateAgainDelayMinutes(row.again_delay_minutes) : DEFAULT_AGAIN_DELAY_MINUTES};
}
export function updateAppSettings(db, input) {
  const minutes = validateAgainDelayMinutes(input?.againDelayMinutes);
  // Меняем только настройку. Даты и история уже существующих карточек не трогаются.
  db.prepare('INSERT INTO app_settings (id, again_delay_minutes) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET again_delay_minutes = excluded.again_delay_minutes').run(minutes);
  return getAppSettings(db);
}
