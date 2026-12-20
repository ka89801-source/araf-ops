const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {setup,migration,asUser,uid}=require('./orders-fixture.cjs');
test('orders migration under existing RLS',async t=>{
 const db=new PGlite();t.after(()=>db.close());await setup(db);
 const run=(...args)=>asUser(db,...args);
 await db.exec(require('node:fs').readFileSync(__dirname+'/../../supabase/ops-v2-orders-preflight.sql','utf8'));
 await db.exec(migration);
 await db.exec(`create table ops_reset_requests(requested_by text,status text);
   alter table ops_reset_requests enable row level security;
   create policy fixture on ops_reset_requests for all using(true) with check(true);
   grant insert on ops_reset_requests to anon,authenticated;`);
 await db.exec(migration);
 await t.test('optional resets require admin and matching identity',async()=>{
   const statement="insert into ops_reset_requests values('a','pending')";
   await assert.rejects(run(0,statement));await assert.rejects(run(2,statement));await assert.rejects(run(3,statement));
   await run(1,statement);
 });
 await t.test('old prices preserved and employees only see assigned rows',async()=>{
   assert.deepEqual(await run(2,'select id from ops_v2_order_list'),[{id:'s'}]);
   await assert.rejects(run(2,'select attachments from ops_v2_order_list'),/does not exist/);
   assert.deepEqual(await run(2,'select id,price::int from service_requests'),[{id:'s',price:150}]);
   assert.equal((await run(1,'select id from service_requests')).length,2);
   await assert.rejects(run(0,"update service_requests set status='done'"),/permission/);
   await assert.rejects(run(2,"update service_requests set price=1 where id='s'"));
   await assert.rejects(run(2,"update service_requests set assigned_to='m', assigned_by='e' where id='s'"));
   await assert.rejects(run(2,"update service_requests set notes='[]' where id='s'"));
   await run(2,`update service_requests set notes=notes||'[{"text":"new","by_id":"e"}]' where id='s'`);
   assert.equal((await run(2,"select notes from service_requests where id='s'"))[0].notes.length,2);
 });
 await t.test('revoked admin loses authorisation without refreshing token',async()=>{
   await db.exec("update business_admins set active=false where employee_external_id='a'");
   await assert.rejects(run(1,"update service_requests set price=77 where id='r'"));
   await db.exec("update business_admins set active=true where employee_external_id='a'");
 });
 await t.test('nonce uniqueness holds for repeated external creates',async()=>{
   const q=`insert into service_requests(price,source,ops_channel,ops_nonce,payment_status) values(0,'cases','call','${uid(4)}','manual_pending')`;
   await assert.rejects(run(2,q));await run(1,q);await assert.rejects(run(1,q),/duplicate/);
 });
 await t.test('assignment and stale version under real SQL',async()=>{
   const old=(await run(1,"select updated_at::text from service_requests where id='r'"))[0].updated_at;
   await run(1,"update service_requests set assigned_by='a',assigned_to='e' where id='r'");
   assert.equal((await run(3,"update service_requests set status='done' where id='r' and updated_at=$1 returning id",[old])).length,0);
 });
 await t.test('ticket is converted only by active managers exactly once',async()=>{
   const q="select ops_v2_convert_ticket('ticket','case_representation','قضية عمالية',4000,'manual_pending')";
   await assert.rejects(run(2,q));await run(1,q);await assert.rejects(run(1,q));
   assert.equal((await run(1,"select price::int from service_requests where source='support_ticket'"))[0].price,4000);
 });
 await t.test('delete locks the confirmed version, requires two identities and records the receipt',async()=>{
   const version=(await run(1,"select updated_at::text from service_requests where id='r'"))[0].updated_at;
   const invoke=(n,id=null,v=version)=>run(n,"select ops_v2_delete_request('r','synthetic',$1,$2) as result",[id,v]);
   await assert.rejects(run(1,"select approve_and_delete_service_request('r','m','M')"),/permission/);
   await assert.rejects(run(1,"delete from service_requests where id='r'"),/permission/);
   await assert.rejects(invoke(2));await assert.rejects(invoke(1,null,null));
   await db.exec("alter table request_activity_log add constraint reject_audit check(false) not valid");
   await assert.rejects(invoke(1),/reject_audit/);
   assert.equal((await run(1,'select * from request_delete_requests')).length,0);
   await db.exec('alter table request_activity_log drop constraint reject_audit');
   const {pending,activity}=(await invoke(1))[0].result;
   assert.equal(activity.actor_id,'a');await assert.rejects(invoke(3));await assert.rejects(invoke(1,pending.id));
   await assert.rejects(invoke(3,'wrong'));await assert.rejects(invoke(2,pending.id));
   assert.equal((await invoke(3,pending.id))[0].result.deleted,true);
   assert.equal((await run(1,"select * from service_requests where id='r'")).length,0);
   assert.equal((await db.query('select approved_by from ops_v2_delete_receipts')).rows[0].approved_by,'m');
 });
});
