-- ---------------------------------------------------------------------------
-- Lead activity timeline + realtime. `app.audit_row_change` (migration 0012,
-- attached to `leads` in 0018) already gives a compliance-grade before/after
-- record of every UPDATE -- this migration adds the human-readable business
-- feed (activity_logs, same table the rest of the app already reads for
-- "Recent Activity") and the live push, in one AFTER trigger per table so
-- every write path (this RPC layer, a bulk operation, a future direct
-- table edit) produces both uniformly.
-- ---------------------------------------------------------------------------

create function app.touch_lead_activity()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    new.last_activity_at := coalesce(new.last_activity_at, now());
    return new;
  end if;

  if new.status is distinct from old.status
     or new.temperature is distinct from old.temperature
     or new.assigned_to is distinct from old.assigned_to
     or new.last_contact_at is distinct from old.last_contact_at then
    new.last_activity_at := now();
  end if;
  return new;
end;
$$;

create trigger leads_touch_activity
  before insert or update on leads
  for each row execute function app.touch_lead_activity();

-- ---------------------------------------------------------------------------
-- realtime.send(payload, event, topic, private) is Supabase's own
-- broadcast-from-database entry point (Realtime Authorization, migration
-- 0023, is what actually gates who can subscribe to these topics). Payload
-- is deliberately small -- ids and the specific field that changed, never
-- phone/email -- so a client that isn't authorized for the full row still
-- learns nothing from the broadcast itself; the row read that follows is
-- where RLS actually applies.
--
-- events.emit() (our own table, proven since Phase 1) is left to fail loudly
-- if it ever breaks -- it's core infrastructure. realtime.send() is new in
-- this migration and has not been exercised against a live Postgres in this
-- environment (no Docker here -- see docs/local-development.md); wrapping it
-- separately means a live-push failure can never take down the lead
-- mutation that triggered it. If it turns out this local CLI's Realtime
-- version doesn't expose realtime.send() under this exact signature, lead
-- creation/updates keep working -- only the live broadcast silently no-ops
-- (a RAISE WARNING is left in the Postgres logs either way).
-- ---------------------------------------------------------------------------

create function app.emit_lead_event(p_event text, p_lead leads, p_payload jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payload jsonb := p_payload || jsonb_build_object(
    'lead_id', p_lead.id, 'organization_id', p_lead.organization_id, 'assigned_to', p_lead.assigned_to
  );
begin
  perform events.emit(p_event, v_payload, p_lead.organization_id);

  begin
    perform realtime.send(v_payload, p_event, 'organization:' || p_lead.organization_id::text, true);
    if p_lead.assigned_to is not null then
      perform realtime.send(v_payload, p_event, 'user:' || p_lead.assigned_to::text, true);
    end if;
  exception when others then
    raise warning 'realtime.send failed for event % on lead %: %', p_event, p_lead.id, sqlerrm;
  end;
end;
$$;

create function app.on_lead_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    -- LEAD_CREATED itself is logged inside public.create_lead() (migration
    -- 0030) with a nicer message; this only handles realtime + the event log,
    -- uniformly for every insert path (that RPC, or a committed import row).
    perform app.emit_lead_event('lead.created', new, jsonb_build_object('name', new.name, 'status', new.status));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (new.organization_id, v_actor, 'LEAD_STATUS_CHANGED', 'lead', new.id, new.name,
      'Status changed from ' || old.status::text || ' to ' || new.status::text || '.');
    perform app.emit_lead_event('lead.status_changed', new, jsonb_build_object('from', old.status, 'to', new.status));
    if new.status = 'converted' then
      perform app.emit_lead_event('lead.converted', new, jsonb_build_object('converted_student_id', new.converted_student_id));
    end if;
  end if;

  if new.temperature is distinct from old.temperature then
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (new.organization_id, v_actor, 'LEAD_TEMPERATURE_CHANGED', 'lead', new.id, new.name,
      'Temperature changed from ' || old.temperature::text || ' to ' || new.temperature::text || '.');
    perform app.emit_lead_event('lead.temperature_changed', new, jsonb_build_object('from', old.temperature, 'to', new.temperature));
  end if;

  if new.assigned_to is distinct from old.assigned_to then
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (new.organization_id, v_actor, 'LEAD_REASSIGNED', 'lead', new.id, new.name,
      'Reassigned to ' || coalesce((select full_name from profiles where id = new.assigned_to), 'Unassigned') || '.');
    perform app.emit_lead_event('lead.assigned', new, jsonb_build_object('from', old.assigned_to, 'to', new.assigned_to));
  end if;

  if new.next_follow_up_at is distinct from old.next_follow_up_at and new.next_follow_up_at is not null then
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (new.organization_id, v_actor, 'LEAD_FOLLOWUP_SCHEDULED', 'lead', new.id, new.name,
      'Follow-up scheduled for ' || to_char(new.next_follow_up_at, 'DD Mon HH12:MI AM') || '.');
    perform app.emit_lead_event('lead.followup_scheduled', new, jsonb_build_object('next_follow_up_at', new.next_follow_up_at));
  end if;

  return new;
end;
$$;

create trigger leads_on_change
  after insert or update on leads
  for each row execute function app.on_lead_change();

-- ---------------------------------------------------------------------------
-- Tags and notes feed the same timeline.
-- ---------------------------------------------------------------------------

create function app.on_lead_tag_added()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lead leads;
  v_tag_name text;
begin
  select * into v_lead from leads where id = new.lead_id;
  select name into v_tag_name from tags where id = new.tag_id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_lead.organization_id, auth.uid(), 'LEAD_TAG_ADDED', 'lead', v_lead.id, v_lead.name,
    'Tag "' || coalesce(v_tag_name, 'unknown') || '" added.');
  return new;
end;
$$;

create trigger lead_tags_on_insert
  after insert on lead_tags
  for each row execute function app.on_lead_tag_added();

create function app.on_lead_tag_removed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lead leads;
  v_tag_name text;
begin
  select * into v_lead from leads where id = old.lead_id;
  select name into v_tag_name from tags where id = old.tag_id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_lead.organization_id, auth.uid(), 'LEAD_TAG_REMOVED', 'lead', v_lead.id, v_lead.name,
    'Tag "' || coalesce(v_tag_name, 'unknown') || '" removed.');
  return old;
end;
$$;

create trigger lead_tags_on_delete
  after delete on lead_tags
  for each row execute function app.on_lead_tag_removed();

create function app.on_lead_note_added()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lead leads;
begin
  select * into v_lead from leads where id = new.lead_id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_lead.organization_id, new.author_id, 'LEAD_NOTE_CREATED', 'lead', v_lead.id, v_lead.name, 'Note added.');
  return new;
end;
$$;

create trigger lead_notes_on_insert
  after insert on lead_notes
  for each row execute function app.on_lead_note_added();

-- ---------------------------------------------------------------------------
-- postgres_changes realtime for `leads` -- already scoped by the exact same
-- RLS policies (migration 0025) that protect a normal select. No separate
-- "lead channel" authorization system to build or get wrong.
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table leads;
