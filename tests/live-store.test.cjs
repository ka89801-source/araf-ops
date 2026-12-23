const { test } = require('node:test');
const assert = require('node:assert/strict');
const { LiveStore } = require('../araf-ops-src/live-store.js');
function mockDB(handler){
 const calls=[];return {calls,from(table){const op={table,filters:[]};calls.push(op);const q={};
  for(const name of ['select','order','range','eq','is','update','insert','maybeSingle','single'])q[name]=(...args)=>{if(['eq','is'].includes(name))op.filters.push([name,...args]);else op[name]=args;return q;};
  q.then=(resolve,reject)=>Promise.resolve().then(()=>handler(op)).then(resolve,reject);return q;
 },rpc:async(name,payload)=>{calls.push({rpc:name,payload});return handler({rpc:name,payload});}};
}
const admin={id:'e1',name:'Operator',role:'admin'};
function store(db){const s=new LiveStore(db,null,async()=>({ok:true,user:{id:'auth1'},admin:{active:true,employee_id:'e1',display_name:'Operator',role:'admin'}}));s.user=admin;return s;}
test('session is verified by existing API, not editable local storage',async()=>{const s=store(mockDB(()=>({})));assert.equal((await s.verify()).id,'e1');s.api=async()=>({ok:true,admin:{active:false},user:{id:'a'}});await assert.rejects(s.verify());});
test('loads every page beyond Supabase default cap',async()=>{const db=mockDB(op=>({data:Array.from({length:op.range[0]<1000?500:201},(_,i)=>({id:op.range[0]+i}))}));const rows=await store(db).all('service_requests');assert.equal(rows.length,1201);assert.deepEqual(db.calls.map(c=>c.range),[[0,499],[500,999],[1000,1499]]);});
test('employee scope uses the original assigned_to filter',async()=>{const db=mockDB(()=>({data:[]})),s=store(db);s.user={id:'e2',role:'employee'};await s.requests();assert.deepEqual(db.calls[0].filters,[['eq','assigned_to','e2']]);});
test('manager can see and assign unassigned requests with the verified role',async()=>{
 const db=mockDB(op=>op.update?{data:{id:'r1',...op.update[0]}}:{data:[]}),s=store(db);
 s.user={id:'e3',role:'manager'};await s.requests();assert.deepEqual(db.calls[0].filters,[]);
 s.rows.r1={id:'r1',status:'new',assigned_to:null,updated_at:'old'};
 const result=await s.assignRequest('r1','e2');assert.equal(result.data.assigned_to,'e2');assert.equal(result.data.assigned_by,'e3');assert.equal(result.data.status,'assigned');
});
test('employee cannot reassign their own request or access another employee request',async()=>{
 const db=mockDB(()=>({})),s=store(db);s.user={id:'e2',role:'employee'};s.rows.r1={id:'r1',assigned_to:'e2'};
 await assert.rejects(s.assignRequest('r1','e3'),/للإدارة/);
 await assert.rejects(s.patchRequest('r1',{assigned_to:'e3'}),/للإدارة/);
 s.rows.r1.assigned_to='e3';await assert.rejects(s.patchRequest('r1',{status:'done'}),/غير مسند/);assert.equal(db.calls.length,0);
});
test('assignment tolerates an unrelated concurrent edit, preserving the newer notes',async()=>{
 let writes=0;const latest={id:'r1',status:'new',assigned_to:null,updated_at:'newer',notes:[{text:'Concurrent note'}]};
 const db=mockDB(op=>op.table==='request_activity_log'?{}:!op.update?{data:latest}:++writes===1?{data:null}:{data:{...latest,...op.update[0]}}),s=store(db);
 s.rows.r1={id:'r1',status:'new',assigned_to:null,updated_at:'old',notes:[]};const result=await s.assignRequest('r1','e2');
 assert.equal(writes,2);assert.equal(result.data.notes[0].text,'Concurrent note');assert.equal(result.data.assigned_to,'e2');
 assert.deepEqual(db.calls[2].filters,[['eq','id','r1'],['eq','updated_at','newer']]);assert.equal(db.calls[2].update[0].notes,undefined);
});
test('assignment does not overwrite a competing assignment or state change',async()=>{
 for(const latest of [{assigned_to:'e3'},{status:'done'},{assigned_at:'new-assignment'}]){
  const db=mockDB(op=>op.update?{data:null}:{data:{id:'r1',status:'new',assigned_to:null,updated_at:'newer',...latest}}),s=store(db);
  s.rows.r1={id:'r1',status:'new',assigned_to:null,updated_at:'old'};
  await assert.rejects(s.assignRequest('r1','e2'),/تغيّر إسناد الطلب أو حالته/);assert.equal(db.calls.filter(c=>c.update).length,1);
 }
});
test('assignment does not retry denied writes, and retries version conflicts at most once',async()=>{
 const denied=mockDB(()=>({error:{message:'denied'}})),s=store(denied);s.rows.r1={id:'r1',status:'new'};
 await assert.rejects(s.assignRequest('r1','e2'),/denied/);assert.equal(denied.calls.length,1);
 const conflict=mockDB(op=>op.update?{data:null}:{data:{id:'r1',status:'new',updated_at:'newer'}});s.db=conflict;
 await assert.rejects(s.assignRequest('r1','e2'),/تغيّر الطلب/);assert.equal(conflict.calls.filter(c=>c.update).length,2);
});
test('successful write uses original fields, existing version, then audit',async()=>{const db=mockDB(op=>op.table==='request_activity_log'?{}:{data:{id:'r1',updated_at:'new',status:'done'}}),s=store(db);s.rows.r1={id:'r1',updated_at:'old'};await s.patchRequest('r1',{status:'done',closed_by:'e1'});assert.deepEqual(db.calls[0].filters,[['eq','id','r1'],['eq','updated_at','old']]);assert.equal(s.rows.r1.status,'done');assert.equal(db.calls[1].table,'request_activity_log');});
test('RLS/permission error never updates the displayed store',async()=>{const db=mockDB(()=>({error:{message:'denied'}})),s=store(db);s.rows.r1={id:'r1',status:'new',updated_at:'old'};await assert.rejects(s.patchRequest('r1',{status:'done'}),/denied/);assert.equal(s.rows.r1.status,'new');assert.equal(db.calls.length,1);});
test('concurrent update returns conflict instead of overwriting notes',async()=>{const s=store(mockDB(()=>({data:null})));s.rows.r1={id:'r1',notes:[{text:'first'}],updated_at:'old'};await assert.rejects(s.addNote('r1','second'),/تغيّر/);assert.equal(s.rows.r1.notes.length,1);});
test('note preserves existing metadata and original notes contract',async()=>{const db=mockDB(op=>({data:{id:'r1',...op.update?.[0]}})),s=store(db);s.rows.r1={id:'r1',notes:[{by:'Old',text:'first',extra:true}],updated_at:'old'};await s.addNote('r1','second');const notes=db.calls[0].update[0].notes;assert.equal(notes[0].extra,true);assert.equal(notes[1].by_id,'e1');assert.equal(notes[1].by,'Operator');});
test('audit failure is reported separately after a successful save',async()=>{const s=store(mockDB(op=>op.table==='request_activity_log'?{error:{message:'audit failure'}}:{data:{id:'r1',status:'done'}}));s.rows.r1={updated_at:'old'};const r=await s.patchRequest('r1',{status:'done'},'status_change','test',{deferAudit:false});assert.ok(r.warning);assert.equal(s.rows.r1.status,'done');});
test('deletion uses the authenticated approval RPC and forbids self approval',async()=>{const db=mockDB(()=>({data:{deleted:true,id:'r1'}})),s=store(db);s.auth=db;await assert.rejects(s.approveDelete({id:'d',request_id:'r1',status:'pending',requested_by:'e1'}));assert.equal(db.calls.length,0);await s.approveDelete({id:'d',request_id:'r1',status:'pending',requested_by:'e2'});assert.equal(db.calls[0].rpc,'ops_v2_delete_request');});
test('support conversion calls authenticated RPC and validates price',async()=>{const db=mockDB(()=>({data:{ok:true}})),s=store(db);await assert.rejects(s.convertTicket('t1','consultation','Consult',-1,'paid'));await s.convertTicket('t1','consultation','Consult',100,'paid');assert.equal(db.calls[0].rpc,'ops_v2_convert_ticket');assert.equal(db.calls[0].payload.p_converted_by,undefined);});
test('new rows keep database-generated request IDs',async()=>{const db=mockDB(op=>({data:{...op.insert[0],id:'server-id'}})),s=store(db);const row=await s.insert('service_requests',{customer_name:'Test'});assert.equal(row.id,'server-id');assert.equal(db.calls[0].insert[0].id,undefined);});
test('assignment returns the saved row without waiting for audit; audit errors still surface',async()=>{
 let finishAudit;const waiting=new Promise(resolve=>finishAudit=resolve);
 const db=mockDB(op=>op.table==='request_activity_log'?waiting:{data:{id:'r1',assigned_to:'e2',updated_at:'new'}}),s=store(db);s.rows.r1={id:'r1',updated_at:'old'};
 const result=await s.patchRequest('r1',{assigned_to:'e2'},'assign','Assign',{deferAudit:true});
 assert.equal(result.data.assigned_to,'e2');assert.ok(result.audit instanceof Promise);
 finishAudit({error:{message:'audit unavailable'}});assert.match(await result.audit,/تعذر تسجيل النشاط/);
});
test('v2 messages use authenticated RPC and page through the private inbox',async()=>{
 const calls=[],s=store(mockDB(()=>{throw new Error('anonymous client must not be used')}));
 s.auth={rpc:async(name,payload)=>{calls.push({name,payload});return {data:payload.p_before?[]:Array.from({length:200},(_,i)=>({id:String(300-i)}))};}};
 assert.equal((await s.messages()).length,200);assert.equal(calls[1].payload.p_before,'101');
 s.auth.rpc=async(name,payload)=>({data:{id:'server-id',...payload}});
 assert.equal((await s.sendMessage('e2',' Subject ',' Message ',true,'nonce')).p_body,'Message');
 await assert.rejects(async()=>s.sendMessage('e1','x','x',false,'n'),/موظفًا آخر/);
});
test('v2 unavailable schema is explicit and message failures never look successful',async()=>{
 const s=store(mockDB(()=>({})));s.auth={rpc:async()=>({error:{code:'PGRST202',message:'missing function'}})};
 await assert.rejects(s.messages(),/بانتظار تفعيل/);
 await assert.rejects(s.sendMessage('e2','Subject','Body',false,'nonce'),/بانتظار تفعيل/);
});
test('urgent notification sends only the saved message ID and requires provider acceptance',async()=>{
 const s=store(mockDB(()=>{throw Error('notification must not write directly')})),calls=[];
 s.api=async(route,payload)=>{calls.push({route,payload});return {ok:true,id:payload.id,email_status:'accepted'}};
 const id='9223372036854775807';await s.notifyUrgentMessage(id);
 assert.deepEqual(calls,[{route:'ops-notify-urgent-message',payload:{id}}]);
 for(const result of [{},{ok:true,id:'wrong',email_status:'accepted'},{ok:true,id,email_status:'pending'}]){
  s.api=async()=>result;await assert.rejects(s.notifyUrgentMessage(id),/لم تؤكد/);
 }
 s.api=async()=>{throw Error('البريد غير مفعّل')};await assert.rejects(s.notifyUrgentMessage(id),/البريد غير مفعّل/);
 s.user=null;await assert.rejects(s.notifyUrgentMessage(id),/سجّل الدخول/);
});
test('entity deletion requires admin role, exact confirmation and server response',async()=>{
 const calls=[],s=store(mockDB(()=>{throw new Error('anonymous client must not be used')}));s.auth={rpc:async(name,payload)=>{calls.push({name,payload});return {data:{ok:true,entity_id:'org'}};}};
 await assert.rejects(async()=>s.deleteEntity({id:'org',code:'TEST'},'WRONG'),/رمز المنشأة/);assert.equal(calls.length,0);
 s.user={id:'e2',role:'employee'};await assert.rejects(async()=>s.deleteEntity({id:'org',code:'TEST'},'TEST'),/للإدارة/);
 s.user=admin;await s.deleteEntity({id:'org',code:'TEST',updated_at:'version'},'TEST');
 assert.equal(calls[0].name,'ops_v2_delete_entity');assert.equal(calls[0].payload.p_expected_updated_at,'version');
});

test('priced request closes without waiting for audit and preserves price/payment',async()=>{
 const row={id:'r1',status:'progress',price:875,payment_status:'manual_pending',updated_at:'priced'};
 row.notes=[{text:'existing note',extra:true}];
 const db=mockDB(op=>{if(op.table==='request_activity_log')return new Promise(()=>{});if(Object.hasOwn(op.update[0],'closing_note'))return {error:{message:"Could not find the 'closing_note' column of 'service_requests' in the schema cache"}};return {data:{...row,...op.update[0]}}}),s=store(db);s.rows.r1={...row};
 const result=await s.closeRequest('r1','done','تم تنفيذ الخدمة');
 assert.equal(result.data.status,'done');assert.equal(result.data.price,875);assert.equal(result.data.payment_status,'manual_pending');
 assert.equal(result.data.closed_by,'e1');assert.equal(result.data.closing_note,undefined);assert.ok(result.audit instanceof Promise);
 assert.deepEqual(result.data.notes[0],row.notes[0]);assert.equal(result.data.notes.length,2);
 assert.deepEqual(result.data.notes[1],{by:'Operator',by_id:'e1',at:result.data.closed_at,text:'تم تنفيذ الخدمة',kind:'closure',closure_status:'done'});
 assert.deepEqual(db.calls[0].filters,[['eq','id','r1'],['eq','updated_at','priced']]);
});
test('closing retries only an unrelated concurrent edit with current version and notes',async()=>{
 let writes=0;const row={id:'r1',status:'progress',price:875,payment_status:'manual_pending',updated_at:'old'};
 const latest={...row,updated_at:'new',notes:[{text:'new note'}]};
 const db=mockDB(op=>op.table==='request_activity_log'?{}:!op.update?{data:latest}:++writes===1?{data:null}:{data:{...latest,...op.update[0]}}),s=store(db);s.rows.r1=row;
 const result=await s.closeRequest('r1','closed','تم الإغلاق');assert.equal(writes,2);assert.equal(result.data.notes[0].text,'new note');
 assert.equal(result.data.notes.length,2);assert.equal(result.data.notes[1].text,'تم الإغلاق');assert.equal(result.data.notes[1].closure_status,'closed');
 assert.deepEqual(db.calls[2].filters,[['eq','id','r1'],['eq','updated_at','new']]);
});
test('closing never overwrites another price, payment, assignment or outcome',async()=>{
 for(const changes of [{price:999},{payment_status:'paid'},{assigned_to:'e2'},{status:'cancelled'},{closing_note:'another closure'}]){
  const row={id:'r1',status:'progress',price:875,payment_status:'manual_pending',updated_at:'old'};
  const db=mockDB(op=>op.update?{data:null}:{data:{...row,...changes,updated_at:'new'}}),s=store(db);s.rows.r1=row;
  await assert.rejects(s.closeRequest('r1','done','تم'),/تغيّرت حالة/);assert.equal(db.calls.filter(c=>c.update).length,1);
 }
 const db=mockDB(()=>({error:{message:'denied'}})),s=store(db);s.rows.r1={id:'r1'};
 await assert.rejects(s.closeRequest('r1','done','تم'),/denied/);assert.equal(db.calls.length,1);
});
test('message deletion requires explicit server confirmation and keeps bigint IDs as strings',async()=>{
 const s=store(mockDB(()=>{throw Error('no anonymous DB deletion')}));let called;
 s.api=async(route,body)=>{called={route,body};return {ok:true,id:body.id}};
 await s.deleteMessage('9223372036854775807');assert.deepEqual(called,{route:'ops-delete-message',body:{id:'9223372036854775807'}});
 s.api=async()=>({ok:false});await assert.rejects(s.deleteMessage('1'),/لم يؤكد/);
});
test('service correction uses existing columns only, replaces the price atomically and keeps payment/source',async()=>{
 const original={id:'r1',service_type:'consultation',service_name:'استشارة',source:'custom_case',price:450,payment_status:'paid',updated_at:'version'};
 const db=mockDB(op=>{if(op.table==='request_activity_log')return {};assert.equal(Object.hasOwn(op.update[0],'service_category'),false);assert.deepEqual(Object.keys(op.update[0]).sort(),['price','service_name','service_type','updated_at']);return {data:{...original,...op.update[0]}}}),s=store(db);s.rows.r1=original;
 const result=await s.changeService('r1',{type:'official_letter',name:'صياغة خطاب رسمي',price:150},'الخدمة المناسبة بعد التواصل');
 assert.equal(result.data.service_type,'official_letter');assert.equal(result.data.service_name,'صياغة خطاب رسمي');
 assert.equal(result.data.price,150);assert.equal(result.data.payment_status,'paid');assert.equal(result.data.source,'custom_case');
 await result.audit;assert.match(db.calls[1].insert[0].description,/استشارة.*صياغة خطاب رسمي.*بعد التواصل/);
 assert.deepEqual(db.calls[0].filters,[['eq','id','r1'],['eq','updated_at','version']]);
});
test('service correction validates input, respects assignment and does not overwrite a concurrent edit',async()=>{
 const db=mockDB(()=>({data:null})),s=store(db);s.rows.r1={id:'r1',assigned_to:'e2',updated_at:'version'};
 await assert.rejects(s.changeService('r1',{type:'',name:'',category:'bad'},''));assert.equal(db.calls.length,0);
 const service={type:'memo',name:'مذكرة',price:300};
 s.user={id:'e3',role:'employee'};await assert.rejects(s.changeService('r1',service,'تصحيح'),/غير مسند/);assert.equal(db.calls.length,0);
 s.user=admin;await assert.rejects(s.changeService('r1',service,'تصحيح'),/تغيّر/);assert.equal(db.calls.length,1);
});

test('service repricing resolves pending quotation and rejects missing/negative prices',async()=>{
 const db=mockDB(op=>op.table==='request_activity_log'?{}:{data:{id:'r',...op.update[0]}}),s=store(db);s.rows.r={id:'r',payment_status:'pending_quote',updated_at:'old'};
 for(const price of [undefined,NaN,-1])await assert.rejects(s.changeService('r',{type:'official_letter',name:'خطاب',price},'تصحيح'));
 assert.equal(db.calls.length,0);
 const r=await s.changeService('r',{type:'official_letter',name:'خطاب',price:150},'تصحيح');assert.equal(r.data.price,150);assert.equal(r.data.payment_status,'manual_pending');
});
test('sent-message management uses the authenticated endpoint and retains server ownership',async()=>{
 const s=store(mockDB(()=>{throw Error('no anon messages')}));const calls=[];
 s.api=async(route,payload)=>{calls.push({route,payload});return {messages:[{id:'9223372036854775807',from_id:'old-employee',is_mine:true}]}};
 const rows=await s.sentMessages();assert.equal(rows[0].is_mine,true);assert.equal(rows[0].id,'9223372036854775807');assert.equal(calls[0].route,'ops-sent-messages');
});

test('activity supplies UUID like original app and publishes only confirmed inserts',async()=>{
 let finish;const db=mockDB(op=>{assert.match(op.insert[0].id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);return new Promise(resolve=>finish=resolve)}),s=store(db),published=[];
 s.onActivity=row=>published.push(row);const pending=s.audit('r1','close','إغلاق الطلب');await new Promise(r=>setImmediate(r));assert.equal(published.length,0);
 finish({});assert.equal(await pending,'');assert.equal(published.length,1);assert.equal(published[0].actor_id,'e1');assert.equal(published[0].request_id,'r1');assert.equal(published[0].id,db.calls[0].insert[0].id);
 s.db=mockDB(()=>({error:{code:'42501',message:'permission denied'}}));assert.match(await s.audit('r1','note','ملاحظة'),/permission denied/);assert.equal(published.length,1);
});

// Exact column set from the user's information_schema result, 2026-10-11.
test('activity uses only actual production columns for every request action',async()=>{
 const actor='6f9cfe97-9659-4426-a71c-61765519ec3c',request='c851a431-1422-4dce-8a7f-a5a99c2d53d5';
 const db=mockDB(op=>{const row=op.insert[0];assert.deepEqual(Object.keys(row).sort(),['action_type','actor_id','created_at','description','id','request_id']);assert.equal(row.actor_id,actor);assert.equal(row.request_id,request);assert.ok(row.action_type);return {}}),s=store(db);s.user={...admin,id:actor};
 for(const [action,type] of [['assign','assigned'],['close','closed'],['status_change','status_changed'],['note','note_added'],['payment','payment'],['case_followup','case_followup'],['delete_request','delete_request']]){
  assert.equal(await s.audit(request,action,'Activity description'),'');assert.equal(db.calls.at(-1).insert[0].action_type,type);
 }
});

test('polling reuses unchanged rows, removes absent IDs and only reads changed details',async()=>{
 const calls=[];const db={from(table){assert.equal(table,'ops_v2_order_list');return {select(){return this},async in(col,ids){calls.push(ids);return {data:[{id:'new',updated_at:'2'}]}}}}};
 const s=store(db);s.rows={same:{id:'same',updated_at:'1',details:'keep'},gone:{id:'gone',updated_at:'1'}};
 s.all=async(table,filter,fields)=>{assert.equal(fields,'id,updated_at');return [{id:'new',updated_at:'2'},{id:'same',updated_at:'1'}];};
 const rows=await s.requests(true);assert.deepEqual(rows.map(x=>x.id),['new','same']);assert.equal(rows[1],s.rows.same);
 s.rows={new:rows[0],same:rows[1]};assert.equal(await s.requests(true),null);assert.deepEqual(calls,[['new']]);
});
test('attachments load once from the same version and reject a late response',async()=>{
 const db=mockDB(()=>({data:{attachments:['https://example.test/file'],updated_at:'v1'}})),s=store(db);
 s.rows.r={id:'r',updated_at:'v1'};await s.attachments('r');await s.attachments('r');assert.equal(db.calls.length,1);
 assert.deepEqual(db.calls[0].select,['attachments,updated_at']);s.rows.r={id:'r',updated_at:'v2'};
 await assert.rejects(s.attachments('r'),/المرفقات/);assert.equal(s.rows.r.attachments,undefined);
});
test('price and payment cannot be changed by assigned staff',async()=>{
 const db=mockDB(()=>({})),s=store(db);s.user={id:'e2',role:'employee'};s.rows.r={assigned_to:'e2'};
 for(const changes of [{price:5},{payment_status:'paid'},{service_type:'memo'}])await assert.rejects(s.patchRequest('r',changes),/للإدارة/);
 assert.equal(db.calls.length,0);
});
test('delete RPC must confirm the exact target and uses a trusted actor',async()=>{
 const s=store(mockDB(()=>({})));s.rows.r={updated_at:'before'};
 s.auth={rpc:async(name,payload)=>{
   assert.equal(name,'ops_v2_delete_request');assert.equal(payload.p_version,'before');assert.equal(payload.p_approved_by,undefined);
   return {data:{deleted:true,id:'other'}};
 }};
 await assert.rejects(s.approveDelete({id:'d',request_id:'r',requested_by:'other',status:'pending'}),/لم يؤكد/);
 await assert.rejects(s.requestDelete('r','sample'),/لم يؤكد/);
});
test('ticket closure writes status only, verifies returned id and status, and never closes a converted ticket',async()=>{
 const db=mockDB(()=>({data:{id:'t',status:'closed'}})),s=store(db);s.user={id:'e2',role:'employee'};
 for(const dbStatus of ['pending','new','open']){
  await s.closeTicket({id:'t',dbStatus});
  assert.deepEqual(db.calls.at(-1).update,[{status:'closed'}]);
  assert.deepEqual(db.calls.at(-1).filters,[['eq','id','t'],['eq','status',dbStatus]]);
 }
 for(const dbStatus of ['converted','closed','unknown',null])await assert.rejects(s.closeTicket({id:'t',dbStatus}));
 assert.equal(db.calls.length,3);
 for(const data of [null,{id:'t',status:'new'},{id:'x',status:'closed'}])
  await assert.rejects(store(mockDB(()=>({data}))).closeTicket({id:'t',dbStatus:'new'}));
});
test('manager closure only sends the current ticket and state and never retries denied or uncertain calls',async()=>{
 const ticket={id:'t',dbStatus:'open'};
 const db=mockDB(()=>({data:{id:'t',status:'closed',already_closed:true}}));
 assert.equal((await store(db).closeTicket(ticket)).already_closed,true);
 assert.deepEqual(db.calls,[{rpc:'ops_v2_close_ticket',payload:{p_ticket_id:'t',p_status:'open'}}]);
 for(const code of ['42501','503','PGRST301']){
   const denied=mockDB(()=>({error:{code,message:'رفض'}}));
   await assert.rejects(store(denied).closeTicket(ticket),/رفض/);
   assert.equal(denied.calls.length,1);
 }
});
test('before RPC install distinguish missing rights, concurrent close and conversion, without repeat writes',async()=>{
 for(const status of ['new','closed','converted','pending']){
  const db=mockDB(op=>op.rpc?{error:{code:'PGRST202'}}:op.update?{data:null}:{data:{id:'t',status}});
  const result=store(db).closeTicket({id:'t',dbStatus:'new'});
  if(status==='closed')assert.equal((await result).already_closed,true);
  else await assert.rejects(result,status==='converted'?/سبق تحويل/:status==='new'?/تفعيل دالة/:/تغيّرت/);
  assert.equal(db.calls.filter(op=>op.update).length,1);
 }
});
