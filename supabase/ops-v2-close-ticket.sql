-- Install after ops-v2-orders.sql. Installing does not change any tickets.
-- No blanket UPDATE grant. Only the verified admin/manager can use this action.
begin;
set local lock_timeout = '5s';

create or replace function public.ops_v2_close_ticket(p_ticket_id text, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor jsonb := public.ops_v2_actor();
  tid public.support_tickets.id%type;
  current_state text;
begin
  if auth.uid() is null or actor->>'auth_id' is distinct from auth.uid()::text
     or coalesce(actor->>'role','') not in ('admin','manager') then
    raise exception 'إغلاق التذكرة يتطلب حساب إدارة نشطًا' using errcode='42501';
  end if;
  if p_status is null or p_status not in ('new','open','pending') then
    raise exception 'حالة التذكرة لا تسمح بالإغلاق';
  end if;
  tid := p_ticket_id;
  select t.status::text into current_state
    from public.support_tickets t where t.id=tid for update;
  if not found then raise exception 'التذكرة غير موجودة. حدّث القائمة'; end if;
  if current_state='closed' then
    return jsonb_build_object('id',tid::text,'status','closed','already_closed',true);
  end if;
  if current_state='converted' then
    raise exception 'سبق تحويل التذكرة إلى طلب. حدّث القائمة';
  end if;
  if current_state is distinct from p_status then
    raise exception 'تغيّرت حالة التذكرة. حدّث القائمة ثم راجعها';
  end if;
  update public.support_tickets set status='closed'
    where id=tid and status::text=p_status returning status::text into current_state;
  if not found or current_state is distinct from 'closed' then
    raise exception 'لم تحفظ قاعدة البيانات حالة الإغلاق';
  end if;
  return jsonb_build_object('id',tid::text,'status',current_state,'already_closed',false);
end $$;

revoke all on function public.ops_v2_close_ticket(text,text) from public,anon,service_role;
grant execute on function public.ops_v2_close_ticket(text,text) to authenticated;
notify pgrst, 'reload schema';
commit;

-- Installation checks; returns no contact information and closes no ticket.
select has_function_privilege('authenticated','public.ops_v2_close_ticket(text,text)','execute') as ready,
  not has_function_privilege('anon','public.ops_v2_close_ticket(text,text)','execute') as anonymous_blocked,
  (select string_agg(pg_get_constraintdef(oid),', ') from pg_constraint
   where conrelid='public.support_tickets'::regclass and contype='c'
   and pg_get_constraintdef(oid) ilike '%status%') as status_checks;
