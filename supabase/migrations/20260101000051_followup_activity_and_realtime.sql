-- ---------------------------------------------------------------------------
-- Follow-up activity timeline + realtime -- same centralized-trigger shape
-- as app.on_lead_change() (Phase 3) / app.on_webinar_change() (Phase 4):
-- one AFTER trigger owns realtime + the event log uniformly, so every write
-- path (the RPCs in 0049/0050, or a future admin tool) is covered without
-- relying on each RPC to remember to emit. The RPCs still write their own
-- nicer, action-specific activity_logs messages for CREATED/RESCHEDULED/
-- SNOOZED/CANCELLED/COMPLETED (better wording, e.g. "outcome: interested");
-- this trigger's job is the events + a generic ASSIGNED/status-change entry
-- for whatever those miss (e.g. bulk_assign_followups' direct UPDATE, which
-- doesn't itself log a per-row activity entry, or the missed-sweep).
-- ---------------------------------------------------------------------------

create function app.emit_followup_event(p_event text, p_followup followups, p_payload jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payload jsonb := p_payload || jsonb_build_object(
    'followup_id', p_followup.id, 'organization_id', p_followup.organization_id,
    'lead_id', p_followup.lead_id, 'student_id', p_followup.student_id, 'associate_id', p_followup.associate_id
  );
begin
  perform events.emit(p_event, v_payload, p_followup.organization_id);
  begin
    perform realtime.send(v_payload, p_event, 'organization:' || p_followup.organization_id::text, true);
    if p_followup.associate_id is not null then
      perform realtime.send(v_payload, p_event, 'user:' || p_followup.associate_id::text, true);
    end if;
  exception when others then
    raise warning 'realtime.send failed for event % on followup %: %', p_event, p_followup.id, sqlerrm;
  end;
end;
$$;

create function app.on_followup_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event text;
begin
  if tg_op = 'INSERT' then
    perform app.emit_followup_event('followup.created', new, jsonb_build_object('type', new.type, 'scheduled_at', new.scheduled_at));
    return new;
  end if;

  if new.associate_id is distinct from old.associate_id then
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (new.organization_id, auth.uid(), 'FOLLOWUP_REASSIGNED', 'follow_up', new.id, new.reason,
      'Reassigned to ' || coalesce((select full_name from profiles where id = new.associate_id), 'Unassigned') || '.');
    perform app.emit_followup_event('followup.assigned', new, jsonb_build_object('from', old.associate_id, 'to', new.associate_id));
  end if;

  if new.status is distinct from old.status then
    v_event := case new.status
      when 'in_progress' then 'followup.started'
      when 'completed' then 'followup.completed'
      when 'cancelled' then 'followup.cancelled'
      when 'missed' then 'followup.missed'
      when 'snoozed' then 'followup.snoozed'
      when 'pending' then 'followup.updated'
      else null
    end;
    if v_event is not null then
      perform app.emit_followup_event(v_event, new, jsonb_build_object('from', old.status, 'to', new.status));
    end if;
    if new.status = 'missed' then
      insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
      values (new.organization_id, null, 'FOLLOWUP_MISSED', 'follow_up', new.id, new.reason, new.reason || ' was missed.');
    end if;
  elsif new.scheduled_at is distinct from old.scheduled_at then
    perform app.emit_followup_event('followup.rescheduled', new, jsonb_build_object('from', old.scheduled_at, 'to', new.scheduled_at));
  end if;

  -- Whenever a follow-up's active state changes, the lead/student's
  -- next_action may have changed too -- a lightweight, safe-to-broadcast
  -- signal (ids only, no lead/student details), not a second computation.
  if new.status is distinct from old.status or new.scheduled_at is distinct from old.scheduled_at then
    perform app.emit_followup_event('next_action.changed', new, '{}'::jsonb);
  end if;

  return new;
end;
$$;

create trigger followups_on_change
  after insert or update on followups
  for each row execute function app.on_followup_change();

alter publication supabase_realtime add table followups;
