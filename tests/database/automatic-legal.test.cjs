const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const retire=fs.readFileSync(__dirname+'/../../supabase/ops-v2-retire-legal.sql','utf8');
test('retirement preserves reports, removes only this scheduler and disables old clients',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec('create role anon;create role authenticated;create role service_role');
  await db.exec(retire);
  await db.exec(`create schema cron;create table cron.job(jobid bigint,jobname text);
    insert into cron.job values(4,'araf-ops-legal-v2'),(5,'unrelated');
    create function cron.unschedule(bigint) returns void language sql as $$delete from cron.job where jobid=$1$$;
    create table ops_v2_legal_config(enabled boolean default true);insert into ops_v2_legal_config default values;
    create table ops_v2_legal_jobs(status text,report text);
    insert into ops_v2_legal_jobs values('ready','history'),('queued',null),('processing',null);
    grant insert,update on ops_v2_legal_jobs to service_role;`);
  for(const key of ['tick','scan','claim','finish','enqueue','status','report','retry'])
    await db.exec('create function ops_v2_legal_'+key+'(text) returns text language sql as $$select $1$$');
  await db.exec(retire);await db.exec(retire);
  assert.deepEqual((await db.query('select * from ops_v2_legal_config')).rows,[{enabled:false}]);
  assert.deepEqual((await db.query('select jobname from cron.job')).rows,[{jobname:'unrelated'}]);
  assert.equal((await db.query("select proname from pg_proc where proname like 'ops_v2_legal_%'")).rows.length,0);
  assert.deepEqual((await db.query('select report from ops_v2_legal_jobs order by report')).rows,[{report:'history'},{report:null},{report:null}]);
  await db.exec('set role service_role');
  await assert.rejects(db.exec("insert into ops_v2_legal_jobs values('queued',null)"),/permission denied/);
  await assert.rejects(db.exec("update ops_v2_legal_jobs set status='queued'"),/permission denied/);
});
