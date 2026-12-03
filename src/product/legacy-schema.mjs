// Полный allowlist колонок: новая неизвестная колонка должна остановить перенос.
// Типы используются и для параметризованной вставки, и для полной сверки.
const table = (key, columns) => ({ key, columns });
export const legacyTables = {
  decks: table('id', { id:'bigint', name:'text', created_at:'timestamptz', daily_new_limit:'integer' }),
  templates: table('ord', { ord:'integer', name:'text', front:'text', back:'text', css:'text' }),
  notes: table('id', { id:'bigint', deck_id:'bigint', source_guid:'text', word:'text', transcription:'text', meaning_en:'text', meaning_ru:'text', sentence:'text', audio:'text', image:'text', source:'text', extra:'text', synonyms:'text', created_at:'timestamptz', audio_meta:'text', note_type:'text', fields_json:'text' }),
  cards: table('id', { id:'bigint', note_id:'bigint', template_ord:'integer', due:'timestamptz', stability:'double precision', difficulty:'double precision', elapsed_days:'integer', scheduled_days:'integer', learning_steps:'integer', reps:'integer', lapses:'integer', state:'smallint', last_review:'timestamptz' }),
  review_log: table('id', { id:'bigint', card_id:'bigint', rating:'smallint', reviewed_at:'timestamptz', due_before:'timestamptz', due_after:'timestamptz', state_before:'smallint', state_after:'smallint', scheduled_days:'integer', stability:'double precision', difficulty:'double precision' }),
  statistics_events: table('review_id', { review_id:'bigint', card_id:'bigint', note_id:'bigint', template_ord:'integer', occurred_at:'timestamptz', rating:'smallint', state_before:'smallint', scheduled_days_before:'integer', last_review_before:'timestamptz', capture_source:'text' }),
};

// Optional additions to the original six-table collection. Keep exact source
// records as owner-private history; never re-enqueue old generation requests.
export const legacyAuxiliaryTables = {
  app_settings: table('id', { id:'integer', again_delay_minutes:'integer' }),
  typing_review_receipts: table('request_id', { request_id:'text', card_id:'bigint', payload_hash:'text', result_json:'text', created_at:'timestamptz' }),
  inactive_notes: table('id', { id:'text', deck_id:'bigint', word:'text', reason:'text', image:'text', resolved_note_id:'bigint', created_at:'timestamptz' }),
  note_batches: table('id', { id:'text', request_id:'text', fingerprint:'text', deck_id:'bigint', mode:'text', style:'text', expected_images:'integer', status:'text', direction:'text', created_at:'timestamptz' }),
  note_batch_images: table('id', { id:'text', batch_id:'text', upload_id:'text', digest:'text', path:'text', bytes:'bigint', status:'text', subtitle:'text' }),
  note_batch_items: table('id', { id:'text', batch_id:'text', ordinal:'integer', word:'text', status:'text', resolved_word:'text', reason:'text', note_id:'bigint', image_id:'text', image_path:'text', prepared_json:'text', image_json:'text', draft_id:'text', regen_state:'text', regen_operation:'text', regen_target:'text' }),
  note_batch_operations: table('request_id', { request_id:'text', batch_id:'text', fingerprint:'text' }),
  note_image_styles: table('style', { style:'text', direction:'text' }),
  note_jobs: table('id', { id:'text', request_id:'text', fingerprint:'text', kind:'text', word:'text', deck_id:'bigint', payload_json:'text', status:'text', attempts:'integer', error_code:'text', error_message:'text', result_json:'text', created_at:'timestamptz', updated_at:'timestamptz' }),
  note_queue_control: table('id', { id:'integer', paused:'integer' }),
};
