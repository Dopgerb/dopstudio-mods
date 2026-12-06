import http from 'node:http';
import {createReadStream} from 'node:fs';
import {stat,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {isIP} from 'node:net';
import pg from 'pg';
import {initialize,store} from './lib/postgres-store.mjs';
import {createHandler} from './lib/community-core.mjs';
import {createWorkshopHandler} from './lib/workshop-core.mjs';
import {createAdsHandler} from './lib/ads-core.mjs';
import {lookup,renderPage,sitemap,robots} from './lib/seo.mjs';
const {DATABASE_URL,DOPSTUDIO_ADMIN_KEY,DOPSTUDIO_RATE_SECRET}=process.env;
if(!DATABASE_URL||!DOPSTUDIO_ADMIN_KEY||DOPSTUDIO_ADMIN_KEY.length<24||!DOPSTUDIO_RATE_SECRET||DOPSTUDIO_RATE_SECRET.length<24)throw new Error('Configure DATABASE_URL, DOPSTUDIO_ADMIN_KEY and DOPSTUDIO_RATE_SECRET');
const pool=new pg.Pool({connectionString:DATABASE_URL,max:5,connectionTimeoutMillis:10000});
await initialize(pool);
const community=createHandler(store(pool,'community-v1'));
const workshop=createWorkshopHandler(store(pool,'workshop-v1'),{adminKey:DOPSTUDIO_ADMIN_KEY,rateSecret:DOPSTUDIO_RATE_SECRET});
const ads=createAdsHandler(store(pool,'advertising-v1'),{adminKey:DOPSTUDIO_ADMIN_KEY});
const root=fileURLToPath(new URL('./site/',import.meta.url));
const files=new Set(["yandex_edebd8d80d0b50f4.html",'index.html','cinema.html','pvp.html','DopStudio_PvP_1.0_Setup.exe','DopStudio_Cinema_1.0_Setup.exe']);
const send=(res,status,data)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(data));};
http.createServer(async(req,res)=>{try{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/health'){await pool.query('SELECT 1');return send(res,200,{ok:true});}
 const handler=pathname==='/.netlify/functions/community'?community:pathname==='/.netlify/functions/workshop'?workshop:pathname==='/.netlify/functions/advertising'?ads:null;
 if(handler){if(!['GET','POST'].includes(req.method))return send(res,405,{error:'Method'});
  let body; if(req.method==='POST'){let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>18000){return send(res,413,{error:'Too large'});}chunks.push(chunk);}body=Buffer.concat(chunks);}
  // Render terminates TLS before proxying. Use the actual host and Render's external scheme.
  const scheme=process.env.RENDER?'https':'http';const url=new URL(req.url,`${scheme}://${req.headers.host}`);const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):v);
  // The trusted reverse proxy appends the client address to X-Forwarded-For; never trust the leftmost user-supplied value.
  const forwarded=String(req.headers['x-forwarded-for']||'').split(',').map(x=>x.trim()).filter(Boolean);const candidate=process.env.RENDER?forwarded.at(-1):req.socket.remoteAddress;const ip=isIP(candidate||'')?candidate:undefined;
  const result=await handler(new Request(url,{method:req.method,headers,body}),{ip});res.writeHead(result.status,Object.fromEntries(result.headers));return res.end(Buffer.from(await result.arrayBuffer()));}
 if(!['GET','HEAD'].includes(req.method))return send(res,405,{error:'Method'});
 if(pathname==='/manage'){const source=await readFile(path.join(root,'index.html'),'utf8');const clean=source.replace(/<!-- Yandex Autoplacement 20599200 -->[\s\S]*?<!-- \/Yandex Autoplacement 20599200 -->/g,'');res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",'x-robots-tag':'noindex, nofollow'});return res.end(req.method==='HEAD'?undefined:clean);}
 const textResponse=(type,body)=>{res.writeHead(200,{'content-type':type,'cache-control':'no-cache'});return res.end(req.method==='HEAD'?undefined:body);};
 if(pathname==='/robots.txt')return textResponse('text/plain; charset=utf-8',robots());
 if(pathname==='/sitemap.xml')return textResponse('application/xml; charset=utf-8',sitemap());
 if(pathname==='/index.html'||pathname==='/cinema.html'||pathname==='/pvp.html'||(pathname.endsWith('/')&&lookup(pathname.slice(0,-1)))){const dest=pathname==='/index.html'?'/':pathname==='/cinema.html'?'/packs/cinema':pathname==='/pvp.html'?'/packs/pvp-1.0':pathname.slice(0,-1);res.writeHead(301,{location:dest+new URL(req.url,'http://localhost').search});return res.end();}
 const page=lookup(pathname);if(page){const source=await readFile(path.join(root,'index.html'),'utf8');return textResponse('text/html; charset=utf-8',renderPage(source,page));}
 const name=pathname.slice(1);if(!files.has(name))return send(res,404,{error:'Not found'});
 const file=path.join(root,name),info=await stat(file);res.writeHead(200,{'content-type':name.endsWith('.html')?'text/html; charset=utf-8':'application/octet-stream','content-length':info.size,'cache-control':name.endsWith('.html')?'no-cache':'public, max-age=3600',...(name.endsWith('.exe')?{'content-disposition':`attachment; filename="${name}"`}:{})});if(req.method==='HEAD')return res.end();createReadStream(file).pipe(res);
 }catch(err){console.error('request failure',err.code||err.name);if(!res.headersSent)send(res,503,{error:'Service unavailable'});else res.end();}}).listen(Number(process.env.PORT||10000),'0.0.0.0',()=>console.log('DopStudio listening'));
