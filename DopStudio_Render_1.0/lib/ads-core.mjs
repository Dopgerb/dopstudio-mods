import {timingSafeEqual} from 'node:crypto';
const ids=['top','bottom'],themes=['forest','slate','amber'];
const empty=()=>({contact:'',slots:{top:null,bottom:null}});
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const error=(msg,status=400)=>reply({error:msg},status);
function auth(req,key){if(typeof key!=='string'||key.length<24)return false;const a=Buffer.from(req.headers.get('authorization')||''),b=Buffer.from('Bearer '+key);return a.length===b.length&&timingSafeEqual(a,b)}
function clean(s,max){return typeof s==='string'&&s.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(s)?s.trim():null}
function safeUrl(s){if(s==='')return '';if(typeof s!=='string'||s.length>500||/[\s\\\x00-\x1f]/.test(s))return null;try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password&&u.hostname.includes('.')&&u.port===''?u.href:null}catch{return null}}
function slot(v){if(v===null)return null;if(!v||typeof v!=='object'||typeof v.enabled!=='boolean')throw Error('Неверные данные баннера.');let sponsor=clean(v.sponsor,70),title=clean(v.title,90),description=clean(v.description,240),cta=clean(v.cta,35),url=safeUrl(v.url),theme=themes.includes(v.theme)?v.theme:null;if(!sponsor||!title||!description||!cta||!url||!theme)throw Error('Заполни рекламодателя, заголовок, описание, кнопку, HTTPS-ссылку и оформление.');let expiresAt=null;if(v.expiresAt!==null&&v.expiresAt!==''){if(typeof v.expiresAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v.expiresAt)||!Number.isFinite(Date.parse(v.expiresAt)))throw Error('Неверный срок показа.');expiresAt=v.expiresAt}return {enabled:v.enabled,sponsor,title,description,cta,url,theme,expiresAt}}
function publicState(data,now){const slots={};for(const id of ids){const v=data.slots?.[id];slots[id]=v?.enabled&&(!v.expiresAt||Date.parse(v.expiresAt)>now)?v:null}return {slots,contact:data.contact||''}}
export function createAdsHandler(store,{adminKey,now=()=>Date.now()}={}){return async req=>{try{
 const url=new URL(req.url),admin=url.searchParams.get('action')==='admin';
 if(req.method==='GET'){if(!admin)return reply(publicState(await store.get('state',{type:'json'})??empty(),now()));if(!auth(req,adminKey))return error('Неверный ключ модератора.',401);const old=await store.getWithMetadata('state',{type:'json'});return reply({state:old?.data??empty(),revision:old?.etag??null})}
 if(req.method!=='POST'||!admin)return error('Метод не поддерживается.',405);
 if(!auth(req,adminKey))return error('Нет доступа.',401);
 if(req.headers.get('origin')!==url.origin)return error('Недопустимый источник.',403);
 const raw=await req.text();if(raw.length>12000)return error('Слишком большой запрос.',413);let b;try{b=JSON.parse(raw)}catch{return error('Неверный JSON.')}
 if(!b||typeof b!=='object'||!b.state||!b.state.slots||(b.revision!==null&&typeof b.revision!=='string'))return error('Неверный формат.');
 let state;try{const contact=safeUrl(b.state.contact);if(contact===null)throw Error('Контакт должен быть публичной HTTPS-ссылкой.');state={contact,slots:{top:slot(b.state.slots.top),bottom:slot(b.state.slots.bottom)}}}catch(e){return error(e.message)}
 const old=await store.getWithMetadata('state',{type:'json'});if((old?.etag??null)!==b.revision)return error('Реклама уже изменена. Обнови данные перед сохранением.',409);
 const put=await store.setJSON('state',state,old?{onlyIfMatch:old.etag}:{onlyIfNew:true});if(!put.modified)return error('Реклама уже изменена. Обнови данные.',409);
 const current=await store.getWithMetadata('state',{type:'json'});return reply({state:current.data,revision:current.etag})
 }catch{return error('Хранилище рекламы недоступно.',503)}}}
