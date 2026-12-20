-- Read-only staging inspection. Requires no customer data or JWT.
select current_setting('server_version_num')::int>=150000 as supports_invoker_views,
       to_regprocedure('public.ops_v2_actor()') is not null as actor_installed;
select c.relname,c.relrowsecurity,
       has_table_privilege('authenticated',c.oid,'select') as can_select,
       has_table_privilege('authenticated',c.oid,'update') as can_update,
       has_table_privilege('authenticated',c.oid,'insert') as can_insert
from pg_class c where c.relnamespace='public'::regnamespace and c.relname in
 ('service_requests','request_delete_requests','request_activity_log','employees','support_tickets','ops_reset_requests');
select tablename,policyname,permissive,roles,cmd from pg_policies
 where schemaname='public' and tablename in ('service_requests','request_delete_requests',
   'request_activity_log','employees','support_tickets','ops_reset_requests');
select oid::regprocedure,pg_get_function_arguments(oid),prosecdef from pg_proc
 where pronamespace='public'::regnamespace and proname in
 ('approve_and_delete_service_request','convert_support_ticket_to_request');
select conrelid::regclass,conname,pg_get_constraintdef(oid) from pg_constraint
 where conrelid in ('public.service_requests'::regclass,'public.request_delete_requests'::regclass,
                    'public.request_activity_log'::regclass,'public.support_tickets'::regclass);
select tablename,indexdef from pg_indexes where schemaname='public' and tablename in
 ('service_requests','request_delete_requests','request_activity_log');
explain (costs on) select id,updated_at from public.service_requests order by created_at desc,id desc limit 500;
explain (costs on) select id,request_id from public.request_delete_requests where status='pending' order by created_at desc,id desc limit 500;
explain (costs on) select id,request_id from public.request_activity_log order by created_at desc,id desc limit 40;
