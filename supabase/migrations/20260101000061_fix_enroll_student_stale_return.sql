-- ---------------------------------------------------------------------------
-- Real bug caught by testing app.enroll_student against production: v_student_course
-- was captured before app.record_payment's own UPDATE applied the initial
-- payment to student_courses.amount_paid/status, so the function's returned
-- JSON showed the pre-payment amount_paid (0) even though the row itself was
-- always correctly updated. Fixed by re-reading student_courses after the
-- payment is recorded. Full body reproduced from 0059 with that one addition.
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
    v_org_unit_id := v_lead.org_unit_id;
    v_associate_id := coalesce(p_associate_id, v_lead.assigned_to, p_actor);
    v_source_lead_id := v_lead.id;

    insert into students (organization_id, org_unit_id, associate_id, source_lead_id, name, phone, email, notes)
    values (v_org_id, v_org_unit_id, v_associate_id, v_lead.id, v_lead.name, v_lead.phone, v_lead.email, p_notes)
    returning * into v_student;
  else
    if p_name is null or length(trim(p_name)) = 0 or p_phone is null or length(trim(p_phone)) = 0 then
      raise exception 'INVALID_STUDENT: name and phone are required to enroll a student without a lead';
    end if;
    v_org_id := app.current_organization_id();
    if v_org_id is null then
      raise exception 'AUTH_REQUIRED: no active organization membership';
    end if;
    v_org_unit_id := app.current_org_unit_id();
    v_associate_id := coalesce(p_associate_id, p_actor);
    v_source_lead_id := null;

    insert into students (organization_id, org_unit_id, associate_id, source_lead_id, name, phone, email, notes)
    values (v_org_id, v_org_unit_id, v_associate_id, null, trim(p_name), trim(p_phone), nullif(trim(coalesce(p_email, '')), ''), p_notes)
    returning * into v_student;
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

    perform events.emit('student.created', jsonb_build_object('student_id', v_student.id, 'lead_id', v_lead.id, 'associate_id', v_associate_id), v_org_id);
    perform events.emit('lead.status_changed', jsonb_build_object('lead_id', v_lead.id, 'from', v_lead.status, 'to', 'converted'), v_org_id);
    perform events.emit('lead.converted', jsonb_build_object('lead_id', v_lead.id, 'student_id', v_student.id, 'associate_id', v_associate_id), v_org_id);
    perform app.emit_payment_event('student.created', v_org_id, v_associate_id, jsonb_build_object('student_id', v_student.id, 'lead_id', v_lead.id));
    perform app.emit_payment_event('lead.converted', v_org_id, v_associate_id, jsonb_build_object('lead_id', v_lead.id, 'student_id', v_student.id));
  else
    perform events.emit('student.created', jsonb_build_object('student_id', v_student.id, 'lead_id', null, 'associate_id', v_associate_id), v_org_id);
    perform app.emit_payment_event('student.created', v_org_id, v_associate_id, jsonb_build_object('student_id', v_student.id, 'lead_id', null));
  end if;

  if p_initial_payment is not null and coalesce((p_initial_payment ->> 'amount')::numeric, 0) > 0 then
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
    'payment', case when v_payment.id is not null then to_jsonb(v_payment) else null end
  );
end;
$$;
