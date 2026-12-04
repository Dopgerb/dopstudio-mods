import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
const HOUR=3600000,DAY=24*HOUR;
const reply=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...extra}});
const fail=(error,status=400,more={})=>reply({error,...more},status);
const visitorOK=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const clean=(s,min,max)=>typeof s==='string'&&s.trim().length>=min&&s.trim().length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)?s.trim():null;
const initial=()=>({entries:[],limits:{}});
const series=e=>e.seriesId||e.id;
const revision=e=>Number.isSafeInteger(e.revision)&&e.revision>0?e.revision:1;
const latest=(entries,root)=>entries.filter(e=>series(e)===root&&e.status==='approved').sort((a,b)=>revision(b)-revision(a))[0];
const diff=(a,b)=>{const key=i=>i.type+'/'+i.slug.toLowerCase(),old=new Set(a.items.map(key)),next=new Set(b.items.map(key));return {added:b.items.filter(i=>!old.has(key(i))),removed:a.items.filter(i=>!next.has(key(i))),profileChanged:a.game!==b.game||a.loader!==b.loader};};
function packInput(b){let title=clean(b.title,3,70),description=clean(b.description,10,1200),author=clean(b.author||'Аноним',1,32);if(!title||!description||!author||!['1.21.11','1.16.5','1.20.1'].includes(b.game)||!['fabric','forge','optifine'].includes(b.loader)||!Array.isArray(b.items)||b.items.length<1||b.items.length>60)return null;
 let items=[],seen=new Set();for(const i of b.items){if(!i||!['mod','resourcepack','shader'].includes(i.type)||typeof i.slug!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(i.slug)||(b.loader==='optifine'&&i.type==='mod'))return null;const k=i.slug.toLowerCase();if(seen.has(k))return null;seen.add(k);items.push({type:i.type,slug:i.slug});}return {title,description,author,game:b.game,loader:b.loader,items};}
const safeEntry=(e,privateFields=false)=>{const {owner,...rest}=e;if(privateFields)return rest;const {reason,...pub}=rest;return pub;};
function equal(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export function createWorkshopHandler(store,{adminKey,rateSecret=adminKey,now=()=>Date.now()}={}){return async(request,context={})=>{try{
 const url=new URL(request.url),action=url.searchParams.get('action')||'public';
 if(!adminKey||adminKey.length<24||!rateSecret)return fail('Мастерская ещё не настроена владельцем.',503);
 const auth=equal(request.headers.get('authorization'),`Bearer ${adminKey}`);
 const hash=(value)=>createHmac('sha256',rateSecret).update(value).digest('hex');
 const current=async()=>await store.get('state',{type:'json'})??initial();
 const limitInfo=(state,keys,t)=>{let histories=keys.map(k=>(state.limits[k]||[]).filter(x=>t-x<DAY).sort((a,b)=>a-b));let next=t;for(const h of histories){if(h.length)next=Math.max(next,h.at(-1)+HOUR);if(h.length>=5)next=Math.max(next,h[h.length-5]+DAY);}return {remaining:Math.max(0,5-Math.max(0,...histories.map(h=>h.length))),nextAt:next,allowed:next<=t};};
 const identity=(v)=>{if(!visitorOK(v))return null;const ip=context.ip;return {owner:hash('visitor:'+v),keys:[hash('visitor:'+v),...(typeof ip==='string'&&ip?[hash('ip:'+ip)]:[])]};};
 if(request.method==='GET'){
  let s=await current();if(action==='public')return reply({packs:s.entries.filter(e=>e.status==='approved').map(e=>safeEntry(e))});
  if(action==='admin'){if(!auth)return fail('Неверный ключ модератора.',401);return reply({entries:s.entries.map(e=>safeEntry(e,true))});}
  if(action==='mine'){const id=identity(url.searchParams.get('visitor'));if(!id)return fail('Некорректный идентификатор.');return reply({entries:s.entries.filter(e=>e.owner===id.owner).map(e=>safeEntry(e,true)),limit:limitInfo(s,id.keys,now())});}
  return fail('Неизвестный запрос.',404);
 }
 if(request.method!=='POST')return fail('Метод не поддерживается.',405);
 if(request.headers.get('origin')&&request.headers.get('origin')!==url.origin)return fail('Недопустимый источник.',403);
 if(Number(request.headers.get('content-length'))>18000)return fail('Слишком большая заявка.',413);
 let raw=await request.text();if(raw.length>18000)return fail('Слишком большая заявка.',413);let b;try{b=JSON.parse(raw)}catch{return fail('Неверный формат.');}if(!b||typeof b!=='object')return fail('Неверный формат.');
 const submit=action==='submit';if(!submit&&action!=='moderate')return fail('Неизвестный запрос.',404);
 const id=submit?identity(b.visitor):null,p=submit?packInput(b):null;
 if(submit&&(!id||!p))return fail('Проверь поля и список компонентов.');
 const parentId=submit&&b.parentId!=null?b.parentId:null;
 if(parentId!==null&&(typeof parentId!=='string'||!/^([a-f0-9-]{36})$/.test(parentId)))return fail('Некорректная предыдущая версия.');
 const notes=submit?clean(b.changelog||'',0,1000):'';
 if(submit&&notes===null)return fail('Описание изменений слишком длинное.');
 if(submit&&id.keys.length<2)return fail('Сервер не смог определить сетевой идентификатор. Повтори попытку.',503);
 if(!submit&&!auth)return fail('Нет доступа.',401);
 if(!submit&&(!['approved','rejected'].includes(b.status)||typeof b.id!=='string'||!/^([a-f0-9-]{36})$/.test(b.id)))return fail('Неверное решение.');
 const reason=!submit?clean(b.reason||'',0,500):null;if(!submit&&reason===null)return fail('Комментарий слишком длинный.');
 const t=now(),newId=randomUUID();
 for(let i=0;i<16;i++){
  const prev=await store.getWithMetadata('state',{type:'json'}),s=prev?.data??initial();let result;
  if(submit){for(const [k,h] of Object.entries(s.limits)){const a=h.filter(x=>t-x<DAY);if(a.length)s.limits[k]=a;else delete s.limits[k];}
   const limit=limitInfo(s,id.keys,t);if(!limit.allowed)return fail('Лимит отправки исчерпан.',429,{limit});
   if(s.entries.length>=1500)return fail('Очередь заполнена. Обратись к владельцу.',503);
   for(const k of id.keys)(s.limits[k]??=[]).push(t);
   let versionFields={seriesId:newId,revision:1,changelog:notes};
   if(parentId!==null){const parent=s.entries.find(e=>e.id===parentId);
    if(!parent||parent.owner!==id.owner||parent.status!=='approved')return fail('Обновлять можно только свою одобренную сборку.',403);
    const root=series(parent);
    if(latest(s.entries,root)?.id!==parent.id)return fail('Выбери последнюю опубликованную версию.',409);
    if(s.entries.some(e=>series(e)===root&&e.status==='pending'))return fail('Обновление уже на проверке.',409);
    versionFields={seriesId:root,parentId:parent.id,revision:revision(parent)+1,changelog:notes,changes:diff(parent,p)};
   }
   const entry={id:newId,owner:id.owner,...p,...versionFields,status:'pending',createdAt:t,reason:''};s.entries.unshift(entry);result={entry:safeEntry(entry,true),limit:limitInfo(s,id.keys,t)};
  }else{const entry=s.entries.find(e=>e.id===b.id);if(!entry)return fail('Заявка не найдена.',404);if(b.status==='approved'&&entry.status!=='approved'&&entry.parentId){const parent=latest(s.entries,series(entry));if(!parent||parent.id!==entry.parentId)return fail('Предыдущая версия уже изменилась. Нужна новая заявка.',409);}
   entry.status=b.status;entry.reason=reason;entry.reviewedAt=t;result={entry:safeEntry(entry,true)};}
  const put=await store.setJSON('state',s,prev?{onlyIfMatch:prev.etag}:{onlyIfNew:true});if(put.modified)return reply(result,submit?201:200);
 }
 return fail('Сервер занят, попробуй повторить.',503);
 }catch{return fail('Хранилище недоступно. Заявка не подтверждена.',503)}};}
