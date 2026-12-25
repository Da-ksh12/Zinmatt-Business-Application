-- ---------------------------------------------------------------------------
-- Phase 8: call initiation + the outcome/Save & Next RPC. This is the
-- workflow's core -- brief section 6's exact 10-step list happens inside
-- public.save_call_outcome, in one transaction.
-- ---------------------------------------------------------------------------

-- "CALL" (brief section 5): records that the app opened a native/device
-- dialing mechanism. Never claims RINGING/CONNECTED -- there is no signal
-- for either without a real telephony provider (brief section 29).
create function public.initiate_call(
  p_lead_id       uuid,
  p_session_id    uuid default null,
  p_queue_item_id uuid default null
)
returns calls
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
  v_lead leads;
  v_queue_item call_queue;
  v_call calls;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not app.can_write_lead(p_lead_id) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to call this lead';
  end if;

  select * into v_lead from leads where id = p_lead_id;

  if p_queue_item_id is not null then
    select * into v_queue_item from call_queue where id = p_queue_item_id and lead_id = p_lead_id;
    if v_queue_item.id is null then
      raise exception 'QUEUE_ITEM_NOT_FOUND: queue item not found for this lead';
    end if;
    if v_queue_item.status not in ('pending', 'in_progress') then
      raise exception 'INVALID_QUEUE_STATUS: this queue item was already %', v_queue_item.status;
    end if;
    update call_queue set status = 'in_progress', started_at = coalesce(started_at, now()) where id = p_queue_item_id;
  end if;

  insert into calls (
    organization_id, associate_id, lead_id, session_id, queue_item_id,
    provider, direction, to_number, started_at, status
  ) values (
    v_org, v_actor, p_lead_id, p_session_id, p_queue_item_id,
    'native_device', 'outbound', v_lead.phone, now(), 'initiated'
  )
  returning * into v_call;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org, v_actor, 'call_initiated', 'lead', p_lead_id, v_lead.name, 'Call initiated.');

  perform app.emit_call_event('call.started', v_org, v_actor, jsonb_build_object('call_id', v_call.id, 'lead_id', p_lead_id, 'session_id', p_session_id));

  return v_call;
end;
$$;

revoke all on function public.initiate_call from public, anon;
grant execute on function public.initiate_call to authenticated;

comment on function public.initiate_call is
  'Records CALL_INITIATED only. Never sets RINGING/CONNECTED -- those stay '
  'reserved for a future real telephony provider (brief section 1/20/29). '
  'If a queue_item_id is given it flips to in_progress so the workspace''s '
  'derived "current" pointer follows it, matching app.can_write_lead''s '
  'authorization exactly, no separate check.';

-- ---------------------------------------------------------------------------
-- Outcome -> lead status (brief section 7). Reuses the Phase 3 state
-- machine (lead_status_transitions, migration 0028) rather than a second
-- lifecycle -- never writes 'converted' (that stays exclusively
-- app.convert_lead_to_student()'s job). A brand-new lead is very often
-- still 'new'/'community_joined' when first called, and neither can jump
-- straight to 'interested'/'follow_up' in one hop (only 'contacted' can) --
-- calling IS contact happening, so a same-transaction two-hop through
-- 'contacted' is accurate modelling, not a workaround. If even that path
-- isn't in the graph (e.g. already 'lost'), the status is left exactly as
-- it was: this is always best-effort and must never abort the call/outcome
-- being recorded, which is the actual source of truth regardless of whether
-- the denormalized leads.status convenience field could follow.
-- ---------------------------------------------------------------------------

create function app.apply_call_outcome_to_lead_status(p_lead_id uuid, p_outcome call_outcome)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_target lead_status;
  v_current lead_status;
begin
  v_target := case p_outcome
    when 'interested' then 'interested'
    when 'call_back' then 'follow_up'
    when 'not_interested' then 'not_interested'
    when 'no_answer' then 'no_answer'
    when 'wrong_number' then 'wrong_number'
    else null -- 'converted': never auto-applied, see public.save_call_outcome
  end;
  if v_target is null then
    return;
  end if;

  select status into v_current from leads where id = p_lead_id;
  if v_current is null or v_current = v_target then
    return;
  end if;

  begin
    update leads set status = v_target, updated_at = now() where id = p_lead_id;
    return;
  exception when others then
    null; -- direct hop not in the transition graph -- try via 'contacted' below
  end;

  begin
    update leads set status = 'contacted', updated_at = now() where id = p_lead_id;
    update leads set status = v_target, updated_at = now() where id = p_lead_id;
  exception when others then
    null; -- current status can't reach 'contacted' either (e.g. already terminal) -- leave it as-is
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Save & Next (brief section 6/17). One RPC for both SAVE and SAVE & NEXT
-- (p_advance distinguishes them) so the frontend never has to sequence
-- multiple round trips for one outcome.
-- ---------------------------------------------------------------------------

create function public.save_call_outcome(
  p_lead_id           uuid,
  p_outcome           call_outcome,
  p_notes             text default null,
  p_call_id           uuid default null,
  p_queue_item_id     uuid default null,
  p_create_followup   boolean default false,
  p_next_type         followup_type default 'call_back',
  p_next_scheduled_at timestamptz default null,
  p_priority          followup_priority default 'medium'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
  v_lead leads;
  v_call calls;
  v_queue_item call_queue;
  v_session call_sessions;
  v_attempt call_attempts;
  v_followup followups;
  v_remaining int;
  v_outcome_label text;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not app.can_write_lead(p_lead_id) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to record a call outcome for this lead';
  end if;

  select * into v_lead from leads where id = p_lead_id;

  if p_call_id is not null then
    select * into v_call from calls where id = p_call_id and lead_id = p_lead_id;
    if v_call.id is null then
      raise exception 'CALL_NOT_FOUND: call not found for this lead';
    end if;
    -- ENDED here means "the associate confirmed they're done", an explicit
    -- action -- never an inferred/timed signal. duration_seconds is
    -- deliberately left untouched (stays null unless a real provider ever
    -- supplies it -- brief section 18/29).
    update calls set status = 'ended', ended_at = coalesce(ended_at, now()), outcome = p_outcome, notes = coalesce(p_notes, notes)
    where id = p_call_id
    returning * into v_call;
  end if;

  if p_queue_item_id is not null then
    select * into v_queue_item from call_queue where id = p_queue_item_id and lead_id = p_lead_id;
    if v_queue_item.id is null then
      raise exception 'QUEUE_ITEM_NOT_FOUND: queue item not found for this lead';
    end if;
    if v_queue_item.status not in ('pending', 'in_progress') then
      raise exception 'QUEUE_ITEM_ALREADY_PROCESSED: this queue item was already %', v_queue_item.status;
    end if;
  end if;

  insert into call_attempts (lead_id, associate_id, call_id, queue_id, outcome, notes, organization_id)
  values (p_lead_id, v_actor, p_call_id, p_queue_item_id, p_outcome, p_notes, v_org)
  returning * into v_attempt;

  update leads set call_attempts = call_attempts + 1, last_contact_at = now(), updated_at = now() where id = p_lead_id;

  -- IMPORTANT (brief section 7/29): 'converted' is never applied to lead
  -- status here and never creates a student. The frontend shows "Proceed to
  -- Enrollment" (proceed_to_enrollment below) instead of anything automatic.
  perform app.apply_call_outcome_to_lead_status(p_lead_id, p_outcome);

  -- Never forced (brief section 17): only created when the associate
  -- explicitly asked for one with an actual date/time, and never a
  -- duplicate of an already-active follow-up for this lead.
  if p_create_followup and p_next_scheduled_at is not null then
    if not exists (select 1 from followups where lead_id = p_lead_id and status in ('pending', 'in_progress', 'snoozed')) then
      v_outcome_label := replace(initcap(p_outcome::text), '_', ' ');
      v_followup := public.create_followup(
        p_lead_id => p_lead_id, p_type => p_next_type, p_title => v_outcome_label,
        p_scheduled_at => p_next_scheduled_at, p_priority => p_priority
      );
    end if;
  end if;

  if p_queue_item_id is not null then
    update call_queue set status = 'completed', completed_at = now() where id = p_queue_item_id;

    if v_queue_item.session_id is not null then
      update call_sessions set total_completed = total_completed + 1, updated_at = now()
      where id = v_queue_item.session_id
      returning * into v_session;

      select count(*) into v_remaining from call_queue where session_id = v_session.id and status in ('pending', 'in_progress');
      if v_remaining = 0 then
        update call_sessions set status = 'completed', ended_at = now(), updated_at = now() where id = v_session.id;
      end if;
    end if;
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org, v_actor, 'call_completed', 'lead', p_lead_id, v_lead.name,
    'Call outcome: ' || p_outcome::text || coalesce(' — "' || p_notes || '"', '') || '.');

  perform app.emit_call_event('call.outcome.recorded', v_org, v_actor, jsonb_build_object('lead_id', p_lead_id, 'outcome', p_outcome, 'call_attempt_id', v_attempt.id));
  if p_call_id is not null then
    perform app.emit_call_event('call.updated', v_org, v_actor, jsonb_build_object('call_id', p_call_id, 'status', 'ended'));
  end if;
  if p_queue_item_id is not null then
    perform app.emit_call_event('call.queue.updated', v_org, v_actor, jsonb_build_object('queue_item_id', p_queue_item_id, 'action', 'completed'));
  end if;
  if v_followup.id is not null then
    perform app.emit_call_event('call.followup.created', v_org, v_actor, jsonb_build_object('followup_id', v_followup.id, 'lead_id', p_lead_id));
  end if;

  return jsonb_build_object(
    'call_attempt', to_jsonb(v_attempt),
    'call', case when v_call.id is not null then to_jsonb(v_call) else null end,
    'followup', case when v_followup.id is not null then to_jsonb(v_followup) else null end,
    'proceed_to_enrollment', p_outcome = 'converted',
    'next_action', app.compute_lead_next_action(p_lead_id, (select status from leads where id = p_lead_id)),
    'session', public.get_current_call_session()
  );
end;
$$;

revoke all on function public.save_call_outcome from public, anon;
grant execute on function public.save_call_outcome to authenticated;

comment on function public.save_call_outcome is
  'The whole SAVE / SAVE & NEXT workflow (brief section 6) in one '
  'transaction: call_attempts insert, leads.call_attempts/last_contact_at, '
  'best-effort lead status update, optional deduplicated follow-up creation, '
  'queue item + session progress, activity logging, realtime. Selecting '
  '''converted'' never creates a student or touches leads.status -- '
  'proceed_to_enrollment=true tells the frontend to open the existing '
  'explicit enrollment flow instead (brief section 7).';
