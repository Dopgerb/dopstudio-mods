import assert from 'node:assert/strict';
import {fingerprint,migrateRenderToNeon,requireCompletedMigration,abortUncommittedMigration} from './neon-migration.mjs';
import {databaseOptions,neonPoolOptions} from './database-config.mjs';
const sample=[{namespace:'community-v1',key:'cinema',data:'{"votes": 2, "downloads": 10}',rev:'9007199254740993'},{namespace:'community-v1',key:'pvp',data:'{"votes": 0}',rev:'1'},{namespace:'workshop-v1',key:'state',data:'{"limits": {}, "entries": [{"status": "pending"}]}',rev:'7'}];
// Transactional query double: exercises orchestration, not PostgreSQL SQL semantics.
class FakePool{
 constructor(initial=[]){this.db={state:structuredClone(initial),backup:[],marker:null,frozen:false};this.failCopy=false;this.corruptCopy=false;}
 async query(sql,args=[]){return this.run(this.db,sql,args);}
 async connect(){let working;return {release(){},query:async(sql,args=[])=>{
  if(sql==='BEGIN'){working=structuredClone(this.db);return {rows:[]};}
  if(sql==='ROLLBACK'){working=null;return {rows:[]};}
  if(sql==='COMMIT'){this.db=working;working=null;return {rows:[]};}
  return this.run(working,sql,args);
 }};}
 run(db,sql,args){if(!db)throw Error('Missing transaction');const out=rows=>({rows});
  if(/^(CREATE TABLE|CREATE OR REPLACE FUNCTION|SET LOCAL|LOCK TABLE)/.test(sql))return out([]);
  if(sql.startsWith('DROP TRIGGER')){db.frozen=false;return out([]);}
  if(sql.startsWith('CREATE TRIGGER')){db.frozen=true;return out([]);}
  if(sql.startsWith('SELECT checksum'))return out(db.marker?[db.marker]:[]);
  if(sql.startsWith('SELECT namespace'))return out(structuredClone(sql.includes('dopstudio_migration_backup')?db.backup:db.state));
  if(sql.startsWith('INSERT INTO public.dopstudio_migrations')){db.marker={checksum:args[1],row_count:args[2]};return out([]);}
  if(sql.startsWith('INSERT INTO public.dopstudio_')){if(this.failCopy)throw Error('Simulated insertion failure');const r={namespace:args[0],key:args[1],data:args[2],rev:args[3]};if(this.corruptCopy)r.rev='0';(sql.includes('dopstudio_migration_backup')?db.backup:db.state).push(r);return out([]);}
  throw Error('Unhandled query: '+sql);
 }
}
const opts=neonPoolOptions('postgresql://test:test@ep-fake.eu-central-1.aws.neon.tech/demo?sslmode=disable');assert.equal(new URL(opts.connectionString).searchParams.get('sslmode'),'verify-full');assert.throws(()=>neonPoolOptions('postgresql://a:b@example.com/demo'));assert.throws(()=>databaseOptions({DOPSTUDIO_DATABASE_PROVIDER:'other'}));assert.equal(databaseOptions({DATABASE_URL:'postgresql://old/db',NEON_DATABASE_URL:opts.connectionString}).connectionString,'postgresql://old/db');assert.notEqual(fingerprint(sample),fingerprint([{...sample[0],rev:'9007199254740992'},...sample.slice(1)]));
const src=new FakePool(sample),dst=new FakePool();const result=await migrateRenderToNeon(src,dst);assert.equal(result.rows,3);assert.equal(src.db.frozen,true);assert.deepEqual(dst.db.state,sample);assert.deepEqual(dst.db.backup,sample);await requireCompletedMigration(dst);
dst.db.state[0].rev='9007199254740994';assert.equal((await migrateRenderToNeon(src,dst)).alreadyApplied,true);assert.equal(dst.db.state[0].rev,'9007199254740994');await assert.rejects(abortUncommittedMigration(src,dst),/Cannot unfreeze/);
const occupied=new FakePool(sample),untouched=new FakePool(sample);await assert.rejects(migrateRenderToNeon(untouched,occupied),/Refusing/);assert.equal(untouched.db.frozen,false);
const failing=new FakePool(sample),empty=new FakePool();empty.failCopy=true;await assert.rejects(migrateRenderToNeon(failing,empty),/Simulated/);assert.equal(failing.db.frozen,true);assert.equal(empty.db.state.length,0);assert.equal(empty.db.marker,null);await abortUncommittedMigration(failing,empty);assert.equal(failing.db.frozen,false);
empty.failCopy=false;empty.corruptCopy=true;await assert.rejects(migrateRenderToNeon(failing,empty),/integrity/);assert.equal(empty.db.state.length,0);empty.corruptCopy=false;await migrateRenderToNeon(failing,empty);assert.deepEqual(empty.db.state,sample);
await assert.rejects(requireCompletedMigration(new FakePool()),/marker missing/);empty.db.backup[0].rev='1';await assert.rejects(requireCompletedMigration(empty),/integrity/);
console.log('PASS: TLS selection, exact copy, retry, source freeze, backup checksum, no overwrite, rollback, recovery, missing marker');
