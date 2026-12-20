const {test}=require('node:test');const assert=require('node:assert/strict');
const ops=require('../api/ops/[route].js');
function res(){return {headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};}
test('proxy only forwards approved routes and never unauthenticated calls',async()=>{
 const old=global.fetch;let called=false;global.fetch=async()=>{called=true;};
 try{let r=res();await ops({method:'GET',query:{route:'https://evil.example'},headers:{}},r);assert.equal(r.code,404);
 r=res();await ops({method:'GET',query:{route:'ops-business-session'},headers:{}},r);assert.equal(r.code,401);assert.equal(called,false);}finally{global.fetch=old;}
});
test('operations proxy retains bearer, method, body, and upstream error',async()=>{
 const old=global.fetch;const calls=[];global.fetch=async(url,options)=>{calls.push({url,options});return{status:409,json:async()=>({error:'concurrent update'})};};
 try{const r=res();await ops({method:'POST',query:{route:'ops-update-activation-request'},headers:{authorization:'Bearer test-token'},body:{id:'activation',action:'contacted'}},r);
 assert.equal(r.code,409);assert.equal(calls[0].url,'https://araf.company/api/ops-update-activation-request');assert.equal(calls[0].options.headers.Authorization,'Bearer test-token');assert.equal(JSON.parse(calls[0].options.body).action,'contacted');assert.equal(calls[0].options.headers.Origin,undefined);}finally{global.fetch=old;}
});
test('public activation endpoint cannot bypass operations administrator verification',async()=>{
 const old=global.fetch;let calls=0;global.fetch=async()=>{calls++;return{ok:true,json:async()=>({ok:true,admin:{active:true,role:'employee'}})};};
 try{const r=res();await ops({method:'POST',query:{route:'create-business-lead'},headers:{authorization:'Bearer test-token'},body:{entity_name:'test'}},r);assert.equal(r.code,403);assert.equal(calls,1);}finally{global.fetch=old;}
});
