-- Guards against "Do not allow arbitrary invalid state transitions from the
-- frontend" (see docs/database-schema.md, lead lifecycle): a lead can only
-- flip to 'converted' from inside app.convert_lead_to_student(), which sets
-- a transaction-local flag right before its UPDATE. Any other client (direct
-- table UPDATE, a hand-rolled RPC) hitting status = 'converted' is rejected.
create function app.guard_lead_status_transition()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'converted' and old.status is distinct from 'converted' then
    if coalesce(current_setting('app.allow_lead_conversion', true), 'false') <> 'true' then
      raise exception 'Leads may only be converted via app.convert_lead_to_student()';
    end if;
  end if;
  return new;
end;
$$;

create trigger leads_guard_status_transition
  before update of status on leads
  for each row execute function app.guard_lead_status_transition();

-- ---------------------------------------------------------------------------
-- app.convert_lead_to_student: the ONLY way a lead becomes a student.
-- Runs as a single function call, so Postgres already gives it transaction
-- semantics -- any exception anywhere unwinds every insert/update below.
--
-- p_installments (optional): jsonb array of {label, amount, due_date} to
-- create a payment_plan + installments in the same transaction. Pass null
-- (or an empty array) to convert without a plan -- one can be attached later.
-- ---------------------------------------------------------------------------

create function app.convert_lead_to_student(
  p_lead_id      uuid,
  p_course_id    uuid,
  p_actor        uuid,
  p_batch_id     uuid default null,
  p_course_fee   numeric default null, -- defaults to courses.default_fee if omitted
  p_installments jsonb default null
)
returns students
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lead leads;
  v_student students;
  v_student_course student_courses;
  v_course_fee numeric;
  v_plan payment_plans;
  v_item jsonb;
  v_position int := 1;
begin
  select * into v_lead from leads where id = p_lead_id for update;
  if v_lead.id is null then
    raise exception 'Lead % not found', p_lead_id;
  end if;
  if v_lead.status = 'converted' then
    raise exception 'Lead % is already converted', p_lead_id;
  end if;
  if v_lead.status in ('not_interested', 'lost') then
    raise exception 'Lead % is marked % and cannot be converted', p_lead_id, v_lead.status;
  end if;

  select coalesce(p_course_fee, default_fee) into v_course_fee from courses where id = p_course_id;
  if v_course_fee is null then
    raise exception 'Course % not found', p_course_id;
  end if;

  insert into students (organization_id, org_unit_id, associate_id, source_lead_id, name, phone, email)
  values (v_lead.organization_id, v_lead.org_unit_id, v_lead.assigned_to, v_lead.id, v_lead.name, v_lead.phone, v_lead.email)
  returning * into v_student;

  insert into student_courses (student_id, course_id, batch_id, course_fee)
  values (v_student.id, p_course_id, p_batch_id, v_course_fee)
  returning * into v_student_course;

  if p_installments is not null and jsonb_array_length(p_installments) > 0 then
    insert into payment_plans (student_course_id, total_amount, created_by)
    values (v_student_course.id, v_course_fee, p_actor)
    returning * into v_plan;

    for v_item in select * from jsonb_array_elements(p_installments) loop
      insert into installments (payment_plan_id, position, label, amount, due_date)
      values (
        v_plan.id,
        v_position,
        coalesce(v_item ->> 'label', 'Installment ' || v_position),
        (v_item ->> 'amount')::numeric,
        (v_item ->> 'due_date')::date
      );
      v_position := v_position + 1;
    end loop;

    if (select coalesce(sum(amount), 0) from installments where payment_plan_id = v_plan.id) <> v_course_fee then
      raise exception 'Installments (%) must sum to the course fee (%)',
        (select sum(amount) from installments where payment_plan_id = v_plan.id), v_course_fee;
    end if;
  end if;

  perform set_config('app.allow_lead_conversion', 'true', true); -- true = transaction-local (cleared automatically on commit/rollback)
  update leads
    set status = 'converted', converted_student_id = v_student.id, updated_at = now()
    where id = p_lead_id;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_lead.organization_id, p_actor, 'student_converted', 'student', v_student.id, v_student.name,
          v_student.name || ' converted from a lead into a student.');

  if v_lead.assigned_to is not null then
    insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id)
    values (v_lead.organization_id, v_lead.assigned_to, 'student.created',
            'Lead converted', v_student.name || ' is now an enrolled student.', 'student', v_student.id);
  end if;

  perform events.emit('student.created', jsonb_build_object(
    'student_id', v_student.id, 'lead_id', v_lead.id, 'associate_id', v_lead.assigned_to
  ), v_lead.organization_id);
  perform events.emit('lead.status_changed', jsonb_build_object(
    'lead_id', v_lead.id, 'from', v_lead.status, 'to', 'converted'
  ), v_lead.organization_id);

  return v_student;
end;
$$;

comment on function app.convert_lead_to_student is 'Validates the lead, creates the student + enrollment (+ optional payment plan/installments), flips the lead to converted, and logs activity/audit/notification -- all inside one transaction.';
