-- payment_methods is intentionally the payment_method enum (see 0001) rather
-- than a reference table -- the method list is fixed product behaviour.

alter table student_courses add column amount_paid numeric(12,2) not null default 0;

-- ---------------------------------------------------------------------------
-- Payment plans + installments (fully configurable -- nothing here hard-codes
-- the 8000/6000/6000 example from the product brief).
-- ---------------------------------------------------------------------------

create table payment_plans (
  id                uuid primary key default gen_random_uuid(),
  student_course_id uuid not null unique references student_courses(id) on delete cascade,
  total_amount      numeric(12,2) not null,
  status            payment_plan_status not null default 'active',
  created_by        uuid references profiles(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table installments (
  id              uuid primary key default gen_random_uuid(),
  payment_plan_id uuid not null references payment_plans(id) on delete cascade,
  position        integer not null,
  label           text not null, -- e.g. "Installment 1"
  amount          numeric(12,2) not null,
  due_date        date not null,
  status          installment_status not null default 'upcoming',
  paid_at         timestamptz,
  created_at      timestamptz not null default now(),
  unique (payment_plan_id, position)
);

create index installments_payment_plan_id_idx on installments(payment_plan_id);
create index installments_status_due_date_idx on installments(status, due_date);

-- ---------------------------------------------------------------------------
-- Payments (business record) + payment_transactions (raw provider/ledger
-- detail -- one payment can have several transactions across retries).
-- ---------------------------------------------------------------------------

create table payments (
  id                uuid primary key default gen_random_uuid(),
  student_course_id uuid not null references student_courses(id) on delete cascade,
  installment_id    uuid references installments(id) on delete set null, -- null = ad-hoc payment not tied to a specific installment
  amount            numeric(12,2) not null check (amount > 0),
  method            payment_method not null,
  status            payment_transaction_status not null default 'paid',
  reference         text,
  recorded_by       uuid references profiles(id),
  occurred_at       timestamptz not null default now(),
  created_at        timestamptz not null default now()
);

create index payments_student_course_id_idx on payments(student_course_id);
create index payments_installment_id_idx on payments(installment_id);

create table payment_transactions (
  id                 uuid primary key default gen_random_uuid(),
  payment_id         uuid not null references payments(id) on delete cascade,
  provider           text, -- e.g. 'razorpay' -- null for cash/manual entries
  provider_reference text,
  amount             numeric(12,2) not null,
  status             payment_transaction_status not null,
  raw_response       jsonb,
  created_at         timestamptz not null default now()
);

create index payment_transactions_payment_id_idx on payment_transactions(payment_id);

create table refunds (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid not null references payments(id) on delete cascade,
  amount      numeric(12,2) not null check (amount > 0),
  reason      text,
  status      payment_transaction_status not null default 'pending',
  refunded_by uuid references profiles(id),
  refunded_at timestamptz,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- app.record_payment: the ONLY way payments get created. Always recalculates
-- amount_paid / installment status server-side -- the frontend only ever
-- sends "this much was paid, by this method, for this student_course".
-- ---------------------------------------------------------------------------

create function app.record_payment(
  p_student_course_id uuid,
  p_amount            numeric,
  p_method            payment_method,
  p_recorded_by       uuid,
  p_installment_id    uuid default null,
  p_reference         text default null
)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_remaining numeric;
  v_installment installments;
begin
  select course_fee - amount_paid into v_remaining from student_courses where id = p_student_course_id for update;
  if v_remaining is null then
    raise exception 'Unknown student_course %', p_student_course_id;
  end if;
  if p_amount > v_remaining then
    raise exception 'Payment of % exceeds remaining balance of %', p_amount, v_remaining;
  end if;

  insert into payments (student_course_id, installment_id, amount, method, recorded_by, reference)
  values (p_student_course_id, p_installment_id, p_amount, p_method, p_recorded_by, p_reference)
  returning * into v_payment;

  -- Auto-apply against the target installment, or the oldest unpaid one, so
  -- the frontend never has to decide which installment a payment settles.
  if p_installment_id is not null then
    select * into v_installment from installments where id = p_installment_id for update;
  else
    select * into v_installment from installments
      where payment_plan_id = (select id from payment_plans where student_course_id = p_student_course_id)
        and status in ('upcoming', 'due', 'overdue')
      order by position asc
      limit 1
      for update;
  end if;

  if v_installment.id is not null and p_amount >= v_installment.amount then
    update installments set status = 'paid', paid_at = now() where id = v_installment.id;
  end if;

  update student_courses
    set amount_paid = amount_paid + p_amount,
        status = case when amount_paid + p_amount >= course_fee then 'completed'::student_status else status end,
        updated_at = now()
    where id = p_student_course_id;

  return v_payment;
end;
$$;

comment on function app.record_payment is 'Server-side source of truth for recording a payment: validates against the remaining balance, applies it to an installment, and updates student_courses.amount_paid. Never call INSERT INTO payments directly from client code.';

-- Installments naturally age from upcoming -> due -> overdue as calendar time
-- passes. The sweep function itself is defined in
-- 20260101000016_scheduled_jobs.sql (it needs events.emit, which is defined
-- later in migration 0012) and scheduled there via pg_cron.
