-- ---------------------------------------------------------------------------
-- The activity trail wrote follow-up times in UTC: one set for 11:00 PM was
-- logged as "scheduled for 05:30 PM". These four functions format a time into
-- text, so they run in the business timezone. Stored values are timestamptz
-- and are not affected.
-- ---------------------------------------------------------------------------

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname in ('create_followup', 'reschedule_followup', 'snooze_followup'))
       or (n.nspname = 'app' and p.proname = 'on_lead_change')
  loop
    execute format('alter function %s set timezone = %L', f, 'Asia/Kolkata');
  end loop;
end;
$$;
