-- ---------------------------------------------------------------------------
-- Bug found in final UAT: "End Session" on the Calls page always failed with
--   column "status" is of type call_session_status but expression is of type text
-- A CASE whose branches are bare string literals resolves to text, which
-- plpgsql will not implicitly assign to an enum column, so end_call_session()
-- (migrations 0072/0081) could never end a session -- an associate could not
-- clear a finished/abandoned queue. Same body as migration 0081 with the two
-- branches cast to the enum.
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
    status = case when v_remaining > 0 then 'cancelled'::call_session_status else 'completed'::call_session_status end,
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
