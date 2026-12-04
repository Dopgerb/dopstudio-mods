import assert from 'node:assert/strict';import {createWorkshopHandler} from './workshop-core.mjs';
let value=null,rev=0,t=1800000000000;const store={async get(){return structuredClone(value)},async getWithMetadata(){return value?{data:structuredClone(value),etag:String(rev)}:null},async setJSON(k,v,o){if(o.onlyIfNew?value!==null:o.onlyIfMatch!==String(rev))return {modified:false};value=structuredClone(v);rev++;return {modified:true}}};const adminKey='test-secret-which-is-long-enough-123';const handler=createWorkshopHandler(store,{adminKey,now:()=>t});const v='a'.repeat(32),v2='b'.repeat(32),ip='192.0.2.1',base={visitor:v,title:'Test pack',description:'This is a test pack.',game:'1.21.11',loader:'fabric',items:[{type:'mod',slug:'sodium'}]};async function call(action,body,admin=false,network=ip,visitor=v){let r=await handler(new Request('https://example.test/.netlify/functions/workshop?action='+action+'&visitor='+visitor,{method:body?'POST':'GET',headers:admin?{authorization:'Bearer '+adminKey}:{},body:body?JSON.stringify(body):undefined}),{ip:network});return [r.status,await r.json()]}
let [s,a]=await call('submit',base);assert.equal(s,201);const id=a.entry.id;assert.equal((await call('public'))[1].packs.length,0);assert.equal((await call('admin'))[0],401);assert.equal((await call('moderate',{id,status:'approved'}))[0],401);assert.equal((await call('submit',base))[0],429);assert.equal((await call('submit',{...base,visitor:v2}))[0],429);assert.equal((await call('submit',base,false,'192.0.2.2'))[0],429);
assert.equal((await call('moderate',{id,status:'approved',reason:'OK'},true))[0],200);assert.equal((await call('public'))[1].packs.length,1);assert.equal((await call('mine'))[1].entries[0].reason,'OK');assert.equal((await call('mine',null,false,ip,v2))[1].entries.length,0);assert.equal((await call('moderate',{id,status:'rejected',reason:'No'},true))[0],200);assert.equal((await call('public'))[1].packs.length,0);
for(let i=0;i<4;i++){t+=3600000;assert.equal((await call('submit',base))[0],201)}t+=3600000;assert.equal((await call('submit',base))[0],429);t+=19*3600000;assert.equal((await call('submit',base))[0],201);assert.equal((await call('submit',{...base,items:[{type:'mod',slug:'https://evil.com'}]}))[0],400);assert.equal((await call('submit',{...base,loader:'optifine'}))[0],400);assert.equal((await call('submit',base,false,''))[0],503);
t+=3600000;let r=await Promise.all([call('submit',base),call('submit',base)]);assert.deepEqual(r.map(x=>x[0]).sort(),[201,429]);console.log('PASS: moderation authorization, publication, rejection, privacy, hourly and daily limit, network/browser enforcement, validation, concurrent submission');


// Separate versioning scenario, resetting test state only.
value=null;rev=0;t+=48*3600000;
let [vstatus,vfirst]=await call('submit',base);assert.equal(vstatus,201);const root=vfirst.entry.id;
assert.equal((await call('moderate',{id:root,status:'approved'},true))[0],200);
t+=3600000;
assert.equal((await call('submit',{...base,visitor:v2,parentId:root},false,'192.0.2.2'))[0],403);
const changed={...base,parentId:root,changelog:'New armor HUD',items:[{type:'mod',slug:'armor-hud-mod'}]};
let [uStatus,u]=await call('submit',changed);assert.equal(uStatus,201);assert.equal(u.entry.revision,2);assert.equal(u.entry.changes.added[0].slug,'armor-hud-mod');assert.equal(u.entry.changes.removed[0].slug,'sodium');
assert.equal((await call('public'))[1].packs.length,1);assert.equal((await call('submit',changed))[0],429);
t+=3600000;assert.equal((await call('submit',changed))[0],409);
assert.equal((await call('moderate',{id:u.entry.id,status:'approved'}))[0],401);
assert.equal((await call('moderate',{id:u.entry.id,status:'approved'},true))[0],200);
assert.equal((await call('public'))[1].packs.length,2);
assert.equal((await call('submit',changed))[0],409);
const [thirdStatus,third]=await call('submit',{...changed,parentId:u.entry.id});assert.equal(thirdStatus,201);assert.equal(third.entry.revision,3);
assert.equal((await call('moderate',{id:third.entry.id,status:'rejected'},true))[0],200);assert.equal((await call('public'))[1].packs.length,2);
console.log('PASS: approved archive, owner checks, shared limits, changelog, stale and duplicate updates, rejected revision preserves public release');
