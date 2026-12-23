// Run with Playwright + Chromium installed. All network requests are intercepted.
// Optional argument is the root of a checkout before this change.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{PGlite}=require('@electric-sql/pglite');
const {setup,migration,asUser,uid}=require('./orders-fixture.cjs');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const mock=`
const call=body=>fetch('/local/'+(body.table||body.rpc),{method:'POST',body:JSON.stringify(body)}).then(r=>r.json());
window.sb=window.opsAuth={auth:{getSession:async()=>({data:{session:{access_token:'synthetic'}}}),onAuthStateChange(){}},
rpc:(rpc,payload)=>call({rpc,payload}),from(table){
const op={table,filters:[]},q={then:(ok,fail)=>call(op).then(ok,fail)};
for(const method of ['eq','is','in','range','order','select','maybeSingle','single','update','insert'])q[method]=(...args)=>{
if(['eq','is','in'].includes(method))op.filters.push([method,...args]);else op[method]=args;return q;};
return q;}};`;
const ident=s=>{assert.match(s,/^[a-z0-9_]+$/);return '"'+s+'"';};
async function backend(db,op,user){
 const sql=(q,args=[])=>asUser(db,user,q,args);
 const p=op.payload||{};
 if(op.rpc){
   if(op.rpc==='ops_v2_list_messages'||op.rpc.startsWith('ops_v2_legal_'))return [];
   const params=Object.keys(p).map((name,i)=>ident(name)+'=>$'+(i+1));
   return (await sql('select '+ident(op.rpc)+'('+params.join(',')+') as result',Object.values(p)))[0].result;
 }
 const values=[],add=v=>{values.push(typeof v==='object'&&v!==null?JSON.stringify(v):v);return '$'+values.length;};
 const t=ident(op.table),row=op.update?.[0]||op.insert?.[0],keys=Object.keys(row||{}).map(ident);
 let q='select * from '+t;
 if(op.update)q='update '+t+' set '+keys.map((k,i)=>k+'='+add(Object.values(row)[i])).join(',');
 if(op.insert)q='insert into '+t+'('+keys.join(',')+') values('+Object.values(row).map(add).join(',')+')';
 if(op.filters.length)q+=' where '+op.filters.map(([m,k,v])=>ident(k)+(m==='is'?' is null':m==='in'?' in ('+v.map(add).join(',')+')':'='+add(v))).join(' and ');
 if(row)q+=' returning *';
 else if(op.range)q+=' order by created_at desc,id desc limit '+(op.range[1]-op.range[0]+1)+' offset '+op.range[0];
 const rows=(await sql('with result as ('+q+') select to_jsonb(result) as item from result',values)).map(x=>x.item);
 return op.single||op.maybeSingle?rows[0]||null:rows;
}
async function run(browser,root,old){
 const db=new PGlite(),errors=[],calls=[],stats=[];
 const page=await browser.newPage({viewport:{width:1366,height:850}});
 let user=1,fail=false;
 try{
 await setup(db);
 if(!old){
   await db.exec('alter policy fixture on public.request_delete_requests to anon');
   await db.exec('alter policy fixture on public.support_tickets to anon; create policy support_read on public.support_tickets for select to authenticated using(true)');
   await db.exec(migration);
   await db.exec(fs.readFileSync(path.join(root,'supabase/ops-v2-close-ticket.sql'),'utf8'));
   await db.exec(fs.readFileSync(path.join(root,'supabase/ops-v2-pending-read.sql'),'utf8'));
 }
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),name=url.pathname.split('/').at(-1);
  if(url.pathname==='/index.html')return route.fulfill({contentType:'text/html',body:html});
  if(name==='supabase.js')return route.fulfill({contentType:'application/javascript',body:mock});
  if(url.host!=='sandbox.test')return route.fulfill({status:200,body:'',contentType:req.resourceType()==='stylesheet'?'text/css':'application/javascript'});
  const entry={name,db:0,server:0};calls.push(entry);
  await wait(35);
  const start=performance.now();
  let reply={ok:true,entities:[],usage:[],requests:[]};
  if(name==='ops-business-session')reply={ok:true,admin:{active:true,employee_id:user===1?'a':'m',display_name:'Test',role:user===1?'admin':'manager'},user:{id:uid(user)}};
  if(url.pathname.startsWith('/local/')){
    const op=req.postDataJSON();entry.write=!!(op.update||op.insert||op.rpc==='ops_v2_close_ticket'||op.rpc==='ops_v2_delete_request'||op.rpc==='approve_and_delete_service_request');
    const d=performance.now();
    try{
      if(fail&&entry.write){fail=false;reply={error:{message:'اختبار رفض الحفظ'}};}
      else reply={data:await backend(db,op,user)};
    }catch(e){errors.push(name+' '+e.message);reply={error:{message:e.message}};}
    entry.db=performance.now()-d;
  }
  const body=JSON.stringify(reply);entry.server=performance.now()-start;
  await wait(35);await route.fulfill({contentType:'application/json',body});
 });
 await page.goto('https://sandbox.test/index.html#/requests');
 await page.waitForFunction(()=>window.ARAF_READY,null,{timeout:12000});
 await page.waitForSelector('.crow');
 const perform=async(name,prepare,button='[data-a="liveSave"]')=>{
   await page.evaluate(prepare);await page.waitForTimeout(450);
   const mark=calls.length;
   const timing=await page.evaluate(async selector=>{
     const b=document.querySelector(selector);if(!b)throw Error('missing '+selector);
     const start=performance.now();b.click();await Promise.resolve();
     const feedback=b.getAttribute('aria-busy')==='true',busyMs=performance.now()-start;
     const framePromise=new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.now()-start)));
     while(LIVE.pending.size)await new Promise(resolve=>setTimeout(resolve,5));
     const ms=Math.round(performance.now()-start);return {feedback,busy:feedback?Math.round(busyMs):null,frame:feedback?Math.round(await framePromise):null,ms};
   },button);
   await page.waitForTimeout(350);
   const ops=calls.slice(mark),write=ops.find(x=>x.write);
   const toast=await page.evaluate(()=>document.querySelector('.toast:last-child')?.textContent);
   if(!write||errors.length||/تعذر|لم يؤكد|تغير|تغيّر|راجع/.test(toast))throw Error(JSON.stringify({name,ops,errors,toast}));
   stats.push({name,...timing,network:ops.filter(o=>!o.name.includes('legal')).length,db:+write.db.toFixed(2),server:+(write.server-write.db).toFixed(2)});
   if(!old){assert.ok(timing.feedback);assert.ok(ops.length<=2);assert.ok(!ops.some(x=>x.name.includes('ops-business')));}
 };
 await perform('assign',()=>{A.assign({dataset:{id:'r'}});A.pickEmp({dataset:{id:'e'}})},'[data-a="doAssign"]');
 await perform('reassign',()=>{A.assign({dataset:{id:'r'}});A.pickEmp({dataset:{id:'m'}})},'[data-a="doAssign"]');
 await perform('status',()=>{A.statusModal({dataset:{id:'r'}});document.querySelector('#liveState').value='progress'});
 await perform('note',()=>{openReq('r');document.querySelector('#noteBox').value='synthetic'},'[data-a="addNote"]');
 await perform('close',()=>{A.closeReq({dataset:{id:'r'}});document.querySelector('#liveComment').value='synthetic close'});
 assert.equal(await page.evaluate(()=>REQ('r').notes.length),2);
 await perform('reopen',()=>{},'[data-a="reopen"]');
 await perform('price',()=>{A.quote({dataset:{id:'r'}});document.querySelector('#livePrice').value='210'});
 await perform('category',()=>{A.changeService({dataset:{id:'r'}});const input=document.querySelector('#liveSv,#liveService');input.value=input.id==='liveSv'?'memo':'direct:memo';input.onchange();document.querySelector('#liveServiceReason').value='synthetic'});
 await perform('delete-request',()=>{askDelete(REQ('r'));document.querySelector('#liveDeleteReason').value='synthetic'});
 if(!old){
   await page.evaluate(async()=>{closeDrawer();await LIVE.refresh(['requests','deletes'],true)});
   const marker='.crow[data-id="r"] .delete-marker';
   assert.match(await page.innerText(marker),/بانتظار اعتماد الحذف/);
   await page.reload();await page.waitForFunction(()=>window.ARAF_READY);
   assert.match(await page.innerText(marker),/بانتظار اعتماد الحذف/);
   user=3;
   await page.reload();await page.waitForFunction(()=>window.ARAF_READY);
   assert.match(await page.innerText(marker),/اعتماد الحذف/);
   assert.doesNotMatch(await page.innerText(marker),/بانتظار/);
 }else{user=3;await page.evaluate(async()=>{ME=(await LIVE.store.verify()).id;closeDrawer()});}
 await perform('approve',()=>askDelete(REQ('r')));
 assert.equal(await page.evaluate(()=>!!REQ('r')),false);
 await page.setViewportSize({width:390,height:844});
 await perform('external',()=>{quickAdd('ext',{kind:'cases'});document.querySelector('#qName').value='Synthetic';document.querySelector('#qPhone').value='0500000000'},'[data-a="qaSave"]');
 if(!old){
   await page.waitForFunction(()=>S.route==='cases');
   assert.equal(await page.evaluate(()=>REQUESTS.find(r=>r.customer==='Synthetic').price),3800);
   await page.evaluate(()=>{quickAdd('case');$('#qName').value='Synthetic 2';$('#qPhone').value='0500000000';$('#qSv').value='custom_case';$('#qSv').onchange();$('#qCustom').value='قضية خاصة';$('#qPrice').value='0'});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   fail=true;await page.click('[data-a="qaSave"]');await page.waitForFunction(()=>!LIVE.pending.size);
   assert.equal(await page.inputValue('#qCustom'),'قضية خاصة');
   await page.evaluate(()=>{const b=$('[data-a="qaSave"]');b.click();b.click()});
   await page.waitForFunction(()=>!LIVE.pending.size);
   assert.deepEqual(await page.evaluate(()=>REQUESTS.filter(r=>r.customer==='Synthetic 2').map(r=>[r.priced,r.price,r.source])),[[true,0,'whatsapp']]);
   await page.waitForTimeout(5200);assert.equal(calls.filter(c=>c.name.includes('legal')).length,0);
   await page.reload();await page.waitForFunction(()=>window.ARAF_READY);
   assert.equal(await page.evaluate(()=>!!REQ('r')),false);
   await page.evaluate(()=>{S.tkF='open';go('support')});
   await page.locator('[data-a="openTicket"][data-id="ticket"]').click();
   const button=page.locator('[data-a="tkClose"]');
   fail=true;await button.click();
   await page.waitForFunction(()=>!LIVE.pending.size);
   assert.equal(await page.evaluate(()=>TICKETS.find(t=>t.id==='ticket').status),'open');
   assert.ok(await button.isVisible());
   await button.click();
   await page.waitForFunction(()=>!LIVE.pending.size && TICKETS.find(t=>t.id==='ticket')?.status==='closed',null,{timeout:5000});
   await page.reload();await page.waitForFunction(()=>window.ARAF_READY);
   assert.equal(await page.evaluate(()=>TICKETS.find(t=>t.id==='ticket')?.status),'closed');
   assert.equal(calls.filter(c=>c.name==='ops_v2_close_ticket').length,2);
   assert.equal(calls.filter(c=>c.name==='support_tickets'&&c.write).length,0);
   await page.locator('[data-k="tkF"][data-v="closed"]').click();
   assert.match(await page.innerText('[data-a="openTicket"][data-id="ticket"]'),/مغلقة/);
   console.log('Verified pending after sync + reload + other manager, approval, and mobile close + reload without updated_at');
 }
 assert.deepEqual(errors,[]);
 console.log(old?'base':'candidate',JSON.stringify(stats), 'checker',calls.filter(c=>c.name.includes('legal')).length);
 }catch(e){console.error(errors,stats,await page.locator('body').innerText().then(x=>x.slice(-350)));throw e;}
 finally{await page.close();await db.close();}
}
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'});
try{if(process.argv[2])await run(browser,process.argv[2],true);await run(browser,path.resolve(__dirname,'../..'),false);}
finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
