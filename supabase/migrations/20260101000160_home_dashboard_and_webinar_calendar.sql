-- Associate Home: earnings, Top 5 leaderboard, "my ranking".
-- Webinar Calendar: batches with a 7-day process, a public registration
-- through an associate's own link, and "My Referrals".
--
-- Nothing here changes existing money or student data. New tables only, plus
-- read-only functions.

-- ---------------------------------------------------------------------------
-- 1. Earnings and ranking
-- ---------------------------------------------------------------------------

-- One row per associate: commission earned in the dates given (after refund
-- reversals) and students enrolled in them. Rank 1 is the highest earner;
-- an associate who earned nothing has no rank.
create or replace function app.associate_standings(p_org uuid, p_from date, p_to date)
returns table (user_id uuid, full_name text, earned numeric, enrollments integer, rnk integer)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with e as (
    select c.associate_id,
           sum(c.amount - coalesce(rv.r, 0)) as earned
    from commissions c
    left join payments p on p.id = c.payment_id
    left join (
      select commission_id, sum(amount) as r from commission_transactions where type = 'reversal' group by commission_id
    ) rv on rv.commission_id = c.id
    where c.organization_id = p_org
      and (coalesce(p.occurred_at, c.created_at) at time zone 'Asia/Kolkata')::date between p_from and p_to
    group by c.associate_id
  ),
  s as (
    select sc.associate_id, count(*)::integer as n
    from student_courses sc
    where sc.organization_id = p_org
      and (sc.enrolled_at at time zone 'Asia/Kolkata')::date between p_from and p_to
    group by sc.associate_id
  ),
  tot as (
    select om.user_id, pr.full_name::text as full_name, coalesce(e.earned, 0) as earned, coalesce(s.n, 0) as enrollments
    from organization_members om
    join profiles pr on pr.id = om.user_id
    left join e on e.associate_id = om.user_id
    left join s on s.associate_id = om.user_id
    where om.organization_id = p_org and om.role = 'associate' and om.is_active
  )
  select t.user_id, t.full_name, t.earned, t.enrollments,
         case when t.earned > 0 then (select count(*)::integer + 1 from tot o where o.earned > t.earned) else null end
  from tot t;
$$;

revoke all on function app.associate_standings(uuid, date, date) from public, anon, authenticated;

create or replace function public.get_associate_home()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_month date := date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date;
  v_lifetime numeric := 0;
  v_month_amt numeric := 0;
  v_today_amt numeric := 0;
  v_today_enr integer := 0;
  v_month_enr integer := 0;
  v_total integer := 0;
  v_rank integer;
  v_target_rank integer;
  v_nth numeric;
  v_away numeric;
  v_progress numeric := 0;
  v_rows jsonb;
  v_board jsonb;
  v_targets jsonb;
begin
  if v_me is null or v_org is null then
    raise exception 'AUTH_REQUIRED: sign in first';
  end if;

  select coalesce(max(earned), 0) into v_lifetime from app.associate_standings(v_org, date '2000-01-01', v_today) where user_id = v_me;
  select coalesce(max(earned), 0), coalesce(max(enrollments), 0) into v_today_amt, v_today_enr from app.associate_standings(v_org, v_today, v_today) where user_id = v_me;

  -- This month's table, used for the leaderboard and the ranking card.
  select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) into v_rows from app.associate_standings(v_org, v_month, v_today) s;

  select coalesce(max(earned), 0), coalesce(max(enrollments), 0), max(rnk) into v_month_amt, v_month_enr, v_rank
  from jsonb_to_recordset(v_rows) as x(user_id uuid, full_name text, earned numeric, enrollments integer, rnk integer)
  where user_id = v_me;
  select count(*)::integer into v_total from jsonb_array_elements(v_rows);

  select coalesce(jsonb_agg(jsonb_build_object(
      'rank', s.rnk, 'userId', s.user_id, 'name', s.full_name, 'earned', s.earned, 'enrollments', s.enrollments, 'isMe', s.user_id = v_me
    ) order by s.earned desc, s.full_name), '[]'::jsonb)
  into v_board
  from (
    select * from jsonb_to_recordset(v_rows) as x(user_id uuid, full_name text, earned numeric, enrollments integer, rnk integer)
    where earned > 0 order by earned desc, full_name limit 5
  ) s;

  -- The next milestone above where this associate stands: Top 10, 5, 3, then #1.
  v_target_rank := case
    when v_rank is null or v_rank > 10 then 10
    when v_rank > 5 then 5
    when v_rank > 3 then 3
    when v_rank > 1 then 1
    else null
  end;
  if v_target_rank is not null then
    select earned into v_nth
    from jsonb_to_recordset(v_rows) as x(user_id uuid, full_name text, earned numeric, enrollments integer, rnk integer)
    where earned > 0 order by earned desc, full_name offset v_target_rank - 1 limit 1;
    if v_nth is not null and v_nth > v_month_amt then
      v_away := v_nth - v_month_amt;
      v_progress := least(1, v_month_amt / v_nth);
    end if;
  else
    v_progress := 1;
  end if;

  select value into v_targets from system_settings where organization_id = v_org and key = 'home_targets';

  return jsonb_build_object(
    'lifetime', v_lifetime,
    'month', v_month_amt,
    'today', v_today_amt,
    'todayEnrollments', v_today_enr,
    'monthEnrollments', v_month_enr,
    'totalAssociates', v_total,
    'myRank', v_rank,
    'milestone', jsonb_build_object('targetRank', v_target_rank, 'away', v_away, 'progress', v_progress),
    'leaderboard', v_board,
    'targets', coalesce(v_targets, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.get_associate_home() from public, anon;
grant execute on function public.get_associate_home() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Webinar batches (the 7-day process)
-- ---------------------------------------------------------------------------

create table public.webinar_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  speaker text,
  join_link text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.webinar_batch_days (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references webinar_batches(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  step smallint not null check (step between 1 and 7),
  title text not null,
  topic text,
  scheduled_date date not null,
  scheduled_time time,
  join_link text,
  unique (batch_id, step)
);
create index webinar_batch_days_date_idx on public.webinar_batch_days (organization_id, scheduled_date);

create table public.webinar_referrals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  associate_id uuid not null references profiles(id) on delete cascade,
  batch_id uuid references webinar_batches(id) on delete set null,
  lead_id uuid references leads(id) on delete set null,
  name text not null,
  phone text not null,
  created_at timestamptz not null default now()
);
create index webinar_referrals_associate_idx on public.webinar_referrals (associate_id, created_at desc);

alter table public.webinar_batches enable row level security;
alter table public.webinar_batch_days enable row level security;
alter table public.webinar_referrals enable row level security;

create policy webinar_batches_select on public.webinar_batches for select
  using (organization_id = app.current_organization_id());
create policy webinar_batches_write on public.webinar_batches for all
  using (app.is_admin_or_above() and organization_id = app.current_organization_id())
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

create policy webinar_batch_days_select on public.webinar_batch_days for select
  using (organization_id = app.current_organization_id());
create policy webinar_batch_days_write on public.webinar_batch_days for all
  using (app.is_admin_or_above() and organization_id = app.current_organization_id())
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

-- An associate sees only their own referrals; an admin sees everyone's.
-- Rows are created only by webinar_register below.
create policy webinar_referrals_select on public.webinar_referrals for select
  using (organization_id = app.current_organization_id() and (associate_id = auth.uid() or app.is_admin_or_above()));

-- All seven days of a batch are saved together or not at all.
create or replace function public.schedule_webinar_batch(p_name text, p_speaker text, p_join_link text, p_days jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v_id uuid;
  d jsonb;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can schedule a batch';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then
    raise exception 'INVALID_BATCH: enter a batch name';
  end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) = 0 then
    raise exception 'INVALID_BATCH: add the days of the batch';
  end if;

  insert into webinar_batches (organization_id, name, speaker, join_link, created_by)
  values (v_org, btrim(p_name), nullif(btrim(coalesce(p_speaker, '')), ''), nullif(btrim(coalesce(p_join_link, '')), ''), auth.uid())
  returning id into v_id;

  for d in select * from jsonb_array_elements(p_days) loop
    insert into webinar_batch_days (batch_id, organization_id, step, title, topic, scheduled_date, scheduled_time, join_link)
    values (
      v_id, v_org, (d ->> 'step')::smallint, btrim(d ->> 'title'), nullif(btrim(coalesce(d ->> 'topic', '')), ''),
      (d ->> 'date')::date, nullif(d ->> 'time', '')::time, nullif(btrim(coalesce(d ->> 'joinLink', '')), '')
    );
  end loop;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'webinar_batch_scheduled', 'webinar_batches', v_id, jsonb_build_object('name', btrim(p_name), 'days', jsonb_array_length(p_days)));

  return v_id;
end;
$$;

revoke all on function public.schedule_webinar_batch(text, text, text, jsonb) from public, anon;
grant execute on function public.schedule_webinar_batch(text, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Public registration through an associate's link
-- ---------------------------------------------------------------------------

-- What the public page shows before the person types anything: only the
-- associate's first name and the batch name.
create or replace function public.webinar_referral_info(p_associate_code text, p_batch_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_assoc record;
  v_batch webinar_batches;
  v_first record;
begin
  select om.user_id, om.organization_id, pr.full_name into v_assoc
  from associate_profiles ap
  join organization_members om on om.user_id = ap.user_id and om.role = 'associate' and om.is_active
  join profiles pr on pr.id = om.user_id
  where upper(ap.employee_code) = upper(btrim(coalesce(p_associate_code, '')))
  limit 1;
  if v_assoc.user_id is null then
    return jsonb_build_object('valid', false);
  end if;
  select * into v_batch from webinar_batches where id = p_batch_id and organization_id = v_assoc.organization_id;
  if v_batch.id is null then
    return jsonb_build_object('valid', false);
  end if;
  select scheduled_date, scheduled_time, title into v_first from webinar_batch_days where batch_id = v_batch.id order by step limit 1;
  return jsonb_build_object(
    'valid', true,
    'associateFirstName', split_part(btrim(v_assoc.full_name), ' ', 1),
    'batchName', v_batch.name,
    'speaker', v_batch.speaker,
    'firstDate', v_first.scheduled_date,
    'firstTime', v_first.scheduled_time,
    'firstTitle', v_first.title
  );
end;
$$;

-- A person who opens an associate's link registers: they become that
-- associate's lead (same duplicate rule as everywhere: one phone, one person).
create or replace function public.webinar_register(p_associate_code text, p_batch_id uuid, p_name text, p_phone text, p_email text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_assoc record;
  v_batch webinar_batches;
  v_phone text := app.normalize_phone(p_phone);
  v_source uuid;
  v_lead leads;
  v_recent integer;
begin
  select om.user_id, om.organization_id, ap.org_unit_id into v_assoc
  from associate_profiles ap
  join organization_members om on om.user_id = ap.user_id and om.role = 'associate' and om.is_active
  where upper(ap.employee_code) = upper(btrim(coalesce(p_associate_code, '')))
  limit 1;
  if v_assoc.user_id is null then
    raise exception 'INVALID_LINK: this link is not valid';
  end if;
  select * into v_batch from webinar_batches where id = p_batch_id and organization_id = v_assoc.organization_id;
  if v_batch.id is null then
    raise exception 'INVALID_LINK: this link is not valid';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null or length(btrim(p_name)) < 2 then
    raise exception 'INVALID_NAME: enter your name';
  end if;
  if v_phone is null or length(regexp_replace(v_phone, '\D', '', 'g')) < 10 then
    raise exception 'INVALID_PHONE: enter a mobile number of at least 10 digits';
  end if;

  select count(*) into v_recent from webinar_referrals
  where associate_id = v_assoc.user_id and created_at > now() - interval '1 hour';
  if v_recent >= 40 then
    raise exception 'TOO_MANY: too many registrations on this link just now, try again later';
  end if;

  if exists (select 1 from leads where organization_id = v_assoc.organization_id and phone_normalized = v_phone) then
    return jsonb_build_object('status', 'exists');
  end if;

  select id into v_source from lead_sources where name = 'Webinar' limit 1;

  begin
    insert into leads (organization_id, org_unit_id, assigned_to, name, phone, email, source_id, batch, status, temperature, created_by)
    values (v_assoc.organization_id, v_assoc.org_unit_id, v_assoc.user_id, btrim(p_name), btrim(p_phone),
            nullif(btrim(coalesce(p_email, '')), ''), v_source, v_batch.name, 'new', 'cold', v_assoc.user_id)
    returning * into v_lead;
  exception when unique_violation then
    return jsonb_build_object('status', 'exists');
  end;

  insert into lead_assignments (lead_id, assigned_to, assigned_by) values (v_lead.id, v_lead.assigned_to, v_assoc.user_id);
  insert into webinar_referrals (organization_id, associate_id, batch_id, lead_id, name, phone)
  values (v_assoc.organization_id, v_assoc.user_id, v_batch.id, v_lead.id, v_lead.name, v_lead.phone);

  return jsonb_build_object('status', 'registered');
end;
$$;

revoke all on function public.webinar_referral_info(text, uuid) from public;
revoke all on function public.webinar_register(text, uuid, text, text, text) from public;
grant execute on function public.webinar_referral_info(text, uuid) to anon, authenticated;
grant execute on function public.webinar_register(text, uuid, text, text, text) to anon, authenticated;
