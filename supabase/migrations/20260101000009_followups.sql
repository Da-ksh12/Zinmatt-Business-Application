create table followups (
  id           uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  lead_id      uuid references leads(id) on delete cascade,
  student_id   uuid references students(id) on delete cascade,
  associate_id uuid not null references profiles(id) on delete cascade,
  reason       text not null,
  scheduled_at timestamptz not null,
  priority     followup_priority not null default 'medium',
  status       followup_status not null default 'pending',
  completed_at timestamptz,
  notes        text,
  created_by   uuid references profiles(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint followups_target_check check (lead_id is not null or student_id is not null)
);

create index followups_associate_id_idx on followups(associate_id);
create index followups_lead_id_idx on followups(lead_id);
create index followups_student_id_idx on followups(student_id);
create index followups_status_scheduled_at_idx on followups(status, scheduled_at);

-- pending -> overdue as the clock passes scheduled_at. The sweep function is
-- defined in 20260101000016_scheduled_jobs.sql (needs events.emit from
-- migration 0012) and scheduled there via pg_cron.
