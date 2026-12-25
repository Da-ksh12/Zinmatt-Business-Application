-- Configurable commission rules. Resolution order (most specific wins) is:
--   1. rules scoped to this associate AND this course
--   2. rules scoped to this associate (any course)
--   3. rules scoped to this course (any associate)
--   4. organization-wide default (associate_id and course_id both null)
-- Ties within the same specificity are broken by `priority` (higher wins),
-- then by most recently created.

create table commission_rules (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name            text not null,
  basis           commission_basis not null default 'percentage',
  rate            numeric(12,4) not null, -- percentage points (e.g. 10.00 = 10%) or a fixed rupee amount, per `basis`
  trigger_event   commission_trigger not null default 'on_payment',
  course_id       uuid references courses(id) on delete cascade,
  associate_id    uuid references profiles(id) on delete cascade,
  min_amount      numeric(12,2),
  max_amount      numeric(12,2),
  priority        integer not null default 0,
  effective_from  date not null default current_date,
  effective_to    date,
  is_active       boolean not null default true,
  created_by      uuid references profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index commission_rules_org_idx on commission_rules(organization_id);
create index commission_rules_course_idx on commission_rules(course_id);
create index commission_rules_associate_idx on commission_rules(associate_id);

create table commissions (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id) on delete cascade,
  associate_id      uuid not null references profiles(id) on delete cascade,
  student_course_id uuid not null references student_courses(id) on delete cascade,
  payment_id        uuid references payments(id) on delete set null,
  rule_id           uuid references commission_rules(id) on delete set null,
  basis_amount      numeric(12,2) not null, -- the payment/course amount the rate was applied to
  amount            numeric(12,2) not null,
  status            commission_status not null default 'pending',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index commissions_associate_id_idx on commissions(associate_id);
create index commissions_student_course_id_idx on commissions(student_course_id);

create table commission_transactions (
  id            uuid primary key default gen_random_uuid(),
  commission_id uuid not null references commissions(id) on delete cascade,
  type          text not null check (type in ('accrual', 'payout', 'reversal')),
  amount        numeric(12,2) not null,
  notes         text,
  created_by    uuid references profiles(id),
  created_at    timestamptz not null default now()
);

create index commission_transactions_commission_id_idx on commission_transactions(commission_id);

create function app.resolve_commission_rule(p_organization_id uuid, p_associate_id uuid, p_course_id uuid, p_trigger commission_trigger)
returns commission_rules
language sql
stable
as $$
  select *
  from commission_rules
  where organization_id = p_organization_id
    and trigger_event = p_trigger
    and is_active
    and effective_from <= current_date
    and (effective_to is null or effective_to >= current_date)
    and (associate_id is null or associate_id = p_associate_id)
    and (course_id is null or course_id = p_course_id)
  order by
    (associate_id is not null)::int + (course_id is not null)::int desc, -- specificity
    priority desc,
    created_at desc
  limit 1;
$$;

create function app.calculate_commission(
  p_student_course_id uuid,
  p_payment_id         uuid,
  p_trigger            commission_trigger default 'on_payment'
)
returns commissions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_student_course student_courses;
  v_student students;
  v_rule commission_rules;
  v_basis_amount numeric;
  v_amount numeric;
  v_commission commissions;
begin
  select * into v_student_course from student_courses where id = p_student_course_id;
  select * into v_student from students where id = v_student_course.student_id;

  if v_student.associate_id is null then
    return null; -- no owning associate, nothing to pay commission on
  end if;

  v_rule := app.resolve_commission_rule(v_student.organization_id, v_student.associate_id, v_student_course.course_id, p_trigger);
  if v_rule.id is null then
    return null; -- no applicable rule configured -- explicitly no commission rather than guessing a rate
  end if;

  v_basis_amount := case when p_trigger = 'on_payment' then (select amount from payments where id = p_payment_id)
                         else v_student_course.course_fee end;

  if v_rule.min_amount is not null and v_basis_amount < v_rule.min_amount then
    return null;
  end if;
  if v_rule.max_amount is not null and v_basis_amount > v_rule.max_amount then
    v_basis_amount := v_rule.max_amount;
  end if;

  v_amount := case when v_rule.basis = 'percentage' then round(v_basis_amount * v_rule.rate / 100, 2)
                    else v_rule.rate end;

  insert into commissions (organization_id, associate_id, student_course_id, payment_id, rule_id, basis_amount, amount)
  values (v_student.organization_id, v_student.associate_id, p_student_course_id, p_payment_id, v_rule.id, v_basis_amount, v_amount)
  returning * into v_commission;

  insert into commission_transactions (commission_id, type, amount)
  values (v_commission.id, 'accrual', v_amount);

  return v_commission;
end;
$$;

comment on function app.calculate_commission is 'Resolves the most specific active commission_rule and records an accrual. Returns null (no row) if no rule applies -- callers must not assume a commission is always created.';
