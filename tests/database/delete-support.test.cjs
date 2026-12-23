const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {setup,migration,asUser,uid}=require('./orders-fixture.cjs');
const patch=require('node:fs').readFileSync(__dirname+'/../../supabase/ops-v2-pending-read.sql','utf8');
test('legacy anon-only policy: pending approval visible after refresh in both admin sessions',async t=>{
 const db=new PGlite();t.after(()=>db.close());await setup(db);
 await db.exec(`alter policy fixture on public.request_delete_requests to anon;
   insert into public.request_delete_requests(request_id,requested_by,status) values('r','m','approved');`);
 await db.exec(migration);
 const run=(...args)=>asUser(db,...args);
 const del="select ops_v2_delete_request('s','test',$1,(select updated_at from service_requests where id='s')) as result";
 const [receipt]=await run(1,del,[null]);
 const id=receipt.result.pending.id;
 const list='select id,request_id,requested_by,requested_by_name,status,created_at from request_delete_requests';
 assert.equal((await run(1,list)).length,0);
 await db.exec(patch);await db.exec(patch);
 await assert.rejects(run(0,list));assert.equal((await run(2,list)).length,0);
 for(const n of [1,3,1,3]){
   const items=await run(n,list);
   assert.equal(items.length,1);assert.equal(items[0].id,id);assert.equal(items[0].requested_by,'a');
 }
 await assert.rejects(run(1,del,[id]));await assert.rejects(run(3,del,[null]));
 await assert.rejects(run(3,"update request_delete_requests set status='approved'"));
 assert.equal((await run(3,del,[id]))[0].result.deleted,true);
 assert.deepEqual(await run(1,list),[]);
 await db.query('update business_admins set active=false where auth_user_id=$1',[uid(1)]);
 await assert.rejects(run(1,"select ops_v2_order_actor()"));
});
