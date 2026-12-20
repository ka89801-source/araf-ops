const fs=require('node:fs');
const read=file=>fs.readFileSync(__dirname+'/../../supabase/'+file,'utf8');
const migration=read('ops-v2-orders.sql');
const features=read('ops-v2-features.sql');
const actor=features.slice(features.indexOf('create or replace function public.ops_v2_actor()'),features.indexOf('create table if not exists public.ops_v2_messages'));
const uid=n=>'00000000-0000-4000-8000-00000000000'+n;
async function setup(db){
  await db.exec(`
    create role anon;create role authenticated;create role service_role;create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create table business_admins(auth_user_id uuid primary key,employee_external_id text,display_name text,admin_role text,active boolean);
    insert into business_admins values('${uid(1)}','a','Admin','admin',true),('${uid(2)}','e','Employee','employee',true),('${uid(3)}','m','Manager','manager',true);
    create table employees(id text primary key,full_name text,status text,role text,phone text,email text,created_at timestamptz default now(),last_login_at timestamptz);
    insert into employees(id,full_name,status,role) values('a','Admin','active','admin'),('m','Manager','active','manager'),('e','Employee','active','employee');
    create table service_requests(id text primary key default gen_random_uuid()::text,customer_name text,customer_phone text,service_name text,
      service_type text,source text,price numeric,payment_status text,priority text,details text,attachments jsonb,notes jsonb,status text,assigned_to text,
      assigned_at timestamptz,assigned_by text,closed_at timestamptz,closed_by text,created_at timestamptz default now(),updated_at timestamptz default now());
    insert into service_requests(id,customer_name,service_name,service_type,source,price,payment_status,status,assigned_to,notes)
      values('r','Synthetic','استشارة قانونية','consultation','direct_services',100,'paid','new',null,'[]'),('s','Other','مراجعة عقد','contract_review','direct_services',150,'paid','progress','e','[{"text":"old"}]');
    create table request_delete_requests(id uuid primary key default gen_random_uuid(),request_id text,requested_by text,requested_by_name text,status text,created_at timestamptz default now());
    create table request_activity_log(id uuid primary key,request_id text,actor_id text,action_type text,description text,created_at timestamptz);
    create table support_tickets(id text primary key,status text,created_at timestamptz default now());
    insert into support_tickets values('ticket','new');
    create function approve_and_delete_service_request(p_request_id text,p_approved_by text,p_approved_by_name text) returns void language sql as $$
      update request_delete_requests set status='approved' where request_id=p_request_id;
      delete from service_requests where id=p_request_id;
    $$;
    create function convert_support_ticket_to_request(p_ticket_id text,p_service_type text,p_service_name text,p_price numeric,p_payment_status text,p_converted_by text,p_converted_by_name text) returns void language sql as $$
      update support_tickets set status='converted' where id=p_ticket_id;
      insert into service_requests(service_type,service_name,price,payment_status,source) values(p_service_type,p_service_name,p_price,p_payment_status,'support_ticket');
    $$;
    ${['service_requests','request_delete_requests','request_activity_log','employees','support_tickets'].map(t=>'alter table '+t+' enable row level security; grant select,insert,update,delete on '+t+' to authenticated,anon; create policy fixture on '+t+' for all using(true) with check(true);').join('\n')}
    ${actor}`);
}
const asUser=(db,n,query,params=[])=>db.transaction(async tx=>{
  await tx.exec('set local role '+(n?'authenticated':'anon'));
  await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[n?uid(n):'']);
  return (await tx.query(query,params)).rows;
});
module.exports={setup,migration,asUser,uid};
