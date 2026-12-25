-- ---------------------------------------------------------------------------
-- "Start Working" / "Resume Working". Two small, distinct concepts:
--
-- associate_current_webinar: which webinar is the associate's current
-- *working context* right now (at most one per associate) -- explicitly NOT
-- a column on `profiles`, per the brief ("do not globally modify the user's
-- account just because they selected a webinar. Treat it as a working
-- context"). Selecting a webinar is cheap and reversible; it just replaces
-- this one row.
--
-- webinar_work_sessions: the append-only operational record of actually
-- working a webinar -- one row per (associate, webinar, work stint), with
-- real started_at/ended_at/last_activity_at. This is what "31/50 leads
-- worked" and "resume work" are built on -- never a fake activity number.
-- ---------------------------------------------------------------------------

create type webinar_work_status as enum ('active', 'paused', 'ended');

create table webinar_work_sessions (
  id               uuid primary key default gen_random_uuid(),
  webinar_id       uuid not null references webinars(id) on delete cascade,
  associate_id     uuid not null references profiles(id) on delete cascade,
  status           webinar_work_status not null default 'active',
  started_at       timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  ended_at         timestamptz
);

create index webinar_work_sessions_webinar_id_idx on webinar_work_sessions(webinar_id);
create index webinar_work_sessions_associate_id_idx on webinar_work_sessions(associate_id);
-- At most one non-ended session per (associate, webinar) -- "resume" reuses
-- it instead of creating a duplicate.
create unique index webinar_work_sessions_open_idx
  on webinar_work_sessions(webinar_id, associate_id) where (status <> 'ended');

create table associate_current_webinar (
  user_id     uuid primary key references profiles(id) on delete cascade,
  webinar_id  uuid references webinars(id) on delete set null,
  selected_at timestamptz not null default now()
);

alter table webinar_work_sessions enable row level security;
alter table associate_current_webinar enable row level security;

create policy webinar_work_sessions_select on webinar_work_sessions for select using (
  associate_id = auth.uid() or app.is_admin_or_above()
);
-- No direct insert/update policy: only public.start_webinar_work() /
-- pause/resume/end (SECURITY DEFINER, below) may write these rows, so
-- started_at/status transitions can't be forged by a client-side UPDATE.

create policy associate_current_webinar_select on associate_current_webinar for select using (user_id = auth.uid());
create policy associate_current_webinar_upsert on associate_current_webinar for insert with check (user_id = auth.uid());
create policy associate_current_webinar_update on associate_current_webinar for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- select_webinar: sets the associate's working context. Requires the
-- webinar to actually be visible to them (published/live/completed --
-- see webinars_select, migration 0042) in their own organization.
-- ---------------------------------------------------------------------------

create function public.select_webinar(p_webinar_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not exists (
    select 1 from webinars
    where id = p_webinar_id
      and organization_id = app.current_organization_id()
      and status in ('published', 'live', 'completed')
  ) then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found or not available to select';
  end if;

  insert into associate_current_webinar (user_id, webinar_id, selected_at)
  values (auth.uid(), p_webinar_id, now())
  on conflict (user_id) do update set webinar_id = excluded.webinar_id, selected_at = excluded.selected_at;
end;
$$;

grant execute on function public.select_webinar to authenticated;

create function public.start_webinar_work(p_webinar_id uuid)
returns webinar_work_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session webinar_work_sessions;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not exists (
    select 1 from webinars where id = p_webinar_id and organization_id = app.current_organization_id()
  ) then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  -- Resume: reuse the existing open session (active or paused) instead of
  -- creating a second one -- the unique index would reject a duplicate
  -- insert anyway, but this returns the existing row cleanly instead of an
  -- error.
  select * into v_session from webinar_work_sessions
  where webinar_id = p_webinar_id and associate_id = auth.uid() and status <> 'ended';

  if v_session.id is not null then
    update webinar_work_sessions set status = 'active', last_activity_at = now()
    where id = v_session.id
    returning * into v_session;
  else
    insert into webinar_work_sessions (webinar_id, associate_id, status)
    values (p_webinar_id, auth.uid(), 'active')
    returning * into v_session;
  end if;

  insert into associate_current_webinar (user_id, webinar_id, selected_at)
  values (auth.uid(), p_webinar_id, now())
  on conflict (user_id) do update set webinar_id = excluded.webinar_id, selected_at = excluded.selected_at;

  perform events.emit('webinar.work_started', jsonb_build_object('webinar_id', p_webinar_id, 'associate_id', auth.uid()), app.current_organization_id());

  return v_session;
end;
$$;

grant execute on function public.start_webinar_work to authenticated;

create function public.pause_webinar_work(p_webinar_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update webinar_work_sessions set status = 'paused', last_activity_at = now()
  where webinar_id = p_webinar_id and associate_id = auth.uid() and status = 'active';
  if not found then
    raise exception 'WEBINAR_NOT_FOUND: no active work session for this webinar';
  end if;
  perform events.emit('webinar.work_paused', jsonb_build_object('webinar_id', p_webinar_id, 'associate_id', auth.uid()), app.current_organization_id());
end;
$$;

grant execute on function public.pause_webinar_work to authenticated;

create function public.end_webinar_work(p_webinar_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update webinar_work_sessions set status = 'ended', ended_at = now(), last_activity_at = now()
  where webinar_id = p_webinar_id and associate_id = auth.uid() and status <> 'ended';
  if not found then
    raise exception 'WEBINAR_NOT_FOUND: no open work session for this webinar';
  end if;
  perform events.emit('webinar.work_ended', jsonb_build_object('webinar_id', p_webinar_id, 'associate_id', auth.uid()), app.current_organization_id());
end;
$$;

grant execute on function public.end_webinar_work to authenticated;

comment on table webinar_work_sessions is
  'Operational state, not an hours-worked metric -- see docs/webinar-management.md. '
  '"Worked" leads are counted from real activity_logs/call_attempts rows, never from session duration.';
