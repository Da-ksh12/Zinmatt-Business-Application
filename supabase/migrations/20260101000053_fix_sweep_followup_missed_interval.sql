-- ---------------------------------------------------------------------------
-- Fixes a real bug surfaced only by pushing 0052 to a live Postgres:
-- make_interval(hours => numeric) does not exist -- make_interval's hours
-- parameter is integer only, but app.followup_missed_grace_hours() returns
-- numeric (deliberately, so a fractional-hour grace period stays possible).
-- Fixed by building the interval via numeric multiplication instead, which
-- Postgres supports natively and keeps fractional hours working.
-- ---------------------------------------------------------------------------

create or replace function app.sweep_followup_missed()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update followups f set status = 'missed'
  where f.status in ('pending', 'in_progress')
    and coalesce(f.due_at, f.scheduled_at) < now() - (app.followup_missed_grace_hours(f.organization_id) * interval '1 hour');
end;
$$;
