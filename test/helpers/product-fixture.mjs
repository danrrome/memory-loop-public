import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legacyTables } from '../../src/product/legacy-schema.mjs';

export async function legacyFixture() {
  const root=await mkdtemp(join(tmpdir(),'memory-loop-legacy-'));
  const sqlitePath=join(root,'snapshot.sqlite'),mediaRoot=join(root,'media');
  await mkdir(mediaRoot);
  await writeFile(join(mediaRoot,'photo.png'),'synthetic image bytes');
  await writeFile(join(mediaRoot,'tone.mp3'),'synthetic audio bytes');
  await writeFile(join(mediaRoot,'unused.bin'),'preserved orphan');
  const date='2026-10-08T00:00:00.123456Z';
  const rows={
    decks:[{id:1,name:'English::Test',created_at:date,daily_new_limit:17}],
    templates:[{ord:0,name:'Context',front:'{{Word}}',back:'{{Sentence}}',css:'b { color: purple; }'}],
    notes:[{id:1,deck_id:1,source_guid:'test-guid',word:'example',transcription:'ɪɡˈzɑːmpəl',meaning_en:'Test only',meaning_ru:'пример',sentence:'日本語 <b>example</b>',audio:'[sound:tone.mp3]',image:'<img src="photo.png">',source:'synthetic',extra:'quotes " and newline\n',synonyms:'',created_at:date,audio_meta:'{ "synthetic": true }',note_type:'english_context',fields_json:'{ "Picture": "<img src=\\"photo.png\\">" }'}],
    cards:[{id:1,note_id:1,template_ord:0,due:'2026-10-08T02:00:00.123456+02:00',stability:3.141592653589793,difficulty:4.12345,elapsed_days:8,scheduled_days:9,learning_steps:0,reps:17,lapses:3,state:2,last_review:null}],
    review_log:[{id:5,card_id:1,rating:3,reviewed_at:date,due_before:date,due_after:date,state_before:2,state_after:2,scheduled_days:9,stability:3.141592653589793,difficulty:4.12345}],
    statistics_events:[{review_id:5,card_id:1,note_id:1,template_ord:0,occurred_at:date,rating:3,state_before:2,scheduled_days_before:8,last_review_before:null,capture_source:'live'},{review_id:9,card_id:99,note_id:99,template_ord:0,occurred_at:date,rating:1,state_before:2,scheduled_days_before:null,last_review_before:null,capture_source:'legacy'}],
  };
  const db=new DatabaseSync(sqlitePath);
  try {
    db.exec('BEGIN');
    for(const [table,spec] of Object.entries(legacyTables)) {
      const columns=Object.entries(spec.columns);
      db.exec(`CREATE TABLE ${table} (${columns.map(([k,t])=>`${k} ${t==='text'||t==='timestamptz'?'TEXT':t==='double precision'?'REAL':'INTEGER'}`).join(',')})`);
      const insert=db.prepare(`INSERT INTO ${table} (${columns.map(([k])=>k).join(',')}) VALUES (${columns.map(()=>'?').join(',')})`);
      for(const row of rows[table]) insert.run(...columns.map(([key])=>row[key]));
    }
    db.exec('COMMIT');
  } finally { db.close(); }
  return {root,sqlitePath,mediaRoot,rows};
}
