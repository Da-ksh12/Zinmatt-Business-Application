-- ---------------------------------------------------------------------------
-- Phase 9 core helpers: category mapping, critical-type check, and the one
-- central notification-creation entry point every domain RPC/sweep calls
-- from here on -- so preference-checking, realtime broadcast, and priority
-- assignment live in exactly one place, not copy-pasted per call site.
--
-- notification_preferences.event_type (migration 0011) is repurposed here to
-- hold a *category* key ('leads'/'followups'/'payments'/'webinars'/'calls'/
-- 'students'/'admin'), not an exact notification type string -- the brief's
-- own preference examples are all category-level ("Follow-up reminders:
-- ON"), and this column was never actually written to before this phase
-- (confirmed empty in production), so there is no existing exact-type data
-- this repurposing could conflict with.
-- ---------------------------------------------------------------------------

create function app.notification_category(p_type text)
returns text
language sql
immutable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_type ilike 'lead.%' or p_type ilike 'lead\_%' escape '\' or p_type = 'NEW_LEAD' then 'leads'
    when p_type = 'CALLBACK_DUE' or p_type ilike 'followup.%' or p_type ilike 'followup\_%' escape '\' then 'followups'
    when p_type ilike 'payment%' or p_type ilike 'emi.%' then 'payments'
    when p_type ilike 'student\_%' escape '\' or p_type = 'enrollment_created' then 'students'
    when p_type ilike 'webinar.%' or p_type ilike 'webinar\_%' escape '\' or p_type in ('NEW_WEBINAR_AVAILABLE', 'LEAD_ASSIGNED_TO_WEBINAR') then 'webinars'
    when p_type = 'CALL_SESSION_COMPLETED' then 'calls'
    when p_type ilike 'admin\_%' escape '\' then 'admin'
    else 'other'
  end;
$$;

comment on function app.notification_category is
  'Coarse category for a notification type -- what notification_preferences '
  'is keyed by and what the Notification Center''s filter tabs group on. '
  'New notification types must extend this CASE, not invent a second '
  'category concept.';

-- Critical types (brief section 7): "should not be silently disabled if
-- business rules require them" -- an admin warning must always reach the
-- associate regardless of their own preference setting.
create function app.is_notification_critical(p_type text)
returns boolean
language sql
immutable
security definer
set search_path = public, pg_temp
as $$
  select p_type in ('ADMIN_WARNING', 'ADMIN_MESSAGE');
$$;

-- The one place every notification gets created. Returns the new
-- notification's id, or null if the recipient explicitly disabled this
-- category (and it isn't critical) -- callers should treat null as a
-- normal, silent no-op, never an error.
create function app.create_notification(
  p_organization_id uuid,
  p_recipient_id    uuid,
  p_type            text,
  p_title           text,
  p_body            text default null,
  p_entity_type     text default null,
  p_entity_id       uuid default null,
  p_priority        notification_priority default 'normal',
  p_action_url      text default null,
  p_expires_at      timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_enabled boolean;
begin
  if p_recipient_id is null or p_organization_id is null then
    return null;
  end if;

  if not app.is_notification_critical(p_type) then
    select enabled into v_enabled from notification_preferences
    where user_id = p_recipient_id and event_type = app.notification_category(p_type) and channel = 'in_app';
    if v_enabled is false then
      return null;
    end if;
  end if;

  insert into notifications (
    organization_id, user_id, channel, status, type, title, body,
    entity_type, entity_id, priority, action_url, expires_at
  ) values (
    p_organization_id, p_recipient_id, 'in_app', 'sent', p_type, p_title, p_body,
    p_entity_type, p_entity_id, p_priority, p_action_url, p_expires_at
  )
  returning id into v_id;

  -- Private, per-user only (brief section 4/28) -- never organization-wide,
  -- since notification content can carry a student/payment/lead name.
  begin
    perform realtime.send(
      jsonb_build_object('id', v_id, 'type', p_type, 'title', p_title, 'priority', p_priority),
      'notification.created', 'user:' || p_recipient_id::text, true
    );
  exception when others then
    raise warning 'realtime.send failed for notification % (user %): %', v_id, p_recipient_id, sqlerrm;
  end;

  return v_id;
end;
$$;

comment on function app.create_notification is
  'Central notification entry point: checks notification_preferences '
  '(skipped for critical types), inserts the row, broadcasts privately to '
  'user:{recipient_id}. A realtime.send failure never blocks the insert or '
  'the caller''s own business operation (brief section 31) -- wrapped in '
  'exception when others, same defensive shape as emit_payment_event/'
  'emit_followup_event/emit_call_event.';
