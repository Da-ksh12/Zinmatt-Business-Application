-- Zinmatt go-live, 12 December 2026.
-- Paste this WHOLE file into the Supabase SQL Editor and press Run, once.
-- It applies everything or nothing: if any line fails, no change is made.

begin;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payments' and column_name = 'refunded_amount') then
    raise exception 'These changes are already applied. Nothing to do.';
  end if;
end;
$$;

-- ===================== 20260101000137_same_phone_same_student.sql =====================
-- ---------------------------------------------------------------------------
-- Same phone number = same student.
--
-- Before this migration every Razorpay / Finance payment arrived with no
-- student attached, and enrolling always inserted a new `students` row. One
-- person paying twice therefore showed as two unrelated payments, and often
-- ended up as two student records.
--
--   1. A payment that arrives without a student is attached automatically
--      when its payer phone points at exactly one enrollment with money due.
--   2. A new enrollment picks up payments already waiting from that phone.
--   3. Enrolling a known phone reuses the student record; for a course they
--      are already in, the money entered is added to that enrollment.
--   4. The same transaction cannot be entered a second time by hand.
--
-- Money is never attributed on a guess: anything ambiguous stays in
-- "New Payments" for a person to decide. No existing row is modified.
-- ---------------------------------------------------------------------------

-- Numbers are compared by their last 10 digits, so "+91 98765 43210",
-- "098765-43210" and "9876543210" are one number. Shorter values are not an
-- identity and never match anything.
create function app.phone_key(p_phone text)
returns text
language sql
immutable
as $$
  select case
    when length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 10
      then right(regexp_replace(p_phone, '\D', '', 'g'), 10)
  end
$$;

grant execute on function app.phone_key(text) to anon, authenticated, service_role;

create index students_phone_key_idx on students (organization_id, app.phone_key(phone));

-- ---------------------------------------------------------------------------
-- Attach one waiting payment to its student, if there is no doubt about it.
-- Returns the enrollment it was attached to, or null when left alone.
-- ---------------------------------------------------------------------------

create function app.auto_link_payment(p_payment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_open uuid[];
  v_student_course_id uuid;
  v_remaining numeric;
  v_student_id uuid;
  v_student_name text;
begin
  select * into v_payment from payments where id = p_payment_id for update;
  if v_payment.id is null
     or v_payment.student_course_id is not null
     or v_payment.status <> 'paid'
     or app.phone_key(v_payment.payer_phone) is null then
    return null;
  end if;

  -- Only students of the associate who received the money: commission follows
  -- the student's associate, so crossing associates is a human decision.
  select array_agg(sc.id) into v_open
  from students s
  join student_courses sc on sc.student_id = s.id
  where s.organization_id = v_payment.organization_id
    and app.phone_key(s.phone) = app.phone_key(v_payment.payer_phone)
    and s.associate_id = v_payment.associate_id
    and sc.status in ('active', 'on_hold')
    and sc.course_fee > sc.amount_paid;

  -- Two things they still owe on (two courses, or an old duplicate record):
  -- we cannot know which one this money is for.
  if coalesce(cardinality(v_open), 0) <> 1 then
    return null;
  end if;
  v_student_course_id := v_open[1];

  select sc.course_fee - sc.amount_paid, s.id, s.name
    into v_remaining, v_student_id, v_student_name
  from student_courses sc
  join students s on s.id = sc.student_id
  where sc.id = v_student_course_id
  for update of sc;

  if v_payment.amount > v_remaining then
    return null;
  end if;

  -- The same money typed in by hand and also reported by Razorpay would be
  -- counted twice. An equal amount close in time, where either side was a
  -- manual entry, needs a human to look.
  if exists (
    select 1 from payments other
    where other.student_course_id = v_student_course_id
      and other.status = 'paid'
      and other.amount = v_payment.amount
      and (other.provider = 'manual' or v_payment.provider = 'manual')
      and other.occurred_at between v_payment.occurred_at - interval '3 days'
                                and v_payment.occurred_at + interval '3 days'
  ) then
    return null;
  end if;

  perform app.reconcile_payment(v_payment.id, v_student_course_id, null);

  update notifications
    set title = 'Payment received',
        body = 'Rs ' || v_payment.amount || ' added to ' || v_student_name || ' automatically (matched by phone number).'
  where entity_type = 'payment'
    and entity_id = v_payment.id
    and user_id = v_payment.associate_id
    and type = 'payment.received';

  return v_student_course_id;
end;
$$;

revoke execute on function app.auto_link_payment(uuid) from public;

-- Deferred to the end of the transaction so the ingestion function has
-- finished writing the payment and its notifications first. A matching
-- problem must never lose the payment itself, hence the exception block.
create function app.trg_auto_link_new_payment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    perform app.auto_link_payment(new.id);
  exception when others then
    raise warning 'auto_link_payment(%) failed: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create constraint trigger payments_auto_link
  after insert on payments
  deferrable initially deferred
  for each row
  when (new.student_course_id is null)
  execute function app.trg_auto_link_new_payment();

create function app.trg_auto_link_new_enrollment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment_id uuid;
begin
  for v_payment_id in
    select p.id
    from students s
    join payments p
      on p.organization_id = s.organization_id
     and p.associate_id = s.associate_id
     and app.phone_key(p.payer_phone) = app.phone_key(s.phone)
    where s.id = new.student_id
      and p.student_course_id is null
      and p.status = 'paid'
    order by p.occurred_at
  loop
    begin
      perform app.auto_link_payment(v_payment_id);
    exception when others then
      raise warning 'auto_link_payment(%) failed: %', v_payment_id, sqlerrm;
    end;
  end loop;
  return null;
end;
$$;

create constraint trigger student_courses_auto_link
  after insert on student_courses
  deferrable initially deferred
  for each row
  execute function app.trg_auto_link_new_enrollment();

-- ---------------------------------------------------------------------------
-- No second student record for a phone number, whichever path inserts it
-- (the convert-lead function and direct table inserts included).
-- ---------------------------------------------------------------------------

create function app.trg_block_duplicate_student()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Renaming or reformatting a record that already shares a number (old
  -- duplicates) stays possible; only moving ONTO another's number is blocked.
  if tg_op = 'UPDATE' and app.phone_key(new.phone) is not distinct from app.phone_key(old.phone) then
    return new;
  end if;
  if exists (
    select 1 from students s
    where s.organization_id = new.organization_id
      and s.id <> new.id
      and app.phone_key(s.phone) = app.phone_key(new.phone)
  ) then
    raise exception 'STUDENT_EXISTS: a student with this phone number already exists';
  end if;
  return new;
end;
$$;

create trigger students_block_duplicate_phone
  before insert or update of phone on students
  for each row
  execute function app.trg_block_duplicate_student();

-- ---------------------------------------------------------------------------
-- The same money entered a second time: a manual entry quoting a Razorpay
-- transaction we already hold, or repeating the reference and amount of a
-- payment already recorded for that phone number. Only references with 6+
-- digits count, so words like "cash" never block a real payment.
-- ---------------------------------------------------------------------------

create function app.trg_block_reentered_payment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone_key text;
begin
  if exists (
    select 1 from payments p
    where p.organization_id = new.organization_id
      and p.provider_payment_id = trim(new.reference)
  ) then
    raise exception 'DUPLICATE_PAYMENT: Razorpay transaction % is already recorded. Add that payment to the student instead of entering it again.', trim(new.reference);
  end if;

  v_phone_key := app.phone_key(coalesce(
    (select s.phone from student_courses sc join students s on s.id = sc.student_id where sc.id = new.student_course_id),
    new.payer_phone
  ));
  if length(regexp_replace(new.reference, '\D', '', 'g')) >= 6 and exists (
    select 1
    from payments p
    left join student_courses sc on sc.id = p.student_course_id
    left join students s on s.id = sc.student_id
    where p.organization_id = new.organization_id
      and p.status = 'paid'
      and p.amount = new.amount
      and lower(trim(p.reference)) = lower(trim(new.reference))
      and app.phone_key(coalesce(s.phone, p.payer_phone)) = v_phone_key
  ) then
    raise exception 'DUPLICATE_PAYMENT: Rs % with reference % is already recorded for this phone number.', new.amount, trim(new.reference);
  end if;
  return new;
end;
$$;

create trigger payments_block_reentry
  before insert on payments
  for each row
  when (new.provider = 'manual' and new.reference is not null)
  execute function app.trg_block_reentered_payment();

-- ---------------------------------------------------------------------------
-- app.enroll_student (previous version: migration 0099). Changes:
--   * a known phone number reuses the student record instead of adding one;
--   * if they are already in that course, no second enrollment is made and
--     the money entered is added to the existing one;
--   * p_initial_payment may carry {"payment_id": ...} so a payment that was
--     already received is attached in this same transaction.
-- ---------------------------------------------------------------------------

create or replace function app.enroll_student(
  p_course_id       uuid,
  p_lead_id         uuid default null,
  p_name            text default null,
  p_phone           text default null,
  p_email           text default null,
  p_batch_id        uuid default null,
  p_course_fee      numeric default null,
  p_associate_id    uuid default null,
  p_notes           text default null,
  p_initial_payment jsonb default null,
  p_actor           uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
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
    v_name := v_lead.name;
    v_phone := v_lead.phone;
    v_email := v_lead.email;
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
$$;

-- ===================== 20260101000138_lock_admin_only_writes.sql =====================
-- ---------------------------------------------------------------------------
-- SECURITY. Several write policies checked the admin role for reading and
-- updating rows but only checked the organization for INSERTING them. Any
-- signed-in member could therefore add rows directly through the API:
--   * an invitation for their own email with role 'admin', then accept it
--     and become administrator;
--   * a personal commission rule at any rate;
--   * courses with any fee.
-- Independent of the other pending migrations and safe to apply on its own.
-- No existing row is changed.
-- ---------------------------------------------------------------------------

alter policy invitations_write on invitations
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy commission_rules_write on commission_rules
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy courses_write on courses
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy system_settings_write on system_settings
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy webinars_write on webinars
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy tags_write on tags
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy org_units_update on org_units
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy lead_imports_write on lead_imports
  with check (organization_id = app.current_organization_id() and (uploaded_by = auth.uid() or app.is_admin_or_above()));

-- Enrollment goes through enroll_student(); a direct insert may only add a
-- student to yourself.
alter policy students_insert on students
  with check (organization_id = app.current_organization_id() and (associate_id = auth.uid() or app.is_admin_or_above()));

-- A percentage above 100 is never a real commission.
alter table commission_rules drop constraint if exists commission_rules_percentage_range;
alter table commission_rules
  add constraint commission_rules_percentage_range
  check (basis <> 'percentage' or (rate >= 0 and rate <= 100));

-- People edit their own profile (bio, location, ...) but must not move
-- themselves into another franchise: that moves their revenue with them.
-- Admins and franchise owners move associates through their own function.
create or replace function app.trg_block_self_org_move()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.user_id = auth.uid()
     and not app.is_admin_or_above()
     and new.org_unit_id is distinct from (case when tg_op = 'UPDATE' then old.org_unit_id end) then
    raise exception 'UNAUTHORIZED: you cannot change your own franchise';
  end if;
  return new;
end;
$$;

drop trigger if exists associate_profiles_block_self_org_move on associate_profiles;
create trigger associate_profiles_block_self_org_move
  before insert or update of org_unit_id on associate_profiles
  for each row
  execute function app.trg_block_self_org_move();

-- ===================== 20260101000139_refunds_reduce_revenue_and_commission.sql =====================
-- ---------------------------------------------------------------------------
-- A refund reduces revenue AND commission together.
--
-- Before: the commission screen divided commission (after refunds) by revenue
-- (before refunds), so every refund made the percentage drop. Dashboards,
-- franchise, associate, course and webinar revenue ignored refunds entirely.
--
--   * payments.refunded_amount: money given back on that payment.
--     Revenue everywhere = amount - refunded_amount.
--   * Commission on a payment is reversed in the same proportion as the money
--     refunded, so the rate stays the same.
--   * Commission already paid out on refunded money makes that associate's
--     pending balance negative and is deducted from their next transfer.
--     (organization_billing_settings.commission_clawback_on_refund is no
--     longer consulted: without recovery the percentage cannot stay the same.)
--
-- Existing refunds are brought in line by the backfill at the end. History is
-- only added to (new ledger entries); no payment or refund is rewritten.
-- ---------------------------------------------------------------------------

alter table payments add column refunded_amount numeric(12,2) not null default 0;
comment on column payments.refunded_amount is
  'Sum of this payment''s non-failed refunds, maintained by a trigger on refunds. Net received = amount - refunded_amount.';

-- ---------------------------------------------------------------------------
-- Commission ledger rules
-- ---------------------------------------------------------------------------

-- Balance = what is still owed to the associate on this row. Negative means
-- they were paid for money that has since been refunded.
create function app.refresh_commission_status(p_commission_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_amount numeric;
  v_reversed numeric;
  v_paid numeric;
  v_status commission_status;
begin
  select amount into v_amount from commissions where id = p_commission_id;
  select coalesce(sum(amount) filter (where type = 'reversal'), 0),
         coalesce(sum(amount) filter (where type = 'payout'), 0)
    into v_reversed, v_paid
    from commission_transactions where commission_id = p_commission_id;
  v_status := case
    when v_amount - v_reversed - v_paid <> 0 then 'pending'
    when v_amount > 0 and v_reversed >= v_amount then 'reversed'
    else 'paid'
  end;
  update commissions set status = v_status, updated_at = now()
  where id = p_commission_id and status is distinct from v_status;
end;
$$;

-- The one place commission reacts to refunds. Cumulative, so several part
-- refunds never drift by a paisa and a full refund returns exactly zero.
create function app.sync_commission_refunds(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_row record;
  v_diff numeric;
begin
  select * into v_payment from payments where id = p_payment_id;
  if v_payment.id is null or v_payment.amount <= 0 then
    return;
  end if;

  for v_row in select id, associate_id, amount from commissions where payment_id = p_payment_id loop
    -- Same lock transfer_commission takes: a payout and a refund never interleave.
    perform pg_advisory_xact_lock(hashtextextended('commission:' || v_row.associate_id::text, 0));
    select round(v_row.amount * least(v_payment.refunded_amount, v_payment.amount) / v_payment.amount, 2)
           - coalesce(sum(amount), 0)
      into v_diff
      from commission_transactions where commission_id = v_row.id and type = 'reversal';
    if v_diff <> 0 then
      insert into commission_transactions (commission_id, type, amount, notes, created_by)
      values (v_row.id, 'reversal', v_diff, 'Refunded ' || v_payment.refunded_amount || ' of ' || v_payment.amount, auth.uid());
    end if;
    perform app.refresh_commission_status(v_row.id);
  end loop;
end;
$$;

create function app.trg_apply_refund()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment_id uuid := case when tg_op = 'DELETE' then old.payment_id else new.payment_id end;
begin
  update payments
    set refunded_amount = coalesce((select sum(amount) from refunds where payment_id = v_payment_id and status <> 'failed'), 0),
        updated_at = now()
    where id = v_payment_id;
  perform app.sync_commission_refunds(v_payment_id);
  return null;
end;
$$;

create trigger refunds_apply
  after insert or update or delete on refunds
  for each row
  execute function app.trg_apply_refund();

-- Same as migration 127 minus its own commission arithmetic (now the trigger).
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

-- One commission per payment, whatever calls this and however often.
create unique index commissions_one_per_payment on commissions(payment_id) where payment_id is not null;

create or replace function app.calculate_commission(
  p_student_course_id uuid,
  p_payment_id         uuid,
  p_trigger            commission_trigger default 'on_payment'
)
returns commissions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_student_course student_courses;
  v_student students;
  v_rule commission_rules;
  v_basis_amount numeric;
  v_amount numeric;
  v_commission commissions;
begin
  if p_payment_id is not null then
    select * into v_commission from commissions where payment_id = p_payment_id;
    if v_commission.id is not null then
      return v_commission;
    end if;
  end if;

  select * into v_student_course from student_courses where id = p_student_course_id;
  select * into v_student from students where id = v_student_course.student_id;

  if v_student.associate_id is null then
    return null; -- no owning associate, nothing to pay commission on
  end if;

  v_rule := app.resolve_commission_rule(v_student.organization_id, v_student.associate_id, v_student_course.course_id, p_trigger);
  if v_rule.id is null then
    return null; -- no applicable rule configured -- explicitly no commission rather than guessing a rate
  end if;

  v_basis_amount := case when p_trigger = 'on_payment' then (select amount from payments where id = p_payment_id)
                         else v_student_course.course_fee end;

  if v_rule.min_amount is not null and v_basis_amount < v_rule.min_amount then
    return null;
  end if;
  if v_rule.max_amount is not null and v_basis_amount > v_rule.max_amount then
    v_basis_amount := v_rule.max_amount;
  end if;

  v_amount := case when v_rule.basis = 'percentage' then round(v_basis_amount * v_rule.rate / 100, 2)
                    else v_rule.rate end;

  insert into commissions (organization_id, associate_id, student_course_id, payment_id, rule_id, basis_amount, amount)
  values (v_student.organization_id, v_student.associate_id, p_student_course_id, p_payment_id, v_rule.id, v_basis_amount, v_amount)
  returning * into v_commission;

  insert into commission_transactions (commission_id, type, amount)
  values (v_commission.id, 'accrual', v_amount);

  -- A payment refunded before it was linked to a student.
  if p_payment_id is not null then
    perform app.sync_commission_refunds(p_payment_id);
    select * into v_commission from commissions where id = v_commission.id;
  end if;

  return v_commission;
end;
$$;

-- As migration 125, plus: only the money not refunded counts towards the
-- course, and revenue is credited to the same associate as the commission
-- (the student's), even when an admin attaches another associate's receipt.
create or replace function app.reconcile_payment(p_payment_id uuid, p_student_course_id uuid, p_actor uuid)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_remaining numeric;
  v_net numeric;
  v_student_associate uuid;
begin
  select * into v_payment from payments where id = p_payment_id for update;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND: payment not found';
  end if;
  if v_payment.student_course_id is not null then
    raise exception 'ALREADY_RECONCILED: this payment is already linked to an enrollment';
  end if;
  v_net := v_payment.amount - v_payment.refunded_amount;
  if v_net <= 0 then
    raise exception 'FULLY_REFUNDED: this payment was refunded and cannot be added to a student';
  end if;

  select course_fee - amount_paid into v_remaining from student_courses where id = p_student_course_id for update;
  if v_remaining is null then
    raise exception 'ENROLLMENT_NOT_FOUND: enrollment not found';
  end if;
  if v_net > v_remaining then
    raise exception 'AMOUNT_EXCEEDS_BALANCE: this payment (%) exceeds the remaining balance (%)', v_net, v_remaining;
  end if;

  select s.associate_id into v_student_associate
  from student_courses sc join students s on s.id = sc.student_id
  where sc.id = p_student_course_id;

  update payments
    set student_course_id = p_student_course_id, associate_id = coalesce(v_student_associate, associate_id), updated_at = now()
    where id = p_payment_id
  returning * into v_payment;

  update student_courses
    set amount_paid = amount_paid + v_net,
        status = case when amount_paid + v_net >= course_fee then 'completed'::student_status else status end,
        updated_at = now()
    where id = p_student_course_id;

  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_payment.organization_id, p_actor, 'payment_reconciled', 'payment', v_payment.id, null,
    initcap(v_payment.provider) || ' payment of ' || v_payment.amount || ' reconciled to an enrollment.');

  perform events.emit('payment.updated', jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', v_payment.amount
  ), v_payment.organization_id);
  perform app.emit_payment_event('payment.updated', v_payment.organization_id, v_payment.associate_id, jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', v_payment.amount
  ));

  return v_payment;
end;
$$;

-- Transfers: the limit is the associate's whole balance, money paid out for
-- since-refunded sales is taken back first, and two transfers at once cannot
-- both spend the same balance.
create or replace function public.transfer_commission(p_associate_id uuid, p_amount numeric, p_reference text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_actor uuid := auth.uid();
  v_remaining numeric := p_amount;
  v_row record;
  v_apply numeric;
  v_total_pending numeric;
  v_results jsonb := '[]'::jsonb;
begin
  if v_actor is null or not (app.has_permission('finance.commission.transfer') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to transfer commission';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT: transfer amount must be positive, with at most 2 decimals';
  end if;
  if not exists (select 1 from organization_members where user_id = p_associate_id and organization_id = v_org_id and role = 'associate') then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found in your organization';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('commission:' || p_associate_id::text, 0));

  select coalesce(sum(c.amount - coalesce((select sum(t.amount) from commission_transactions t
                                            where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0)), 0)
    into v_total_pending
    from commissions c
    where c.associate_id = p_associate_id and c.organization_id = v_org_id;

  if p_amount > v_total_pending then
    raise exception 'OVER_TRANSFER: requested amount % exceeds pending commission of %', p_amount, v_total_pending;
  end if;

  -- Negative balances first (they add to what there is to allocate), then the
  -- oldest amounts owed.
  for v_row in
    select c.id,
      c.amount - coalesce((select sum(t.amount) from commission_transactions t
                           where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0) as balance
    from commissions c
    where c.associate_id = p_associate_id and c.organization_id = v_org_id
    order by (c.amount - coalesce((select sum(t.amount) from commission_transactions t
                                   where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0) >= 0), c.created_at
    for update
  loop
    if v_row.balance < 0 then
      v_apply := v_row.balance;
    elsif v_row.balance > 0 and v_remaining > 0 then
      v_apply := least(v_remaining, v_row.balance);
    else
      continue;
    end if;

    insert into commission_transactions (commission_id, type, amount, notes, created_by)
    values (v_row.id, 'payout', v_apply,
      case when v_apply < 0 then 'Recovered from a transfer: refunded after it was paid' else p_reference end, v_actor);
    perform app.refresh_commission_status(v_row.id);

    v_results := v_results || jsonb_build_object('commission_id', v_row.id, 'applied', v_apply);
    v_remaining := v_remaining - v_apply;
  end loop;

  if v_remaining <> 0 then
    raise exception 'ALLOCATION_FAILED: could not allocate % of this transfer', v_remaining;
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, v_actor, 'commission_transferred', 'commissions', p_associate_id,
    jsonb_build_object('associate_id', p_associate_id, 'amount', p_amount, 'reference', p_reference));

  perform app.emit_payment_event('commission.transferred', v_org_id, p_associate_id, jsonb_build_object('associate_id', p_associate_id, 'amount', p_amount));

  return jsonb_build_object('associate_id', p_associate_id, 'amount_transferred', p_amount, 'applied', v_results);
end;
$$;

-- ---------------------------------------------------------------------------
-- Commission screens: revenue is net of refunds, on the same basis as the
-- commission, so commission / revenue is the rate. Course by course included.
-- ---------------------------------------------------------------------------

-- The part of a commission basis that was not refunded.
create function app.net_of_refunds(p_basis numeric, p_paid numeric, p_refunded numeric)
returns numeric
language sql
immutable
as $$
  select case when coalesce(p_paid, 0) <= 0 then p_basis
              else round(p_basis * (p_paid - least(coalesce(p_refunded, 0), p_paid)) / p_paid, 2) end
$$;

grant execute on function app.net_of_refunds(numeric, numeric, numeric) to anon, authenticated, service_role;

create or replace function public.list_commission_associates(
  p_date_from         date default null,
  p_date_to           date default null,
  p_main_franchise_id uuid default null,
  p_sub_franchise_id  uuid default null,
  p_associate_id      uuid default null,
  p_commission_status text default null,
  p_search            text default null,
  p_limit             int default 50,
  p_offset            int default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with assoc as (
  select
    om.user_id as associate_id,
    pr.full_name as name,
    ap.employee_code,
    mf.id as main_franchise_id,
    mf.name as main_franchise_name,
    sf.id as sub_franchise_id,
    sf.name as sub_franchise_name
  from organization_members om
  join profiles pr on pr.id = om.user_id
  left join associate_profiles ap on ap.user_id = om.user_id
  left join org_units ou on ou.id = ap.org_unit_id
  left join org_units mf on mf.id = case when ou.node_type = 'franchise' then ou.id when ou.node_type = 'sub_franchise' then ou.parent_id end
  left join org_units sf on sf.id = case when ou.node_type = 'sub_franchise' then ou.id end
  where om.organization_id = app.current_organization_id()
    and om.role = 'associate'
),
rev as (
  select commission_id, sum(amount) as total from commission_transactions where type = 'reversal' group by commission_id
),
pay as (
  select commission_id, sum(amount) as total from commission_transactions where type = 'payout' group by commission_id
),
cm as (
  select
    c.associate_id,
    sc.student_id,
    c.amount,
    c.basis_amount,
    app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as net_basis,
    coalesce(rev.total, 0) as reversed,
    coalesce(pay.total, 0) as paid_out
  from commissions c
  join student_courses sc on sc.id = c.student_course_id
  left join payments p on p.id = c.payment_id
  left join rev on rev.commission_id = c.id
  left join pay on pay.commission_id = c.id
  where c.organization_id = app.current_organization_id()
    and (c.associate_id = auth.uid() or app.is_admin_or_above() or app.has_permission('finance.commission.view'))
    and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
    and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
),
agg as (
  select
    cm.associate_id,
    sum(cm.net_basis) as revenue,
    sum(cm.basis_amount - cm.net_basis) as refunded,
    sum(cm.amount - cm.reversed) as generated,
    sum(cm.paid_out) as transferred,
    sum(cm.amount - cm.reversed - cm.paid_out) as pending,
    count(*) filter (where cm.net_basis > 0) as payments_count,
    count(distinct cm.student_id) filter (where cm.net_basis > 0) as students_count
  from cm
  group by cm.associate_id
),
rows0 as (
  select
    a.*,
    coalesce(g.revenue, 0) as revenue,
    coalesce(g.refunded, 0) as refunded,
    coalesce(g.generated, 0) as generated,
    coalesce(g.transferred, 0) as transferred,
    coalesce(g.pending, 0) as pending,
    coalesce(g.payments_count, 0) as payments_count,
    coalesce(g.students_count, 0) as students_count
  from assoc a
  left join agg g on g.associate_id = a.associate_id
),
rows1 as (
  select
    r.*,
    case
      when r.generated = 0 and r.transferred = 0 then 'none'
      when r.pending < 0 then 'recover'
      when r.pending <= 0.01 then 'transferred'
      when r.transferred > 0.01 then 'partial'
      else 'pending'
    end as commission_status,
    case when r.revenue > 0 then round(r.generated / r.revenue * 100, 2) end as effective_rate
  from rows0 r
),
filtered as (
  select * from rows1 r
  where (p_main_franchise_id is null or r.main_franchise_id = p_main_franchise_id)
    and (p_sub_franchise_id is null or r.sub_franchise_id = p_sub_franchise_id)
    and (p_associate_id is null or r.associate_id = p_associate_id)
    and (p_commission_status is null or r.commission_status = p_commission_status)
    and (
      p_search is null or p_search = ''
      or r.name ilike '%' || p_search || '%'
      or coalesce(r.employee_code, '') ilike '%' || p_search || '%'
    )
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'totals', jsonb_build_object(
    'revenue', coalesce((select sum(revenue) from filtered), 0),
    'refunded', coalesce((select sum(refunded) from filtered), 0),
    'generated', coalesce((select sum(generated) from filtered), 0),
    'transferred', coalesce((select sum(transferred) from filtered), 0),
    'pending', coalesce((select sum(pending) from filtered), 0)
  ),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'associate_id', f.associate_id,
      'name', f.name,
      'employee_code', f.employee_code,
      'main_franchise_name', f.main_franchise_name,
      'sub_franchise_name', f.sub_franchise_name,
      'revenue', f.revenue,
      'refunded', f.refunded,
      'effective_rate', f.effective_rate,
      'generated', f.generated,
      'transferred', f.transferred,
      'pending', f.pending,
      'payments_count', f.payments_count,
      'students_count', f.students_count,
      'commission_status', f.commission_status
    ) order by f.generated desc, f.name)
    from (
      select * from filtered
      order by generated desc, name
      limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
    ) f
  ), '[]'::jsonb)
);
$$;

create or replace function public.list_commission_details(
  p_associate_id      uuid default null,
  p_date_from         date default null,
  p_date_to           date default null,
  p_student_id        uuid default null,
  p_course_id         uuid default null,
  p_commission_status text default null,
  p_search            text default null,
  p_limit             int default 50,
  p_offset            int default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with base as (
  select
    c.id as commission_id,
    st.id as student_id,
    st.name as student_name,
    sc.course_id,
    co.name as course_name,
    c.payment_id,
    p.occurred_at as payment_date,
    c.basis_amount as gross_amount,
    c.basis_amount - app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as refunded_amount,
    app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as revenue_amount,
    cr.rate as commission_rate,
    c.amount as commission_generated,
    coalesce(rev.total, 0) as refund_adjustment,
    c.amount - coalesce(rev.total, 0) as net_generated,
    app.commission_tds(c.amount - coalesce(rev.total, 0)) as tds_amount,
    coalesce(payout.total, 0) as transferred,
    c.amount - coalesce(rev.total, 0) - coalesce(payout.total, 0) as pending,
    c.status::text as status,
    payout.last_at as last_transfer_date
  from commissions c
  join student_courses sc on sc.id = c.student_course_id
  join students st on st.id = sc.student_id
  left join courses co on co.id = sc.course_id
  left join payments p on p.id = c.payment_id
  left join commission_rules cr on cr.id = c.rule_id
  left join (
    select commission_id, sum(amount) as total from commission_transactions where type = 'reversal' group by commission_id
  ) rev on rev.commission_id = c.id
  left join (
    select commission_id, sum(amount) as total, max(created_at) as last_at from commission_transactions where type = 'payout' group by commission_id
  ) payout on payout.commission_id = c.id
  where c.organization_id = app.current_organization_id()
    and (c.associate_id = auth.uid() or app.is_admin_or_above() or app.has_permission('finance.commission.view'))
    and (p_associate_id is null or c.associate_id = p_associate_id)
    and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
    and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
    and (p_student_id is null or st.id = p_student_id)
    and (p_course_id is null or sc.course_id = p_course_id)
    and (p_commission_status is null or c.status = p_commission_status::commission_status)
    and (p_search is null or p_search = '' or st.name ilike '%' || p_search || '%' or coalesce(co.name, '') ilike '%' || p_search || '%')
),
filtered as (select * from base),
by_course as (
  select course_id, course_name,
         sum(revenue_amount) as revenue,
         sum(refunded_amount) as refunded,
         sum(net_generated) as generated,
         count(*) filter (where revenue_amount > 0) as payments_count
  from filtered
  group by course_id, course_name
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'totals', jsonb_build_object(
    'gross', coalesce((select sum(gross_amount) from filtered), 0),
    'refunded', coalesce((select sum(refunded_amount) from filtered), 0),
    'revenue', coalesce((select sum(revenue_amount) from filtered), 0),
    'generated', coalesce((select sum(commission_generated) from filtered), 0),
    'refund_adjustment', coalesce((select sum(refund_adjustment) from filtered), 0),
    'net_generated', coalesce((select sum(net_generated) from filtered), 0),
    'tds', coalesce((select sum(tds_amount) from filtered), 0),
    'transferred', coalesce((select sum(transferred) from filtered), 0),
    'pending', coalesce((select sum(pending) from filtered), 0)
  ),
  'by_course', coalesce((
    select jsonb_agg(jsonb_build_object(
      'course_id', b.course_id,
      'course_name', b.course_name,
      'revenue', b.revenue,
      'refunded', b.refunded,
      'generated', b.generated,
      'rate', case when b.revenue > 0 then round(b.generated / b.revenue * 100, 2) end,
      'payments_count', b.payments_count
    ) order by b.revenue desc, b.course_name)
    from by_course b
  ), '[]'::jsonb),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'commission_id', f.commission_id,
      'student_id', f.student_id,
      'student_name', f.student_name,
      'course_id', f.course_id,
      'course_name', f.course_name,
      'payment_id', f.payment_id,
      'payment_date', f.payment_date,
      'gross_amount', f.gross_amount,
      'refunded_amount', f.refunded_amount,
      'revenue_amount', f.revenue_amount,
      'commission_rate', f.commission_rate,
      'commission_generated', f.commission_generated,
      'refund_adjustment', f.refund_adjustment,
      'net_generated', f.net_generated,
      'tds_amount', f.tds_amount,
      'transferred', f.transferred,
      'pending', f.pending,
      'status', f.status,
      'last_transfer_date', f.last_transfer_date
    ) order by f.payment_date desc nulls last, f.commission_id)
    from (
      select * from filtered order by payment_date desc nulls last, commission_id
      limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
    ) f
  ), '[]'::jsonb)
);
$$;

-- ---------------------------------------------------------------------------
-- Reporting functions, unchanged except that money is summed net of refunds.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
      -- today, never inferred from a Razorpay payment alone -- unchanged.
      select count(*) from student_courses sc
      where sc.organization_id = app.current_organization_id()
        and sc.created_at >= app.ist_day_start(now()) and sc.created_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'payments_collected_today', (
      -- Real money received today, reconciled or not (migration 0108).
      select coalesce(sum(p.amount - p.refunded_amount), 0) from payments p
      where p.organization_id = app.current_organization_id()
        and p.status = 'paid'
        and p.occurred_at >= app.ist_day_start(now()) and p.occurred_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'outstanding_collections', (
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
$function$;

CREATE OR REPLACE FUNCTION public.get_revenue_analytics(p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_associate_id uuid[] DEFAULT NULL::uuid[], p_course_id uuid[] DEFAULT NULL::uuid[], p_batch_id uuid[] DEFAULT NULL::uuid[], p_webinar_id uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with scoped as (
    select p.*, sc.course_id, sc.batch_id, l.webinar_id
    from payments p
    left join student_courses sc on sc.id = p.student_course_id
    left join students st on st.id = sc.student_id
    left join leads l on l.id = st.source_lead_id
    where p.organization_id = app.current_organization_id()
      and p.status = 'paid'
      and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
      and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
      and (p_associate_id is null or p.associate_id = any (p_associate_id))
      and (p_course_id is null or sc.course_id = any (p_course_id))
      and (p_batch_id is null or sc.batch_id = any (p_batch_id))
      and (p_webinar_id is null or l.webinar_id = any (p_webinar_id))
  )
  select jsonb_build_object(
    'total_collected', (select coalesce(sum(amount - refunded_amount), 0) from scoped),
    'manual_collected', (select coalesce(sum(amount - refunded_amount), 0) from scoped where provider = 'manual'),
    'razorpay_collected', (select coalesce(sum(amount - refunded_amount), 0) from scoped where provider = 'razorpay'),
    'by_course', coalesce((
      select jsonb_agg(jsonb_build_object('course_id', c.id, 'course_name', c.name, 'amount', x.amt) order by x.amt desc)
      from (select course_id, sum(amount - refunded_amount) as amt from scoped group by course_id) x
      join courses c on c.id = x.course_id
    ), '[]'::jsonb),
    'by_associate', coalesce((
      select jsonb_agg(jsonb_build_object('associate_id', pr.id, 'associate_name', pr.full_name, 'amount', x.amt) order by pr.full_name)
      from (select associate_id, sum(amount - refunded_amount) as amt from scoped group by associate_id) x
      join profiles pr on pr.id = x.associate_id
    ), '[]'::jsonb),
    'outstanding', (
      select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc
      where sc.organization_id = app.current_organization_id() and sc.status = 'active'
        and (p_course_id is null or sc.course_id = any (p_course_id))
        and (p_batch_id is null or sc.batch_id = any (p_batch_id))
        and (p_associate_id is null or sc.associate_id = any (p_associate_id))
    ),
    'overdue', (
      select coalesce(sum(pe.expected_amount), 0) from payment_expectations pe
      where pe.organization_id = app.current_organization_id()
        and pe.status in ('pending', 'in_progress') and pe.expected_date < (app.ist_day_start(now()))::date
        and (p_associate_id is null or pe.associate_id = any (p_associate_id))
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_revenue_trend(p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('date', d, 'amount', amt) order by d), '[]'::jsonb)
  from (
    select (occurred_at at time zone 'Asia/Kolkata')::date as d, sum(amount - refunded_amount) as amt
    from payments
    where organization_id = app.current_organization_id() and status = 'paid'
      and (p_date_from is null or (occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
      and (p_date_to is null or (occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
    group by 1
  ) x;
$function$;

CREATE OR REPLACE FUNCTION public.get_source_analytics(p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'leads_by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', coalesce(src.name, 'No Source'), 'count', x.cnt) order by x.cnt desc)
      from (
        select source_id, count(*) as cnt from leads
        where organization_id = app.current_organization_id()
          and (p_date_from is null or (created_at at time zone 'Asia/Kolkata')::date >= p_date_from)
          and (p_date_to is null or (created_at at time zone 'Asia/Kolkata')::date <= p_date_to)
        group by source_id
      ) x
      left join lead_sources src on src.id = x.source_id
    ), '[]'::jsonb),
    'students_by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', coalesce(src.name, 'No Source'), 'count', x.cnt) order by x.cnt desc)
      from (
        select l.source_id, count(distinct s.id) as cnt
        from students s left join leads l on l.id = s.source_lead_id
        where s.organization_id = app.current_organization_id()
          and (p_date_from is null or (s.created_at at time zone 'Asia/Kolkata')::date >= p_date_from)
          and (p_date_to is null or (s.created_at at time zone 'Asia/Kolkata')::date <= p_date_to)
        group by l.source_id
      ) x
      left join lead_sources src on src.id = x.source_id
    ), '[]'::jsonb),
    'revenue_by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', coalesce(src.name, 'No Source'), 'amount', x.amt) order by x.amt desc)
      from (
        select l.source_id, sum(p.amount - p.refunded_amount) as amt
        from payments p
        join student_courses sc on sc.id = p.student_course_id
        join students s on s.id = sc.student_id
        left join leads l on l.id = s.source_lead_id
        where p.organization_id = app.current_organization_id() and p.status = 'paid' and p.student_course_id is not null
          and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
          and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
        group by l.source_id
      ) x
      left join lead_sources src on src.id = x.source_id
    ), '[]'::jsonb)
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_associate_roster()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'associate_id', om.user_id,
    'name', pr.full_name,
    'email', pr.email,
    'phone', pr.phone,
    'avatar_url', pr.avatar_url,
    'status', pr.status,
    'joined_at', om.created_at,
    'leads_count', (select count(*) from leads l where l.assigned_to = om.user_id and l.organization_id = om.organization_id),
    'calls_count', (select count(*) from calls c where c.associate_id = om.user_id and c.organization_id = om.organization_id),
    'followups_count', (select count(*) from followups f where f.associate_id = om.user_id and f.organization_id = om.organization_id and f.status in ('pending', 'in_progress')),
    'students_count', (select count(*) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id),
    'revenue_collected', (select coalesce(sum(p.amount - p.refunded_amount), 0) from payments p where p.associate_id = om.user_id and p.organization_id = om.organization_id and p.status = 'paid'),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id and sc.status = 'active'),
    'last_activity_at', (select max(created_at) from activity_logs a where a.actor_id = om.user_id and a.organization_id = om.organization_id),
    'current_webinar_id', (select webinar_id from associate_current_webinar acw where acw.user_id = om.user_id)
  ) order by pr.full_name), '[]'::jsonb)
  from organization_members om
  join profiles pr on pr.id = om.user_id
  where om.organization_id = app.current_organization_id() and om.role = 'associate';
$function$;

CREATE OR REPLACE FUNCTION public.get_associate_roster(p_org_unit_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'associate_id', om.user_id,
    'name', pr.full_name,
    'email', pr.email,
    'phone', pr.phone,
    'avatar_url', pr.avatar_url,
    'status', pr.status,
    'joined_at', om.created_at,
    'org_unit_id', om.org_unit_id,
    'leads_count', (select count(*) from leads l where l.assigned_to = om.user_id and l.organization_id = om.organization_id),
    'calls_count', (select count(*) from calls c where c.associate_id = om.user_id and c.organization_id = om.organization_id),
    'followups_count', (select count(*) from followups f where f.associate_id = om.user_id and f.organization_id = om.organization_id and f.status in ('pending', 'in_progress')),
    'students_count', (select count(*) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id),
    'revenue_collected', (select coalesce(sum(p.amount - p.refunded_amount), 0) from payments p where p.associate_id = om.user_id and p.organization_id = om.organization_id and p.status = 'paid'),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id and sc.status = 'active'),
    'last_activity_at', (select max(created_at) from activity_logs a where a.actor_id = om.user_id and a.organization_id = om.organization_id),
    'current_webinar_id', (select webinar_id from associate_current_webinar acw where acw.user_id = om.user_id)
  ) order by pr.full_name), '[]'::jsonb)
  from organization_members om
  join profiles pr on pr.id = om.user_id
  where om.organization_id = app.current_organization_id() and om.role = 'associate'
    and (p_org_unit_id is null or (app.can_access_org_unit(p_org_unit_id, om.organization_id) and app.org_unit_is_within(p_org_unit_id, om.org_unit_id)));
$function$;

CREATE OR REPLACE FUNCTION public.list_associate_financials(p_search text DEFAULT NULL::text, p_main_franchise_id uuid DEFAULT NULL::uuid, p_sub_franchise_id uuid DEFAULT NULL::uuid, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
with assoc as (
  select
    om.user_id as associate_id,
    pr.full_name as name,
    pr.email,
    pr.phone,
    pr.avatar_url,
    ap.employee_code,
    pr.status as account_status,
    om.created_at as joined_at,
    mf.id as main_franchise_id,
    mf.name as main_franchise_name,
    sf.id as sub_franchise_id,
    sf.name as sub_franchise_name,
    (select count(*) from students st join student_courses sc on sc.student_id = st.id where st.associate_id = om.user_id) as students_count,
    coalesce((select sum(p.amount - p.refunded_amount) from payments p where p.associate_id = om.user_id and p.status = 'paid'), 0) as revenue_collected,
    coalesce((select sum(c.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'reversal'), 0))
              from commissions c where c.associate_id = om.user_id), 0) as commission_generated,
    coalesce((select sum(t.amount) from commission_transactions t join commissions c on c.id = t.commission_id
              where c.associate_id = om.user_id and t.type = 'payout'), 0) as commission_transferred,
    coalesce((select sum(c.amount
                - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'reversal'), 0)
                - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'payout'), 0))
              from commissions c where c.associate_id = om.user_id and c.status = 'pending'), 0) as commission_pending
  from organization_members om
  join profiles pr on pr.id = om.user_id
  left join associate_profiles ap on ap.user_id = om.user_id
  left join org_units ou on ou.id = ap.org_unit_id
  left join org_units mf on mf.id = case when ou.node_type = 'franchise' then ou.id when ou.node_type = 'sub_franchise' then ou.parent_id end
  left join org_units sf on sf.id = case when ou.node_type = 'sub_franchise' then ou.id end
  where om.organization_id = app.current_organization_id()
    and om.role = 'associate'
),
filtered as (
  select * from assoc
  where (p_main_franchise_id is null or main_franchise_id = p_main_franchise_id)
    and (p_sub_franchise_id is null or sub_franchise_id = p_sub_franchise_id)
    and (p_status is null or account_status::text = p_status)
    and (
      p_search is null or p_search = ''
      or name ilike '%' || p_search || '%'
      or coalesce(email, '') ilike '%' || p_search || '%'
      or coalesce(phone, '') ilike '%' || p_search || '%'
      or coalesce(employee_code, '') ilike '%' || p_search || '%'
    )
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'associate_id', f.associate_id,
      'name', f.name,
      'email', f.email,
      'phone', f.phone,
      'avatar_url', f.avatar_url,
      'employee_code', f.employee_code,
      'account_status', f.account_status,
      'joined_at', f.joined_at,
      'main_franchise_name', f.main_franchise_name,
      'sub_franchise_name', f.sub_franchise_name,
      'students_count', f.students_count,
      'revenue_collected', f.revenue_collected,
      'commission_generated', f.commission_generated,
      'commission_transferred', f.commission_transferred,
      'commission_pending', f.commission_pending
    ) order by f.name)
    from (
      select * from filtered order by name
      limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
    ) f
  ), '[]'::jsonb)
);
$function$;

CREATE OR REPLACE FUNCTION public.list_main_franchises()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'org_unit_id', u.id, 'name', u.name, 'code', u.code, 'is_active', u.is_active, 'created_at', u.created_at,
    'contact_phone', fp.contact_phone, 'contact_email', fp.contact_email, 'address', fp.address,
    'sub_franchise_count', (select count(*) from org_units c where c.parent_id = u.id and c.node_type = 'sub_franchise'),
    'associate_count', (select count(*) from organization_members m where m.organization_id = u.organization_id and m.role = 'associate' and m.is_active and app.org_unit_is_within(u.id, m.org_unit_id)),
    'leads_count', (select count(*) from leads l where l.organization_id = u.organization_id and app.org_unit_is_within(u.id, l.org_unit_id)),
    'students_count', (select count(*) from students s where s.organization_id = u.organization_id and app.org_unit_is_within(u.id, s.org_unit_id)),
    'revenue_collected', (select coalesce(sum(p.amount - p.refunded_amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) order by u.name), '[]'::jsonb)
  from org_units u
  left join franchise_profiles fp on fp.org_unit_id = u.id
  where u.organization_id = app.current_organization_id() and u.node_type = 'franchise' and app.is_admin_or_above();
$function$;

CREATE OR REPLACE FUNCTION public.list_sub_franchises(p_main_franchise_org_unit_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'org_unit_id', u.id, 'name', u.name, 'code', u.code, 'is_active', u.is_active, 'created_at', u.created_at,
    'main_franchise_org_unit_id', u.parent_id, 'main_franchise_name', parent.name,
    'contact_phone', sp.contact_phone, 'contact_email', sp.contact_email, 'address', sp.address,
    'associate_count', (select count(*) from organization_members m where m.organization_id = u.organization_id and m.role = 'associate' and m.is_active and app.org_unit_is_within(u.id, m.org_unit_id)),
    'leads_count', (select count(*) from leads l where l.organization_id = u.organization_id and app.org_unit_is_within(u.id, l.org_unit_id)),
    'students_count', (select count(*) from students s where s.organization_id = u.organization_id and app.org_unit_is_within(u.id, s.org_unit_id)),
    'revenue_collected', (select coalesce(sum(p.amount - p.refunded_amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) order by u.name), '[]'::jsonb)
  from org_units u
  join org_units parent on parent.id = u.parent_id
  left join sub_franchise_profiles sp on sp.org_unit_id = u.id
  where u.organization_id = app.current_organization_id() and u.node_type = 'sub_franchise'
    and (
      (p_main_franchise_org_unit_id is not null and u.parent_id = p_main_franchise_org_unit_id and app.can_access_org_unit(p_main_franchise_org_unit_id, u.organization_id))
      or (p_main_franchise_org_unit_id is null and app.can_access_org_unit(u.id, u.organization_id))
    );
$function$;

CREATE OR REPLACE FUNCTION public.get_main_franchise_detail(p_org_unit_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case when not app.can_access_org_unit(p_org_unit_id, u.organization_id) then null else jsonb_build_object(
    'org_unit_id', u.id, 'name', u.name, 'code', u.code, 'is_active', u.is_active, 'created_at', u.created_at,
    'contact_phone', fp.contact_phone, 'contact_email', fp.contact_email, 'address', fp.address,
    'sub_franchise_count', (select count(*) from org_units c where c.parent_id = u.id and c.node_type = 'sub_franchise'),
    'associate_count', (select count(*) from organization_members m where m.organization_id = u.organization_id and m.role = 'associate' and m.is_active and app.org_unit_is_within(u.id, m.org_unit_id)),
    'leads_count', (select count(*) from leads l where l.organization_id = u.organization_id and app.org_unit_is_within(u.id, l.org_unit_id)),
    'students_count', (select count(*) from students s where s.organization_id = u.organization_id and app.org_unit_is_within(u.id, s.org_unit_id)),
    'revenue_collected', (select coalesce(sum(p.amount - p.refunded_amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) end
  from org_units u
  left join franchise_profiles fp on fp.org_unit_id = u.id
  where u.id = p_org_unit_id and u.node_type = 'franchise' and u.organization_id = app.current_organization_id();
$function$;

CREATE OR REPLACE FUNCTION public.get_sub_franchise_detail(p_org_unit_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case when not app.can_access_org_unit(p_org_unit_id, u.organization_id) then null else jsonb_build_object(
    'org_unit_id', u.id, 'name', u.name, 'code', u.code, 'is_active', u.is_active, 'created_at', u.created_at,
    'main_franchise_org_unit_id', u.parent_id, 'main_franchise_name', parent.name,
    'contact_phone', sp.contact_phone, 'contact_email', sp.contact_email, 'address', sp.address,
    'associate_count', (select count(*) from organization_members m where m.organization_id = u.organization_id and m.role = 'associate' and m.is_active and app.org_unit_is_within(u.id, m.org_unit_id)),
    'leads_count', (select count(*) from leads l where l.organization_id = u.organization_id and app.org_unit_is_within(u.id, l.org_unit_id)),
    'students_count', (select count(*) from students s where s.organization_id = u.organization_id and app.org_unit_is_within(u.id, s.org_unit_id)),
    'revenue_collected', (select coalesce(sum(p.amount - p.refunded_amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) end
  from org_units u
  join org_units parent on parent.id = u.parent_id
  left join sub_franchise_profiles sp on sp.org_unit_id = u.id
  where u.id = p_org_unit_id and u.node_type = 'sub_franchise' and u.organization_id = app.current_organization_id();
$function$;

CREATE OR REPLACE FUNCTION public.get_finance_dashboard_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'total_collected', (
      select coalesce(sum(amount - refunded_amount), 0) from payments where organization_id = app.current_organization_id() and status = 'paid'
    ),
    'collected_today', (
      select coalesce(sum(amount - refunded_amount), 0) from payments
      where organization_id = app.current_organization_id() and status = 'paid'
        and occurred_at >= app.ist_day_start(now()) and occurred_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'outstanding', (
      select coalesce(sum(course_fee - amount_paid), 0) from student_courses
      where organization_id = app.current_organization_id() and status = 'active'
    ),
    'pending_collections', (
      select coalesce(sum(expected_amount), 0) from payment_expectations
      where organization_id = app.current_organization_id() and status in ('pending', 'in_progress')
    ),
    'total_refunds', (
      select coalesce(sum(r.amount), 0) from refunds r join payments p on p.id = r.payment_id
      where p.organization_id = app.current_organization_id() and r.status = 'paid'
    ),
    'pending_refunds', (
      select coalesce(sum(r.amount), 0) from refunds r join payments p on p.id = r.payment_id
      where p.organization_id = app.current_organization_id() and r.status = 'pending'
    ),
    'commission_pending', (
      select coalesce(sum(
        c.amount + coalesce((select sum(case when t.type in ('payout','reversal') then -t.amount else 0 end) from commission_transactions t where t.commission_id = c.id), 0)
      ), 0)
      from commissions c where c.organization_id = app.current_organization_id() and c.status = 'pending'
    ),
    'commission_transferred', (
      select coalesce(sum(t.amount), 0) from commission_transactions t
      join commissions c on c.id = t.commission_id
      where c.organization_id = app.current_organization_id() and t.type = 'payout'
    ),
    'students_tools_eligible', (
      select count(*) from student_tools_status where organization_id = app.current_organization_id() and status = 'eligible'
    ),
    'students_tools_provided', (
      select count(*) from student_tools_status where organization_id = app.current_organization_id() and status = 'provided'
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_webinar_analytics(p_webinar_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_webinar webinars;
  v_stats jsonb;
  v_associates jsonb;
  v_my jsonb;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  select * into v_webinar from webinars where id = p_webinar_id and organization_id = app.current_organization_id();
  if v_webinar.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  with regs as (
    select r.status, l.status as lead_status, l.assigned_to, l.last_contact_at, l.call_attempts, l.converted_student_id
    from webinar_registrations r join leads l on l.id = r.lead_id
    where r.webinar_id = p_webinar_id
  )
  select jsonb_build_object(
    'registered_count', count(*) filter (where status <> 'cancelled'),
    'attended_count', count(*) filter (where status = 'attended'),
    'no_show_count', count(*) filter (where status = 'no_show'),
    'interested_count', count(*) filter (where lead_status = 'interested'),
    'followup_count', count(*) filter (where lead_status = 'follow_up'),
    'converted_count', count(*) filter (where converted_student_id is not null),
    'contacted_count', count(*) filter (where last_contact_at is not null or call_attempts > 0),
    'capacity', v_webinar.capacity,
    'is_full', (v_webinar.capacity is not null and count(*) filter (where status <> 'cancelled') >= v_webinar.capacity),
    'attendance_rate', case when count(*) filter (where status <> 'cancelled') > 0
      then round(100.0 * count(*) filter (where status = 'attended') / count(*) filter (where status <> 'cancelled'), 1) else 0 end,
    'conversion_rate', case when count(*) filter (where status <> 'cancelled') > 0
      then round(100.0 * count(*) filter (where converted_student_id is not null) / count(*) filter (where status <> 'cancelled'), 1) else 0 end,
    'revenue', coalesce((
      select sum(p.amount - p.refunded_amount) from payments p
      join student_courses sc on sc.id = p.student_course_id
      join students s on s.id = sc.student_id
      where s.source_lead_id in (select lead_id from webinar_registrations where webinar_id = p_webinar_id)
    ), 0)
  ) into v_stats
  from regs;

  select coalesce(jsonb_agg(jsonb_build_object(
    'associate_id', assigned_to, 'associate_name', full_name,
    'assigned_count', assigned_count, 'contacted_count', contacted_count,
    'interested_count', interested_count, 'followup_count', followup_count, 'converted_count', converted_count
  )), '[]'::jsonb) into v_associates
  from (
    select
      l.assigned_to,
      p.full_name,
      count(*) as assigned_count,
      count(*) filter (where l.last_contact_at is not null or l.call_attempts > 0) as contacted_count,
      count(*) filter (where l.status = 'interested') as interested_count,
      count(*) filter (where l.status = 'follow_up') as followup_count,
      count(*) filter (where l.converted_student_id is not null) as converted_count
    from webinar_registrations r
    join leads l on l.id = r.lead_id
    left join profiles p on p.id = l.assigned_to
    where r.webinar_id = p_webinar_id and r.status <> 'cancelled' and l.assigned_to is not null
    group by l.assigned_to, p.full_name
  ) x;

  select jsonb_build_object(
    'assigned_count', count(*),
    'contacted_count', count(*) filter (where l.last_contact_at is not null or l.call_attempts > 0),
    'interested_count', count(*) filter (where l.status = 'interested'),
    'followup_count', count(*) filter (where l.status = 'follow_up'),
    'converted_count', count(*) filter (where l.converted_student_id is not null)
  ) into v_my
  from webinar_registrations r join leads l on l.id = r.lead_id
  where r.webinar_id = p_webinar_id and r.status <> 'cancelled' and l.assigned_to = auth.uid();

  return jsonb_build_object('webinar', to_jsonb(v_webinar), 'stats', v_stats, 'associates', v_associates, 'my_workload', v_my);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_webinar_list_stats(p_webinar_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'webinar_id', w.id,
    'registered_count', s.registered_count,
    'interested_count', s.interested_count,
    'converted_count', s.converted_count,
    'revenue', s.revenue
  )), '[]'::jsonb)
  from webinars w
  cross join lateral (
    select
      count(*) filter (where r.status <> 'cancelled') as registered_count,
      count(*) filter (where l.status = 'interested') as interested_count,
      count(*) filter (where l.converted_student_id is not null) as converted_count,
      coalesce((
        select sum(p.amount - p.refunded_amount) from payments p
        join student_courses sc on sc.id = p.student_course_id
        join students st on st.id = sc.student_id
        where st.source_lead_id in (select wr.lead_id from webinar_registrations wr where wr.webinar_id = w.id)
      ), 0) as revenue
    from webinar_registrations r
    join leads l on l.id = r.lead_id
    where r.webinar_id = w.id
  ) s
  where w.id = any (p_webinar_ids)
    and w.organization_id = app.current_organization_id()
    and (w.status <> 'draft' or app.is_admin_or_above());
$function$;

CREATE OR REPLACE FUNCTION public.get_payment_collection_summary(p_associate_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'expected_today', coalesce((
      select sum(expected_amount) from payment_expectations
      where (p_associate_id is null or associate_id = p_associate_id)
        and status in ('pending', 'in_progress')
        and expected_date = (app.ist_day_start(now()))::date
    ), 0),
    'overdue', coalesce((
      select sum(expected_amount) from payment_expectations
      where (p_associate_id is null or associate_id = p_associate_id)
        and status in ('pending', 'in_progress')
        and expected_date < (app.ist_day_start(now()))::date
    ), 0),
    'upcoming', coalesce((
      select sum(expected_amount) from payment_expectations
      where (p_associate_id is null or associate_id = p_associate_id)
        and status in ('pending', 'in_progress', 'snoozed')
        and expected_date > (app.ist_day_start(now()))::date
    ), 0),
    'collected_today', coalesce((
      select sum(amount - refunded_amount) from payments
      where (p_associate_id is null or associate_id = p_associate_id)
        and occurred_at >= app.ist_day_start(now()) and occurred_at < app.ist_day_start(now()) + interval '1 day'
    ), 0)
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_commission_summary(p_associate_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with target as (
    select coalesce(p_associate_id, auth.uid()) as associate_id
  ),
  ledger as (
    select c.id, c.amount, c.status,
      coalesce((select sum(case when t.type = 'payout' then t.amount else 0 end) from commission_transactions t where t.commission_id = c.id), 0) as paid_out,
      coalesce((select sum(case when t.type = 'reversal' then t.amount else 0 end) from commission_transactions t where t.commission_id = c.id), 0) as reversed
    from commissions c, target
    where c.associate_id = target.associate_id and c.organization_id = app.current_organization_id()
  )
  select jsonb_build_object(
    'associate_id', (select associate_id from target),
    'total_commission', coalesce((select sum(amount - reversed) from ledger), 0),
    'transferred', coalesce((select sum(paid_out) from ledger), 0),
    'pending', coalesce((select sum(amount - reversed - paid_out) from ledger), 0),
    'reversed', coalesce((select sum(reversed) from ledger), 0)
  );
$function$;

-- ---------------------------------------------------------------------------
-- Bring existing data in line.
-- ---------------------------------------------------------------------------

update payments p set refunded_amount = r.total
from (select payment_id, sum(amount) as total from refunds where status <> 'failed' group by payment_id) r
where r.payment_id = p.id;

-- Adds any reversal that was skipped (commission already paid out at the time)
-- and recomputes every status from its ledger.
do $$
declare
  v_row record;
begin
  for v_row in select distinct p.id from payments p join commissions c on c.payment_id = p.id where p.refunded_amount > 0 loop
    perform app.sync_commission_refunds(v_row.id);
  end loop;
  for v_row in select id from commissions loop
    perform app.refresh_commission_status(v_row.id);
  end loop;
end;
$$;

-- ===================== 20260101000140_refund_window_and_refunded_students.sql =====================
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

-- Record them as applied, so later updates do not run them again.
do $$
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    insert into supabase_migrations.schema_migrations (version, name) values ('20260101000137', 'same_phone_same_student') on conflict (version) do nothing;
    insert into supabase_migrations.schema_migrations (version, name) values ('20260101000138', 'lock_admin_only_writes') on conflict (version) do nothing;
    insert into supabase_migrations.schema_migrations (version, name) values ('20260101000139', 'refunds_reduce_revenue_and_commission') on conflict (version) do nothing;
    insert into supabase_migrations.schema_migrations (version, name) values ('20260101000140', 'refund_window_and_refunded_students') on conflict (version) do nothing;
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;

select 'Done. All four changes are applied.' as result;
