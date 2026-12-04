// Select the database explicitly; setting a Neon URL alone never switches production.
export function neonPoolOptions(value) {
  if (!value) throw new Error('NEON_DATABASE_URL is required');
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid Neon connection URL'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname.endsWith('.neon.tech') || !url.username || !url.password ||
      url.pathname.length < 2) throw new Error('Expected authenticated Neon PostgreSQL URL');
  // Force certificate and hostname validation; never use rejectUnauthorized:false.
  url.searchParams.delete('ssl');
  url.searchParams.delete('sslcert');
  url.searchParams.delete('sslkey');
  url.searchParams.delete('sslrootcert');
  url.searchParams.delete('uselibpqcompat');
  url.searchParams.set('sslmode','verify-full');
  return {connectionString:url.toString(),max:5,connectionTimeoutMillis:30000,
    idleTimeoutMillis:10000,enableChannelBinding:true};
}
export function databaseOptions(env) {
  const provider=env.DOPSTUDIO_DATABASE_PROVIDER || 'render';
  if(provider==='neon') return neonPoolOptions(env.NEON_DATABASE_URL);
  if(provider!=='render') throw new Error('Unknown database provider');
  if(!env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  return {connectionString:env.DATABASE_URL,max:5,connectionTimeoutMillis:10000};
}
