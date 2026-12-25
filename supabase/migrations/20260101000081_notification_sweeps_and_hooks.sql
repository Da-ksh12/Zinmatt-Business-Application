-- ---------------------------------------------------------------------------
-- Phase 9: wiring app.create_notification into the real gaps found while
-- surveying the existing follow-up/webinar/lead/calling code (brief section
-- 37 -- inspected before writing any of this):
--
--   - app.sweep_followup_overdue() (0052/0067) already emits events.emit and,
--     for a *payment-linked* overdue follow-up, its own direct notification
--     -- but a plain (non-payment) overdue follow-up notified no one at all,
--     since nothing schedules the events.event_log + notifications-dispatch
--     path that would otherwise have picked up its events.emit call. Fixed
--     below with a generic branch, alongside the existing payment branch
--     (unchanged).
--   - app.sweep_webinar_starting() (0043) had the exact same gap: only
--     events.emit, no direct notification, so "your webinar starts soon"
--     never reached anyone.
--   - app.reassign_lead() (0003, still its original body -- confirmed via
--     grep, never replaced) and public.commit_lead_import() (0032) never
--     notified anyone either.
--   - public.end_call_session() (Phase 8, 0072) had no notification at all.
--
-- Every one of these still keeps its existing events.emit()/activity_logs
-- calls exactly as-is -- this migration only *adds* a direct
-- app.create_notification() call alongside them, the same way Phase 7 added
-- direct notification inserts alongside existing events.emit calls without
-- removing them.
-- ---------------------------------------------------------------------------

create or replace function app.reassign_lead(p_lead_id uuid, p_new_owner uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lead leads;
begin
  update lead_assignments
    set unassigned_at = now()
    where lead_id = p_lead_id and unassigned_at is null;

  insert into lead_assignments (lead_id, assigned_to, assigned_by)
  values (p_lead_id, p_new_owner, p_actor);

  update leads set assigned_to = p_new_owner, updated_at = now() where id = p_lead_id
  returning * into v_lead;

  if p_new_owner is not null and p_new_owner <> p_actor then
    perform app.create_notification(
      v_lead.organization_id, p_new_owner, 'LEAD_ASSIGNED', 'Lead assigned to you',
      v_lead.name || ' has been assigned to you.', 'lead', v_lead.id, 'normal', '/app/leads/' || v_lead.id::text
    );
  end if;
end;
$$;

comment on table leads is 'assigned_to is the fast-path current owner; lead_assignments is the append-only history used for commission attribution audits.';
comment on function app.reassign_lead is 'Single entry point for changing lead ownership -- keeps leads.assigned_to and lead_assignments in sync, and notifies the new owner (Phase 9).';

-- ---------------------------------------------------------------------------

create or replace function public.commit_lead_import(p_import_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_import lead_imports;
  v_actor  uuid := auth.uid();
  v_row    lead_import_rows;
  v_result jsonb;
  v_created int := 0;
  v_skipped int := 0;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  select * into v_import from lead_imports where id = p_import_id for update;
  if v_import.id is null then
    raise exception 'LEAD_NOT_FOUND: import not found';
  end if;
  if v_import.organization_id <> app.current_organization_id() then
    raise exception 'LEAD_ACCESS_DENIED: not authorized for this import';
  end if;
  if v_import.status not in ('ready', 'failed') then
    raise exception 'IMPORT_VALIDATION_FAILED: import is % and cannot be committed', v_import.status;
  end if;

  update lead_imports set status = 'processing' where id = p_import_id;

  for v_row in select * from lead_import_rows where import_id = p_import_id and status = 'valid' order by row_number loop
    begin
      v_result := public.create_lead(p_name => v_row.name, p_phone => v_row.phone, p_email => v_row.email,
        p_source_id => v_row.source_id, p_campaign => v_row.campaign);

      if (v_result ->> 'duplicate')::boolean then
        update lead_import_rows set status = 'duplicate', existing_lead_id = (v_result ->> 'existing_lead_id')::uuid
        where id = v_row.id;
        v_skipped := v_skipped + 1;
      else
        update lead_import_rows set status = 'created', created_lead_id = ((v_result -> 'lead') ->> 'id')::uuid
        where id = v_row.id;
        v_created := v_created + 1;
      end if;
    exception when others then
      update lead_import_rows set status = 'invalid', error = sqlerrm where id = v_row.id;
      v_skipped := v_skipped + 1;
    end;
  end loop;

  update lead_imports set status = 'completed', created_rows = v_created, completed_at = now() where id = p_import_id;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_import.organization_id, v_actor, 'LEAD_IMPORTED', 'lead_import', p_import_id, v_import.filename,
    format('Committed import %s: %s leads created, %s skipped.', v_import.filename, v_created, v_skipped));

  perform events.emit('lead.import_completed', jsonb_build_object('import_id', p_import_id, 'created_rows', v_created, 'skipped_rows', v_skipped), v_import.organization_id);

  if v_created > 0 then
    perform app.create_notification(
      v_import.organization_id, v_actor, 'LEAD_IMPORTED', format('%s new lead%s imported', v_created, case when v_created = 1 then '' else 's' end),
      format('%s created, %s skipped from %s.', v_created, v_skipped, v_import.filename), 'lead_import', p_import_id, 'normal', '/app/leads'
    );
  end if;

  return jsonb_build_object('import_id', p_import_id, 'created_rows', v_created, 'skipped_rows', v_skipped, 'status', 'completed');
end;
$$;

-- ---------------------------------------------------------------------------

create or replace function app.sweep_followup_overdue()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_expectation payment_expectations;
begin
  for r in
    update followups set overdue_notified = true
    where status in ('pending', 'in_progress')
      and overdue_notified = false
      and coalesce(due_at, scheduled_at) < now()
    returning *
  loop
    perform events.emit('followup.overdue', jsonb_build_object(
      'followup_id', r.id, 'associate_id', r.associate_id, 'lead_id', r.lead_id, 'student_id', r.student_id
    ), r.organization_id);
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (r.organization_id, null, 'FOLLOWUP_OVERDUE', 'follow_up', r.id, r.reason, r.reason || ' is now overdue.');

    select * into v_expectation from payment_expectations where followup_id = r.id;
    if v_expectation.id is not null then
      perform events.emit('payment_expectation.overdue', jsonb_build_object(
        'payment_expectation_id', v_expectation.id, 'student_id', r.student_id, 'associate_id', r.associate_id,
        'expected_amount', v_expectation.expected_amount
      ), r.organization_id);
      perform app.emit_payment_event('payment_expectation.overdue', r.organization_id, r.associate_id, jsonb_build_object(
        'payment_expectation_id', v_expectation.id, 'student_id', r.student_id
      ));
      if r.associate_id is not null then
        insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id, priority, action_url)
        values (r.organization_id, r.associate_id, 'payment_expectation.overdue', 'Payment collection overdue',
          case when v_expectation.expected_amount is not null
            then 'Rs ' || v_expectation.expected_amount || ' overdue from ' || (select name from students where id = r.student_id)
            else 'A payment follow-up for ' || (select name from students where id = r.student_id) || ' is overdue'
          end,
          'student', r.student_id, 'high', '/app/students/' || r.student_id::text);
      end if;
    elsif r.associate_id is not null then
      -- The generic case (brief section 11): any other overdue follow-up
      -- (a plain call, a callback, a webinar/document follow-up, ...) --
      -- this previously notified no one at all, since nothing consumes the
      -- events.emit above.
      perform app.create_notification(
        r.organization_id, r.associate_id,
        case when r.type = 'call_back' then 'CALLBACK_DUE' else 'FOLLOWUP_OVERDUE' end,
        case when r.type = 'call_back' then 'Callback overdue' else 'Follow-up overdue' end,
        r.reason || ' is now overdue.',
        case when r.lead_id is not null then 'lead' else 'student' end,
        coalesce(r.lead_id, r.student_id),
        'high',
        case when r.lead_id is not null then '/app/leads/' || r.lead_id::text else '/app/students/' || r.student_id::text end
      );
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- New: "due soon" (brief section 11/21) -- a pending/in_progress follow-up
-- within 30 minutes of its due time, not yet notified. Same one-time-flag
-- idempotency pattern as overdue_notified/starting_notified.
-- ---------------------------------------------------------------------------

create function app.sweep_followup_due_soon()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  for r in
    update followups set due_soon_notified = true
    where status in ('pending', 'in_progress')
      and due_soon_notified = false
      and overdue_notified = false
      and coalesce(due_at, scheduled_at) > now()
      and coalesce(due_at, scheduled_at) <= now() + interval '30 minutes'
    returning *
  loop
    continue when r.associate_id is null;
    perform app.create_notification(
      r.organization_id, r.associate_id,
      case when r.type = 'call_back' then 'CALLBACK_DUE' else 'FOLLOWUP_DUE' end,
      case when r.type = 'call_back' then 'Callback due soon' else 'Follow-up due soon' end,
      r.reason || ' is due in 30 minutes.',
      case when r.lead_id is not null then 'lead' else 'student' end,
      coalesce(r.lead_id, r.student_id),
      'high',
      case when r.lead_id is not null then '/app/leads/' || r.lead_id::text else '/app/students/' || r.student_id::text end
    );
  end loop;
end;
$$;

select cron.schedule('sweep-followup-due-soon', '*/10 * * * *', $$select app.sweep_followup_due_soon();$$);

-- ---------------------------------------------------------------------------

create or replace function app.sweep_webinar_starting()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_user_id uuid;
begin
  for r in
    update webinars set starting_notified = true
    where status = 'published'
      and starting_notified = false
      and ((scheduled_date + scheduled_time) at time zone coalesce(timezone, 'Asia/Kolkata')) <= now() + interval '30 minutes'
      and ((scheduled_date + scheduled_time) at time zone coalesce(timezone, 'Asia/Kolkata')) > now()
    returning *
  loop
    perform events.emit('webinar.starting', jsonb_build_object(
      'webinar_id', r.id, 'title', r.title,
      'starts_at', (r.scheduled_date + r.scheduled_time) at time zone coalesce(r.timezone, 'Asia/Kolkata')
    ), r.organization_id);

    -- Direct notification (previously missing -- events.emit alone reaches
    -- no one, see this migration's header comment): every associate
    -- currently working this webinar, plus every associate who owns a lead
    -- registered for it -- the same audience notifications-dispatch's
    -- (unscheduled) notifyWebinarAssociates would have reached.
    for v_user_id in
      select distinct assigned_to from (
        select acw.user_id as assigned_to from associate_current_webinar acw where acw.webinar_id = r.id
        union
        select l.assigned_to from webinar_registrations wr join leads l on l.id = wr.lead_id
        where wr.webinar_id = r.id and wr.status <> 'cancelled' and l.assigned_to is not null
      ) x
    loop
      perform app.create_notification(
        r.organization_id, v_user_id, 'WEBINAR_REMINDER', 'Webinar starting soon',
        r.title || ' starts within 30 minutes.', 'webinar', r.id, 'normal', '/app/webinars/' || r.id::text
      );
    end loop;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------

create or replace function public.end_call_session(p_session_id uuid)
returns call_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_session call_sessions;
  v_remaining int;
begin
  select * into v_session from call_sessions where id = p_session_id;
  if v_session.id is null then
    raise exception 'SESSION_NOT_FOUND: calling session not found';
  end if;
  if not (v_session.associate_id = v_actor or app.is_admin_or_above()) then
    raise exception 'SESSION_ACCESS_DENIED: not authorized to end this calling session';
  end if;
  if v_session.status not in ('active', 'paused') then
    raise exception 'INVALID_SESSION_STATUS: session is already %', v_session.status;
  end if;

  select count(*) into v_remaining from call_queue where session_id = p_session_id and status in ('pending', 'in_progress');

  update call_queue set status = 'removed', removed_at = now()
  where session_id = p_session_id and status in ('pending', 'in_progress');

  update call_sessions set
    status = case when v_remaining > 0 then 'cancelled' else 'completed' end,
    ended_at = now(), updated_at = now()
  where id = p_session_id
  returning * into v_session;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, detail)
  values (v_session.organization_id, v_actor, 'call_session_completed', 'call_session', v_session.id,
    format('Calling session ended (%s): %s completed, %s skipped.', v_session.status, v_session.total_completed, v_session.total_skipped));

  perform app.emit_call_event('call.session.' || v_session.status, v_session.organization_id, v_session.associate_id, jsonb_build_object('session_id', v_session.id));

  -- Only a session with real completed calls is worth notifying about
  -- (brief section 13: "do not create notifications for every call unless
  -- configured" -- a session with zero completed calls, ended immediately,
  -- is noise).
  if v_session.total_completed > 0 then
    perform app.create_notification(
      v_session.organization_id, v_session.associate_id, 'CALL_SESSION_COMPLETED', 'Calling session completed',
      format('%s completed, %s skipped of %s.', v_session.total_completed, v_session.total_skipped, v_session.total_queued),
      'call_session', v_session.id, 'low', '/app/calls'
    );
  end if;

  return v_session;
end;
$$;
