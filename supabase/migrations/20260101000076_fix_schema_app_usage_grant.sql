-- ---------------------------------------------------------------------------
-- Corrects migration 0075. That migration's diagnosis of the "permission
-- denied for schema app" bug was right, but its fix was wrong: adding
-- `security definer` to the *referenced* helpers (compute_lead_next_action,
-- compute_student_next_action, compute_payment_status,
-- resolve_commission_rule, ...) does nothing for this error -- confirmed by
-- an isolated repro (an invoker outer function calling a security-definer
-- inner function still failed identically, "during inlining" of the OUTER
-- function). The failure happens while parsing the *outer*, still-invoker
-- function's own body (public.search_leads, public.get_followup_work_summary,
-- etc.), under the real calling role -- which needs USAGE on schema `app` to
-- even resolve a schema-qualified reference to it, regardless of the
-- referenced function's own security mode.
--
-- Making those *outer* functions security definer instead (the fix that
-- would actually work for the parse error) was rejected: several of them
-- were deliberately built SECURITY INVOKER so their internal queries stay
-- scoped by the real caller's RLS (search_leads reads `leads`,
-- get_followup_work_summary reads `followups`, by the querying role's own
-- session) -- flipping them to definer would run those reads as the
-- function owner instead, an RLS bypass. The same reasoning applies to
-- 0075's changes: compute_lead_next_action/compute_student_next_action
-- query `followups`/`installments` by a caller-supplied id with no
-- authorization check of their own (they relied on RLS scoping the calling
-- role's access); compute_payment_status and resolve_commission_rule query
-- `payment_expectations`/`commission_rules` by a caller-supplied id the same
-- way. Left as security definer, any authenticated user could pass an
-- arbitrary id belonging to another organization's lead/student/commission
-- rule and read back whether it has an active follow-up, its due date, or
-- its payment/commission state -- a real, if narrow, cross-organization
-- information leak 0075 would have introduced. Caught before it reached
-- anyone: both migrations were pushed and re-tested against production in
-- the same session, and this correction follows immediately.
--
-- The actual, safe fix: `app` was always meant to be reachable through
-- individually curated EXECUTE grants (every safe helper already has one --
-- confirmed via has_function_privilege for both compute_lead_next_action and
-- current_user_id returning true even before this fix) -- it just never
-- received the schema-level USAGE grant that qualified-name resolution also
-- requires, independent of EXECUTE. Granting bare USAGE does not itself
-- allow calling anything: a function still needs its own EXECUTE grant
-- (already curated per-function throughout this schema, revoked from
-- public/anon and explicitly granted to authenticated where intended) to be
-- invocable at all. Verified directly against production (both via a
-- simulated authenticated session and, for search_leads specifically, a
-- genuine password-grant access token against the real REST endpoint)
-- before and after this exact grant, isolated from every other change.
-- ---------------------------------------------------------------------------

grant usage on schema app to authenticated;

-- Revert every 0075 body to its original, pre-existing definition --
-- restoring the same authorization posture (RLS-scoped via the querying
-- role) they had before that migration, now that the grant above is the
-- actual fix. Reproduced byte-for-byte from each function's definition
-- immediately prior to migration 0075.

create or replace function app.compute_lead_next_action(p_lead_id uuid, p_lead_status lead_status)
returns text
language sql
stable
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
set search_path = public, pg_temp
as $$
  select coalesce(f.due_at, f.scheduled_at);
$$;

create or replace function app.ist_day_start(p_at timestamptz default now())
returns timestamptz
language sql
stable
set search_path = public, pg_temp
as $$
  select date_trunc('day', p_at at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
$$;

create or replace function app.lead_next_action(p_status lead_status, p_next_follow_up_at timestamptz)
returns text
language sql
immutable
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
set search_path = public, pg_temp
as $$
  select nullif((storage.foldername(p_object_name))[1], '')::uuid;
$$;

create or replace function app.followup_missed_grace_hours(p_organization_id uuid)
returns numeric
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select value #>> '{}' from system_settings where organization_id = p_organization_id and key = 'followup_missed_grace_hours'),
    (select value #>> '{}' from system_settings where organization_id is null and key = 'followup_missed_grace_hours'),
    '24'
  )::numeric;
$$;
