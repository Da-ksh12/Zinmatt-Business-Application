-- ---------------------------------------------------------------------------
-- Phase 7: Next Action Engine extension (brief section 10 -- "extend, do not
-- duplicate"), payment status computation (section 12), and the search/
-- summary RPCs the collection screens need (sections 13/15/16/17).
-- ---------------------------------------------------------------------------

-- app.compute_student_next_action (migration 0048) already looked at the
-- soonest active follow-up and branched on its *type*. The brief's exact
-- rule is finer: branch on whether a linked payment_expectations row has a
-- known amount, not on the follow-up's type alone -- an emi_collection
-- follow-up with no decided amount is still just a reminder, and vice
-- versa. Full body reproduced from 0048 with that one change; the
-- installment-based fallback (unchanged, still reads only -- no new payment
-- logic) and the terminal/NO_ACTION cases are untouched.
create or replace function app.compute_student_next_action(p_student_id uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  with active_followup as (
    select f.id, f.type, app.followup_due_at(f) as due_at
    from followups f
    where f.student_id = p_student_id and f.status in ('pending', 'in_progress', 'snoozed')
    order by f.scheduled_at asc
    limit 1
  ),
  overdue_installment as (
    select i.id from installments i
    join payment_plans pp on pp.id = i.payment_plan_id
    join student_courses sc on sc.id = pp.student_course_id
    where sc.student_id = p_student_id and i.status in ('due', 'overdue')
    limit 1
  )
  select case
    when (select due_at from active_followup) is not null and (select due_at from active_followup) <= now() then
      case
        when (select type from active_followup) in ('payment_reminder', 'emi_collection') then
          case
            when exists (select 1 from payment_expectations pe where pe.followup_id = (select id from active_followup) and pe.expected_amount is not null)
              then 'COLLECT_PAYMENT'
            else 'SEND_PAYMENT_REMINDER'
          end
        else 'CALL'
      end
    when (select due_at from active_followup) is not null then 'WAIT'
    when exists (select 1 from overdue_installment) then 'COLLECT_PAYMENT'
    else 'NO_ACTION'
  end;
$$;

-- get_student_next_action (0048) now also surfaces the linked expectation's
-- amount directly, so the frontend CTA ("Collect Rs 6,000" vs "Call
-- Student") doesn't need a second round trip. Full body reproduced from
-- 0048 with that one addition.
create or replace function public.get_student_next_action(p_student_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_followup followups;
  v_expectation payment_expectations;
begin
  if not exists (select 1 from students where id = p_student_id) then
    raise exception 'LEAD_NOT_FOUND: student not found';
  end if;

  select * into v_followup from followups
  where student_id = p_student_id and status in ('pending', 'in_progress', 'snoozed')
  order by scheduled_at asc limit 1;

  if v_followup.id is not null then
    select * into v_expectation from payment_expectations where followup_id = v_followup.id;
  end if;

  return jsonb_build_object(
    'next_action', app.compute_student_next_action(p_student_id),
    'active_followup', case when v_followup.id is not null then to_jsonb(v_followup) else null end,
    'expected_amount', v_expectation.expected_amount
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Payment status (brief section 12): OVERDUE means a genuinely overdue
-- expected collection exists -- never just "there is a remaining balance".
-- ---------------------------------------------------------------------------

create function app.compute_payment_status(p_student_course_id uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select case
    when sc.amount_paid >= sc.course_fee then 'PAID'
    when exists (
      select 1 from payment_expectations pe
      where pe.student_course_id = p_student_course_id
        and pe.status in ('pending', 'in_progress')
        and pe.expected_date < (app.ist_day_start(now()))::date
    ) then 'OVERDUE'
    when sc.amount_paid > 0 then 'PARTIALLY_PAID'
    else 'PAYMENT_PENDING'
  end
  from student_courses sc where sc.id = p_student_course_id;
$$;

comment on function app.compute_payment_status is
  'PAID / OVERDUE / PARTIALLY_PAID / PAYMENT_PENDING -- OVERDUE requires a '
  'real pending/in_progress payment_expectations row whose expected_date has '
  'passed, never inferred from amount_paid < course_fee alone (brief section 12).';

-- ---------------------------------------------------------------------------
-- Collection dashboard summary (brief sections 13/17) -- one cheap query,
-- not a second analytics dashboard. SECURITY INVOKER (no explicit org
-- filter, same as get_followup_work_summary, migration 0050) -- RLS alone
-- correctly scopes an associate to their own rows and an admin to their
-- whole organization; p_associate_id narrows further (e.g. an admin
-- inspecting one associate's numbers) rather than being the only gate.
-- ---------------------------------------------------------------------------

create function public.get_payment_collection_summary(p_associate_id uuid default null)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'expected_today', coalesce((
      select sum(expected_amount) from payment_expectations
      where (p_associate_id is null or associate_id = p_associate_id)
        and status in ('pending', 'in_progress')
        and expected_date = (app.ist_day_start(now()))::date
    ), 0),
    'overdue', coalesce((
      select sum(expected_amount) from payment_expectations
      where (p_associate_id is null or associate_id = p_associate_id)
        and status in ('pending', 'in_progress')
        and expected_date < (app.ist_day_start(now()))::date
    ), 0),
    'upcoming', coalesce((
      select sum(expected_amount) from payment_expectations
      where (p_associate_id is null or associate_id = p_associate_id)
        and status in ('pending', 'in_progress', 'snoozed')
        and expected_date > (app.ist_day_start(now()))::date
    ), 0),
    'collected_today', coalesce((
      select sum(amount) from payments
      where (p_associate_id is null or associate_id = p_associate_id)
        and occurred_at >= app.ist_day_start(now()) and occurred_at < app.ist_day_start(now()) + interval '1 day'
    ), 0)
  );
$$;

grant execute on function public.get_payment_collection_summary to authenticated;

-- ---------------------------------------------------------------------------
-- Upcoming/Overdue Collections (brief sections 15/16) + admin filters
-- (section 17). SECURITY INVOKER -- payment_expectations_select RLS
-- (migration 0064) is the only access control, same pattern as
-- search_followups (migration 0050).
-- ---------------------------------------------------------------------------

create function public.search_payment_expectations(
  p_bucket       text default null, -- 'today' | 'overdue' | 'tomorrow' | 'upcoming_7' | 'upcoming_30' | null (all)
  p_status       followup_status[] default null,
  p_associate_id uuid[] default null,
  p_course_id    uuid[] default null,
  p_batch_id     uuid[] default null,
  p_sort         text default 'expected_date_asc',
  p_page         integer default 1,
  p_page_size    integer default 20
)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  with filtered as (
    select
      pe.*, s.name as student_name, s.phone as student_phone,
      sc.course_id, c.name as course_name, sc.batch_id, b.name as batch_name,
      (select max(p.occurred_at) from payments p where p.student_course_id = pe.student_course_id) as last_payment_at,
      ((app.ist_day_start(now()))::date - pe.expected_date) as days_overdue
    from payment_expectations pe
    join students s on s.id = pe.student_id
    join student_courses sc on sc.id = pe.student_course_id
    join courses c on c.id = sc.course_id
    left join batches b on b.id = sc.batch_id
    where (p_status is null or pe.status = any (p_status))
      and (p_associate_id is null or pe.associate_id = any (p_associate_id))
      and (p_course_id is null or sc.course_id = any (p_course_id))
      and (p_batch_id is null or sc.batch_id = any (p_batch_id))
      and (
        p_bucket is null or p_bucket = 'all'
        or (p_bucket = 'today' and pe.status in ('pending', 'in_progress') and pe.expected_date = (app.ist_day_start(now()))::date)
        or (p_bucket = 'overdue' and pe.status in ('pending', 'in_progress') and pe.expected_date < (app.ist_day_start(now()))::date)
        or (p_bucket = 'tomorrow' and pe.status in ('pending', 'in_progress', 'snoozed') and pe.expected_date = (app.ist_day_start(now()))::date + 1)
        or (p_bucket = 'upcoming_7' and pe.status in ('pending', 'in_progress', 'snoozed')
            and pe.expected_date > (app.ist_day_start(now()))::date and pe.expected_date <= (app.ist_day_start(now()))::date + 7)
        or (p_bucket = 'upcoming_30' and pe.status in ('pending', 'in_progress', 'snoozed')
            and pe.expected_date > (app.ist_day_start(now()))::date and pe.expected_date <= (app.ist_day_start(now()))::date + 30)
      )
  ),
  paged as (
    select f.*, count(*) over () as total_count,
      row_number() over (
        order by
          case when p_sort = 'expected_date_asc' then f.expected_date end asc,
          case when p_sort = 'expected_date_desc' then f.expected_date end desc,
          case when p_sort = 'amount_desc' then f.expected_amount end desc nulls last,
          case when p_sort = 'days_overdue_desc' then f.days_overdue end desc,
          f.expected_date asc, f.id desc
      ) as rn
    from filtered f
    order by rn
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'expectations', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'student_id', paged.student_id, 'student_name', paged.student_name, 'student_phone', paged.student_phone,
      'student_course_id', paged.student_course_id, 'course_id', paged.course_id, 'course_name', paged.course_name,
      'batch_id', paged.batch_id, 'batch_name', paged.batch_name, 'associate_id', paged.associate_id,
      'followup_id', paged.followup_id, 'expected_amount', paged.expected_amount, 'expected_date', paged.expected_date,
      'status', paged.status, 'reason', paged.reason, 'notes', paged.notes,
      'is_overdue', (paged.status in ('pending', 'in_progress') and paged.expected_date < (app.ist_day_start(now()))::date),
      'days_overdue', greatest(paged.days_overdue, 0),
      'last_payment_at', paged.last_payment_at,
      'created_at', paged.created_at, 'updated_at', paged.updated_at
    ) order by paged.rn), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged;
$$;

grant execute on function public.search_payment_expectations to authenticated;

comment on function public.search_payment_expectations is
  'SECURITY INVOKER: relies entirely on payment_expectations_select RLS '
  '(migration 0064) -- an associate only ever gets back their own rows, '
  'regardless of the filters passed.';
