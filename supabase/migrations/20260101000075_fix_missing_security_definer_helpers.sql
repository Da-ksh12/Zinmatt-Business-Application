-- ---------------------------------------------------------------------------
-- A second instance of the exact bug class fixed in migration 0062
-- (app.is_admin_or_above/app.is_super_admin missing `security definer`),
-- found while live-testing Phase 8's public.get_current_call_session()
-- against production with a genuinely simulated authenticated session
-- (`set local role authenticated; set local request.jwt.claims = ...`) --
-- and confirmed to ALSO be live and reproducible via a real REST call
-- (curl with a genuine password-grant access token), not a testing
-- artifact. This is NOT a new bug Phase 8 introduced; it predates this
-- phase and independently breaks currently-shipped functionality.
--
-- Root cause: app.compute_lead_next_action, app.compute_student_next_action,
-- app.compute_payment_status, app.followup_due_at, and app.ist_day_start are
-- all plain `language sql`, non-security-definer functions -- eligible for
-- Postgres's function inlining. Every one of them is called, by
-- schema-qualified name, from *other* security-invoker functions
-- (public.search_leads, public.get_lead_next_action,
-- public.get_student_next_action, public.get_followup_work_summary,
-- public.get_payment_collection_summary, public.search_payment_expectations,
-- and this phase's public.get_current_call_session/get_call_metrics).
-- Because none of them block inlining, Postgres substitutes their body text
-- directly into the calling query, collapsing the function-call boundary --
-- at which point the reference to schema `app` is evaluated under the
-- *original caller's* role (authenticated/anon), which has EXECUTE on these
-- specific functions but, by design, no blanket USAGE on schema `app`
-- (`app` is internal plumbing -- see migration 0001's comment). Result:
-- "permission denied for schema app" for any of the seven public RPCs above,
-- for any real authenticated caller -- reproduced live via both a simulated
-- session and a genuine curl-obtained access token against
-- /rest/v1/rpc/search_leads.
--
-- The fix is the same one used in migration 0062: adding `security definer`
-- makes a function ineligible for inlining, so the reference becomes a
-- genuine, opaque function call -- which only requires EXECUTE on the
-- function itself (already granted to every one of these), never USAGE on
-- its containing schema. Every body below is reproduced byte-for-byte from
-- its current production definition (confirmed via pg_get_functiondef);
-- only `security definer set search_path = public, pg_temp` is added.
-- ---------------------------------------------------------------------------

create or replace function app.compute_lead_next_action(p_lead_id uuid, p_lead_status lead_status)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with active_followup as (
    select f.type, app.followup_due_at(f) as due_at
    from followups f
    where f.lead_id = p_lead_id and f.status in ('pending', 'in_progress', 'snoozed')
    order by f.scheduled_at asc
    limit 1
  )
  select case
    when p_lead_status in ('converted', 'not_interested', 'lost') then 'NO_ACTION'
    when (select due_at from active_followup) is not null and (select due_at from active_followup) <= now() then
      case (select type from active_followup)
        when 'payment_reminder' then 'SEND_PAYMENT_REMINDER'
        when 'emi_collection' then 'COLLECT_PAYMENT'
        when 'webinar_reminder' then 'ATTEND_WEBINAR'
        when 'webinar_followup' then 'WEBINAR_FOLLOWUP'
        else 'CALL'
      end
    when (select due_at from active_followup) is not null then 'WAIT'
    when p_lead_status = 'payment_pending' then 'COLLECT_PAYMENT'
    when p_lead_status = 'webinar_assigned' then 'ATTEND_WEBINAR'
    when p_lead_status in ('new', 'community_joined', 'no_answer', 'wrong_number') then 'CALL'
    when p_lead_status in ('contacted', 'webinar_attended', 'interested') then 'FOLLOW_UP'
    else 'WAIT'
  end;
$$;

create or replace function app.compute_student_next_action(p_student_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with active_followup as (
    select f.type, app.followup_due_at(f) as due_at
    from followups f
    where f.student_id = p_student_id and f.status in ('pending', 'in_progress', 'snoozed')
    order by f.scheduled_at asc
    limit 1
  ),
  overdue_installment as (
    select i.id from installments i
    join payment_plans pp on pp.id = i.payment_plan_id
    join student_courses sc on sc.id = pp.student_course_id
    where sc.student_id = p_student_id and i.status in ('due', 'overdue')
    limit 1
  )
  select case
    when (select due_at from active_followup) is not null and (select due_at from active_followup) <= now() then
      case (select type from active_followup)
        when 'payment_reminder' then 'SEND_PAYMENT_REMINDER'
        when 'emi_collection' then 'COLLECT_PAYMENT'
        else 'CALL'
      end
    when (select due_at from active_followup) is not null then 'WAIT'
    when exists (select 1 from overdue_installment) then 'COLLECT_PAYMENT'
    else 'NO_ACTION'
  end;
$$;

create or replace function app.compute_payment_status(p_student_course_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when sc.amount_paid >= sc.course_fee then 'PAID'
    when exists (
      select 1 from payment_expectations pe
      where pe.student_course_id = p_student_course_id
        and pe.status in ('pending', 'in_progress')
        and pe.expected_date < (app.ist_day_start(now()))::date
    ) then 'OVERDUE'
    when sc.amount_paid > 0 then 'PARTIALLY_PAID'
    else 'PAYMENT_PENDING'
  end
  from student_courses sc where sc.id = p_student_course_id;
$$;

create or replace function app.followup_due_at(f followups)
returns timestamptz
language sql
immutable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(f.due_at, f.scheduled_at);
$$;

create or replace function app.ist_day_start(p_at timestamptz default now())
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select date_trunc('day', p_at at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
$$;

-- Same class of helper, same fix, for consistency and to close off the same
-- bug for whatever calls these next (lead_next_action is Phase 3's
-- superseded-but-still-present function; normalize_phone/
-- resolve_commission_rule/storage_path_org_id/followup_missed_grace_hours
-- are all simple SQL helpers callable from other invoker contexts).

create or replace function app.lead_next_action(p_status lead_status, p_next_follow_up_at timestamptz)
returns text
language sql
immutable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_status in ('converted', 'not_interested', 'lost') then 'NO_ACTION'
    when p_next_follow_up_at is not null and p_next_follow_up_at <= now() then 'FOLLOW_UP'
    when p_status = 'follow_up' then 'FOLLOW_UP'
    when p_status = 'payment_pending' then 'COLLECT_PAYMENT'
    when p_status = 'webinar_assigned' then 'ATTEND_WEBINAR'
    when p_status in ('new', 'community_joined') then 'CALL_NOW'
    when p_status in ('no_answer', 'wrong_number') then 'CALL_NOW'
    when p_status in ('contacted', 'webinar_attended') then 'FOLLOW_UP'
    when p_status = 'interested' then 'SEND_REMINDER'
    else 'WAITING_FOR_RESPONSE'
  end;
$$;

create or replace function app.normalize_phone(p_phone text)
returns text
language sql
immutable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_phone is null or length(trim(p_phone)) = 0 then null
    when regexp_replace(trim(p_phone), '[^0-9]', '', 'g') ~ '^91[0-9]{10}$'
      then '+' || regexp_replace(trim(p_phone), '[^0-9]', '', 'g')
    when regexp_replace(trim(p_phone), '[^0-9]', '', 'g') ~ '^[0-9]{10}$'
      then '+91' || regexp_replace(trim(p_phone), '[^0-9]', '', 'g')
    when trim(p_phone) ~ '^\+'
      then '+' || regexp_replace(trim(p_phone), '[^0-9]', '', 'g')
    else regexp_replace(trim(p_phone), '[^0-9]', '', 'g')
  end;
$$;

create or replace function app.resolve_commission_rule(p_organization_id uuid, p_associate_id uuid, p_course_id uuid, p_trigger commission_trigger)
returns commission_rules
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select *
  from commission_rules
  where organization_id = p_organization_id
    and trigger_event = p_trigger
    and is_active
    and effective_from <= current_date
    and (effective_to is null or effective_to >= current_date)
    and (associate_id is null or associate_id = p_associate_id)
    and (course_id is null or course_id = p_course_id)
  order by
    (associate_id is not null)::int + (course_id is not null)::int desc,
    priority desc,
    created_at desc
  limit 1;
$$;

create or replace function app.storage_path_org_id(p_object_name text)
returns uuid
language sql
immutable
security definer
set search_path = public, pg_temp
as $$
  select nullif((storage.foldername(p_object_name))[1], '')::uuid;
$$;

create or replace function app.followup_missed_grace_hours(p_organization_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select value #>> '{}' from system_settings where organization_id = p_organization_id and key = 'followup_missed_grace_hours'),
    (select value #>> '{}' from system_settings where organization_id is null and key = 'followup_missed_grace_hours'),
    '24'
  )::numeric;
$$;
