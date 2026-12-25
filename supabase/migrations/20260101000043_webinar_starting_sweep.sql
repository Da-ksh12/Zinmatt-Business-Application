-- ---------------------------------------------------------------------------
-- WEBINAR_STARTING (brief section 29) needs a time-based sweep, not an
-- event reaction -- same pg_cron pattern as app.sweep_installment_due_dates
-- / app.sweep_followup_overdue (migration 0016). `starting_notified` is the
-- dedup flag (mirrors those sweeps' use of a status transition to guarantee
-- "fires exactly once") since this doesn't change the webinar's own status.
-- ---------------------------------------------------------------------------

alter table webinars add column starting_notified boolean not null default false;

create function app.sweep_webinar_starting()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  for r in
    update webinars set starting_notified = true
    where status = 'published'
      and starting_notified = false
      and ((scheduled_date + scheduled_time) at time zone coalesce(timezone, 'Asia/Kolkata')) <= now() + interval '30 minutes'
      and ((scheduled_date + scheduled_time) at time zone coalesce(timezone, 'Asia/Kolkata')) > now()
    returning *
  loop
    perform events.emit('webinar.starting', jsonb_build_object(
      'webinar_id', r.id, 'title', r.title,
      'starts_at', (r.scheduled_date + r.scheduled_time) at time zone coalesce(r.timezone, 'Asia/Kolkata')
    ), r.organization_id);
  end loop;
end;
$$;

select cron.schedule('sweep-webinar-starting', '*/5 * * * *', $$select app.sweep_webinar_starting();$$);
