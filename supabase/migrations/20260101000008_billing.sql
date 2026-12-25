create table bills (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id) on delete cascade,
  student_course_id uuid not null references student_courses(id) on delete cascade,
  invoice_number    text not null,
  invoice_date      date not null default current_date,
  due_date          date,
  payment_terms     text default 'due_on_receipt',
  status            bill_status not null default 'draft',
  subtotal          numeric(12,2) not null default 0,
  discount          numeric(12,2) not null default 0,
  total             numeric(12,2) not null default 0,
  notes             text,
  include_student_details boolean not null default true,
  created_by        uuid references profiles(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organization_id, invoice_number)
);

create index bills_student_course_id_idx on bills(student_course_id);

create table bill_items (
  id          uuid primary key default gen_random_uuid(),
  bill_id     uuid not null references bills(id) on delete cascade,
  position    integer not null,
  description text not null,
  detail      text,
  qty         numeric(10,2) not null default 1,
  unit_price  numeric(12,2) not null default 0,
  amount      numeric(12,2) generated always as (qty * unit_price) stored
);

create index bill_items_bill_id_idx on bill_items(bill_id);

create function app.recalc_bill_totals()
returns trigger
language plpgsql
as $$
declare
  v_bill_id uuid := coalesce(new.bill_id, old.bill_id);
  v_subtotal numeric;
begin
  select coalesce(sum(amount), 0) into v_subtotal from bill_items where bill_id = v_bill_id;
  update bills set subtotal = v_subtotal, total = greatest(v_subtotal - discount, 0), updated_at = now()
    where id = v_bill_id;
  return coalesce(new, old);
end;
$$;

create trigger bill_items_recalc_totals
  after insert or update or delete on bill_items
  for each row execute function app.recalc_bill_totals();

-- Keeps total in sync when discount is edited directly on the bill (items
-- unchanged). Runs BEFORE so it can just mutate NEW instead of re-updating.
create function app.recalc_bill_total_on_discount_change()
returns trigger
language plpgsql
as $$
begin
  new.total := greatest(new.subtotal - new.discount, 0);
  return new;
end;
$$;

create trigger bills_recalc_total_on_discount_change
  before update of discount, subtotal on bills
  for each row execute function app.recalc_bill_total_on_discount_change();
