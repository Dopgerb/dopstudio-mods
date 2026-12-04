import {databaseOptions,neonPoolOptions} from './database-config.mjs';
import {initialize} from './postgres-store.mjs';
import {migrateRenderToNeon,requireCompletedMigration,abortUncommittedMigration} from './neon-migration.mjs';

export async function prepareDatabase(Pool,env=process.env){
 const provider=env.DOPSTUDIO_DATABASE_PROVIDER||'render';
 const apply=env.DOPSTUDIO_MIGRATE_FROM_RENDER==='1',abort=env.DOPSTUDIO_ABORT_NEON_MIGRATION==='1';
 if((apply&&provider!=='neon')||(abort&&provider!=='render')||(apply&&abort))throw new Error('Invalid migration mode');
 if(apply||abort){
  if(!env.DATABASE_URL||new URL(env.DATABASE_URL).hostname.endsWith('.neon.tech'))throw new Error('Expected separate Render source database');
  if(!env.NEON_DATABASE_URL||new URL(env.NEON_DATABASE_URL).hostname.includes('-pooler.'))throw new Error('Use direct Neon URL during migration');
 }
 const make=opts=>{const p=new Pool(opts);p.on('error',e=>console.error('Database idle connection error',e.code||e.name));return p;};
 const pool=make(databaseOptions(env));
 try{
  if(apply){
   const source=make(databaseOptions({...env,DOPSTUDIO_DATABASE_PROVIDER:'render'}));
   try{const r=await migrateRenderToNeon(source,pool);console.log('Neon migration verified:',r.rows,'rows; previously applied:',r.alreadyApplied);}finally{await source.end();}
  }else if(abort){
   const target=make(neonPoolOptions(env.NEON_DATABASE_URL));
   try{await abortUncommittedMigration(pool,target);console.log('Uncommitted migration aborted; source writes restored');}finally{await target.end();}
  }
  if(provider==='neon')await requireCompletedMigration(pool);else await initialize(pool);
  return pool;
 }catch(e){await pool.end();throw e;}
}
