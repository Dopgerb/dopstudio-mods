import {createHash} from 'node:crypto';

// Keep jsonb as text and revision as text: no precision loss through JS numbers.
export const SELECT_ROWS='SELECT namespace,key,data::text AS data,rev::text AS rev FROM dopstudio_state ORDER BY namespace COLLATE "C",key COLLATE "C"';
export function fingerprint(rows){
  const h=createHash('sha256');
  for(const r of rows) h.update(JSON.stringify([r.namespace,r.key,r.data,r.rev])+'\n');
  return h.digest('hex');
}
export async function copyState(source,target,{apply=false,sourceOffline=false}={}){
  if(apply&&!sourceOffline) throw new Error('Stop all source writers before applying migration');
  await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const rows=(await source.query(SELECT_ROWS)).rows;
    const digest=fingerprint(rows);
    if(!apply) {
      const exists=(await target.query("SELECT to_regclass('public.dopstudio_state') IS NOT NULL AS present")).rows[0].present;
      const dest=exists?(await target.query(SELECT_ROWS)).rows:[];
      return {mode:'check',sourceRows:rows.length,targetRows:dest.length,targetMatches:fingerprint(dest)===digest,canImport:dest.length===0||fingerprint(dest)===digest};
    }
    await target.query('BEGIN');
    try {
      await target.query("SET LOCAL lock_timeout='10s'");
      await target.query('SELECT pg_advisory_xact_lock(461284,1)');
      await target.query('CREATE TABLE IF NOT EXISTS dopstudio_state (namespace text NOT NULL,key text NOT NULL,data jsonb NOT NULL,rev bigint NOT NULL DEFAULT 1,PRIMARY KEY(namespace,key))');
      await target.query('LOCK TABLE dopstudio_state IN ACCESS EXCLUSIVE MODE');
      const existing=(await target.query(SELECT_ROWS)).rows;
      if(existing.length&&fingerprint(existing)!==digest) throw new Error('Destination contains different data; refusing overwrite');
      if(!existing.length) for(const row of rows) {
        await target.query('INSERT INTO dopstudio_state(namespace,key,data,rev) VALUES($1,$2,$3::jsonb,$4::bigint)',[row.namespace,row.key,row.data,row.rev]);
      }
      const result=(await target.query(SELECT_ROWS)).rows;
      if(result.length!==rows.length||fingerprint(result)!==digest) throw new Error('Integrity verification failed');
      await target.query('COMMIT');
      return {mode:'apply',sourceRows:rows.length,targetRows:result.length,verified:true};
    } catch(e){await target.query('ROLLBACK').catch(()=>{});throw e;}
  } finally {await source.query('ROLLBACK').catch(()=>{});}
}
