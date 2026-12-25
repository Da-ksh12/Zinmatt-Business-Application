-- ---------------------------------------------------------------------------
-- Tools entitlement: NOT_ELIGIBLE -> ELIGIBLE -> PROVIDED. Eligibility is
-- computed authoritatively from student_courses.amount_paid via a trigger
-- (never the frontend deciding this) against the org's configured
-- tools_threshold_amount (migration 0110, default Rs 7,000). Crossing the
-- threshold is ELIGIBLE, never automatically PROVIDED -- that is always an
-- explicit Finance action (brief section 8/9).
-- ---------------------------------------------------------------------------

create table student_tools_status (
  student_course_id uuid primary key references student_courses(id) on delete cascade,
  organization_id    uuid not null references organizations(id) on delete cascade,
  status             text not null default 'not_eligible' check (status in ('not_eligible', 'eligible', 'provided')),
  eligible_at        timestamptz,
  provided_at        timestamptz,
  provided_by        uuid references profiles(id),
  note               text,
  updated_at         timestamptz not null default now()
);

create index student_tools_status_organization_id_idx on student_tools_status(organization_id);
create index student_tools_status_status_idx on student_tools_status(status);

alter table student_tools_status enable row level security;

create policy student_tools_status_select on student_tools_status for select using (
  app.can_access_student_course(student_course_id)
  or (app.has_permission('finance.tools.view') and organization_id = app.current_organization_id())
);

create function app.recompute_tools_eligibility()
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

  -- Once physically provided, a later change to amount_paid (e.g. a
  -- partial refund) never auto-downgrades it -- that would misrepresent a
  -- real-world action that already happened.
  if v_current.status = 'provided' then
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

create trigger student_courses_tools_eligibility
  after insert or update of amount_paid on student_courses
  for each row execute function app.recompute_tools_eligibility();

-- Backfill every existing enrollment against the current threshold --
-- otherwise only NEW payments after this migration would ever get a status
-- row.
insert into student_tools_status (student_course_id, organization_id, status, eligible_at)
select sc.id, sc.organization_id,
  case when sc.amount_paid >= coalesce((select tools_threshold_amount from organization_billing_settings where organization_id = sc.organization_id), 7000) then 'eligible' else 'not_eligible' end,
  case when sc.amount_paid >= coalesce((select tools_threshold_amount from organization_billing_settings where organization_id = sc.organization_id), 7000) then now() else null end
from student_courses sc
on conflict (student_course_id) do nothing;

create function public.mark_tools_provided(p_student_course_id uuid, p_note text default null)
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
  if v_actor is null or not (app.has_permission('finance.tools.provide') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to mark tools as provided';
  end if;

  select * into v_status from student_tools_status where student_course_id = p_student_course_id for update;
  if v_status.student_course_id is null then
    raise exception 'NOT_FOUND: tools status not found for this enrollment';
  end if;
  if v_status.status <> 'eligible' then
    raise exception 'INVALID_STATE: student must be ELIGIBLE before tools can be marked provided (current status: %)', v_status.status;
  end if;

  update student_tools_status
    set status = 'provided', provided_at = now(), provided_by = v_actor, note = p_note, updated_at = now()
    where student_course_id = p_student_course_id
    returning * into v_status;

  select st.associate_id into v_associate_id from students st join student_courses sc on sc.student_id = st.id where sc.id = p_student_course_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_status.organization_id, v_actor, 'tools_provided', 'student_tools_status', p_student_course_id, jsonb_build_object('note', p_note));

  perform app.emit_payment_event('tools.provided', v_status.organization_id, v_associate_id, jsonb_build_object('student_course_id', p_student_course_id));

  return v_status;
end;
$$;

revoke all on function public.mark_tools_provided from public, anon;
grant execute on function public.mark_tools_provided to authenticated;

create function public.list_tools_status(p_status text default null)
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
    'associate_id', st.associate_id,
    'associate_name', pr.full_name,
    'course_fee', sc.course_fee,
    'amount_paid', sc.amount_paid,
    'status', t.status,
    'eligible_at', t.eligible_at,
    'provided_at', t.provided_at
  ) order by t.eligible_at desc nulls last), '[]'::jsonb)
  from student_tools_status t
  join student_courses sc on sc.id = t.student_course_id
  join students st on st.id = sc.student_id
  left join profiles pr on pr.id = st.associate_id
  where t.organization_id = app.current_organization_id()
    and (p_status is null or t.status = p_status)
    and (app.can_access_student_course(t.student_course_id) or app.has_permission('finance.tools.view'));
$$;

revoke all on function public.list_tools_status from public, anon;
grant execute on function public.list_tools_status to authenticated;

alter publication supabase_realtime add table student_tools_status;
