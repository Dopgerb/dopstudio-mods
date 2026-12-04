import test from 'node:test';
import assert from 'node:assert/strict';
import {databaseOptions,neonPoolOptions} from './database-config.mjs';
import {copyState,fingerprint,SELECT_ROWS} from './migration-core.mjs';
const url='postgresql://test:fake@ep-test.eu-central-1.aws.neon.tech/dopstudio?sslmode=disable';
test('Render remains default and Neon requires explicit selection',()=>{
 assert.equal(databaseOptions({DATABASE_URL:'postgres://render',NEON_DATABASE_URL:url}).connectionString,'postgres://render');
 assert.equal(new URL(databaseOptions({DOPSTUDIO_DATABASE_PROVIDER:'neon',NEON_DATABASE_URL:url}).connectionString).searchParams.get('sslmode'),'verify-full');
 assert.throws(()=>databaseOptions({DOPSTUDIO_DATABASE_PROVIDER:'neon',DATABASE_URL:'postgres://render'}));
 assert.throws(()=>neonPoolOptions('postgres://test:fake@neon.tech.evil.example/db'));
});
const rows=[{namespace:'community-v1',key:'cinema',data:'{"downloads": 7}',rev:'9007199254740993'},{namespace:'workshop-v1',key:'state',data:'{"entries": [], "limits": {}}',rev:'1'}];
function fake(initial,{corrupt=false}={}){
 let state=structuredClone(initial),saved=null;
 return {rows:()=>state,async query(sql,args){
   if(sql===SELECT_ROWS)return {rows:structuredClone(state)};
   if(sql.startsWith('BEGIN')){saved=structuredClone(state);return {};}
   if(sql==='ROLLBACK'){if(saved!==null)state=saved;saved=null;return {};}
   if(sql==='COMMIT'){saved=null;return {};}
   if(sql.includes('to_regclass'))return {rows:[{present:true}]};
   if(sql.startsWith('INSERT')){state.push({namespace:args[0],key:args[1],data:corrupt?'{}':args[2],rev:args[3]});return {};}
   return {};
 }};
}
test('dry run is read-only',async()=>{
 const target=fake([]),r=await copyState(fake(rows),target);
 assert.equal(r.sourceRows,2);assert.equal(r.canImport,true);assert.deepEqual(target.rows(),[]);
});
test('apply requires offline source, preserves large revisions, and is idempotent',async()=>{
 const target=fake([]);
 await assert.rejects(copyState(fake(rows),target,{apply:true}));
 const options={apply:true,sourceOffline:true};
 assert.equal((await copyState(fake(rows),target,options)).verified,true);
 assert.equal(fingerprint(target.rows()),fingerprint(rows));
 assert.equal((await copyState(fake(rows),target,options)).verified,true);
 assert.equal(target.rows().length,2);
});
test('different destination data refuses overwrite; failed verification rolls back',async()=>{
 const old=[{...rows[0],rev:'2'}],target=fake(old),bad=fake([],{corrupt:true}),options={apply:true,sourceOffline:true};
 await assert.rejects(copyState(fake(rows),target,options),/refusing overwrite/);
 assert.deepEqual(target.rows(),old);
 await assert.rejects(copyState(fake(rows),bad,options),/Integrity/);
 assert.deepEqual(bad.rows(),[]);
});
