-- ---------------------------------------------------------------------------
-- 1. Refunds are possible for 7 days from the day a payment was received.
--    Commission is not held back for this: if it has been transferred and the
--    sale is then refunded, it comes out of the next transfer (migration 139).
-- 2. A course that is fully refunded stays in the lists, marked Refunded, and
--    no longer shows money owed.
-- 3. Converting a lead keeps the details typed into the form.
-- ---------------------------------------------------------------------------

alter table organization_billing_settings
  add column refund_window_days integer not null default 7 check (refund_window_days >= 0);

-- Last calendar day (IST) on which a payment can still be refunded.
create function app.refundable_until(p_occurred_at timestamptz, p_organization_id uuid)
returns date
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (p_occurred_at at time zone 'Asia/Kolkata')::date
         + coalesce((select refund_window_days from organization_billing_settings where organization_id = p_organization_id), 7)
$$;

create function app.in_refund_window(p_occurred_at timestamptz, p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (now() at time zone 'Asia/Kolkata')::date <= app.refundable_until(p_occurred_at, p_organization_id)
$$;

grant execute on function app.refundable_until(timestamptz, uuid) to authenticated, service_role;
grant execute on function app.in_refund_window(timestamptz, uuid) to authenticated, service_role;

create or replace function app.process_refund_for_payment(p_payment_id uuid, p_amount numeric, p_reason text, p_actor uuid)
returns refunds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_org_id uuid;
  v_already_refunded numeric;
  v_refund refunds;
  v_associate_id uuid;
begin
  select * into v_payment from payments where id = p_payment_id for update;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND: payment not found';
  end if;
  v_org_id := v_payment.organization_id;
  if v_org_id is distinct from app.current_organization_id() then
    raise exception 'PAYMENT_NOT_FOUND: payment not found in your organization';
  end if;
  if not app.in_refund_window(v_payment.occurred_at, v_org_id) then
    raise exception 'REFUND_WINDOW_CLOSED: this payment could be refunded until %', to_char(app.refundable_until(v_payment.occurred_at, v_org_id), 'DD Mon YYYY');
  end if;

  select coalesce(sum(amount), 0) into v_already_refunded from refunds where payment_id = p_payment_id and status <> 'failed';
  if p_amount > (v_payment.amount - v_already_refunded) then
    raise exception 'REFUND_EXCEEDS_PAYMENT: refund of % exceeds the refundable balance of %', p_amount, (v_payment.amount - v_already_refunded);
  end if;

  insert into refunds (payment_id, amount, reason, status, refunded_by, refunded_at)
  values (p_payment_id, p_amount, p_reason, 'paid', p_actor, now())
  returning * into v_refund;

  if v_payment.student_course_id is not null then
    update student_courses set amount_paid = amount_paid - p_amount, updated_at = now() where id = v_payment.student_course_id;
    select associate_id into v_associate_id from students where id = (select student_id from student_courses where id = v_payment.student_course_id);
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_org_id, p_actor, 'refund_processed', 'refunds', v_refund.id,
    jsonb_build_object('payment_id', p_payment_id, 'payment_amount', v_payment.amount),
    jsonb_build_object('refund_amount', p_amount, 'reason', p_reason));

  perform app.emit_payment_event('refund.processed', v_org_id, v_associate_id, jsonb_build_object('payment_id', p_payment_id, 'refund_id', v_refund.id, 'amount', p_amount, 'student_course_id', v_payment.student_course_id));

  return v_refund;
end;
$$;

create or replace function public.process_student_refund(p_student_course_id uuid, p_amount numeric, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org_id uuid;
  v_refundable numeric;
  v_remaining numeric;
  v_chunk numeric;
  v_payment record;
  v_refund refunds;
  v_refund_ids uuid[] := '{}';
  v_payments_affected int := 0;
begin
  if v_actor is null or not (app.has_permission('finance.refunds.create') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to process refunds';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT: refund amount must be positive';
  end if;

  select sc.organization_id into v_org_id from student_courses sc where sc.id = p_student_course_id for update;
  if v_org_id is null then
    raise exception 'ENROLLMENT_NOT_FOUND: enrollment not found';
  end if;
  if v_org_id is distinct from app.current_organization_id() then
    raise exception 'ENROLLMENT_NOT_FOUND: enrollment not found in your organization';
  end if;

  select coalesce(sum(p.amount - p.refunded_amount), 0) into v_refundable
  from payments p
  where p.student_course_id = p_student_course_id and p.status = 'paid'
    and app.in_refund_window(p.occurred_at, p.organization_id);

  if p_amount > v_refundable then
    raise exception 'REFUND_EXCEEDS_REFUNDABLE: only % can be refunded. Payments older than the refund window cannot be refunded.', v_refundable;
  end if;

  v_remaining := p_amount;

  for v_payment in
    select p.id, p.amount - p.refunded_amount as left_on_it
    from payments p
    where p.student_course_id = p_student_course_id and p.status = 'paid'
      and app.in_refund_window(p.occurred_at, p.organization_id)
    order by p.occurred_at asc, p.created_at asc
  loop
    exit when v_remaining <= 0;
    v_chunk := least(v_remaining, v_payment.left_on_it);
    if v_chunk > 0 then
      v_refund := app.process_refund_for_payment(v_payment.id, v_chunk, p_reason, v_actor);
      v_refund_ids := array_append(v_refund_ids, v_refund.id);
      v_payments_affected := v_payments_affected + 1;
      v_remaining := v_remaining - v_chunk;
    end if;
  end loop;

  if v_remaining > 0 then
    raise exception 'ALLOCATION_FAILED: could not allocate % of the requested refund across this student''s payments', v_remaining;
  end if;

  return jsonb_build_object(
    'student_course_id', p_student_course_id,
    'total_refunded', p_amount,
    'payments_affected', v_payments_affected,
    'refund_ids', to_jsonb(v_refund_ids)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Fully refunded courses
-- ---------------------------------------------------------------------------

-- 'dropped' is only ever set here: everything given back. The course then
-- leaves "outstanding", reminders and automatic payment matching, which all
-- look at active courses only.
create function app.sync_enrollment_refund_state(p_student_course_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_fully boolean;
begin
  select coalesce(sum(refunded_amount), 0) > 0 and coalesce(sum(amount - refunded_amount), 0) <= 0
    into v_fully
    from payments where student_course_id = p_student_course_id and status = 'paid';

  if v_fully then
    update student_courses set status = 'dropped', updated_at = now()
      where id = p_student_course_id and status <> 'dropped';
    -- Expected collections are cancelled with their follow-ups.
    update followups set status = 'cancelled', updated_at = now()
      where id in (select followup_id from payment_expectations
                   where student_course_id = p_student_course_id and status in ('pending', 'in_progress', 'snoozed'))
        and status in ('pending', 'in_progress', 'snoozed');
  else
    update student_courses
      set status = case when amount_paid >= course_fee then 'completed'::student_status else 'active'::student_status end, updated_at = now()
      where id = p_student_course_id and status = 'dropped' and amount_paid > 0;
  end if;
end;
$$;

create or replace function app.trg_apply_refund()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment_id uuid := case when tg_op = 'DELETE' then old.payment_id else new.payment_id end;
  v_student_course_id uuid;
begin
  update payments
    set refunded_amount = coalesce((select sum(amount) from refunds where payment_id = v_payment_id and status <> 'failed'), 0),
        updated_at = now()
    where id = v_payment_id
    returning student_course_id into v_student_course_id;
  perform app.sync_commission_refunds(v_payment_id);
  if v_student_course_id is not null then
    perform app.sync_enrollment_refund_state(v_student_course_id);
  end if;
  return null;
end;
$$;

-- Money received again on a refunded course brings it back.
create function app.trg_reactivate_paid_course()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.status = 'dropped' and new.amount_paid > old.amount_paid and new.amount_paid > 0 then
    new.status := case when new.amount_paid >= new.course_fee then 'completed'::student_status else 'active'::student_status end;
  end if;
  return new;
end;
$$;

create trigger student_courses_reactivate_on_payment
  before update of amount_paid on student_courses
  for each row
  execute function app.trg_reactivate_paid_course();

create or replace function app.compute_payment_status(p_student_course_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when sc.status = 'dropped' and sc.amount_paid <= 0 then 'REFUNDED'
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

-- Existing functions with only the lines above changed.
CREATE OR REPLACE FUNCTION app.enroll_student(p_course_id uuid, p_lead_id uuid DEFAULT NULL::uuid, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_batch_id uuid DEFAULT NULL::uuid, p_course_fee numeric DEFAULT NULL::numeric, p_associate_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text, p_initial_payment jsonb DEFAULT NULL::jsonb, p_actor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_lead leads;
  v_student students;
  v_student_course student_courses;
  v_payment payments;
  v_course_fee numeric;
  v_org_id uuid;
  v_org_unit_id uuid;
  v_associate_id uuid;
  v_source_lead_id uuid;
  v_course_name text;
  v_name text;
  v_phone text;
  v_email text;
  v_is_new_student boolean := false;
  v_added_to_existing boolean := false;
  v_has_payment boolean := p_initial_payment ->> 'payment_id' is not null
                           or coalesce((p_initial_payment ->> 'amount')::numeric, 0) > 0;
begin
  if p_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  select coalesce(p_course_fee, default_fee), name into v_course_fee, v_course_name from courses where id = p_course_id and is_active;
  if v_course_fee is null then
    raise exception 'COURSE_NOT_FOUND: course not found or inactive';
  end if;

  if p_lead_id is not null then
    select * into v_lead from leads where id = p_lead_id for update;
    if v_lead.id is null then
      raise exception 'LEAD_NOT_FOUND: lead not found';
    end if;
    if v_lead.status = 'converted' then
      raise exception 'ALREADY_CONVERTED: this lead has already been converted to a student';
    end if;
    if v_lead.status in ('not_interested', 'lost') then
      raise exception 'INVALID_LEAD_STATUS: a % lead cannot be converted', v_lead.status;
    end if;

    v_org_id := v_lead.organization_id;
    v_associate_id := coalesce(p_associate_id, v_lead.assigned_to, p_actor);
    -- Re-resolved from the enrolling associate rather than blindly trusting
    -- the lead's own org_unit_id -- correct even if the lead was reassigned
    -- to someone else without going through app.reassign_lead's sync.
    v_org_unit_id := coalesce(app.member_org_unit_id(v_associate_id, v_org_id), v_lead.org_unit_id);
    v_source_lead_id := v_lead.id;
    v_name := coalesce(nullif(trim(p_name), ''), v_lead.name);
    v_phone := coalesce(nullif(trim(p_phone), ''), v_lead.phone);
    v_email := coalesce(nullif(trim(p_email), ''), v_lead.email);
  else
    if p_name is null or length(trim(p_name)) = 0 or p_phone is null or length(trim(p_phone)) = 0 then
      raise exception 'INVALID_STUDENT: name and phone are required to enroll a student without a lead';
    end if;
    v_org_id := app.current_organization_id();
    if v_org_id is null then
      raise exception 'AUTH_REQUIRED: no active organization membership';
    end if;
    v_associate_id := coalesce(p_associate_id, p_actor);
    -- The enrolling associate's own unit, not the caller's.
    v_org_unit_id := app.member_org_unit_id(v_associate_id, v_org_id);
    v_source_lead_id := null;
    v_name := trim(p_name);
    v_phone := trim(p_phone);
    v_email := nullif(trim(coalesce(p_email, '')), '');
  end if;

  -- Serialises two simultaneous enrollments of one number.
  perform pg_advisory_xact_lock(hashtextextended(v_org_id::text || ':' || app.phone_key(v_phone), 0));

  -- Already in this course? Where old duplicate records exist, the oldest
  -- one with money still due is "the" student.
  select sc.* into v_student_course
  from students s
  join student_courses sc on sc.student_id = s.id
  where s.organization_id = v_org_id
    and app.phone_key(s.phone) = app.phone_key(v_phone)
    and s.associate_id = v_associate_id
    and sc.course_id = p_course_id
    and sc.status <> 'dropped'
  order by (sc.course_fee > sc.amount_paid) desc, sc.created_at
  limit 1;

  if v_student_course.id is not null then
    v_added_to_existing := true;
    select * into v_student from students where id = v_student_course.student_id;
    -- Nothing to add and no lead to close: say so instead of pretending.
    if p_lead_id is null and not v_has_payment then
      raise exception 'STUDENT_EXISTS: % already has this phone number and is enrolled in %.', v_student.name, v_course_name;
    end if;
  else
    select * into v_student
    from students s
    where s.organization_id = v_org_id
      and app.phone_key(s.phone) = app.phone_key(v_phone)
    order by (s.associate_id is not distinct from v_associate_id) desc, s.created_at
    limit 1;

    if v_student.id is null then
      insert into students (organization_id, org_unit_id, associate_id, source_lead_id, name, phone, email, notes)
      values (v_org_id, v_org_unit_id, v_associate_id, v_source_lead_id, v_name, v_phone, v_email, p_notes)
      returning * into v_student;
      v_is_new_student := true;
    elsif v_student.associate_id is distinct from v_associate_id then
      raise exception 'STUDENT_EXISTS: this phone number already belongs to a student of another associate. Ask your admin.';
    end if;

    insert into student_courses (student_id, course_id, batch_id, course_fee, organization_id, associate_id, source_lead_id, created_by)
    values (v_student.id, p_course_id, p_batch_id, v_course_fee, v_org_id, v_associate_id, v_source_lead_id, p_actor)
    returning * into v_student_course;

    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (v_org_id, p_actor, 'enrollment_created', 'student', v_student.id, v_student.name,
      v_student.name || ' enrolled in ' || v_course_name || ' (fee: ' || v_course_fee || ').');

    perform events.emit('enrollment.created', jsonb_build_object(
      'student_course_id', v_student_course.id, 'student_id', v_student.id, 'course_id', p_course_id, 'associate_id', v_associate_id
    ), v_org_id);
    perform app.emit_payment_event('enrollment.created', v_org_id, v_associate_id, jsonb_build_object(
      'student_course_id', v_student_course.id, 'student_id', v_student.id, 'course_id', p_course_id
    ));
  end if;

  if p_lead_id is not null then
    perform set_config('app.allow_lead_conversion', 'true', true);
    update leads
      set status = 'converted', converted_student_id = v_student.id, converted_at = now(), converted_by = p_actor, updated_at = now()
      where id = p_lead_id;

    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (v_org_id, p_actor, 'student_converted', 'student', v_student.id, v_student.name,
      v_student.name || ' converted from a lead into a student.');

    if v_lead.assigned_to is not null then
      insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id)
      values (v_org_id, v_lead.assigned_to, 'student.created', 'Lead converted', v_student.name || ' is now an enrolled student.', 'student', v_student.id);
    end if;

    perform events.emit('lead.status_changed', jsonb_build_object('lead_id', v_lead.id, 'from', v_lead.status, 'to', 'converted'), v_org_id);
    perform events.emit('lead.converted', jsonb_build_object('lead_id', v_lead.id, 'student_id', v_student.id, 'associate_id', v_associate_id), v_org_id);
    perform app.emit_payment_event('lead.converted', v_org_id, v_associate_id, jsonb_build_object('lead_id', v_lead.id, 'student_id', v_student.id));
  end if;

  if v_is_new_student then
    perform events.emit('student.created', jsonb_build_object('student_id', v_student.id, 'lead_id', v_source_lead_id, 'associate_id', v_associate_id), v_org_id);
    perform app.emit_payment_event('student.created', v_org_id, v_associate_id, jsonb_build_object('student_id', v_student.id, 'lead_id', v_source_lead_id));
  end if;

  if p_initial_payment ->> 'payment_id' is not null then
    select * into v_payment from payments where id = (p_initial_payment ->> 'payment_id')::uuid;
    if v_payment.id is null or v_payment.organization_id <> v_org_id then
      raise exception 'PAYMENT_NOT_FOUND: payment not found';
    end if;
    if not (v_payment.associate_id = p_actor or app.is_admin_or_above()) then
      raise exception 'PAYMENT_ACCESS_DENIED: not authorized to reconcile this payment';
    end if;
    v_payment := app.reconcile_payment(v_payment.id, v_student_course.id, p_actor);
    select * into v_student_course from student_courses where id = v_student_course.id;
  elsif p_initial_payment is not null and coalesce((p_initial_payment ->> 'amount')::numeric, 0) > 0 then
    v_payment := app.record_payment(
      v_student_course.id,
      (p_initial_payment ->> 'amount')::numeric,
      coalesce(p_initial_payment ->> 'method', 'cash')::payment_method,
      p_actor,
      null,
      nullif(p_initial_payment ->> 'reference', '')
    );
    if (p_initial_payment ->> 'provider') = 'razorpay' then
      update payments set provider = 'razorpay', provider_payment_id = nullif(p_initial_payment ->> 'provider_payment_id', ''), updated_at = now()
      where id = v_payment.id
      returning * into v_payment;
    end if;
    perform app.calculate_commission(v_student_course.id, v_payment.id, 'on_payment');
    perform events.emit('payment.recorded', jsonb_build_object('payment_id', v_payment.id, 'student_course_id', v_student_course.id, 'amount', v_payment.amount), v_org_id);
    perform app.emit_payment_event('payment.recorded', v_org_id, v_associate_id, jsonb_build_object(
      'payment_id', v_payment.id, 'student_course_id', v_student_course.id, 'amount', v_payment.amount
    ));
    select * into v_student_course from student_courses where id = v_student_course.id;
  end if;

  return jsonb_build_object(
    'student', to_jsonb(v_student),
    'student_course', to_jsonb(v_student_course),
    'payment', case when v_payment.id is not null then to_jsonb(v_payment) else null end,
    'added_to_existing', v_added_to_existing
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_enrolled_students(p_search text DEFAULT NULL::text, p_main_franchise_id uuid DEFAULT NULL::uuid, p_sub_franchise_id uuid DEFAULT NULL::uuid, p_associate_id uuid DEFAULT NULL::uuid, p_course_id uuid DEFAULT NULL::uuid, p_payment_status text DEFAULT NULL::text, p_kyc_status text DEFAULT NULL::text, p_tools_status text DEFAULT NULL::text, p_refund_status text DEFAULT NULL::text, p_enrolled_from date DEFAULT NULL::date, p_enrolled_to date DEFAULT NULL::date, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
with base as (
  select
    sc.id as student_course_id,
    st.id as student_id,
    st.name as student_name,
    st.phone as student_phone,
    st.email as student_email,
    st.associate_id,
    a.full_name as associate_name,
    ap.employee_code as associate_code,
    mf.name as main_franchise_name,
    sf.name as sub_franchise_name,
    c.id as course_id,
    c.name as course_name,
    b.name as batch_name,
    (sc.enrolled_at at time zone 'Asia/Kolkata')::date as enrolled_date,
    sc.status::text as enrollment_status,
    sc.course_fee,
    sc.amount_paid,
    ts.status::text as tools_status_raw
  from student_courses sc
  join students st on st.id = sc.student_id
  join courses c on c.id = sc.course_id
  left join batches b on b.id = sc.batch_id
  left join profiles a on a.id = st.associate_id
  left join associate_profiles ap on ap.user_id = st.associate_id
  left join org_units ou on ou.id = ap.org_unit_id
  left join org_units mf on mf.id = case when ou.node_type = 'franchise' then ou.id when ou.node_type = 'sub_franchise' then ou.parent_id end
  left join org_units sf on sf.id = case when ou.node_type = 'sub_franchise' then ou.id end
  left join student_tools_status ts on ts.student_course_id = sc.id
  where st.organization_id = app.current_organization_id()
    and (p_main_franchise_id is null or mf.id = p_main_franchise_id)
    and (p_sub_franchise_id is null or sf.id = p_sub_franchise_id)
    and (p_associate_id is null or st.associate_id = p_associate_id)
    and (p_course_id is null or c.id = p_course_id)
    and (p_enrolled_from is null or (sc.enrolled_at at time zone 'Asia/Kolkata')::date >= p_enrolled_from)
    and (p_enrolled_to is null or (sc.enrolled_at at time zone 'Asia/Kolkata')::date <= p_enrolled_to)
    and (
      p_search is null or p_search = ''
      or st.name ilike '%' || p_search || '%'
      or st.phone ilike '%' || p_search || '%'
      or coalesce(st.email, '') ilike '%' || p_search || '%'
    )
),
filtered as (
  select b.* from base b
  where (p_payment_status is null or (case app.compute_payment_status(b.student_course_id)
            when 'PAID' then 'paid' when 'OVERDUE' then 'overdue' when 'PARTIALLY_PAID' then 'partial' when 'REFUNDED' then 'refunded' else 'pending' end) = p_payment_status)
    and (p_kyc_status is null or app.kyc_status_for_student(b.student_id) = p_kyc_status)
    and (p_tools_status is null or coalesce(b.tools_status_raw, 'not_eligible') = p_tools_status)
    and (p_refund_status is null or (case
            when coalesce((select sum(r.amount) from payments p join refunds r on r.payment_id = p.id
                           where p.student_course_id = b.student_course_id and r.status <> 'failed'), 0) <= 0 then 'none'
            when b.amount_paid <= 0 then 'refunded'
            else 'partially_refunded' end) = p_refund_status)
),
totals as (select count(*) as total from filtered),
page as (
  select f.* from filtered f
  order by f.enrolled_date desc, f.student_name
  limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
)
select jsonb_build_object(
  'total', (select total from totals),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'student_course_id', pg.student_course_id,
      'student_id', pg.student_id,
      'student_name', pg.student_name,
      'student_phone', pg.student_phone,
      'student_email', pg.student_email,
      'associate_id', pg.associate_id,
      'associate_name', pg.associate_name,
      'associate_code', pg.associate_code,
      'main_franchise_name', pg.main_franchise_name,
      'sub_franchise_name', pg.sub_franchise_name,
      'course_id', pg.course_id,
      'course_name', pg.course_name,
      'batch_name', pg.batch_name,
      'enrolled_date', pg.enrolled_date,
      'enrollment_status', pg.enrollment_status,
      'course_fee', pg.course_fee,
      'amount_paid', pg.amount_paid,
      'remaining', case when pg.enrollment_status = 'dropped' then 0 else greatest(pg.course_fee - pg.amount_paid, 0) end,
      'payment_status', case app.compute_payment_status(pg.student_course_id)
        when 'PAID' then 'paid' when 'OVERDUE' then 'overdue' when 'PARTIALLY_PAID' then 'partial' when 'REFUNDED' then 'refunded' else 'pending' end,
      'kyc_status', app.kyc_status_for_student(pg.student_id),
      'tools_status', coalesce(pg.tools_status_raw, 'not_eligible'),
      'refunded_amount', coalesce((select sum(r.amount) from payments p join refunds r on r.payment_id = p.id
                                   where p.student_course_id = pg.student_course_id and r.status <> 'failed'), 0),
      'refund_status', case
        when coalesce((select sum(r.amount) from payments p join refunds r on r.payment_id = p.id
                       where p.student_course_id = pg.student_course_id and r.status <> 'failed'), 0) <= 0 then 'none'
        when pg.amount_paid <= 0 then 'refunded'
        else 'partially_refunded' end
    ) order by pg.enrolled_date desc, pg.student_name)
    from page pg
  ), '[]'::jsonb)
);
$function$;

CREATE OR REPLACE FUNCTION public.get_student_refund_profile(p_student_course_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'student_course_id', sc.id,
    'student_id', st.id,
    'student_name', st.name,
    'student_phone', st.phone,
    'student_email', st.email,
    'associate_id', st.associate_id,
    'associate_name', pr.full_name,
    'course_id', c.id,
    'course_name', c.name,
    'batch_name', b.name,
    'course_fee', sc.course_fee,
    'total_paid', coalesce((select sum(p.amount) from payments p where p.student_course_id = sc.id and p.status = 'paid'), 0),
    'total_refunded', coalesce((select sum(r.amount) from refunds r join payments p on p.id = r.payment_id where p.student_course_id = sc.id and r.status <> 'failed'), 0),
    'net_paid', sc.amount_paid,
    'refundable', coalesce((select sum(p.amount - p.refunded_amount) from payments p
                            where p.student_course_id = sc.id and p.status = 'paid' and app.in_refund_window(p.occurred_at, p.organization_id)), 0),
    'refundable_until', (select max(app.refundable_until(p.occurred_at, p.organization_id)) from payments p
                         where p.student_course_id = sc.id and p.status = 'paid' and p.amount > p.refunded_amount),
    'remaining', greatest(sc.course_fee - sc.amount_paid, 0),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'amount', p.amount,
        'method', p.method,
        'status', p.status,
        'provider', p.provider,
        'reference', p.reference,
        'occurred_at', p.occurred_at,
        'refunded_amount', coalesce((select sum(r.amount) from refunds r where r.payment_id = p.id and r.status <> 'failed'), 0)
      ) order by p.occurred_at desc)
      from payments p where p.student_course_id = sc.id
    ), '[]'::jsonb),
    'refunds', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'payment_id', r.payment_id,
        'amount', r.amount,
        'reason', r.reason,
        'status', r.status,
        'refunded_at', r.refunded_at,
        'refunded_by_name', rp.full_name
      ) order by r.refunded_at desc nulls last, r.created_at desc)
      from refunds r
      join payments p on p.id = r.payment_id
      left join profiles rp on rp.id = r.refunded_by
      where p.student_course_id = sc.id
    ), '[]'::jsonb)
  )
  from student_courses sc
  join students st on st.id = sc.student_id
  join courses c on c.id = sc.course_id
  left join batches b on b.id = sc.batch_id
  left join profiles pr on pr.id = st.associate_id
  where sc.id = p_student_course_id and app.can_access_student_course(sc.id);
$function$;

-- ---------------------------------------------------------------------------
-- Existing fully refunded courses get marked.
-- ---------------------------------------------------------------------------
do $$
declare
  v_row record;
begin
  for v_row in select distinct student_course_id as id from payments where refunded_amount > 0 and student_course_id is not null loop
    perform app.sync_enrollment_refund_state(v_row.id);
  end loop;
end;
$$;
