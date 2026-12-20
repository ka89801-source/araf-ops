-- Run after ops-v2-features.sql on a staging copy first. Never alters old prices.
begin;
set local lock_timeout = '5s';

-- Narrow existing RLS policies. Do not turn on a new permissive policy or
-- silently try to replace the installation's grants or customer intake.
do $$
declare t text;
begin
  foreach t in array array['service_requests','request_delete_requests','request_activity_log','employees','support_tickets'] loop
    if not coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.'||t)),false) then
      raise exception 'Review existing RLS and grants first: %',t;
    end if;
  end loop;
  if has_schema_privilege('anon','public','create') or has_schema_privilege('authenticated','public','create') then raise exception 'Review untrusted CREATE on public first'; end if;
  if to_regprocedure('public.ops_v2_actor()') is null then raise exception 'Install ops-v2-features.sql first'; end if;
end $$;

alter table public.service_requests add column if not exists ops_channel text,
  add column if not exists ops_nonce uuid;
-- Uniqueness is for retry safety, not a speculative performance index.
create unique index if not exists ops_v2_intake_nonce on public.service_requests(ops_nonce) where ops_nonce is not null;

-- PostgreSQL 15+. Keep the caller's RLS. Older installations lack some optional fields.
do $$
declare fields text;
begin
  select string_agg(quote_ident(attname),',' order by attnum) into fields
    from pg_attribute where attrelid='public.service_requests'::regclass and attnum>0 and not attisdropped
    and attname in ('id','customer_name','customer_phone','service_type','service_name','source','ops_channel',
      'price','payment_status','priority','details','notes','status','assigned_to','assigned_by','assigned_at',
      'closed_at','closed_by','closing_note','created_at','updated_at','contacted_at','case_current_stage',
      'case_last_session_summary','case_next_action','case_sessions_count','case_next_session_at',
      'case_followup_updated_by','case_followup_updated_at');
  execute format('create or replace view public.ops_v2_order_list with (security_invoker=true) as select %s from public.service_requests',fields);
end $$;
revoke all on public.ops_v2_order_list from public,anon,authenticated;
grant select on public.ops_v2_order_list to authenticated;

create or replace function public.ops_v2_order_actor()
returns jsonb language sql stable security definer set search_path='' as $$
  select public.ops_v2_actor()
$$;
revoke all on function public.ops_v2_order_actor() from public,anon,service_role;
grant execute on function public.ops_v2_order_actor() to authenticated;

-- Revoke direct management paths, including legacy clients with a public key.
-- Public customer submissions through the original backend are unchanged.
revoke update,delete on public.service_requests from public,anon;
revoke delete on public.service_requests from authenticated;
revoke select on public.request_delete_requests,public.request_activity_log,public.employees from public,anon;
revoke update,delete on public.request_activity_log,public.employees from authenticated;
revoke insert,update,delete on public.request_delete_requests from public,anon,authenticated;
revoke insert,update,delete on public.request_activity_log,public.employees from public,anon;
revoke update,delete on public.support_tickets from public,anon;
do $$
declare fn regprocedure;
begin
  for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
    and proname in ('approve_and_delete_service_request','convert_support_ticket_to_request') loop
    execute format('revoke execute on function %s from public,anon,authenticated',fn);
  end loop;
end $$;

drop policy if exists ops_v2_order_scope on public.service_requests;
create policy ops_v2_order_scope on public.service_requests as restrictive for all to authenticated
  using ((select public.ops_v2_order_actor()->>'role') in ('admin','manager')
    or assigned_to::text=(select public.ops_v2_order_actor()->>'id'))
  with check ((select public.ops_v2_order_actor()->>'role') in ('admin','manager')
    or assigned_to::text=(select public.ops_v2_order_actor()->>'id'));
drop policy if exists ops_v2_order_create on public.service_requests;
create policy ops_v2_order_create on public.service_requests as restrictive for insert to authenticated
  with check ((select public.ops_v2_order_actor()->>'role') in ('admin','manager')
    and ops_nonce is not null and ops_channel in ('whatsapp','call','instagram','linkedin','referral','old_customer')
    and price>=0 and (payment_status<>'pending_quote' or price=0)
    and (assigned_to is null or assigned_by::text=(select public.ops_v2_order_actor()->>'id')));
drop policy if exists ops_v2_delete_scope on public.request_delete_requests;
create policy ops_v2_delete_scope on public.request_delete_requests as restrictive for select to authenticated
  using ((select public.ops_v2_order_actor()->>'role') in ('admin','manager'));
drop policy if exists ops_v2_audit_insert on public.request_activity_log;
create policy ops_v2_audit_insert on public.request_activity_log as restrictive for insert to authenticated
  with check (actor_id::text=(select public.ops_v2_order_actor()->>'id') and
    exists(select from public.service_requests s where s.id=request_activity_log.request_id));
drop policy if exists ops_v2_audit_read on public.request_activity_log;
create policy ops_v2_audit_read on public.request_activity_log as restrictive for select to authenticated
  using ((select public.ops_v2_order_actor()->>'role') in ('admin','manager') or
    exists(select from public.service_requests s where s.id=request_activity_log.request_id));
drop policy if exists ops_v2_team_active on public.employees;
create policy ops_v2_team_active on public.employees as restrictive for select to authenticated
  using ((select public.ops_v2_order_actor()->>'id') is not null);
drop policy if exists ops_v2_team_insert on public.employees;
create policy ops_v2_team_insert on public.employees as restrictive for insert to authenticated
  with check ((select public.ops_v2_order_actor()->>'role') in ('admin','manager'));
drop policy if exists ops_v2_ticket_active on public.support_tickets;
create policy ops_v2_ticket_active on public.support_tickets as restrictive for all to authenticated
  using ((select public.ops_v2_order_actor()->>'id') is not null)
  with check ((select public.ops_v2_order_actor()->>'id') is not null);

-- The reset workflow is optional on older deployments.
do $$
begin
  if to_regclass('public.ops_reset_requests') is not null then
    if not (select relrowsecurity from pg_class where oid='public.ops_reset_requests'::regclass) then
      raise exception 'Review existing RLS and grants first: ops_reset_requests';
    end if;
    revoke insert,update,delete on public.ops_reset_requests from public,anon;
    drop policy if exists ops_v2_reset_actor on public.ops_reset_requests;
    create policy ops_v2_reset_actor on public.ops_reset_requests as restrictive for insert to authenticated
      with check ((select public.ops_v2_order_actor()->>'role') in ('admin','manager') and
        requested_by::text=(select public.ops_v2_order_actor()->>'id') and status='pending');
  end if;
end $$;

create or replace function public.ops_v2_guard_order()
returns trigger language plpgsql security invoker set search_path='' as $$
declare a jsonb; prev jsonb; next_notes jsonb;
begin
  a:=public.ops_v2_order_actor();
  if new.assigned_to is not null and (tg_op='INSERT' or new.assigned_to is distinct from old.assigned_to) then
    if new.assigned_by::text is distinct from (a->>'id') or not exists(
      select from public.employees where id=new.assigned_to and status='active'
    ) then raise exception 'راجع الموظف والإسناد'; end if;
  end if;
  if tg_op='UPDATE' then
    if new.price is distinct from old.price and (new.price is null or new.price<0) then raise exception 'السعر غير صالح'; end if;
    if new.closed_by is distinct from old.closed_by and new.closed_by is not null and new.closed_by::text<>a->>'id' then
      raise exception 'هوية الموظف غير مطابقة';
    end if;
    if a->>'role' not in ('admin','manager') and
      (to_jsonb(new)-array['status','priority','notes','updated_at','closed_at','closed_by','contacted_at',
        'case_current_stage','case_last_session_summary','case_sessions_count','case_next_action','case_next_session_at',
        'case_followup_updated_at','case_followup_updated_by','case_followup_updated_by_name'])
      is distinct from
      (to_jsonb(old)-array['status','priority','notes','updated_at','closed_at','closed_by','contacted_at',
        'case_current_stage','case_last_session_summary','case_sessions_count','case_next_action','case_next_session_at',
        'case_followup_updated_at','case_followup_updated_by','case_followup_updated_by_name'])
      then raise exception 'تعديل الإسناد والتسعير متاح للإدارة' using errcode='42501'; end if;
    if new.ops_nonce is distinct from old.ops_nonce or new.ops_channel is distinct from old.ops_channel then
      raise exception 'مصدر الطلب ثابت';
    end if;
    prev:=coalesce(to_jsonb(old.notes),'[]');next_notes:=coalesce(to_jsonb(new.notes),'[]');
    if prev is distinct from next_notes and
      (jsonb_array_length(next_notes)<>jsonb_array_length(prev)+1 or next_notes-(-1)<>prev
       or (next_notes->-1->>'by_id') is distinct from (a->>'id')) then
      raise exception 'تعارض في الملاحظات';
    end if;
  end if;
  new.updated_at:=clock_timestamp();
  return new;
end $$;
drop trigger if exists ops_v2_order_guard on public.service_requests;
create trigger ops_v2_order_guard before insert or update on public.service_requests
for each row when (current_user='authenticated') execute function public.ops_v2_guard_order();

-- Keep the two identities even if the original RPC cascades the activity log.
create table if not exists public.ops_v2_delete_receipts(
  pending_id text primary key, request_id text not null, requested_auth uuid, requested_by text not null,
  approved_auth uuid not null, approved_by text not null, approved_at timestamptz not null default now(),
  check(requested_by<>approved_by),check(requested_auth is distinct from approved_auth)
);
alter table public.ops_v2_delete_receipts enable row level security;
revoke all on public.ops_v2_delete_receipts from public,anon,authenticated,service_role;
alter table public.request_delete_requests add column if not exists ops_requested_auth uuid;
create or replace function public.ops_v2_delete_request(p_id text,p_reason text,p_pending text,p_version timestamptz)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
  a jsonb:=public.ops_v2_actor(); r public.service_requests%rowtype;
  d public.request_delete_requests%rowtype; l public.request_activity_log%rowtype;
  who public.employees.id%type:=a->>'id'; rid public.service_requests.id%type:=p_id;
begin
  if (a->>'role') not in ('admin','manager') then raise exception 'للإدارة فقط' using errcode='42501'; end if;
  select * into strict r from public.service_requests where id=rid for update;
  if r.updated_at is distinct from p_version then raise exception 'تغير الطلب، حدّث القائمة قبل المتابعة'; end if;
  select * into d from public.request_delete_requests where request_id=rid and status='pending' for update;
  if p_pending is null then
    if found or coalesce(length(trim(p_reason)),0) not between 1 and 1000 then raise exception 'الطلب معلّق أو سبب الحذف غير صالح'; end if;
    insert into public.request_delete_requests(request_id,requested_by,requested_by_name,status,ops_requested_auth)
      values(rid,who,a->>'name','pending',auth.uid()) returning * into d;
    insert into public.request_activity_log(id,request_id,action_type,description,actor_id,created_at)
      values(gen_random_uuid(),rid,'delete_request','طلب حذف: '||trim(p_reason),who,now()) returning * into l;
    return jsonb_build_object('pending',to_jsonb(d)-'ops_requested_auth','activity',to_jsonb(l));
  end if;
  if not found or d.id::text<>p_pending or d.requested_by is null or d.requested_by=who
    or d.ops_requested_auth=auth.uid() or d.requested_by::text=auth.uid()::text then
    raise exception 'يلزم طلب معلّق من مستخدم آخر'; end if;
  insert into public.ops_v2_delete_receipts(pending_id,request_id,requested_auth,requested_by,approved_auth,approved_by)
    values(p_pending,p_id,d.ops_requested_auth,d.requested_by::text,auth.uid(),who::text);
  perform public.approve_and_delete_service_request(p_request_id=>rid,p_approved_by=>who,p_approved_by_name=>a->>'name');
  if exists(select from public.service_requests where id=rid) then raise exception 'لم يكتمل الحذف'; end if;
  return jsonb_build_object('deleted',true,'id',p_id);
end $$;
revoke all on function public.ops_v2_delete_request(text,text,text,timestamptz) from public,anon,service_role;
grant execute on function public.ops_v2_delete_request(text,text,text,timestamptz) to authenticated;

create or replace function public.ops_v2_convert_ticket(p_ticket_id text,p_service_type text,p_service_name text,p_price numeric,p_payment_status text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare a jsonb:=public.ops_v2_actor(); who public.employees.id%type:=a->>'id';
  tid public.support_tickets.id%type:=p_ticket_id;
begin
  if a->>'role' not in ('admin','manager') or p_price is null or p_price<0
     or coalesce(length(trim(p_service_name)),0) not between 1 and 120
     or p_service_type is null or p_payment_status is null or p_payment_status not in ('paid','manual_pending','pending','pending_quote')
     or (p_payment_status='pending_quote' and p_price<>0) then raise exception 'راجع صلاحية التحويل أو بيانات الخدمة'; end if;
  perform 1 from public.support_tickets where id=tid and status in ('open','new') for update;
  if not found then raise exception 'التذكرة مغلقة أو محولة'; end if;
  perform public.convert_support_ticket_to_request(p_ticket_id=>tid,p_service_type=>p_service_type,
    p_service_name=>p_service_name,p_price=>p_price,p_payment_status=>p_payment_status,
    p_converted_by=>who,p_converted_by_name=>a->>'name');
  if not exists(select from public.support_tickets where id=tid and status='converted') then raise exception 'لم يتأكد تحويل التذكرة'; end if;
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.ops_v2_convert_ticket(text,text,text,numeric,text) from public,anon,service_role;
grant execute on function public.ops_v2_convert_ticket(text,text,text,numeric,text) to authenticated;
commit;
