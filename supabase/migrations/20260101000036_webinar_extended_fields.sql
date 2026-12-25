-- ---------------------------------------------------------------------------
-- Extends the webinar/registration model with the brief's remaining fields,
-- reusing existing columns wherever one already covers the same concept:
--
--   brief field      existing column     decision
--   --------------   -----------------   --------------------------------
--   start_time        scheduled_time       kept existing name
--   meeting_url        live_link            kept existing name
--   batch_number       batch                kept existing name
--   registration_count/attendance_count/interested_count/conversion_count/
--   revenue  -- NOT stored (brief: "prefer deriving... unless clear
--   performance reason"). Computed live by app.webinar_stats() -- migration
--   0041.
--
-- Genuinely new: end_time, timezone, published_at (webinars);
-- assigned_by/assigned_at/attended_at/notes/updated_at (webinar_registrations).
-- ---------------------------------------------------------------------------

-- Existing 'upcoming' rows (Phase 1/3 seed) were always meant to be
-- associate-visible, scheduled webinars -- they become 'published'.
update webinars set status = 'published' where status = 'upcoming';

alter table webinars
  add column end_time    time,
  add column timezone    text not null default 'Asia/Kolkata',
  add column published_at timestamptz;

-- Rows already past draft are treated as published at creation, for
-- consistency with what publish_webinar() will set going forward.
update webinars set published_at = created_at where status in ('published', 'live', 'completed', 'archived');

comment on column webinars.scheduled_time is 'The webinar''s start time -- see docs/webinar-management.md for field-name mapping.';
comment on column webinars.live_link is 'The meeting URL -- kept under its existing name.';
comment on column webinars.batch is 'The batch number/label -- kept under its existing name.';

alter table webinar_registrations
  add column assigned_by uuid references profiles(id) on delete set null,
  add column assigned_at timestamptz,
  add column attended_at timestamptz,
  add column notes       text,
  add column updated_at  timestamptz not null default now();

create trigger set_updated_at before update on webinar_registrations for each row execute function app.set_updated_at();

create index webinar_registrations_status_idx on webinar_registrations(webinar_id, status);
