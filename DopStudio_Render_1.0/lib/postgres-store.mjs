// Atomic compare-and-set storage: preserves the previous handlers' concurrency semantics.
export async function initialize(pool){await pool.query(`CREATE TABLE IF NOT EXISTS dopstudio_state (namespace text NOT NULL, key text NOT NULL, data jsonb NOT NULL, rev bigint NOT NULL DEFAULT 1, PRIMARY KEY(namespace,key))`);}
export function store(pool,namespace){return {
 async get(key){return (await pool.query('SELECT data FROM dopstudio_state WHERE namespace=$1 AND key=$2',[namespace,key])).rows[0]?.data??null;},
 async getWithMetadata(key){const r=(await pool.query('SELECT data,rev FROM dopstudio_state WHERE namespace=$1 AND key=$2',[namespace,key])).rows[0];return r?{data:r.data,etag:String(r.rev)}:null;},
 async setJSON(key,data,options){const args=[namespace,key,JSON.stringify(data)];let result;if(options.onlyIfNew)result=await pool.query('INSERT INTO dopstudio_state(namespace,key,data) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING',args);else if(options.onlyIfMatch!==undefined)result=await pool.query('UPDATE dopstudio_state SET data=$3::jsonb,rev=rev+1 WHERE namespace=$1 AND key=$2 AND rev=$4::bigint',[...args,options.onlyIfMatch]);else throw new Error('CAS required');return {modified:result.rowCount===1};}
};}
