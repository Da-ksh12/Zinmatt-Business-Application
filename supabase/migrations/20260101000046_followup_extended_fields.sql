-- ---------------------------------------------------------------------------
-- Extends the existing `followups` table (migration 0009) rather than
-- creating a second one. Field-name mapping vs. the brief, where an
-- existing column already covers the concept:
--
--   brief field   existing column   decision
--   -----------   ---------------   -----------------------------------
--   title          reason            kept existing name
--   assigned_to    associate_id      kept existing name
--   (completion)   notes             kept existing name
--
-- followups_target_check ("lead_id is not null or student_id is not null",
-- migration 0009) already satisfies section 3 -- not duplicated here.
-- ---------------------------------------------------------------------------

alter table followups
  add column type             followup_type not null default 'general',
  add column description      text,
  add column due_at           timestamptz,
  add column completed_by     uuid references profiles(id) on delete set null,
  add column outcome          text,
  add column source           text not null default 'manual',
  add column source_entity_id uuid,
  add column started_at       timestamptz,
  add column snoozed_at       timestamptz,
  add column snoozed_by       uuid references profiles(id) on delete set null,
  add column snooze_count     integer not null default 0,
  add column cancelled_at     timestamptz,
  add column cancelled_by     uuid references profiles(id) on delete set null,
  add column cancel_reason    text,
  add column missed_at        timestamptz,
  add column overdue_notified boolean not null default false,
  add column assigned_by      uuid references profiles(id) on delete set null,
  add column assigned_at      timestamptz,
  add constraint followups_source_check check (source in ('manual', 'system_generated')),
  add constraint followups_snooze_count_non_negative check (snooze_count >= 0);

comment on column followups.due_at is
  'The deadline, when distinct from scheduled_at (e.g. "call at 2pm, due by end of day"). '
  'Null means due_at = scheduled_at -- see app.followup_due_at() below.';
comment on column followups.source is
  '''manual'' (an associate/admin scheduled it directly) or ''system_generated'' '
  '(created via the outcome-driven next-follow-up confirmation, migration 0048) -- '
  'never a silent background auto-create (see docs/followup-engine.md).';

create function app.followup_due_at(f followups)
returns timestamptz
language sql
immutable
as $$
  select coalesce(f.due_at, f.scheduled_at);
$$;

-- ---------------------------------------------------------------------------
-- Extensible per-type outcomes (section 19) -- data, not one giant enum, so
-- a new type's outcome set is a new set of rows, not a migration to an enum.
-- ---------------------------------------------------------------------------

create table followup_outcomes (
  type  followup_type not null,
  code  text not null,
  label text not null,
  primary key (type, code)
);

insert into followup_outcomes (type, code, label) values
  ('call', 'interested', 'Interested'), ('call', 'call_back', 'Call Back'),
  ('call', 'not_interested', 'Not Interested'), ('call', 'no_answer', 'No Answer'),
  ('call', 'wrong_number', 'Wrong Number'), ('call', 'converted', 'Converted'),

  ('call_back', 'interested', 'Interested'), ('call_back', 'call_back', 'Call Back'),
  ('call_back', 'not_interested', 'Not Interested'), ('call_back', 'no_answer', 'No Answer'),
  ('call_back', 'wrong_number', 'Wrong Number'), ('call_back', 'converted', 'Converted'),

  ('whatsapp', 'interested', 'Interested'), ('whatsapp', 'call_back', 'Call Back'),
  ('whatsapp', 'not_interested', 'Not Interested'), ('whatsapp', 'no_answer', 'No Reply'),

  ('payment_reminder', 'payment_promised', 'Payment Promised'), ('payment_reminder', 'payment_received', 'Payment Received'),
  ('payment_reminder', 'payment_delayed', 'Payment Delayed'), ('payment_reminder', 'unable_to_pay', 'Unable to Pay'),

  ('emi_collection', 'payment_promised', 'Payment Promised'), ('emi_collection', 'payment_received', 'Payment Received'),
  ('emi_collection', 'payment_delayed', 'Payment Delayed'), ('emi_collection', 'unable_to_pay', 'Unable to Pay'),

  ('webinar_reminder', 'attended', 'Attended'), ('webinar_reminder', 'no_show', 'No Show'),
  ('webinar_reminder', 'interested', 'Interested'), ('webinar_reminder', 'not_interested', 'Not Interested'),

  ('webinar_followup', 'attended', 'Attended'), ('webinar_followup', 'no_show', 'No Show'),
  ('webinar_followup', 'interested', 'Interested'), ('webinar_followup', 'not_interested', 'Not Interested'),

  ('document_collection', 'received', 'Document Received'), ('document_collection', 'pending', 'Still Pending'),
  ('document_collection', 'not_applicable', 'Not Applicable'),

  ('general', 'completed', 'Completed'), ('general', 'pending', 'Still Pending'), ('general', 'not_applicable', 'Not Applicable');

alter table followup_outcomes enable row level security;
create policy followup_outcomes_select on followup_outcomes for select using (true); -- static reference data

create function app.guard_followup_outcome()
returns trigger
language plpgsql
as $$
begin
  if new.outcome is null then
    return new;
  end if;
  if not exists (select 1 from followup_outcomes where type = new.type and code = new.outcome) then
    raise exception 'INVALID_OUTCOME: "%" is not a valid outcome for follow-up type %', new.outcome, new.type;
  end if;
  return new;
end;
$$;

create trigger followups_guard_outcome
  before insert or update of outcome on followups
  for each row execute function app.guard_followup_outcome();

-- ---------------------------------------------------------------------------
-- Indexes for the query patterns Today/Upcoming/Overdue/Completed actually
-- need (section 37). followups_status_scheduled_at_idx already exists
-- (migration 0009); the rest are new.
-- ---------------------------------------------------------------------------

create index followups_organization_id_idx on followups(organization_id);
create index followups_type_idx on followups(type);
create index followups_created_at_idx on followups(created_at desc);
-- The hot query: "my organization's/my own pending work, soonest first"
create index followups_org_status_scheduled_idx on followups(organization_id, status, scheduled_at);
create index followups_associate_status_scheduled_idx on followups(associate_id, status, scheduled_at);
