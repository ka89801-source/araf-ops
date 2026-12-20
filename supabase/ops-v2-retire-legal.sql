-- Independent of the orders migration. Safe on a fresh or partially installed project.
begin;
do $retire$
declare job bigint; fn regprocedure;
begin
  if to_regclass('cron.job') is not null then
    for job in select jobid from cron.job where jobname='araf-ops-legal-v2' loop
      perform cron.unschedule(job);
    end loop;
  end if;
  if to_regclass('public.ops_v2_legal_config') is not null then
    update public.ops_v2_legal_config set enabled=false where enabled;
    alter table public.ops_v2_legal_config alter column enabled set default false;
    revoke insert,update,delete on public.ops_v2_legal_config from public,anon,authenticated,service_role;
  end if;
  if to_regclass('public.ops_v2_legal_jobs') is not null then
    revoke insert,update,delete,truncate on public.ops_v2_legal_jobs from public,anon,authenticated,service_role;
  end if;
  -- Only the retired worker's entry points. No CASCADE and no deletion of data.
  for fn in select p.oid::regprocedure from pg_proc p
    where p.pronamespace='public'::regnamespace and p.prokind='f'
      and p.proname in ('ops_v2_legal_tick','ops_v2_legal_scan','ops_v2_legal_retry',
        'ops_v2_legal_claim','ops_v2_legal_finish','ops_v2_legal_enqueue',
        'ops_v2_legal_status','ops_v2_legal_report')
  loop
    execute format('drop function %s restrict',fn);
  end loop;
end $retire$;
commit;
