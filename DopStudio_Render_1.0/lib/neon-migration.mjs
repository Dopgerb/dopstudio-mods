import {createHash} from 'node:crypto';
import {initialize} from './postgres-store.mjs';

const ID='render-to-neon-v1';
const STATE='public.dopstudio_state';
const MARK='public.dopstudio_migrations';
const BACKUP='public.dopstudio_migration_backup';
const TRIGGER='dopstudio_render_migration_freeze';
const FUNC='public.dopstudio_render_migration_block_write';
const rows=async(c,table)=> (await c.query(`SELECT namespace,key,data::text AS data,rev::text AS rev FROM ${table} ORDER BY namespace COLLATE "C", key COLLATE "C"`)).rows;
export const fingerprint=items=>createHash('sha256').update(JSON.stringify(items.map(r=>[r.namespace,r.key,r.data,r.rev]))).digest('hex');
async function tx(pool,fn){const c=await pool.connect();try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='20s'");await c.query("SET LOCAL statement_timeout='60s'");const out=await fn(c);await c.query('COMMIT');return out;}catch(e){try{await c.query('ROLLBACK')}catch{}throw e;}finally{c.release();}}
async function metadata(target){await initialize(target);await target.query(`CREATE TABLE IF NOT EXISTS ${MARK} (id text PRIMARY KEY, checksum text NOT NULL, row_count integer NOT NULL, copied_at timestamptz NOT NULL DEFAULT now())`);await target.query(`CREATE TABLE IF NOT EXISTS ${BACKUP} (LIKE ${STATE} INCLUDING ALL)`);}
async function marker(c){return (await c.query(`SELECT checksum,row_count FROM ${MARK} WHERE id=$1`,[ID])).rows[0];}
async function checkBackup(c,m){const b=await rows(c,BACKUP);if(b.length!==Number(m.row_count)||fingerprint(b)!==m.checksum)throw new Error('Migration backup integrity check failed');}
async function freezeAndRead(source){return tx(source,async c=>{
 await c.query(`LOCK TABLE ${STATE} IN ACCESS EXCLUSIVE MODE`);
 await c.query(`CREATE OR REPLACE FUNCTION ${FUNC}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'DopStudio migration: source writes are frozen' USING ERRCODE='55000'; END; $$`);
 await c.query(`DROP TRIGGER IF EXISTS ${TRIGGER} ON ${STATE}`);
 await c.query(`CREATE TRIGGER ${TRIGGER} BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${STATE} FOR EACH STATEMENT EXECUTE FUNCTION ${FUNC}()`);
 return rows(c,STATE);
});}
// Caller supplies separate PostgreSQL pools. No credentials or user records are logged.
export async function migrateRenderToNeon(source,target){
 await metadata(target);
 return tx(target,async c=>{
  await c.query(`LOCK TABLE ${MARK}, ${STATE}, ${BACKUP} IN ACCESS EXCLUSIVE MODE`);
  const previous=await marker(c);
  if(previous){await checkBackup(c,previous);return {alreadyApplied:true,rows:Number(previous.row_count),checksum:previous.checksum};}
  if((await rows(c,STATE)).length||(await rows(c,BACKUP)).length)throw new Error('Refusing to overwrite an existing Neon database');
  // Commit a durable source write freeze before copying. Reads remain available.
  const snapshot=await freezeAndRead(source),checksum=fingerprint(snapshot);
  for(const r of snapshot){const args=[r.namespace,r.key,r.data,r.rev];for(const table of [STATE,BACKUP])await c.query(`INSERT INTO ${table}(namespace,key,data,rev) VALUES($1,$2,$3::jsonb,$4::bigint)`,args);}
  for(const table of [STATE,BACKUP]){const copy=await rows(c,table);if(copy.length!==snapshot.length||fingerprint(copy)!==checksum)throw new Error('Migration integrity check failed');}
  await c.query(`INSERT INTO ${MARK}(id,checksum,row_count) VALUES($1,$2,$3)`,[ID,checksum,snapshot.length]);
  return {alreadyApplied:false,rows:snapshot.length,checksum};
 });
}
export async function requireCompletedMigration(target){
 // Do not create empty app state on a new Neon database by accident.
 const m=await marker(target);if(!m)throw new Error('Neon migration marker missing');
 await checkBackup(target,m);return {rows:Number(m.row_count),checksum:m.checksum};
}
// Only for an aborted copy, before Neon is allowed to accept traffic.
export async function abortUncommittedMigration(source,target){await metadata(target);return tx(target,async c=>{
 await c.query(`LOCK TABLE ${MARK}, ${STATE}, ${BACKUP} IN ACCESS EXCLUSIVE MODE`);
 if(await marker(c)||(await rows(c,STATE)).length||(await rows(c,BACKUP)).length)throw new Error('Cannot unfreeze source after Neon has committed data');
 await tx(source,async s=>{await s.query(`LOCK TABLE ${STATE} IN ACCESS EXCLUSIVE MODE`);await s.query(`DROP TRIGGER IF EXISTS ${TRIGGER} ON ${STATE}`);});
 return {unfrozen:true};
});}
