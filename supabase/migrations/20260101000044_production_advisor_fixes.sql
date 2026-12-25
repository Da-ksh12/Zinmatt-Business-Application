-- ---------------------------------------------------------------------------
-- Fixes from running Supabase's own security advisor against the real
-- production project (Phase 4.5) -- two real, previously-undetected gaps
-- that only show up against a live project (local dev never had Docker to
-- run this linter against):
--
-- 1. Every `public.*` RPC (create_lead, record_payment, publish_webinar,
--    etc.) is SECURITY DEFINER. Postgres grants EXECUTE on a newly created
--    function to PUBLIC by default -- so despite every one of these
--    checking `auth.uid() is null` internally, the *grant* itself let `anon`
--    (unauthenticated) attempt to call them at all. The internal checks
--    were real defense, but relying on them alone instead of also fixing
--    the grant was a gap. Fixed by revoking from PUBLIC and granting only
--    to `authenticated`.
--
-- 2. 18 functions (mostly small trigger helpers from earlier phases) were
--    missing an explicit `search_path`, which the advisor flags as
--    "Function Search Path Mutable" -- a real hardening gap (an unset
--    search_path can be influenced by whoever calls the function). Grep
--    confirms none of them call an unqualified extensions.* function, so
--    pinning search_path to `public, pg_temp` is safe.
--
-- Both use a scoped DO block (an explicit function-name list, not "every
-- function in the schema") so this only touches what's actually named here
-- -- reviewable, not a blind bulk operation.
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
        'accept_invitation','add_lead_to_webinar','archive_webinar','assign_webinar_leads',
        'bulk_add_lead_tag','bulk_add_leads_to_webinar','bulk_add_to_call_queue','bulk_assign_leads',
        'bulk_assign_webinar','bulk_schedule_followup','bulk_update_lead_status','bulk_update_lead_temperature',
        'cancel_lead_import','cancel_webinar','commit_lead_import','complete_webinar','convert_lead_to_student',
        'create_invitation','create_lead','create_lead_for_webinar','create_lead_import','create_webinar',
        'duplicate_webinar','end_webinar_work','get_current_access','get_webinar_analytics','log_auth_event',
        'pause_webinar_work','publish_webinar','reassign_lead','record_payment','remove_lead_from_webinar',
        'revoke_invitation','select_webinar','set_profile_status','start_webinar','start_webinar_work',
        'update_registration_status','update_webinar'
      )
  loop
    execute format('revoke all on function %I.%I(%s) from public', r.schema_name, r.func_name, r.args);
    execute format('revoke all on function %I.%I(%s) from anon', r.schema_name, r.func_name, r.args);
    execute format('grant execute on function %I.%I(%s) to authenticated', r.schema_name, r.func_name, r.args);
  end loop;
end;
$$;

-- claim_unprocessed_events is deliberately service_role-only (migration
-- 0017 already revokes public/authenticated/anon and grants only
-- service_role) -- correctly not in the list above; confirmed still correct
-- by the advisor not flagging it.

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
        ('app','check_org_unit_node_type'), ('app','check_org_unit_parent_type'),
        ('app','guard_lead_status_transition'), ('app','guard_registration_status_transition'),
        ('app','guard_webinar_status_transition'), ('app','is_admin_or_above'), ('app','is_super_admin'),
        ('app','lead_next_action'), ('app','normalize_phone'), ('app','recalc_bill_total_on_discount_change'),
        ('app','recalc_bill_totals'), ('app','resolve_commission_rule'), ('public','search_leads'),
        ('public','search_webinars'), ('app','set_updated_at'), ('app','storage_path_org_id'),
        ('app','student_progress_touch'), ('app','touch_lead_activity')
    )
  loop
    execute format('alter function %I.%I(%s) set search_path = public, pg_temp', r.schema_name, r.func_name, r.args);
  end loop;
end;
$$;
