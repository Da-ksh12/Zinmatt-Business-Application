-- ---------------------------------------------------------------------------
-- Tools Department: registers the role, its own narrow permissions, and the
-- new ELIGIBLE -> REQUESTED -> PROVIDED workflow (previously Finance could
-- go straight from ELIGIBLE to PROVIDED -- that direct action is removed;
-- Finance now only requests, Tools Department only fulfills).
-- ---------------------------------------------------------------------------

insert into roles (name, label, level, description) values
  ('tools_department', 'Tools Department', 16, 'Fulfills tool requests once Finance has requested them. Narrow, student-fulfillment-only visibility -- not Admin, not Finance.');

insert into permissions (key, category, label) values
  ('tools.view',           'tools', 'Access the tools department panel'),
  ('tools.requests.view',  'tools', 'View tool requests'),
  ('tools.requests.update','tools', 'Update tool request status'),
  ('tools.provide',        'tools', 'Mark tools as provided'),
  ('finance.tools.request', 'finance', 'Request tools for an eligible student');

insert into role_permissions (role, permission_key)
  select 'super_admin'::app_role, key from permissions where category = 'tools'
  union all
  select 'admin'::app_role, key from permissions where category = 'tools'
  union all
  select 'tools_department'::app_role, key from permissions where category = 'tools'
  union all
  select 'super_admin'::app_role, 'finance.tools.request'
  union all
  select 'admin'::app_role, 'finance.tools.request'
  union all
  select 'finance'::app_role, 'finance.tools.request';

-- finance.tools.provide is retired from the finance role -- Finance requests,
-- it no longer provides directly (the permission key itself stays defined,
-- in case a future admin override needs it, but is no longer granted here).
delete from role_permissions where role = 'finance' and permission_key = 'finance.tools.provide';

-- ---------------------------------------------------------------------------
-- Schema: add the REQUESTED state + who/when requested. status is a plain
-- text + check constraint already (not an enum), so widening it is a normal
-- constraint swap, no enum migration needed.
-- ---------------------------------------------------------------------------

alter table student_tools_status
  add column requested_at timestamptz,
  add column requested_by uuid references profiles(id),
  add column request_note text;

alter table student_tools_status drop constraint student_tools_status_status_check;
alter table student_tools_status add constraint student_tools_status_status_check
  check (status in ('not_eligible', 'eligible', 'requested', 'provided'));

-- Tools Department needs to see requested/provided rows to do its job --
-- narrow, read-only, same pattern as every other finance visibility fix.
drop policy student_tools_status_select on student_tools_status;
create policy student_tools_status_select on student_tools_status for select using (
  app.can_access_student_course(student_course_id)
  or (organization_id = app.current_organization_id() and (app.has_permission('finance.tools.view') or app.has_permission('tools.view')))
);

-- Tools Department is deliberately NOT added to can_access_student_course
-- (that would also open payments/refunds/commission to it -- broader than
-- "the student information required for fulfilling tool requests", brief
-- section 38). It gets its own narrow branch directly on students/
-- student_courses/profiles instead -- enough to resolve names/contact/
-- course-fee/amount-paid for the request list and student view, nothing
-- financial.
drop policy students_select on students;
create policy students_select on students for select using (
  organization_id = app.current_organization_id()
  and (
    associate_id = app.current_user_id()
    or app.can_access_org_unit(org_unit_id, organization_id)
    or app.has_permission('finance.payments.view')
    or app.has_permission('tools.view')
  )
);

drop policy student_courses_select on student_courses;
create policy student_courses_select on student_courses for select using (
  app.owns_student(student_id)
  or exists (select 1 from students s where s.id = student_courses.student_id and app.can_access_org_unit(s.org_unit_id, s.organization_id))
  or exists (select 1 from students s where s.id = student_courses.student_id and s.organization_id = app.current_organization_id() and app.has_permission('finance.payments.view'))
  or exists (select 1 from students s where s.id = student_courses.student_id and s.organization_id = app.current_organization_id() and app.has_permission('tools.view'))
);

drop policy profiles_select_scoped on profiles;
create policy profiles_select_scoped on profiles for select using (
  exists (
    select 1 from organization_members m
    where m.user_id = profiles.id
      and (
        app.is_super_admin()
        or app.can_access_org_unit(m.org_unit_id, m.organization_id)
        or (m.organization_id = app.current_organization_id() and (app.has_permission('finance.payments.view') or app.has_permission('tools.view')))
      )
  )
);

-- The subquery above runs under organization_members' OWN RLS too (a
-- policy's EXISTS subquery is not a bypass) -- it needs the same tools.view
-- branch, or profile-name resolution for Tools Department would silently
-- fail exactly like it did for Finance (migrations 0117/0118).
drop policy organization_members_select_scoped on organization_members;
create policy organization_members_select_scoped on organization_members for select using (
  app.is_super_admin()
  or app.can_access_org_unit(org_unit_id, organization_id)
  or (organization_id = app.current_organization_id() and (app.has_permission('finance.payments.view') or app.has_permission('tools.view')))
);

-- 'requested' is now ALSO sticky against auto-downgrade (a refund dropping
-- amount_paid back below threshold must not silently cancel a request Tools
-- Department has already been notified about).
create or replace function app.recompute_tools_eligibility()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_threshold numeric;
  v_current student_tools_status;
begin
  select tools_threshold_amount into v_threshold from organization_billing_settings where organization_id = new.organization_id;
  v_threshold := coalesce(v_threshold, 7000);

  insert into student_tools_status (student_course_id, organization_id, status)
  values (new.id, new.organization_id, 'not_eligible')
  on conflict (student_course_id) do nothing;

  select * into v_current from student_tools_status where student_course_id = new.id;

  if v_current.status in ('provided', 'requested') then
    return new;
  end if;

  if new.amount_paid >= v_threshold and v_current.status = 'not_eligible' then
    update student_tools_status set status = 'eligible', eligible_at = now(), updated_at = now() where student_course_id = new.id;
  elsif new.amount_paid < v_threshold and v_current.status = 'eligible' then
    update student_tools_status set status = 'not_eligible', eligible_at = null, updated_at = now() where student_course_id = new.id;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Notifies every active tools_department user in the org -- same fan-out
-- shape as app.ingest_razorpay_payment_notify_owners (migration 0100).
-- ---------------------------------------------------------------------------

create function app.notify_tools_department(p_organization_id uuid, p_student_course_id uuid, p_title text, p_body text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_recipient_id uuid;
begin
  for v_recipient_id in
    select user_id from organization_members
    where organization_id = p_organization_id and is_active and role = 'tools_department'
  loop
    perform app.create_notification(
      p_organization_id, v_recipient_id, 'tools.requested', p_title, p_body,
      'student_course', p_student_course_id, 'high'
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Finance requests tools for an eligible student. Explicit, one-way,
-- duplicate-proof (only valid from ELIGIBLE).
-- ---------------------------------------------------------------------------

create function public.request_tools(p_student_course_id uuid, p_note text default null)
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

  select st.name, pr.full_name, sc.amount_paid
    into v_student_name, v_associate_name, v_amount_paid
    from student_courses sc join students st on st.id = sc.student_id left join profiles pr on pr.id = st.associate_id
    where sc.id = p_student_course_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_status.organization_id, v_actor, 'tools_requested', 'student_tools_status', p_student_course_id,
    jsonb_build_object('student', v_student_name, 'associate', v_associate_name, 'note', p_note));

  perform app.notify_tools_department(
    v_status.organization_id, p_student_course_id, 'New Tool Request',
    v_student_name || ' (' || coalesce(v_associate_name, 'no associate') || ') -- paid ' || coalesce(v_amount_paid::text, '?')
  );
  perform app.emit_payment_event('tools.requested', v_status.organization_id, (select associate_id from students st join student_courses sc on sc.student_id = st.id where sc.id = p_student_course_id), jsonb_build_object('student_course_id', p_student_course_id));

  return v_status;
end;
$$;

revoke all on function public.request_tools from public, anon;
grant execute on function public.request_tools to authenticated;

-- ---------------------------------------------------------------------------
-- mark_tools_provided now belongs to Tools Department (tools.provide),
-- admin retains override authority, and it only ever fires from REQUESTED --
-- ELIGIBLE can no longer jump straight to PROVIDED.
-- ---------------------------------------------------------------------------

create or replace function public.mark_tools_provided(p_student_course_id uuid, p_note text default null)
returns student_tools_status
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_status student_tools_status;
  v_associate_id uuid;
begin
  if v_actor is null or not (app.has_permission('tools.provide') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to mark tools as provided';
  end if;

  select * into v_status from student_tools_status where student_course_id = p_student_course_id for update;
  if v_status.student_course_id is null then
    raise exception 'NOT_FOUND: tools status not found for this enrollment';
  end if;
  if v_status.status <> 'requested' then
    raise exception 'INVALID_STATE: tools must be REQUESTED before they can be marked provided (current status: %)', v_status.status;
  end if;

  update student_tools_status
    set status = 'provided', provided_at = now(), provided_by = v_actor, note = p_note, updated_at = now()
    where student_course_id = p_student_course_id
    returning * into v_status;

  select st.associate_id into v_associate_id from students st join student_courses sc on sc.student_id = st.id where sc.id = p_student_course_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_status.organization_id, v_actor, 'tools_provided', 'student_tools_status', p_student_course_id,
    jsonb_build_object('previous_status', 'requested'), jsonb_build_object('note', p_note));

  perform app.emit_payment_event('tools.provided', v_status.organization_id, v_associate_id, jsonb_build_object('student_course_id', p_student_course_id));
  if v_status.requested_by is not null then
    perform app.create_notification(
      v_status.organization_id, v_status.requested_by, 'tools.provided', 'Tools Provided',
      'The tools you requested have been provided.', 'student_course', p_student_course_id, 'normal'
    );
  end if;

  return v_status;
end;
$$;

-- ---------------------------------------------------------------------------
-- list_tools_status: widen p_status to also accept 'requested', and give
-- tools_department the same visibility branch as finance.
-- ---------------------------------------------------------------------------

create or replace function public.list_tools_status(p_status text default null)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'student_course_id', t.student_course_id,
    'student_id', st.id,
    'student_name', st.name,
    'student_phone', st.phone,
    'student_email', st.email,
    'associate_id', st.associate_id,
    'associate_name', pr.full_name,
    'course_fee', sc.course_fee,
    'amount_paid', sc.amount_paid,
    'status', t.status,
    'eligible_at', t.eligible_at,
    'requested_at', t.requested_at,
    'provided_at', t.provided_at
  ) order by coalesce(t.requested_at, t.eligible_at) desc nulls last), '[]'::jsonb)
  from student_tools_status t
  join student_courses sc on sc.id = t.student_course_id
  join students st on st.id = sc.student_id
  left join profiles pr on pr.id = st.associate_id
  where t.organization_id = app.current_organization_id()
    and (p_status is null or t.status = p_status)
    and (app.can_access_student_course(t.student_course_id) or app.has_permission('finance.tools.view') or app.has_permission('tools.view'));
$$;
