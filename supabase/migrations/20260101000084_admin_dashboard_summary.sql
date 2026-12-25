-- ---------------------------------------------------------------------------
-- Phase 10: Admin Command Center + Business Analytics -- the /admin
-- dashboard's two core RPCs. Every number here comes from a real query
-- against the existing ledger tables (leads/calls/followups/student_courses/
-- payments/payment_expectations/webinars/payment_webhook_events) -- nothing
-- here is invented, hard-coded, or derived from frontend state (brief
-- section 5/52).
--
-- SECURITY INVOKER throughout, same precedent as get_admin_call_analytics/
-- get_payment_collection_summary: relies entirely on each table's existing
-- RLS (leads_select/calls_select/followups_select/student_courses_select/
-- payments_select/payment_expectations_select, all already scoped via
-- can_access_org_unit for admin-or-above, own-row for an associate). An
-- associate calling these gets their own data back, correctly scoped by
-- RLS, not an error -- exactly how get_admin_call_analytics already
-- documents itself.
--
-- "Today" is always the Asia/Kolkata business day (app.ist_day_start,
-- Phase 5), never the browser's local day or a bare UTC date (brief
-- section 38/52).
-- ---------------------------------------------------------------------------

create function public.get_admin_dashboard_summary()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'leads_today', (
      select count(*) from leads l
      where l.organization_id = app.current_organization_id()
        and l.created_at >= app.ist_day_start(now()) and l.created_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'calls_today', (
      select count(*) from calls c
      where c.organization_id = app.current_organization_id()
        and c.started_at >= app.ist_day_start(now()) and c.started_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'followups_due_today', (
      select count(*) from followups f
      where f.organization_id = app.current_organization_id()
        and f.status in ('pending', 'in_progress')
        and app.followup_due_at(f) >= app.ist_day_start(now()) and app.followup_due_at(f) < app.ist_day_start(now()) + interval '1 day'
    ),
    'students_converted_today', (
      -- "Converted" = an explicit enrollment (student_courses row) created
      -- today, never inferred from a Razorpay payment alone (brief section
      -- 25/52/most-important-rules).
      select count(*) from student_courses sc
      where sc.organization_id = app.current_organization_id()
        and sc.created_at >= app.ist_day_start(now()) and sc.created_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'payments_collected_today', (
      -- Authoritative ledger only: status = 'paid' AND already reconciled
      -- to a real enrollment (student_course_id is not null) -- an
      -- unattached/unreconciled Razorpay webhook payment is deliberately
      -- excluded (brief section 15: "do not treat a webhook event as a
      -- manually confirmed student enrollment").
      select coalesce(sum(p.amount), 0) from payments p
      where p.organization_id = app.current_organization_id()
        and p.status = 'paid' and p.student_course_id is not null
        and p.occurred_at >= app.ist_day_start(now()) and p.occurred_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'outstanding_collections', (
      -- Enrolled course fee minus valid recorded payments, across every
      -- still-active enrollment (brief section 52's exact definition).
      select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc
      where sc.organization_id = app.current_organization_id() and sc.status = 'active'
    ),
    'active_associates', (
      select count(*) from organization_members om
      where om.organization_id = app.current_organization_id() and om.role = 'associate' and om.is_active
    ),
    'upcoming_webinars_count', (
      select count(*) from webinars w
      where w.organization_id = app.current_organization_id()
        and w.status in ('upcoming', 'live')
        and w.scheduled_date >= (app.ist_day_start(now()))::date
    )
  );
$$;

revoke all on function public.get_admin_dashboard_summary from public, anon;
grant execute on function public.get_admin_dashboard_summary to authenticated;

comment on function public.get_admin_dashboard_summary is
  'Every field here is a direct aggregate over real tables -- see the inline '
  'comment on each for its exact source, matching brief section 52''s '
  '"identify each metric''s source" requirement. Never fabricated, never a '
  'frontend-derived number.';

-- ---------------------------------------------------------------------------
-- Needs Attention (brief section 7). Every item here is backed by a real,
-- currently-true condition -- never a placeholder warning. Two brief
-- examples ("pending webinar registrations awaiting approval") describe a
-- workflow that does not exist anywhere in this codebase (no associate
-- webinar-access-approval concept was ever built -- confirmed exhaustively
-- while surveying for Phase 9, and reconfirmed here; per explicit prior
-- direction this is documented as a gap, not fabricated) and is
-- deliberately omitted rather than invented.
-- ---------------------------------------------------------------------------

create function public.get_admin_attention_items()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with overdue_collections as (
    select count(*) as cnt from payment_expectations pe
    where pe.organization_id = app.current_organization_id()
      and pe.status in ('pending', 'in_progress')
      and pe.expected_date < (app.ist_day_start(now()))::date
  ),
  missed_followups as (
    select count(*) as cnt from followups f
    where f.organization_id = app.current_organization_id() and f.status = 'missed'
  ),
  -- A lead that has never once had a follow-up scheduled and is not in a
  -- terminal state -- a real "falling through the cracks" signal, not the
  -- same thing as compute_lead_next_action's WAIT/CALL branching (which
  -- always returns something and is not itself a warning condition).
  leads_without_next_action as (
    select count(*) as cnt from leads l
    where l.organization_id = app.current_organization_id()
      and l.status not in ('converted', 'not_interested', 'lost')
      and not exists (select 1 from followups f where f.lead_id = l.id)
  ),
  failed_payment_syncs as (
    select count(*) as cnt from payment_webhook_events e
    where e.organization_id = app.current_organization_id() and e.processing_status in ('failed', 'ignored')
      and e.received_at >= now() - interval '30 days'
  ),
  unreconciled_payments as (
    select count(*) as cnt from payments p
    where p.organization_id = app.current_organization_id() and p.provider = 'razorpay' and p.student_course_id is null
  )
  select jsonb_build_object(
    'overdue_collections', (select cnt from overdue_collections),
    'missed_followups', (select cnt from missed_followups),
    'leads_without_next_action', (select cnt from leads_without_next_action),
    'failed_payment_syncs', (select cnt from failed_payment_syncs),
    'unreconciled_payments', (select cnt from unreconciled_payments)
  );
$$;

revoke all on function public.get_admin_attention_items from public, anon;
grant execute on function public.get_admin_attention_items to authenticated;
