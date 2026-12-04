import pg from 'pg';
import {neonPoolOptions} from './database-config.mjs';
import {copyState} from './migration-core.mjs';
const flags=process.argv.slice(2);
const apply=flags.includes('--apply'),sourceOffline=flags.includes('--source-offline');
let source,target;
try {
  if(flags.some(x=>!['--apply','--source-offline'].includes(x))) throw new Error('Unknown option');
  if(apply&&!sourceOffline) throw new Error('Stop all source writers; then use --apply --source-offline');
  const src=new URL(process.env.RENDER_SOURCE_URL||'');
  if(!['postgres:','postgresql:'].includes(src.protocol)||!src.hostname.endsWith('.render.com')||!src.username||!src.password) throw new Error('Render external database URL required');
  src.search='';
  src.searchParams.set('sslmode','verify-full');
  const dst=neonPoolOptions(process.env.NEON_DIRECT_URL);
  if(new URL(dst.connectionString).hostname.split('.')[0].endsWith('-pooler')) throw new Error('Use Neon direct URL for migration');
  source=new pg.Client({connectionString:src.toString(),connectionTimeoutMillis:30000});
  target=new pg.Client(dst);
  await source.connect();await target.connect();
  console.log(JSON.stringify(await copyState(source,target,{apply,sourceOffline})));
} catch(e) {
  // Never emit URLs, credentials or row contents.
  console.error('Migration failed:',e.code||e.name);
  process.exitCode=1;
} finally {await Promise.allSettled([source?.end(),target?.end()].filter(Boolean));}
