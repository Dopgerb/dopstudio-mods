const ids=['cinema','pvp','horror-atmosphere','horror-monsters','pvp-1.1','verity'];
const empty=()=>({downloads:0,votes:0,sum:0,ratings:{},recent:{}});
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const validVisitor=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const summary=(s,v)=>({downloads:s.downloads,votes:s.votes,average:s.votes?s.sum/s.votes:0,mine:s.ratings[v]||0});
export function createHandler(store){return async request=>{
 try{
 const url=new URL(request.url);let visitor=url.searchParams.get('visitor');
 if(request.method==='POST'){
   if(request.headers.get('origin')&&request.headers.get('origin')!==url.origin)return response({error:'Origin'},403);
   const raw=await request.text();if(raw.length>1024)return response({error:'Too large'},413);
   let b;try{b=JSON.parse(raw)}catch{return response({error:'Bad JSON'},400)}
   if(!b||!validVisitor(b.visitor)||!ids.includes(b.pack)||!['rate','download'].includes(b.action)||(b.action==='rate'&&(!Number.isInteger(b.score)||b.score<1||b.score>5)))return response({error:'Invalid input'},400);
   visitor=b.visitor;let written=false;
   for(let i=0;i<12;i++){
     const old=await store.getWithMetadata(b.pack,{type:'json'}),s=old?.data??empty();
     if(b.action==='rate'){const prev=s.ratings[visitor]||0;if(prev===b.score){written=true;break}if(!prev)s.votes++;s.sum+=b.score-prev;s.ratings[visitor]=b.score;}
     else{const now=Date.now();for(const [k,t] of Object.entries(s.recent))if(now-t>=10000)delete s.recent[k];if(s.recent[visitor]){written=true;break}s.recent[visitor]=now;s.downloads++;}
     const result=await store.setJSON(b.pack,s,old?{onlyIfMatch:old.etag}:{onlyIfNew:true});if(result.modified){written=true;break}
   }
   if(!written)return response({error:'Retry'},503);
 }else if(request.method!=='GET')return response({error:'Method'},405);
 if(!validVisitor(visitor))return response({error:'Invalid visitor'},400);
 const entries=await Promise.all(ids.map(async id=>[id,summary(await store.get(id,{type:'json'})??empty(),visitor)]));return response(Object.fromEntries(entries));
 }catch{return response({error:'Storage unavailable'},503)}
}}
