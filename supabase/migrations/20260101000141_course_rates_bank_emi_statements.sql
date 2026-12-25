-- ---------------------------------------------------------------------------
-- Client requests, 13 December 2026:
--   1. Commission percentage per course.
--   2. Associate bank details, for payouts and statements.
--   3. Money activity (payments, refunds, transfers) with its source, and a
--      commission statement by date range -- visible in every panel, each
--      person seeing only what is theirs.
--   4. EMI / instalment plans that follow the money received.
--   5. Student notes that are actually saved.
--   6. Live updates for refunds, transfers and instalments.
-- ---------------------------------------------------------------------------

-- 1. Course commission rate ---------------------------------------------------

create function public.set_course_commission_rate(p_course_id uuid, p_rate numeric default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v_name text;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can change commission rates';
  end if;
  select name into v_name from courses where id = p_course_id and organization_id = v_org;
  if v_name is null then
    raise exception 'COURSE_NOT_FOUND: course not found';
  end if;
  if p_rate is not null and (p_rate < 0 or p_rate > 100) then
    raise exception 'INVALID_RATE: rate must be between 0 and 100';
  end if;

  -- Old rules are switched off, never edited: past commissions keep theirs.
  update commission_rules set is_active = false, effective_to = current_date, updated_at = now()
    where organization_id = v_org and course_id = p_course_id and associate_id is null and is_active;
  if p_rate is not null then
    insert into commission_rules (organization_id, name, basis, rate, trigger_event, course_id, created_by)
    values (v_org, 'Course rate: ' || v_name, 'percentage', p_rate, 'on_payment', p_course_id, auth.uid());
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'course_commission_rate_changed', 'commission_rules', p_course_id,
    jsonb_build_object('course', v_name, 'rate', p_rate));
end;
$$;

revoke all on function public.set_course_commission_rate(uuid, numeric) from public, anon;
grant execute on function public.set_course_commission_rate(uuid, numeric) to authenticated;

-- 2. Bank details --------------------------------------------------------------

create table associate_bank_accounts (
  user_id         uuid primary key references profiles(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  account_holder  text,
  account_number  text,
  ifsc            text,
  bank_name       text,
  upi_id          text,
  pan             text,
  updated_at      timestamptz not null default now(),
  updated_by      uuid references profiles(id)
);

alter table associate_bank_accounts enable row level security;

-- The associate, admin and finance. Franchise owners do not see bank details.
create policy associate_bank_accounts_select on associate_bank_accounts for select using (
  user_id = app.current_user_id()
  or (organization_id = app.current_organization_id()
      and (app.is_admin_or_above() or app.has_permission('finance.commission.view')))
);
-- Written only through save_bank_account(), which validates and audits.
revoke insert, update, delete on associate_bank_accounts from anon, authenticated;

create function public.save_bank_account(
  p_user_id        uuid,
  p_account_holder text,
  p_account_number text,
  p_ifsc           text,
  p_bank_name      text,
  p_upi_id         text,
  p_pan            text
)
returns associate_bank_accounts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v_target uuid := coalesce(p_user_id, auth.uid());
  v_holder text := nullif(trim(coalesce(p_account_holder, '')), '');
  v_number text := nullif(regexp_replace(coalesce(p_account_number, ''), '\s', '', 'g'), '');
  v_ifsc text := nullif(upper(trim(coalesce(p_ifsc, ''))), '');
  v_upi text := nullif(trim(coalesce(p_upi_id, '')), '');
  v_pan text := nullif(upper(trim(coalesce(p_pan, ''))), '');
  v_row associate_bank_accounts;
begin
  if app.current_user_id() is null or not (v_target = auth.uid() or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: you can only change your own bank details';
  end if;
  if not exists (select 1 from organization_members where user_id = v_target and organization_id = v_org and role = 'associate') then
    raise exception 'ASSOCIATE_NOT_FOUND: bank details are kept for associates';
  end if;
  if v_number is null and v_upi is null then
    raise exception 'INVALID_BANK: enter a bank account or a UPI ID';
  end if;
  if v_number is not null then
    if v_number !~ '^[0-9]{9,18}$' then
      raise exception 'INVALID_BANK: account number must be 9 to 18 digits';
    end if;
    if v_ifsc is null or v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' then
      raise exception 'INVALID_BANK: IFSC code looks wrong (example: HDFC0001234)';
    end if;
    if v_holder is null then
      raise exception 'INVALID_BANK: enter the account holder name';
    end if;
  end if;
  if v_upi is not null and v_upi !~ '^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}$' then
    raise exception 'INVALID_BANK: UPI ID looks wrong (example: name@bank)';
  end if;
  if v_pan is not null and v_pan !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then
    raise exception 'INVALID_BANK: PAN looks wrong (example: ABCDE1234F)';
  end if;

  insert into associate_bank_accounts (user_id, organization_id, account_holder, account_number, ifsc, bank_name, upi_id, pan, updated_at, updated_by)
  values (v_target, v_org, v_holder, v_number, v_ifsc, nullif(trim(coalesce(p_bank_name, '')), ''), v_upi, v_pan, now(), auth.uid())
  on conflict (user_id) do update set
    account_holder = excluded.account_holder, account_number = excluded.account_number, ifsc = excluded.ifsc,
    bank_name = excluded.bank_name, upi_id = excluded.upi_id, pan = excluded.pan, updated_at = now(), updated_by = auth.uid()
  returning * into v_row;

  -- A changed payout account is worth a trail; only the last digits are logged.
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'bank_details_changed', 'associate_bank_accounts', v_target,
    jsonb_build_object('account_last4', right(v_number, 4), 'ifsc', v_ifsc, 'has_upi', v_upi is not null));

  return v_row;
end;
$$;

revoke all on function public.save_bank_account(uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.save_bank_account(uuid, text, text, text, text, text, text) to authenticated;

-- 3. Money activity and commission statement ------------------------------------

-- Payments, refunds and commission transfers, newest first, with the source:
-- direct associate, franchise or sub-franchise. Admin and finance see all;
-- a franchise sees its own network; an associate sees their own.
create function public.money_activity(
  p_date_from    date default null,
  p_date_to      date default null,
  p_associate_id uuid default null,
  p_type         text default null,
  p_search       text default null,
  p_limit        int default 50,
  p_offset       int default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
with me as (
  select app.current_organization_id() as org,
         app.current_user_id() as uid,
         app.is_admin_or_above() or app.has_permission('finance.payments.view') as sees_all
),
assoc as (
  select om.user_id, pr.full_name, ap.employee_code, om.org_unit_id,
    case ou.node_type when 'sub_franchise' then 'Sub-franchise' when 'franchise' then 'Franchise' else 'Direct associate' end as channel,
    case when ou.node_type = 'franchise' then ou.name when ou.node_type = 'sub_franchise' then parent.name end as franchise_name,
    case when ou.node_type = 'sub_franchise' then ou.name end as sub_franchise_name
  from organization_members om
  join profiles pr on pr.id = om.user_id
  left join associate_profiles ap on ap.user_id = om.user_id
  left join org_units ou on ou.id = om.org_unit_id
  left join org_units parent on parent.id = ou.parent_id
  where om.organization_id = (select org from me)
),
visible as (
  select a.user_id from assoc a, me
  where a.user_id = me.uid or app.can_access_org_unit(a.org_unit_id, me.org)
),
events as (
  select 'payment' as type, p.id::text as id, p.occurred_at as happened_at, p.amount, p.method::text as method,
         coalesce(p.reference, p.provider_payment_id) as reference,
         coalesce(st.name, p.payer_name) as student_name, coalesce(st.phone, p.payer_phone) as student_phone,
         c.name as course_name, p.associate_id, null::text as reason,
         case when p.provider = 'razorpay' then 'Razorpay' else coalesce(rb.full_name, 'Manual') end as done_by
  from payments p
  left join student_courses sc on sc.id = p.student_course_id
  left join students st on st.id = sc.student_id
  left join courses c on c.id = sc.course_id
  left join profiles rb on rb.id = p.recorded_by
  where p.organization_id = (select org from me) and p.status = 'paid'
    and ((select sees_all from me) or p.associate_id in (select user_id from visible))
  union all
  select 'refund', r.id::text, coalesce(r.refunded_at, r.created_at), r.amount, p.method::text,
         coalesce(p.reference, p.provider_payment_id),
         coalesce(st.name, p.payer_name), coalesce(st.phone, p.payer_phone),
         c.name, p.associate_id, r.reason, coalesce(rb.full_name, 'Finance')
  from refunds r
  join payments p on p.id = r.payment_id
  left join student_courses sc on sc.id = p.student_course_id
  left join students st on st.id = sc.student_id
  left join courses c on c.id = sc.course_id
  left join profiles rb on rb.id = r.refunded_by
  where p.organization_id = (select org from me) and r.status <> 'failed'
    and ((select sees_all from me) or p.associate_id in (select user_id from visible))
  union all
  -- One transfer writes several ledger rows at the same instant.
  select 'transfer', cm.associate_id::text || ':' || extract(epoch from t.created_at)::text, t.created_at, sum(t.amount), null,
         max(t.notes) filter (where t.amount > 0),
         null, null, null, cm.associate_id, null, coalesce(max(rb.full_name), 'Finance')
  from commission_transactions t
  join commissions cm on cm.id = t.commission_id
  left join profiles rb on rb.id = t.created_by
  where cm.organization_id = (select org from me) and t.type = 'payout'
    and ((select sees_all from me) or cm.associate_id in (select user_id from visible))
  group by cm.associate_id, t.created_at
),
filtered as (
  select e.*, a.full_name as associate_name, a.employee_code,
         coalesce(a.channel, 'Direct associate') as channel, a.franchise_name, a.sub_franchise_name
  from events e
  left join assoc a on a.user_id = e.associate_id
  where (p_date_from is null or (e.happened_at at time zone 'Asia/Kolkata')::date >= p_date_from)
    and (p_date_to is null or (e.happened_at at time zone 'Asia/Kolkata')::date <= p_date_to)
    and (p_associate_id is null or e.associate_id = p_associate_id)
    and (p_type is null or p_type = '' or e.type = p_type)
    and (p_search is null or p_search = ''
         or coalesce(e.student_name, '') ilike '%' || p_search || '%'
         or coalesce(e.student_phone, '') ilike '%' || p_search || '%'
         or coalesce(e.reference, '') ilike '%' || p_search || '%'
         or coalesce(a.full_name, '') ilike '%' || p_search || '%')
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'totals', jsonb_build_object(
    'received', coalesce((select sum(amount) from filtered where type = 'payment'), 0),
    'refunded', coalesce((select sum(amount) from filtered where type = 'refund'), 0),
    'transferred', coalesce((select sum(amount) from filtered where type = 'transfer'), 0)
  ),
  'rows', coalesce((
    select jsonb_agg(to_jsonb(x) order by x.happened_at desc, x.id)
    from (select * from filtered order by happened_at desc, id limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)) x
  ), '[]'::jsonb)
);
$$;

revoke all on function public.money_activity(date, date, uuid, text, text, int, int) from public, anon;
grant execute on function public.money_activity(date, date, uuid, text, text, int, int) to authenticated;

-- One line per associate for a payment-date range, with TDS and, for those
-- allowed to see them, the bank details to pay into.
create function public.commission_statement(
  p_date_from    date default null,
  p_date_to      date default null,
  p_associate_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
with me as (
  select app.current_organization_id() as org,
         app.current_user_id() as uid,
         app.is_admin_or_above() or app.has_permission('finance.commission.view') as sees_all
),
assoc as (
  select om.user_id, pr.full_name, ap.employee_code, pr.phone, om.org_unit_id,
    case ou.node_type when 'sub_franchise' then 'Sub-franchise' when 'franchise' then 'Franchise' else 'Direct associate' end as channel,
    case when ou.node_type = 'franchise' then ou.name when ou.node_type = 'sub_franchise' then parent.name end as franchise_name,
    case when ou.node_type = 'sub_franchise' then ou.name end as sub_franchise_name
  from organization_members om
  join profiles pr on pr.id = om.user_id
  left join associate_profiles ap on ap.user_id = om.user_id
  left join org_units ou on ou.id = om.org_unit_id
  left join org_units parent on parent.id = ou.parent_id
  where om.organization_id = (select org from me) and om.role = 'associate'
),
visible as (
  select a.* from assoc a, me
  where (me.sees_all or a.user_id = me.uid or app.can_access_org_unit(a.org_unit_id, me.org))
    and (p_associate_id is null or a.user_id = p_associate_id)
),
ledger as (
  select c.associate_id, sc.student_id, c.basis_amount,
         app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as revenue,
         c.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'reversal'), 0) as commission,
         coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'payout'), 0) as paid_out
  from commissions c
  join student_courses sc on sc.id = c.student_course_id
  left join payments p on p.id = c.payment_id
  where c.organization_id = (select org from me)
    and c.associate_id in (select user_id from visible)
    and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
    and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
),
agg as (
  select associate_id,
         count(distinct student_id) filter (where revenue > 0) as students,
         sum(basis_amount) as received,
         sum(basis_amount - revenue) as refunded,
         sum(revenue) as revenue,
         sum(commission) as commission,
         sum(app.commission_tds(commission)) as tds,
         sum(paid_out) as transferred,
         sum(commission - paid_out) as pending
  from ledger group by associate_id
),
result as (
  select v.user_id as associate_id, v.full_name as name, v.employee_code, v.phone, v.channel, v.franchise_name, v.sub_franchise_name,
         g.students, g.received, g.refunded, g.revenue, g.commission, g.tds, g.commission - g.tds as net_after_tds,
         g.transferred, g.pending,
         b.account_holder, b.account_number, b.ifsc, b.bank_name, b.upi_id, b.pan
  from agg g
  join visible v on v.user_id = g.associate_id
  left join associate_bank_accounts b on b.user_id = v.user_id
    and ((select sees_all from me) or b.user_id = (select uid from me))
)
select jsonb_build_object(
  'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.name) from result r), '[]'::jsonb),
  'totals', jsonb_build_object(
    'received', coalesce((select sum(received) from result), 0),
    'refunded', coalesce((select sum(refunded) from result), 0),
    'revenue', coalesce((select sum(revenue) from result), 0),
    'commission', coalesce((select sum(commission) from result), 0),
    'tds', coalesce((select sum(tds) from result), 0),
    'net_after_tds', coalesce((select sum(net_after_tds) from result), 0),
    'transferred', coalesce((select sum(transferred) from result), 0),
    'pending', coalesce((select sum(pending) from result), 0)
  )
);
$$;

revoke all on function public.commission_statement(date, date, uuid) from public, anon;
grant execute on function public.commission_statement(date, date, uuid) to authenticated;

-- 4. EMI / instalment plans ------------------------------------------------------

alter table payment_plans add column paid_before numeric(12,2) not null default 0;
comment on column payment_plans.paid_before is 'Amount already received when the plan was made; instalments are covered by money received after it.';

-- Plans are made through the functions below, not written directly.
drop policy payment_plans_write on payment_plans;
drop policy installments_write on installments;

-- Instalment status follows the money actually held for the course, whichever
-- way it arrived (cash, Razorpay, matched by phone) or left (refund).
create function app.sync_installments(p_student_course_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan payment_plans;
  v_course student_courses;
  v_toward numeric;
  v_running numeric := 0;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_row installments;
  v_status installment_status;
begin
  select * into v_plan from payment_plans where student_course_id = p_student_course_id;
  if v_plan.id is null then
    return;
  end if;
  select * into v_course from student_courses where id = p_student_course_id;
  v_toward := greatest(v_course.amount_paid - v_plan.paid_before, 0);

  for v_row in select * from installments where payment_plan_id = v_plan.id order by position loop
    v_running := v_running + v_row.amount;
    v_status := case
      when v_running <= v_toward then 'paid'
      when v_course.status = 'dropped' then 'waived'
      when v_row.due_date < v_today then 'overdue'
      when v_row.due_date = v_today then 'due'
      else 'upcoming'
    end::installment_status;
    update installments
      set status = v_status, paid_at = case when v_status = 'paid' then coalesce(paid_at, now()) end
      where id = v_row.id and (status is distinct from v_status or (v_status <> 'paid' and paid_at is not null));
  end loop;
end;
$$;

create function app.trg_sync_installments()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform app.sync_installments(new.id);
  return null;
end;
$$;

create trigger student_courses_sync_installments
  after update of amount_paid, status on student_courses
  for each row
  execute function app.trg_sync_installments();

create function public.create_installment_plan(
  p_student_course_id uuid,
  p_first_due         date,
  p_amounts           numeric[]
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_course student_courses;
  v_due numeric;
  v_sum numeric := 0;
  v_plan_id uuid;
  v_name text;
  v_count int := coalesce(array_length(p_amounts, 1), 0);
  i int;
begin
  if auth.uid() is null or not app.can_access_student_course(p_student_course_id) then
    raise exception 'UNAUTHORIZED: not authorized for this student';
  end if;
  select * into v_course from student_courses where id = p_student_course_id for update;
  if v_course.status not in ('active', 'on_hold') then
    raise exception 'INVALID_PLAN: this course is not active';
  end if;
  v_due := v_course.course_fee - v_course.amount_paid;
  if v_due <= 0 then
    raise exception 'INVALID_PLAN: nothing is due on this course';
  end if;
  if v_count < 1 or v_count > 36 then
    raise exception 'INVALID_PLAN: choose 1 to 36 instalments';
  end if;
  if p_first_due is null or p_first_due < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'INVALID_PLAN: the first due date cannot be in the past';
  end if;
  for i in 1..v_count loop
    if p_amounts[i] is null or p_amounts[i] <= 0 or p_amounts[i] <> round(p_amounts[i], 2) then
      raise exception 'INVALID_PLAN: every instalment needs an amount above zero';
    end if;
    v_sum := v_sum + p_amounts[i];
  end loop;
  if v_sum <> v_due then
    raise exception 'INVALID_PLAN: the instalments add up to %, but % is due', v_sum, v_due;
  end if;

  delete from payment_plans where student_course_id = p_student_course_id;
  insert into payment_plans (student_course_id, total_amount, paid_before, created_by)
  values (p_student_course_id, v_due, v_course.amount_paid, auth.uid())
  returning id into v_plan_id;
  for i in 1..v_count loop
    insert into installments (payment_plan_id, position, label, amount, due_date)
    values (v_plan_id, i, 'Instalment ' || i || ' of ' || v_count, p_amounts[i], (p_first_due + make_interval(months => i - 1))::date);
  end loop;
  perform app.sync_installments(p_student_course_id);

  select name into v_name from students where id = v_course.student_id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_course.organization_id, auth.uid(), 'emi_plan_created', 'student', v_course.student_id, v_name,
    'EMI plan of ' || v_count || ' instalments for ' || v_due || '.');
end;
$$;

create function public.cancel_installment_plan(p_student_course_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not app.can_access_student_course(p_student_course_id) then
    raise exception 'UNAUTHORIZED: not authorized for this student';
  end if;
  delete from payment_plans where student_course_id = p_student_course_id;
end;
$$;

revoke all on function public.create_installment_plan(uuid, date, numeric[]) from public, anon;
grant execute on function public.create_installment_plan(uuid, date, numeric[]) to authenticated;
revoke all on function public.cancel_installment_plan(uuid) from public, anon;
grant execute on function public.cancel_installment_plan(uuid) to authenticated;

-- A missed instalment makes the student overdue, like a missed expected payment.
create or replace function app.compute_payment_status(p_student_course_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when sc.status = 'dropped' and sc.amount_paid <= 0 then 'REFUNDED'
    when sc.amount_paid >= sc.course_fee then 'PAID'
    when exists (
      select 1 from payment_expectations pe
      where pe.student_course_id = p_student_course_id
        and pe.status in ('pending', 'in_progress')
        and pe.expected_date < (app.ist_day_start(now()))::date
    ) or exists (
      select 1 from installments i join payment_plans pp on pp.id = i.payment_plan_id
      where pp.student_course_id = p_student_course_id
        and i.status not in ('paid', 'waived')
        and i.due_date < (now() at time zone 'Asia/Kolkata')::date
    ) then 'OVERDUE'
    when sc.amount_paid > 0 then 'PARTIALLY_PAID'
    else 'PAYMENT_PENDING'
  end
  from student_courses sc where sc.id = p_student_course_id;
$$;

-- 5. Student notes ----------------------------------------------------------------

create table student_notes (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_id      uuid not null references students(id) on delete cascade,
  author_id       uuid not null references profiles(id),
  body            text not null check (length(trim(body)) between 1 and 2000),
  created_at      timestamptz not null default now()
);
create index student_notes_student_idx on student_notes(student_id, created_at desc);
alter table student_notes enable row level security;
-- Whoever can see the student can read and add notes.
create policy student_notes_select on student_notes for select using (
  organization_id = app.current_organization_id()
  and exists (select 1 from students s where s.id = student_notes.student_id)
);
create policy student_notes_insert on student_notes for insert with check (
  author_id = auth.uid()
  and organization_id = app.current_organization_id()
  and exists (select 1 from students s where s.id = student_notes.student_id)
);

-- 6. Live updates ------------------------------------------------------------------

alter publication supabase_realtime add table refunds;
alter publication supabase_realtime add table commission_transactions;
alter publication supabase_realtime add table installments;
