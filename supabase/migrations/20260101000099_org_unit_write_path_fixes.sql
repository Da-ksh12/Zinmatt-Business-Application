-- ---------------------------------------------------------------------------
-- Franchise hierarchy milestone, part 2: the actual root cause found while
-- building it. app.can_access_org_unit/RLS across leads/students/etc. has
-- been correctly wired since migration 0002 -- but public.create_lead
-- (0030) never derived org_unit_id from anyone; it only ever used whatever
-- p_org_unit_id the caller explicitly passed, which the real frontend
-- (src/services/leads/leadService.ts) never does. Net effect confirmed by
-- reading every call site: every lead ever created by an associate through
-- the app has org_unit_id = null. app.enroll_student's "enroll without a
-- lead" branch has the same shape of bug (uses the CALLER's own
-- app.current_org_unit_id(), not the target associate's). Since
-- app.can_access_org_unit(null, ...) is false for franchise/sub_franchise
-- (by design -- "no org_unit" must never mean "everything"), this meant a
-- franchise/sub_franchise account would see an empty Leads/Students list
-- today regardless of every RLS policy being individually correct -- the
-- gap was entirely at the write path, not access control.
--
-- Fix: a lead/student's org_unit_id is the org_unit of the associate it
-- belongs to (assigned_to / associate_id), resolved via the new
-- app.member_org_unit_id (migration 0098), falling back to an explicitly
-- supplied p_org_unit_id (an admin/franchise placing a lead into a specific
-- unit on someone else's behalf) only if given.
--
-- app.reassign_lead (0003) had the matching gap on the other side: moving a
-- lead to a new owner updated assigned_to but never org_unit_id, so a lead
-- reassigned across franchises would keep pointing at the OLD franchise.
-- Fixed to re-resolve org_unit_id from the new owner every time -- this is
-- "who currently owns it", not historical audit data, so updating it here
-- does not conflict with the "never rewrite history" rule that applies to
-- moving an ASSOCIATE between org units (associate_profiles.org_unit_id
-- changing must not retroactively touch past leads/students/payments --
-- unaffected by this migration).
-- ---------------------------------------------------------------------------

create or replace function public.create_lead(
  p_name              text,
  p_phone             text,
  p_email             text default null,
  p_source_id         uuid default null,
  p_source_reference  text default null,
  p_campaign          text default null,
  p_campaign_id       text default null,
  p_ad_name           text default null,
  p_ad_id             text default null,
  p_org_unit_id       uuid default null,
  p_assigned_to       uuid default null,
  p_webinar_id        uuid default null,
  p_batch             text default null,
  p_temperature       lead_temperature default 'cold',
  p_status            lead_status default 'new',
  p_notes             text default null,
  p_tag_ids           uuid[] default null,
  p_force             boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id  uuid := app.current_organization_id();
  v_actor   uuid := auth.uid();
  v_phone_normalized text := app.normalize_phone(p_phone);
  v_assignee uuid;
  v_org_unit_id uuid;
  v_existing leads;
  v_lead    leads;
  v_tag     uuid;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'INVALID_LEAD: name is required';
  end if;
  if v_phone_normalized is null or length(v_phone_normalized) < 6 then
    raise exception 'INVALID_PHONE: "%" is not a usable phone number', p_phone;
  end if;

  v_assignee := coalesce(p_assigned_to, v_actor);

  -- Mirrors leads_insert's RLS check: create for yourself, or -- if you have
  -- org-unit reach or are admin+ -- for someone else in your scope.
  if p_assigned_to is not null and p_assigned_to <> v_actor
     and not app.is_admin_or_above()
     and not (app.current_role() in ('franchise', 'sub_franchise') and app.can_access_org_unit(p_org_unit_id, v_org_id))
  then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: not authorized to create a lead assigned to another user';
  end if;

  -- A lead belongs, org-wise, to whoever it's assigned to -- not to
  -- whoever happened to create it. p_org_unit_id remains an explicit
  -- override for the rare "place this in a specific unit" admin action.
  v_org_unit_id := coalesce(p_org_unit_id, app.member_org_unit_id(v_assignee, v_org_id));

  select * into v_existing from leads
  where organization_id = v_org_id and phone_normalized = v_phone_normalized
  limit 1;

  if v_existing.id is not null and not p_force then
    return jsonb_build_object(
      'duplicate', true,
      'existing_lead_id', v_existing.id,
      'existing_lead_name', v_existing.name,
      'existing_lead_status', v_existing.status
    );
  end if;

  begin
    insert into leads (
      organization_id, org_unit_id, assigned_to, name, phone, email,
      source_id, source_reference, campaign, campaign_id, ad_name, ad_id,
      webinar_id, batch, status, temperature, created_by
    ) values (
      v_org_id, v_org_unit_id, v_assignee, trim(p_name), trim(p_phone),
      nullif(trim(coalesce(p_email, '')), ''),
      p_source_id, p_source_reference, p_campaign, p_campaign_id, p_ad_name, p_ad_id,
      p_webinar_id, p_batch, p_status, p_temperature, v_actor
    )
    returning * into v_lead;
  exception when unique_violation then
    select * into v_existing from leads
    where organization_id = v_org_id and phone_normalized = v_phone_normalized
    limit 1;
    return jsonb_build_object(
      'duplicate', true,
      'existing_lead_id', v_existing.id,
      'existing_lead_name', v_existing.name,
      'existing_lead_status', v_existing.status
    );
  end;

  insert into lead_assignments (lead_id, assigned_to, assigned_by)
  values (v_lead.id, v_lead.assigned_to, v_actor);

  if p_notes is not null and length(trim(p_notes)) > 0 then
    insert into lead_notes (lead_id, author_id, body) values (v_lead.id, v_actor, trim(p_notes));
  end if;

  if p_tag_ids is not null then
    foreach v_tag in array p_tag_ids loop
      insert into lead_tags (lead_id, tag_id) values (v_lead.id, v_tag) on conflict do nothing;
    end loop;
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org_id, v_actor, 'LEAD_CREATED', 'lead', v_lead.id, v_lead.name, v_lead.name || ' added as a new lead.');

  return jsonb_build_object('duplicate', false, 'lead', to_jsonb(v_lead));
end;
$$;

comment on function public.create_lead is
  'org_unit_id is always derived from the assignee (app.member_org_unit_id), '
  'never from the creator, unless the caller explicitly overrides it via '
  'p_org_unit_id -- see migration 0099. Realtime (lead.created) and the '
  'event-log entry are emitted by the app.on_lead_change() AFTER INSERT '
  'trigger (migration 0033), not here.';

-- ---------------------------------------------------------------------------
-- app.enroll_student: same fix for the "enroll without a lead" branch.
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
    v_associate_id := coalesce(p_associate_id, v_lead.assigned_to, p_actor);
    -- Re-resolved from the enrolling associate rather than blindly trusting
    -- the lead's own org_unit_id -- correct even if the lead was reassigned
    -- to someone else without going through app.reassign_lead's sync.
    v_org_unit_id := coalesce(app.member_org_unit_id(v_associate_id, v_org_id), v_lead.org_unit_id);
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
    v_associate_id := coalesce(p_associate_id, p_actor);
    -- Was app.current_org_unit_id() (the CALLER's own org_unit) -- wrong the
    -- moment an admin/franchise enrolls on behalf of an associate in a
    -- different unit. Always the enrolling associate's own unit now.
    v_org_unit_id := app.member_org_unit_id(v_associate_id, v_org_id);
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

-- ---------------------------------------------------------------------------
-- app.reassign_lead: keep org_unit_id in sync with the new owner, exactly
-- as create_lead resolves it -- otherwise a lead moved to an associate in a
-- different franchise keeps pointing at the old one.
-- ---------------------------------------------------------------------------

create or replace function app.reassign_lead(p_lead_id uuid, p_new_owner uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lead leads;
  v_org_id uuid;
  v_org_unit_id uuid;
begin
  update lead_assignments
    set unassigned_at = now()
    where lead_id = p_lead_id and unassigned_at is null;

  insert into lead_assignments (lead_id, assigned_to, assigned_by)
  values (p_lead_id, p_new_owner, p_actor);

  select organization_id into v_org_id from leads where id = p_lead_id;
  v_org_unit_id := app.member_org_unit_id(p_new_owner, v_org_id);

  update leads
    set assigned_to = p_new_owner, org_unit_id = coalesce(v_org_unit_id, org_unit_id), updated_at = now()
    where id = p_lead_id
  returning * into v_lead;

  if p_new_owner is not null and p_new_owner <> p_actor then
    perform app.create_notification(
      v_lead.organization_id, p_new_owner, 'LEAD_ASSIGNED', 'Lead assigned to you',
      v_lead.name || ' has been assigned to you.', 'lead', v_lead.id, 'normal', '/app/leads/' || v_lead.id::text
    );
  end if;
end;
$$;

comment on function app.reassign_lead is
  'Single entry point for changing lead ownership -- keeps leads.assigned_to, '
  'leads.org_unit_id (migration 0099) and lead_assignments in sync, and '
  'notifies the new owner (Phase 9).';
