-- Run once in SQL Editor after ops-v2-orders.sql. No data changes.
-- Add a pending-only SELECT policy. Keep all existing restrictive checks,
-- the existing revoke on writes, and the two-person approval RPC.
begin;
set local lock_timeout = '5s';
do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.request_delete_requests'::regclass)
    or not exists (select from pg_policy where polrelid='public.request_delete_requests'::regclass
                   and polname='ops_v2_delete_scope' and not polpermissive) then
    raise exception 'Missing operations deletion scope. No changes applied.';
  end if;
end $$;
drop policy if exists ops_v2_manager_read_pending on public.request_delete_requests;
create policy ops_v2_manager_read_pending on public.request_delete_requests
  as permissive for select to authenticated
  using (status='pending'
    and (select public.ops_v2_order_actor()->>'role') in ('admin','manager')
    and exists(select 1 from public.service_requests s where s.id=request_delete_requests.request_id));
grant select (id,request_id,requested_by,requested_by_name,status,created_at)
  on public.request_delete_requests to authenticated;
commit;

-- Aggregate checks only. No names, contact information, or ticket content.
select (select count(*) from public.request_delete_requests d
        join public.service_requests s on s.id=d.request_id where d.status='pending') as pending_deletes,
  (select jsonb_object_agg(state,n) from (
    select coalesce(status::text,'NULL') as state,count(*) as n
    from public.support_tickets group by 1) totals) as ticket_states,
  (select string_agg(pg_get_constraintdef(oid),', ') from pg_constraint
   where conrelid='public.support_tickets'::regclass and contype='c'
   and pg_get_constraintdef(oid) ilike '%status%') as status_checks;
