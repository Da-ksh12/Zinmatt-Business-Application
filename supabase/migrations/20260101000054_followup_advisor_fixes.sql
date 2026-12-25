-- ---------------------------------------------------------------------------
-- Fixes from re-running Supabase's security advisor after the Phase 5 push,
-- same two categories as 0044 (Phase 4.5), now surfaced by Phase 5's own new
-- functions:
--
-- 1. The 10 new follow-up lifecycle/bulk RPCs (0049/0050) are SECURITY
--    DEFINER and, same as every RPC 0044 already fixed, got Postgres's
--    default EXECUTE-to-PUBLIC grant -- anon could attempt to call them
--    despite each one's internal auth.uid() checks. Same fix: revoke from
--    public/anon, grant only to authenticated.
--
-- 2. 11 new/changed functions are missing an explicit search_path. Ten are
--    genuinely new (0046-0050). The eleventh, public.search_leads, is a
--    regression: 0044 had already hardened it, but 0048's
--    `create or replace function public.search_leads(...)` replaced the
--    whole function and, since CREATE OR REPLACE does not carry forward a
--    prior separate ALTER FUNCTION ... SET, silently dropped that setting.
--    Re-applying it here restores 0044's fix.
--
-- Same scoped, explicit-list DO blocks as 0044 -- not a schema-wide sweep.
-- ---------------------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in
    select p.oid, n.nspname as schema_name, p.proname as func_name,
           pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'create_followup', 'update_followup', 'reschedule_followup', 'snooze_followup',
        'start_followup', 'cancel_followup', 'complete_followup',
        'bulk_assign_followups', 'bulk_reschedule_followups', 'bulk_cancel_followups'
      )
  loop
    execute format('revoke all on function %I.%I(%s) from public', r.schema_name, r.func_name, r.args);
    execute format('revoke all on function %I.%I(%s) from anon', r.schema_name, r.func_name, r.args);
    execute format('grant execute on function %I.%I(%s) to authenticated', r.schema_name, r.func_name, r.args);
  end loop;
end;
$$;

-- public.search_followups, public.get_followup_work_summary,
-- public.get_lead_next_action and public.get_student_next_action are
-- SECURITY INVOKER (RLS is the only gate, by design -- see their own
-- comments), so unlike the SECURITY DEFINER RPCs above they are not flagged
-- here and do not need this grant tightened.

do $$
declare
  r record;
begin
  for r in
    select p.oid, n.nspname as schema_name, p.proname as func_name,
           pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (
      values
        ('public','search_leads'), ('public','suggest_next_followup'), ('public','search_followups'),
        ('public','get_followup_work_summary'), ('app','followup_due_at'), ('app','guard_followup_outcome'),
        ('app','guard_followup_status_transition'), ('app','compute_lead_next_action'),
        ('app','compute_student_next_action'), ('app','ist_day_start'), ('app','followup_missed_grace_hours')
    )
  loop
    execute format('alter function %I.%I(%s) set search_path = public, pg_temp', r.schema_name, r.func_name, r.args);
  end loop;
end;
$$;
