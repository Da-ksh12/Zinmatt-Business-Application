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
