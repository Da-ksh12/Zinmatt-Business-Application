-- ---------------------------------------------------------------------------
-- Follow-up status state machine -- same data-driven pattern as
-- lead_status_transitions (0028) / webinar_status_transitions (0037) /
-- registration_status_transitions (0039).
-- ---------------------------------------------------------------------------

create table followup_status_transitions (
  from_status followup_status not null,
  to_status   followup_status not null,
  primary key (from_status, to_status)
);

insert into followup_status_transitions (from_status, to_status) values
  ('pending', 'in_progress'), ('pending', 'completed'), ('pending', 'cancelled'),
  ('pending', 'snoozed'), ('pending', 'missed'),
  ('in_progress', 'completed'), ('in_progress', 'cancelled'), ('in_progress', 'snoozed'), ('in_progress', 'pending'), ('in_progress', 'missed'),
  ('snoozed', 'pending'), ('snoozed', 'cancelled'), ('snoozed', 'completed'),
  ('missed', 'pending'), ('missed', 'cancelled'), ('missed', 'completed'),
  -- 'overdue' is a legacy stored value (pre-Phase-5 sweep behavior, migration
  -- 0016) -- no longer written going forward (0052), but an old row still
  -- carrying it must remain transitionable.
  ('overdue', 'pending'), ('overdue', 'in_progress'), ('overdue', 'completed'),
  ('overdue', 'cancelled'), ('overdue', 'missed'), ('overdue', 'snoozed');

alter table followup_status_transitions enable row level security;
create policy followup_status_transitions_select on followup_status_transitions for select using (true);

create function app.guard_followup_status_transition()
returns trigger
language plpgsql
as $$
begin
  if new.status = old.status then
    return new;
  end if;
  if not exists (
    select 1 from followup_status_transitions where from_status = old.status and to_status = new.status
  ) then
    raise exception 'INVALID_STATUS_TRANSITION: % -> % is not a permitted follow-up status transition', old.status, new.status;
  end if;

  if new.status = 'in_progress' and new.started_at is null then
    new.started_at := now();
  end if;
  if new.status = 'completed' and new.completed_at is null then
    new.completed_at := now();
  end if;
  if new.status = 'cancelled' and new.cancelled_at is null then
    new.cancelled_at := now();
  end if;
  if new.status = 'missed' and new.missed_at is null then
    new.missed_at := now();
  end if;
  if new.status = 'snoozed' and new.snoozed_at is null then
    new.snoozed_at := now();
    new.snooze_count := old.snooze_count + 1;
  end if;

  return new;
end;
$$;

create trigger followups_guard_status_transition
  before update of status on followups
  for each row execute function app.guard_followup_status_transition();
