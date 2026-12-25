-- ---------------------------------------------------------------------------
-- Bug caught by live UAT testing: request_tools' final emit_payment_event
-- call referenced an unqualified `associate_id` in a subquery joining
-- students and student_courses -- both tables have that column, so Postgres
-- raised 42702 "column reference associate_id is ambiguous" on every real
-- call, meaning Finance could never actually request tools in production.
-- mark_tools_provided already qualified it correctly (st.associate_id);
-- request_tools just needed the same fix.
-- ---------------------------------------------------------------------------

create or replace function public.request_tools(p_student_course_id uuid, p_note text default null)
returns student_tools_status
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_status student_tools_status;
  v_student_name text;
  v_associate_name text;
  v_amount_paid numeric;
  v_associate_id uuid;
begin
  if v_actor is null or not (app.has_permission('finance.tools.request') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to request tools';
  end if;

  select * into v_status from student_tools_status where student_course_id = p_student_course_id for update;
  if v_status.student_course_id is null then
    raise exception 'NOT_FOUND: tools status not found for this enrollment';
  end if;
  if v_status.status <> 'eligible' then
    raise exception 'INVALID_STATE: student must be ELIGIBLE to request tools (current status: %)', v_status.status;
  end if;

  update student_tools_status
    set status = 'requested', requested_at = now(), requested_by = v_actor, request_note = p_note, updated_at = now()
    where student_course_id = p_student_course_id
    returning * into v_status;

  select st.name, pr.full_name, sc.amount_paid, st.associate_id
    into v_student_name, v_associate_name, v_amount_paid, v_associate_id
    from student_courses sc join students st on st.id = sc.student_id left join profiles pr on pr.id = st.associate_id
    where sc.id = p_student_course_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_status.organization_id, v_actor, 'tools_requested', 'student_tools_status', p_student_course_id,
    jsonb_build_object('student', v_student_name, 'associate', v_associate_name, 'note', p_note));

  perform app.notify_tools_department(
    v_status.organization_id, p_student_course_id, 'New Tool Request',
    v_student_name || ' (' || coalesce(v_associate_name, 'no associate') || ') -- paid ' || coalesce(v_amount_paid::text, '?')
  );
  perform app.emit_payment_event('tools.requested', v_status.organization_id, v_associate_id, jsonb_build_object('student_course_id', p_student_course_id));

  return v_status;
end;
$$;
