-- Leaderboard page, and an admin switch to hide the leaderboard from associates.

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
  v_hidden boolean := false;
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

  -- An admin can switch the leaderboard off for associates. Then nobody else's
  -- name, earnings or position is sent to the phone at all.
  v_hidden := coalesce((v_targets ->> 'showLeaderboard')::boolean, true) = false and not app.is_admin_or_above();
  if v_hidden then
    v_board := '[]'::jsonb;
    v_away := null;
    v_progress := 0;
  end if;

  return jsonb_build_object(
    'lifetime', v_lifetime,
    'month', v_month_amt,
    'today', v_today_amt,
    'todayEnrollments', v_today_enr,
    'monthEnrollments', v_month_enr,
    'totalAssociates', v_total,
    'myRank', v_rank,
    'milestone', jsonb_build_object('targetRank', v_target_rank, 'away', v_away, 'progress', v_progress),
    'leaderboardHidden', v_hidden,
    'leaderboard', v_board,
    'targets', coalesce(v_targets, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.get_associate_home() from public, anon;
grant execute on function public.get_associate_home() to authenticated;

create or replace function public.get_leaderboard(p_period text default 'month', p_limit integer default 50)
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
  v_from date;
  v_rows jsonb;
  v_hidden boolean;
  v_mine jsonb;
begin
  if v_me is null or v_org is null then
    raise exception 'AUTH_REQUIRED: sign in first';
  end if;
  v_from := case p_period
    when 'today' then v_today
    when 'all' then date '2000-01-01'
    else date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date
  end;

  select coalesce((value ->> 'showLeaderboard')::boolean, true) = false and not app.is_admin_or_above() into v_hidden
  from system_settings where organization_id = v_org and key = 'home_targets';
  if coalesce(v_hidden, false) then
    return jsonb_build_object('hidden', true, 'rows', '[]'::jsonb, 'total', 0, 'me', null);
  end if;

  select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) into v_rows from app.associate_standings(v_org, v_from, v_today) s;

  select jsonb_build_object('rank', x.rnk, 'earned', x.earned, 'enrollments', x.enrollments) into v_mine
  from jsonb_to_recordset(v_rows) as x(user_id uuid, full_name text, earned numeric, enrollments integer, rnk integer)
  where x.user_id = v_me;

  return jsonb_build_object(
    'hidden', false,
    'total', jsonb_array_length(v_rows),
    'me', v_mine,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('rank', t.rnk, 'userId', t.user_id, 'name', t.full_name, 'earned', t.earned, 'enrollments', t.enrollments, 'isMe', t.user_id = v_me) order by t.earned desc, t.full_name)
      from (
        select * from jsonb_to_recordset(v_rows) as x(user_id uuid, full_name text, earned numeric, enrollments integer, rnk integer)
        where earned > 0 order by earned desc, full_name limit greatest(1, least(coalesce(p_limit, 50), 200))
      ) t
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_leaderboard(text, integer) from public, anon;
grant execute on function public.get_leaderboard(text, integer) to authenticated;
