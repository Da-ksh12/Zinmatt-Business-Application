-- ---------------------------------------------------------------------------
-- Closes out the follow-up engine (Phase 5, sections 16 & 21):
--   1. app.sweep_followup_overdue() (0016) stops mutating status -- "overdue"
--      is derived (see search_followups' p_bucket = 'overdue'), never stored,
--      going forward. It now only fires FOLLOWUP_OVERDUE exactly once per
--      follow-up via the overdue_notified flag (0046), mirroring the
--      starting_notified pattern (0043).
--   2. app.sweep_followup_missed() is the real, deliberate, configurable-
--      grace-period terminal transition the brief distinguishes from
--      "overdue" -- a genuine status change, so (unlike the overdue sweep)
--      it leans entirely on the existing trigger chain: the guard trigger
--      (0047) stamps missed_at and the centralized AFTER trigger (0051)
--      emits followup.missed / next_action.changed and logs FOLLOWUP_MISSED.
--      This sweep only needs to perform the UPDATE.
--   3. followups.assign -- app.has_permission('followups.assign') is already
--      called from public.create_followup (0049) and
--      public.bulk_assign_followups (0050), but the key itself was never
--      declared until now.
-- ---------------------------------------------------------------------------

create or replace function app.sweep_followup_overdue()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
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
  end loop;
end;
$$;

comment on function app.sweep_followup_overdue is
  'Fires FOLLOWUP_OVERDUE exactly once per follow-up (overdue_notified flag) '
  'and never mutates status -- overdue is a derived, computed concept, not a '
  'stored one (see search_followups'' p_bucket = ''overdue'' and '
  'get_followup_work_summary''s overdue_count). Supersedes this function''s '
  'pre-0052 body, which incorrectly set status = ''overdue'' directly.';

-- ---------------------------------------------------------------------------

insert into system_settings (organization_id, key, value)
values (null, 'followup_missed_grace_hours', '24'::jsonb)
on conflict do nothing;

create function app.followup_missed_grace_hours(p_organization_id uuid)
returns numeric
language sql
stable
as $$
  select coalesce(
    (select value #>> '{}' from system_settings where organization_id = p_organization_id and key = 'followup_missed_grace_hours'),
    (select value #>> '{}' from system_settings where organization_id is null and key = 'followup_missed_grace_hours'),
    '24'
  )::numeric;
$$;

comment on function app.followup_missed_grace_hours is
  'Hours past due_at/scheduled_at before a still-pending/in_progress '
  'follow-up is swept to missed. A per-org override lives at '
  'system_settings(organization_id = that org, key = '
  '''followup_missed_grace_hours'') -- admins can write one via the existing '
  'system_settings_write RLS policy; absent that, falls back to the '
  'platform-wide default row (organization_id is null), itself defaulting '
  'to 24 if even that is ever missing.';

create function app.sweep_followup_missed()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update followups f set status = 'missed'
  where f.status in ('pending', 'in_progress')
    and coalesce(f.due_at, f.scheduled_at) < now() - make_interval(hours => app.followup_missed_grace_hours(f.organization_id));
end;
$$;

comment on function app.sweep_followup_missed is
  'The real, deliberate terminal transition (unlike sweep_followup_overdue, '
  'which never changes status). Deliberately does not itself emit events or '
  'write activity_logs -- app.guard_followup_status_transition (0047) and '
  'app.on_followup_change (0051) already do that uniformly for every '
  'pending/in_progress -> missed transition, however it happens.';

select cron.schedule('sweep-followup-missed', '*/30 * * * *', $$select app.sweep_followup_missed();$$);

-- ---------------------------------------------------------------------------

insert into permissions (key, category, label) values
  ('followups.assign', 'followups', 'Assign or reassign a follow-up to another associate');

insert into role_permissions (role, permission_key) values
  ('super_admin', 'followups.assign'),
  ('admin', 'followups.assign'),
  ('franchise', 'followups.assign'),
  ('sub_franchise', 'followups.assign');
