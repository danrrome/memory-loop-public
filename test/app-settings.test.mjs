import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeAppSettings,getAppSettings,updateAppSettings} from '../src/app-settings.mjs';

test('again delay survives reopening the database and initialization is idempotent',()=>{
 const dir=mkdtempSync(join(tmpdir(),'again-setting-')),path=join(dir,'settings.sqlite');let db=new DatabaseSync(path);
 try{initializeAppSettings(db);assert.equal(getAppSettings(db).againDelayMinutes,1);updateAppSettings(db,{againDelayMinutes:25});db.close();db=new DatabaseSync(path);initializeAppSettings(db);assert.equal(getAppSettings(db).againDelayMinutes,25);}finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('invalid delay does not replace a saved value',()=>{
 const db=new DatabaseSync(':memory:');try{initializeAppSettings(db);updateAppSettings(db,{againDelayMinutes:5});for(const value of [0,-1,1441,1.5,'5',null,NaN,Infinity]){assert.throws(()=>updateAppSettings(db,{againDelayMinutes:value}),RangeError);assert.equal(getAppSettings(db).againDelayMinutes,5);}assert.equal(updateAppSettings(db,{againDelayMinutes:1440}).againDelayMinutes,1440);}finally{db.close();}
});
