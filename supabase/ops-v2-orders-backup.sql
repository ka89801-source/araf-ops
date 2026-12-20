-- READ ONLY. Run before ops-v2-orders.sql. Export ALL results as CSV to a
-- secure local location. It contains private customer data; do not send it
-- to chat or commit it to GitHub. A targeted snapshot, not a full DB backup.
-- The rollback row restores the old operations permissions and removes
-- the new access controls, retaining all data and new columns/receipts.
-- The legal checker is independent; this does not restore the legal checker.
with targets(name, roles, privileges) as (
  values
    ('service_requests',array['PUBLIC','anon'],array['UPDATE','DELETE']),
    ('service_requests',array['authenticated'],array['DELETE']),
    ('request_delete_requests',array['PUBLIC','anon'],array['SELECT']),
    ('request_delete_requests',array['PUBLIC','anon','authenticated'],array['INSERT','UPDATE','DELETE']),
    ('request_activity_log',array['PUBLIC','anon'],array['SELECT','INSERT','UPDATE','DELETE']),
    ('request_activity_log',array['authenticated'],array['UPDATE','DELETE']),
    ('employees',array['PUBLIC','anon'],array['SELECT','INSERT','UPDATE','DELETE']),
    ('employees',array['authenticated'],array['UPDATE','DELETE']),
    ('support_tickets',array['PUBLIC','anon'],array['UPDATE','DELETE']),
    ('ops_reset_requests',array['PUBLIC','anon'],array['INSERT','UPDATE','DELETE'])
), policies(table_name, policy_name) as (
  values ('service_requests','ops_v2_order_scope'),('service_requests','ops_v2_order_create'),
    ('request_delete_requests','ops_v2_delete_scope'),('request_activity_log','ops_v2_audit_insert'),
    ('request_activity_log','ops_v2_audit_read'),('employees','ops_v2_team_active'),
    ('employees','ops_v2_team_insert'),('support_tickets','ops_v2_ticket_active'),
    ('ops_reset_requests','ops_v2_reset_actor')
), functions(signature) as (
  values ('ops_v2_order_actor()'),('ops_v2_guard_order()'),
    ('ops_v2_delete_request(text,text,text,timestamptz)'),
    ('ops_v2_convert_ticket(text,text,text,numeric,text)')
), collisions as (
  select 'policy '||p.policy_name as object_name from policies p
  join pg_policies q on q.schemaname='public' and q.tablename=p.table_name and q.policyname=p.policy_name
  union all select 'function '||signature from functions where to_regprocedure('public.'||signature) is not null
  union all select 'view public.ops_v2_order_list' where to_regclass('public.ops_v2_order_list') is not null
  union all select 'trigger ops_v2_order_guard' from pg_trigger
    where tgrelid='public.service_requests'::regclass and tgname='ops_v2_order_guard'
), table_grants as (
  select distinct format('GRANT %s ON TABLE public.%I TO %s%s;',
    a.privilege_type,c.relname,case when a.grantee=0 then 'PUBLIC' else quote_ident(r.rolname) end,
    case when a.is_grantable then ' WITH GRANT OPTION' else '' end) as sql
  from targets t join pg_class c on c.oid=to_regclass('public.'||t.name)
  cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
  left join pg_roles r on r.oid=a.grantee
  where a.privilege_type=any(t.privileges)
    and (case when a.grantee=0 then 'PUBLIC' else r.rolname::text end)=any(t.roles)
), function_grants as (
  select distinct format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO %s%s;',
    p.proname,pg_get_function_identity_arguments(p.oid),
    case when a.grantee=0 then 'PUBLIC' else quote_ident(r.rolname) end,
    case when a.is_grantable then ' WITH GRANT OPTION' else '' end) as sql
  from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  left join pg_roles r on r.oid=a.grantee
  where p.pronamespace='public'::regnamespace
    and p.proname in ('approve_and_delete_service_request','convert_support_ticket_to_request')
    and a.privilege_type='EXECUTE' and (a.grantee=0 or r.rolname in ('anon','authenticated'))
), rollback_statements as (
  select 0 as step, 'BEGIN;' as sql
  union all select 1, 'SET LOCAL lock_timeout = ''5s'';'
  union all select 2, 'DROP TRIGGER IF EXISTS ops_v2_order_guard ON public.service_requests;'
  union all select 3,format('DROP POLICY IF EXISTS %I ON public.%I;',policy_name,table_name)
    from policies where to_regclass('public.'||table_name) is not null
  union all select 4,'DROP VIEW IF EXISTS public.ops_v2_order_list;'
  union all select 5,'DROP FUNCTION IF EXISTS public.'||signature||';'
    from functions where signature<>'ops_v2_order_actor()'
  union all select 6,'DROP FUNCTION IF EXISTS public.ops_v2_order_actor();'
  union all select 7, sql from table_grants
  union all select 8, sql from function_grants
  union all select 9,'COMMIT;'
), snapshots as (
  select 'service_requests' as item,count(*)::bigint as row_count,coalesce(jsonb_agg(to_jsonb(t)),'[]')::text as payload from public.service_requests t
  union all select 'request_delete_requests',count(*),coalesce(jsonb_agg(to_jsonb(t)),'[]')::text from public.request_delete_requests t
  union all select 'request_activity_log',count(*),coalesce(jsonb_agg(to_jsonb(t)),'[]')::text from public.request_activity_log t
  union all select 'employees',count(*),coalesce(jsonb_agg(to_jsonb(t)),'[]')::text from public.employees t
  union all select 'support_tickets',count(*),coalesce(jsonb_agg(to_jsonb(t)),'[]')::text from public.support_tickets t
  union all select 'ops_reset_requests',count(*),coalesce(jsonb_agg(to_jsonb(t)),'[]')::text from public.ops_reset_requests t
), result as (
  select 0 as sort_order,'STATUS' as kind,'readiness' as item,null::bigint as row_count,
    case when exists(select from collisions) then 'STOP: '||(select string_agg(object_name,', ') from collisions)
         else 'READY: new policies, view, trigger and RPCs absent; targeted snapshot generated' end as payload
  union all select 1,'ROLLBACK_SQL','operations permissions',null,
    case when exists(select from collisions) then 'STOP: custom rollback required'
    else (select string_agg(sql,E'\n' order by step,sql) from rollback_statements) end
  union all select 2,'DATA',item,row_count,payload from snapshots
)
select kind,item,row_count,payload from result order by sort_order,item;
