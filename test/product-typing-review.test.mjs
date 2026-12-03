import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {isolationFixture,isolationConfigured,seedCollection} from './helpers/product-isolation-fixture.mjs';
import {apiRequest} from './helpers/product-api-request.mjs';

test('typing grades are checked on the server, idempotent, owner scoped and preserve the Again delay',{skip:!isolationConfigured},async()=>{
  const f=await isolationFixture();
  try {
    const a=await seedCollection(f,f.a,'opt for');
    await f.admin.query("UPDATE product.notes SET sentence='She <b>opts</b> <b>for</b> the quiet route.',meaning_en='Choose one option.',fields_json=$2 WHERE id=$1",[a.note.id,JSON.stringify({HintEN:'Choose one possibility.'})]);
    await f.admin.query("INSERT INTO product.templates(user_id,ord,name,front,back,css) VALUES($1,3,'Typing','','','')",[f.a.profile.id]);
    const card=(await f.admin.query('INSERT INTO product.cards(user_id,note_id,template_ord,due) VALUES($1,$2,3,now()) RETURNING *',[f.a.profile.id,a.note.id])).rows[0];
    const p=(await apiRequest(f,'GET',`/api/v1/cards/${card.id}/presentation`)).json();
    assert.equal(p.template_key,'english_typing'); assert.equal(p.typing.answer,'opts for');
    assert.ok(p.front.blocks.some(b=>b.role==='prompt')); assert.ok(p.back.blocks.some(b=>b.role==='context'));
    const make=(rating,typing)=>({review_id:randomUUID(),card_id:String(card.id),expected_version:1,expected_note_version:1,rating,...(typing?{typing}:{})});
    assert.equal((await apiRequest(f,'POST','/api/v1/reviews',{body:make(4)})).status,400);
    assert.equal((await apiRequest(f,'POST','/api/v1/reviews',{body:make(4,{answer:'opt for',give_up:false})})).status,422);
    assert.equal((await f.admin.query('SELECT reps FROM product.cards WHERE id=$1',[card.id])).rows[0].reps,0);
    assert.equal((await f.admin.query('SELECT count(*)::int AS n FROM product.review_log WHERE user_id=$1',[f.a.profile.id])).rows[0].n,0);
    const correct=make(4,{answer:'OPTS FOR',give_up:false});
    assert.equal((await apiRequest(f,'POST','/api/v1/reviews',{token:'b',body:correct})).status,404);
    const saved=await apiRequest(f,'POST','/api/v1/reviews',{body:correct});assert.equal(saved.status,200);assert.equal(saved.json().rating,4);
    assert.equal((await apiRequest(f,'POST','/api/v1/reviews',{body:correct})).json().replayed,true);
    assert.equal((await f.admin.query('SELECT reps FROM product.cards WHERE id=$1',[card.id])).rows[0].reps,1);
    assert.equal((await apiRequest(f,'POST','/api/v1/reviews',{body:{...correct,typing:{answer:'changed',give_up:false}}})).status,409);
    const b=await seedCollection(f,f.a,'glimmer');
    const second=(await f.admin.query('INSERT INTO product.cards(user_id,note_id,template_ord,due) VALUES($1,$2,3,now()) RETURNING *',[f.a.profile.id,b.note.id])).rows[0];
    await f.admin.query('UPDATE product.user_settings SET again_delay_minutes=10 WHERE user_id=$1',[f.a.profile.id]);
    const forgotten={review_id:randomUUID(),card_id:String(second.id),expected_version:1,expected_note_version:1,rating:1,typing:{answer:'',give_up:true}};
    const response=await apiRequest(f,'POST','/api/v1/reviews',{body:forgotten});assert.equal(response.status,200);
    assert.equal(Date.parse(response.json().due)-Date.parse(response.json().answered_at),600000);
    const updated=await apiRequest(f,'PATCH','/api/v1/me',{body:{expected_version:1,again_delay_minutes:7}});assert.equal(updated.status,200);assert.equal(updated.json().again_delay_minutes,7);
    assert.equal((await apiRequest(f,'PATCH','/api/v1/me',{body:{expected_version:2,again_delay_minutes:0}})).status,400);
    assert.equal((await f.admin.query('SELECT again_delay_minutes FROM product.user_settings WHERE user_id=$1',[f.b.profile.id])).rows[0].again_delay_minutes,1);
  } finally {await f.close();}
});
