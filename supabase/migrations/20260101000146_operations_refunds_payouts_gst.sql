-- ---------------------------------------------------------------------------
-- Client requests of 15 Dec: batch timing and batch transfer, discounts,
-- two-level refund approval, commission payouts with TDS and slips, several
-- payouts at once, GST invoices, a KYC upload link for students, tools
-- issuance details, associate master data, and recording a payment for a
-- known student with its date.
-- Every new table has row security on and no policies: it is reachable only
-- through the functions below.
-- ---------------------------------------------------------------------------

-- 0. Settings ----------------------------------------------------------------
alter table organization_billing_settings
  add column gst_percent numeric(5,2) not null default 18 check (gst_percent >= 0 and gst_percent <= 40),
  add column gst_inclusive boolean not null default true,
  add column state_code text,
  add column state_name text,
  add column sac_code text not null default '999293',
  add column tds_percent numeric(5,2) not null default 2 check (tds_percent >= 0 and tds_percent <= 30),
  add column max_discount_percent numeric(5,2) check (max_discount_percent >= 0 and max_discount_percent <= 100),
  add column refund_approval_tat_days int check (refund_approval_tat_days between 1 and 90);

alter table batches add column timing text;

-- 1. Discounts ---------------------------------------------------------------
alter table student_courses
  add column list_fee numeric(12,2),
  add column discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0),
  add column discount_reason text,
  add column discount_by uuid references profiles(id) on delete set null,
  add column discount_at timestamptz;

-- Fees agreed before today are taken as they stand, not as discounts.
update student_courses set list_fee = course_fee where list_fee is null;

create function app.trg_enrollment_discount()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_list numeric;
  v_max numeric;
begin
  if new.list_fee is null then
    select default_fee into v_list from courses where id = new.course_id;
    new.list_fee := greatest(coalesce(v_list, new.course_fee), new.course_fee);
  end if;
  new.discount_amount := greatest(new.list_fee - new.course_fee, 0);
  if new.discount_amount > 0 then
    new.discount_by := coalesce(new.discount_by, new.created_by, auth.uid());
    new.discount_at := coalesce(new.discount_at, now());
    select max_discount_percent into v_max from organization_billing_settings where organization_id = new.organization_id;
    if v_max is not null and app.current_role() in ('associate', 'franchise', 'sub_franchise')
       and new.discount_amount > round(new.list_fee * v_max / 100, 2) then
      raise exception 'DISCOUNT_LIMIT: you can give up to % percent off this course', v_max;
    end if;
  end if;
  return new;
end;
$$;

create trigger student_courses_discount
  before insert on student_courses
  for each row execute function app.trg_enrollment_discount();

create function public.apply_discount(p_student_course_id uuid, p_discount numeric, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sc student_courses;
  v_student students;
  v_list numeric;
  v_new_fee numeric;
  v_max numeric;
  v_delta numeric;
  v_take numeric;
  v_plan payment_plans;
  v_row installments;
begin
  if auth.uid() is null or not app.can_access_student_course(p_student_course_id) then
    raise exception 'UNAUTHORIZED: not authorized for this student';
  end if;
  select * into v_sc from student_courses where id = p_student_course_id for update;
  if v_sc.organization_id is distinct from app.current_organization_id() then
    raise exception 'UNAUTHORIZED: not authorized for this student';
  end if;
  if p_discount is null or p_discount < 0 or p_discount <> round(p_discount, 2) then
    raise exception 'INVALID_DISCOUNT: enter an amount of zero or more';
  end if;
  if p_discount > 0 and nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'INVALID_DISCOUNT: give a reason for the discount';
  end if;
  if v_sc.status = 'dropped' then
    raise exception 'INVALID_DISCOUNT: this course is closed';
  end if;
  v_list := coalesce(v_sc.list_fee, v_sc.course_fee);
  v_new_fee := v_list - p_discount;
  if v_new_fee < 0 or v_new_fee < v_sc.amount_paid then
    raise exception 'DISCOUNT_TOO_LARGE: % is already paid, so the fee cannot go below that', v_sc.amount_paid;
  end if;
  if not (app.is_admin_or_above() or app.has_permission('finance.payments.create')) then
    select max_discount_percent into v_max from organization_billing_settings where organization_id = v_sc.organization_id;
    if v_max is null then
      raise exception 'UNAUTHORIZED: only an admin or finance can change a discount';
    end if;
    if p_discount > round(v_list * v_max / 100, 2) or p_discount < v_sc.discount_amount then
      raise exception 'DISCOUNT_LIMIT: you can give up to % percent off, and cannot reduce a discount already given', v_max;
    end if;
  end if;

  -- An EMI plan covers the fee, so a fee change moves the last instalments.
  v_delta := v_new_fee - v_sc.course_fee;
  select * into v_plan from payment_plans where student_course_id = p_student_course_id;
  if v_plan.id is not null and v_delta <> 0 then
    for v_row in select * from installments where payment_plan_id = v_plan.id order by position desc loop
      exit when v_delta = 0;
      if v_delta > 0 then
        update installments set amount = amount + v_delta where id = v_row.id;
        v_delta := 0;
      else
        v_take := least(v_row.amount, -v_delta);
        if v_take >= v_row.amount then
          delete from installments where id = v_row.id;
        else
          update installments set amount = amount - v_take where id = v_row.id;
        end if;
        v_delta := v_delta + v_take;
      end if;
    end loop;
    if exists (select 1 from installments where payment_plan_id = v_plan.id) then
      update payment_plans set total_amount = (select sum(amount) from installments where payment_plan_id = v_plan.id), updated_at = now()
      where id = v_plan.id;
    else
      delete from payment_plans where id = v_plan.id;
    end if;
  end if;

  update student_courses set
    list_fee = v_list,
    course_fee = v_new_fee,
    discount_amount = p_discount,
    discount_reason = nullif(trim(coalesce(p_reason, '')), ''),
    discount_by = auth.uid(),
    discount_at = now(),
    status = case when status in ('active', 'completed') then
               case when amount_paid >= v_new_fee then 'completed'::student_status else 'active'::student_status end
             else status end,
    updated_at = now()
  where id = p_student_course_id;
  perform app.sync_installments(p_student_course_id);

  select * into v_student from students where id = v_sc.student_id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'discount_applied', 'student', v_student.id, v_student.name,
    'Discount set to ' || p_discount || ' (fee ' || v_sc.course_fee || ' to ' || v_new_fee || ')' || coalesce(': ' || nullif(trim(p_reason), ''), '') || '.');
  if v_student.associate_id is distinct from auth.uid() then
    perform app.create_notification(v_sc.organization_id, v_student.associate_id, 'discount.applied', 'Discount applied',
      v_student.name || ': fee is now Rs ' || v_new_fee || '.', 'student', v_student.id);
  end if;
  perform app.emit_payment_event('discount.applied', v_sc.organization_id, v_student.associate_id, jsonb_build_object('student_course_id', p_student_course_id));
  return jsonb_build_object('course_fee', v_new_fee, 'list_fee', v_list, 'discount_amount', p_discount);
end;
$$;

-- 2. Batch transfer -----------------------------------------------------------
create table batch_transfers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_course_id uuid not null references student_courses(id) on delete cascade,
  from_batch_id uuid references batches(id) on delete set null,
  to_batch_id uuid references batches(id) on delete set null,
  reason text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index batch_transfers_course_idx on batch_transfers (student_course_id);
alter table batch_transfers enable row level security;

create function public.transfer_batch(p_student_course_id uuid, p_batch_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sc student_courses;
  v_batch batches;
  v_student students;
  v_from text;
begin
  if auth.uid() is null or not (app.has_permission('students.update') and app.can_access_student_course(p_student_course_id)) then
    raise exception 'UNAUTHORIZED: not authorized to move this student';
  end if;
  select * into v_sc from student_courses where id = p_student_course_id for update;
  if v_sc.status = 'dropped' then
    raise exception 'INVALID_TRANSFER: this course is closed';
  end if;
  select * into v_batch from batches where id = p_batch_id;
  if v_batch.id is null or v_batch.course_id <> v_sc.course_id then
    raise exception 'INVALID_TRANSFER: choose a batch of the same course';
  end if;
  if v_batch.id = v_sc.batch_id then
    raise exception 'INVALID_TRANSFER: the student is already in this batch';
  end if;
  if v_batch.capacity is not null and (select count(*) from student_courses where batch_id = v_batch.id and status <> 'dropped') >= v_batch.capacity then
    raise exception 'BATCH_FULL: % already has % students', v_batch.name, v_batch.capacity;
  end if;
  select name into v_from from batches where id = v_sc.batch_id;
  insert into batch_transfers (organization_id, student_course_id, from_batch_id, to_batch_id, reason, created_by)
  values (v_sc.organization_id, v_sc.id, v_sc.batch_id, v_batch.id, nullif(trim(coalesce(p_reason, '')), ''), auth.uid());
  update student_courses set batch_id = v_batch.id, updated_at = now() where id = v_sc.id;
  select * into v_student from students where id = v_sc.student_id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'batch_transferred', 'student', v_student.id, v_student.name,
    'Moved from ' || coalesce(v_from, 'no batch') || ' to ' || v_batch.name || coalesce(': ' || nullif(trim(p_reason), ''), '') || '.');
  if v_student.associate_id is distinct from auth.uid() then
    perform app.create_notification(v_sc.organization_id, v_student.associate_id, 'batch.transferred', 'Batch changed',
      v_student.name || ' moved to ' || v_batch.name || '.', 'student', v_student.id);
  end if;
  perform app.emit_payment_event('batch.transferred', v_sc.organization_id, v_student.associate_id, jsonb_build_object('student_course_id', v_sc.id));
  return jsonb_build_object('batch_id', v_batch.id, 'batch_name', v_batch.name);
end;
$$;

-- 3. Refunds with two levels of approval --------------------------------------
create table refund_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_course_id uuid not null references student_courses(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null,
  status text not null default 'pending_l1' check (status in ('pending_l1', 'pending_l2', 'approved', 'rejected', 'cancelled', 'expired')),
  requested_by uuid references profiles(id) on delete set null,
  requested_at timestamptz not null default now(),
  l1_by uuid references profiles(id) on delete set null,
  l1_at timestamptz,
  l1_note text,
  l2_by uuid references profiles(id) on delete set null,
  l2_at timestamptz,
  l2_note text,
  closed_by uuid references profiles(id) on delete set null,
  closed_at timestamptz,
  close_note text,
  refund_ids uuid[]
);
create index refund_requests_org_idx on refund_requests (organization_id, status);
create unique index refund_requests_one_open on refund_requests (student_course_id) where status in ('pending_l1', 'pending_l2');
alter table refund_requests enable row level security;

/** What could still be refunded on a course for a request made at p_as_of. */
create function app.refundable_amount(p_student_course_id uuid, p_as_of timestamptz)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(p.amount - p.refunded_amount), 0)
  from payments p
  where p.student_course_id = p_student_course_id and p.status = 'paid'
    and (p_as_of at time zone 'Asia/Kolkata')::date <= app.refundable_until(p.occurred_at, p.organization_id)
$$;

-- Money is only marked refunded by an approved request (or by Razorpay, which
-- has already returned it). The window is judged at the time of the request,
-- so an approval that takes a few days cannot push a refund out of time.
drop function app.process_refund_for_payment(uuid, numeric, text, uuid);
create function app.process_refund_for_payment(p_payment_id uuid, p_amount numeric, p_reason text, p_actor uuid, p_as_of timestamptz default null)
returns refunds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_org_id uuid;
  v_already_refunded numeric;
  v_refund refunds;
  v_associate_id uuid;
begin
  select * into v_payment from payments where id = p_payment_id for update;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND: payment not found';
  end if;
  v_org_id := v_payment.organization_id;
  if v_org_id is distinct from app.current_organization_id() then
    raise exception 'PAYMENT_NOT_FOUND: payment not found in your organization';
  end if;
  if (coalesce(p_as_of, now()) at time zone 'Asia/Kolkata')::date > app.refundable_until(v_payment.occurred_at, v_org_id) then
    raise exception 'REFUND_WINDOW_CLOSED: this payment could be refunded until %', to_char(app.refundable_until(v_payment.occurred_at, v_org_id), 'DD Mon YYYY');
  end if;
  select coalesce(sum(amount), 0) into v_already_refunded from refunds where payment_id = p_payment_id and status <> 'failed';
  if p_amount > (v_payment.amount - v_already_refunded) then
    raise exception 'REFUND_EXCEEDS_PAYMENT: refund of % exceeds the refundable balance of %', p_amount, (v_payment.amount - v_already_refunded);
  end if;
  insert into refunds (payment_id, amount, reason, status, refunded_by, refunded_at)
  values (p_payment_id, p_amount, p_reason, 'paid', p_actor, now())
  returning * into v_refund;
  if v_payment.student_course_id is not null then
    update student_courses set amount_paid = amount_paid - p_amount, updated_at = now() where id = v_payment.student_course_id;
    select associate_id into v_associate_id from students where id = (select student_id from student_courses where id = v_payment.student_course_id);
  end if;
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_org_id, p_actor, 'refund_processed', 'refunds', v_refund.id,
    jsonb_build_object('payment_id', p_payment_id, 'payment_amount', v_payment.amount),
    jsonb_build_object('refund_amount', p_amount, 'reason', p_reason));
  perform app.emit_payment_event('refund.processed', v_org_id, v_associate_id, jsonb_build_object('payment_id', p_payment_id, 'refund_id', v_refund.id, 'amount', p_amount, 'student_course_id', v_payment.student_course_id));
  return v_refund;
end;
$$;

-- The one-step refund functions are closed to the app.
revoke all on function public.process_refund(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.process_student_refund(uuid, numeric, text) from public, anon, authenticated;

create function app.notify_roles(p_org uuid, p_roles app_role[], p_except uuid, p_type text, p_title text, p_body text, p_entity_type text, p_entity_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid;
begin
  for v_user in
    select user_id from organization_members
    where organization_id = p_org and is_active and role = any (p_roles) and user_id is distinct from p_except
  loop
    perform app.create_notification(p_org, v_user, p_type, p_title, p_body, p_entity_type, p_entity_id, 'high');
  end loop;
end;
$$;

create function public.request_refund(p_student_course_id uuid, p_amount numeric, p_reason text)
returns refund_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sc student_courses;
  v_name text;
  v_refundable numeric;
  v_days int;
  v_request refund_requests;
begin
  if auth.uid() is null or not app.can_access_student_course(p_student_course_id) then
    raise exception 'UNAUTHORIZED: not authorized to ask for a refund for this student';
  end if;
  select * into v_sc from student_courses where id = p_student_course_id for update;
  if v_sc.organization_id is distinct from app.current_organization_id() then
    raise exception 'UNAUTHORIZED: not authorized to ask for a refund for this student';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT: enter an amount above zero';
  end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'INVALID_REASON: give a reason for the refund';
  end if;
  v_refundable := app.refundable_amount(p_student_course_id, now());
  select coalesce((select refund_window_days from organization_billing_settings where organization_id = v_sc.organization_id), 7) into v_days;
  if p_amount > v_refundable then
    raise exception 'REFUND_EXCEEDS_REFUNDABLE: only % can be refunded. A payment can be refunded for % days.', v_refundable, v_days;
  end if;
  if exists (select 1 from refund_requests where student_course_id = p_student_course_id and status in ('pending_l1', 'pending_l2')) then
    raise exception 'REFUND_ALREADY_PENDING: a refund request for this course is already waiting for approval';
  end if;
  insert into refund_requests (organization_id, student_course_id, amount, reason, requested_by)
  values (v_sc.organization_id, p_student_course_id, p_amount, trim(p_reason), auth.uid())
  returning * into v_request;
  select name into v_name from students where id = v_sc.student_id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'refund_requested', 'student', v_sc.student_id, v_name,
    'Refund of ' || p_amount || ' requested: ' || trim(p_reason) || '.');
  perform app.notify_roles(v_sc.organization_id, array['finance', 'admin', 'super_admin']::app_role[], auth.uid(),
    'refund.requested', 'Refund waiting for approval', 'Rs ' || p_amount || ' for ' || v_name || '.', 'student', v_sc.student_id);
  perform app.emit_payment_event('refund.requested', v_sc.organization_id, v_sc.associate_id, jsonb_build_object('student_course_id', p_student_course_id));
  return v_request;
end;
$$;

create function app.refund_request_expired(p_request refund_requests)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_request.status in ('pending_l1', 'pending_l2') and coalesce(
    now() > p_request.requested_at + make_interval(days => (select refund_approval_tat_days from organization_billing_settings where organization_id = p_request.organization_id)),
    false)
$$;

create function app.expire_refund_requests()
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update refund_requests r set status = 'expired', closed_at = now(), close_note = 'Not approved within the time limit'
  where app.refund_request_expired(r)
$$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('sweep-refund-requests', '7 * * * *', 'select app.expire_refund_requests()');
  end if;
end;
$$;

/** Approve or reject. Level 1: finance or admin. Level 2: an admin who is not
 * the person who did level 1. The money moves only after level 2. */
create function public.decide_refund(p_request_id uuid, p_approve boolean, p_note text default null)
returns refund_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request refund_requests;
  v_sc student_courses;
  v_name text;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_remaining numeric;
  v_chunk numeric;
  v_payment record;
  v_refund refunds;
  v_ids uuid[] := '{}';
begin
  select * into v_request from refund_requests where id = p_request_id for update;
  if auth.uid() is null or v_request.id is null or v_request.organization_id is distinct from app.current_organization_id() then
    raise exception 'REFUND_NOT_FOUND: refund request not found';
  end if;
  if not (app.has_permission('finance.refunds.create') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: only finance or an admin can decide a refund';
  end if;
  if v_request.status not in ('pending_l1', 'pending_l2') then
    raise exception 'REFUND_CLOSED: this request is already %', v_request.status;
  end if;
  if app.refund_request_expired(v_request) then
    raise exception 'REFUND_EXPIRED: this request was not approved in time';
  end if;
  if v_request.status = 'pending_l2' and not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: the second approval is for an admin';
  end if;
  select * into v_sc from student_courses where id = v_request.student_course_id for update;
  select name into v_name from students where id = v_sc.student_id;

  if not p_approve then
    if v_note is null then
      raise exception 'INVALID_REASON: say why it is rejected';
    end if;
    update refund_requests set status = 'rejected', closed_by = auth.uid(), closed_at = now(), close_note = v_note
    where id = p_request_id returning * into v_request;
    perform app.create_notification(v_sc.organization_id, v_request.requested_by, 'refund.rejected', 'Refund rejected',
      v_name || ': ' || v_note, 'student', v_sc.student_id, 'high');
  elsif v_request.status = 'pending_l1' then
    update refund_requests set status = 'pending_l2', l1_by = auth.uid(), l1_at = now(), l1_note = v_note
    where id = p_request_id returning * into v_request;
    perform app.notify_roles(v_sc.organization_id, array['admin', 'super_admin']::app_role[], auth.uid(),
      'refund.requested', 'Refund needs second approval', 'Rs ' || v_request.amount || ' for ' || v_name || '.', 'student', v_sc.student_id);
  else
    if v_request.l1_by = auth.uid() then
      raise exception 'SECOND_APPROVER: the second approval must be by a different person from the first';
    end if;
    v_remaining := v_request.amount;
    for v_payment in
      select p.id, p.amount - p.refunded_amount as left_on_it
      from payments p
      where p.student_course_id = v_request.student_course_id and p.status = 'paid'
        and (v_request.requested_at at time zone 'Asia/Kolkata')::date <= app.refundable_until(p.occurred_at, p.organization_id)
      order by p.occurred_at, p.created_at
    loop
      exit when v_remaining <= 0;
      v_chunk := least(v_remaining, v_payment.left_on_it);
      if v_chunk > 0 then
        v_refund := app.process_refund_for_payment(v_payment.id, v_chunk, v_request.reason, auth.uid(), v_request.requested_at);
        v_ids := array_append(v_ids, v_refund.id);
        v_remaining := v_remaining - v_chunk;
      end if;
    end loop;
    if v_remaining > 0 then
      raise exception 'REFUND_EXCEEDS_REFUNDABLE: % of this request is no longer refundable. Reject it and raise a new one.', v_remaining;
    end if;
    update refund_requests set status = 'approved', l2_by = auth.uid(), l2_at = now(), l2_note = v_note, closed_at = now(), refund_ids = v_ids
    where id = p_request_id returning * into v_request;
    perform app.create_notification(v_sc.organization_id, v_request.requested_by, 'refund.approved', 'Refund approved',
      'Rs ' || v_request.amount || ' for ' || v_name || '.', 'student', v_sc.student_id, 'high');
    if v_sc.associate_id is distinct from v_request.requested_by then
      perform app.create_notification(v_sc.organization_id, v_sc.associate_id, 'refund.approved', 'Refund approved',
        'Rs ' || v_request.amount || ' for ' || v_name || '.', 'student', v_sc.student_id, 'high');
    end if;
  end if;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'refund_decided', 'student', v_sc.student_id, v_name,
    'Refund of ' || v_request.amount || ': ' || case when not p_approve then 'rejected' when v_request.status = 'approved' then 'approved (level 2)' else 'approved (level 1)' end
    || coalesce(' - ' || v_note, '') || '.');
  perform app.emit_payment_event('refund.requested', v_sc.organization_id, v_sc.associate_id, jsonb_build_object('student_course_id', v_sc.id));
  return v_request;
end;
$$;

create function public.cancel_refund_request(p_request_id uuid)
returns refund_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request refund_requests;
begin
  select * into v_request from refund_requests where id = p_request_id for update;
  if auth.uid() is null or v_request.id is null or v_request.organization_id is distinct from app.current_organization_id()
     or not (v_request.requested_by = auth.uid() or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: only the person who asked, or an admin, can withdraw a request';
  end if;
  if v_request.status not in ('pending_l1', 'pending_l2') then
    raise exception 'REFUND_CLOSED: this request is already %', v_request.status;
  end if;
  update refund_requests set status = 'cancelled', closed_by = auth.uid(), closed_at = now()
  where id = p_request_id returning * into v_request;
  return v_request;
end;
$$;

-- 4. Payouts with TDS, slips and several at once ------------------------------
create table commission_payouts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  associate_id uuid not null references profiles(id) on delete cascade,
  slip_number text not null,
  gross_amount numeric(12,2) not null,
  tds_rate numeric(5,2) not null default 0,
  tds_amount numeric(12,2) not null default 0,
  net_amount numeric(12,2) not null,
  method text not null default 'bank_transfer' check (method in ('bank_transfer', 'upi', 'cash', 'cheque')),
  reference text,
  paid_at timestamptz not null default now(),
  batch_id uuid,
  created_by uuid references profiles(id) on delete set null,
  unique (organization_id, slip_number)
);
create index commission_payouts_associate_idx on commission_payouts (associate_id, paid_at);
alter table commission_payouts enable row level security;
alter table commission_transactions add column payout_id uuid references commission_payouts(id) on delete set null;
create index commission_transactions_payout_idx on commission_transactions (payout_id);

create function app.next_slip_number(p_org uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_next int;
begin
  perform pg_advisory_xact_lock(hashtextextended('slip:' || p_org::text, 0));
  select coalesce(max(substring(slip_number from '[0-9]+$')::int), 0) + 1 into v_next from commission_payouts where organization_id = p_org;
  return 'CS-' || lpad(v_next::text, 5, '0');
end;
$$;

-- Payouts made before slips existed. No TDS was deducted on them.
do $$
declare
  r record;
  v_id uuid;
begin
  for r in
    select cm.organization_id, cm.associate_id, t.created_at, t.created_by,
           sum(t.amount) as gross, max(t.notes) filter (where t.amount > 0) as reference, array_agg(t.id) as ids
    from commission_transactions t join commissions cm on cm.id = t.commission_id
    where t.type = 'payout' and t.payout_id is null
    group by cm.organization_id, cm.associate_id, t.created_at, t.created_by
    order by t.created_at
  loop
    insert into commission_payouts (organization_id, associate_id, slip_number, gross_amount, net_amount, reference, paid_at, created_by)
    values (r.organization_id, r.associate_id, app.next_slip_number(r.organization_id), r.gross, r.gross, r.reference, r.created_at, r.created_by)
    returning id into v_id;
    update commission_transactions set payout_id = v_id where id = any (r.ids);
  end loop;
end;
$$;

create function app.pay_commission(p_associate_id uuid, p_amount numeric, p_reference text, p_method text, p_batch uuid)
returns commission_payouts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_actor uuid := auth.uid();
  v_remaining numeric := p_amount;
  v_row record;
  v_apply numeric;
  v_total_pending numeric;
  v_rate numeric;
  v_tds numeric;
  v_payout commission_payouts;
  v_name text;
begin
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT: transfer amount must be positive, with at most 2 decimals';
  end if;
  select pr.full_name into v_name from organization_members om join profiles pr on pr.id = om.user_id
  where om.user_id = p_associate_id and om.organization_id = v_org_id and om.role = 'associate';
  if v_name is null then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found in your organization';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('commission:' || p_associate_id::text, 0));
  select coalesce(sum(c.amount - coalesce((select sum(t.amount) from commission_transactions t
                                            where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0)), 0)
    into v_total_pending
  from commissions c where c.associate_id = p_associate_id and c.organization_id = v_org_id;
  if p_amount > v_total_pending then
    raise exception 'OVER_TRANSFER: % is more than the % pending for %', p_amount, v_total_pending, v_name;
  end if;
  select coalesce((select tds_percent from organization_billing_settings where organization_id = v_org_id), 2) into v_rate;
  v_tds := round(p_amount * v_rate / 100, 2);
  insert into commission_payouts (organization_id, associate_id, slip_number, gross_amount, tds_rate, tds_amount, net_amount, method, reference, batch_id, created_by)
  values (v_org_id, p_associate_id, app.next_slip_number(v_org_id), p_amount, v_rate, v_tds, p_amount - v_tds,
          coalesce(p_method, 'bank_transfer'), nullif(trim(coalesce(p_reference, '')), ''), p_batch, v_actor)
  returning * into v_payout;

  -- Money already paid on since-refunded payments is recovered first.
  for v_row in
    select c.id,
      c.amount - coalesce((select sum(t.amount) from commission_transactions t
                           where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0) as balance
    from commissions c
    where c.associate_id = p_associate_id and c.organization_id = v_org_id
    order by (c.amount - coalesce((select sum(t.amount) from commission_transactions t
                                   where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0) >= 0), c.created_at
    for update
  loop
    if v_row.balance < 0 then
      v_apply := v_row.balance;
    elsif v_row.balance > 0 and v_remaining > 0 then
      v_apply := least(v_remaining, v_row.balance);
    else
      continue;
    end if;
    insert into commission_transactions (commission_id, type, amount, notes, created_by, payout_id)
    values (v_row.id, 'payout', v_apply,
      case when v_apply < 0 then 'Recovered from a transfer: refunded after it was paid' else v_payout.reference end, v_actor, v_payout.id);
    perform app.refresh_commission_status(v_row.id);
    v_remaining := v_remaining - v_apply;
  end loop;
  if v_remaining <> 0 then
    raise exception 'ALLOCATION_FAILED: could not allocate % of this transfer', v_remaining;
  end if;
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, v_actor, 'commission_transferred', 'commission_payouts', v_payout.id,
    jsonb_build_object('associate_id', p_associate_id, 'gross', p_amount, 'tds', v_tds, 'net', v_payout.net_amount, 'slip', v_payout.slip_number));
  perform app.create_notification(v_org_id, p_associate_id, 'commission.transferred', 'Commission paid',
    'Rs ' || v_payout.net_amount || ' paid (Rs ' || p_amount || ' less TDS Rs ' || v_tds || '). Slip ' || v_payout.slip_number || '.', 'commission', v_payout.id);
  perform app.emit_payment_event('commission.transferred', v_org_id, p_associate_id, jsonb_build_object('associate_id', p_associate_id, 'amount', p_amount));
  return v_payout;
end;
$$;

drop function public.transfer_commission(uuid, numeric, text);
create function public.transfer_commission(p_associate_id uuid, p_amount numeric, p_reference text default null, p_method text default 'bank_transfer')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payout commission_payouts;
begin
  if auth.uid() is null or app.current_organization_id() is null or not (app.has_permission('finance.commission.transfer') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to transfer commission';
  end if;
  v_payout := app.pay_commission(p_associate_id, p_amount, p_reference, p_method, null);
  return jsonb_build_object('associate_id', p_associate_id, 'amount_transferred', p_amount, 'payout_id', v_payout.id,
    'slip_number', v_payout.slip_number, 'tds_amount', v_payout.tds_amount, 'net_amount', v_payout.net_amount);
end;
$$;

/** Several payouts in one go. All of them are recorded, or none. */
create function public.transfer_commission_bulk(p_items jsonb, p_method text default 'bank_transfer')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
  v_batch uuid := gen_random_uuid();
  v_payout commission_payouts;
  v_out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or app.current_organization_id() is null or not (app.has_permission('finance.commission.transfer') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to transfer commission';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID_AMOUNT: add at least one payout';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'INVALID_AMOUNT: at most 200 payouts at once';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_payout := app.pay_commission((v_item ->> 'associate_id')::uuid, (v_item ->> 'amount')::numeric, v_item ->> 'reference', p_method, v_batch);
    v_out := v_out || to_jsonb(v_payout);
  end loop;
  return jsonb_build_object('batch_id', v_batch, 'payouts', v_out);
end;
$$;

-- 5. GST invoices -------------------------------------------------------------
create table gst_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_course_id uuid not null references student_courses(id) on delete cascade,
  student_id uuid not null references students(id) on delete cascade,
  invoice_number text not null,
  fy text not null,
  seq int not null,
  invoice_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  customer_name text not null,
  customer_phone text,
  customer_address text,
  customer_gstin text,
  place_state_code text not null,
  place_state_name text,
  description text not null,
  sac_code text not null,
  gst_percent numeric(5,2) not null,
  inclusive boolean not null,
  amount_entered numeric(12,2) not null,
  taxable numeric(12,2) not null,
  cgst numeric(12,2) not null default 0,
  sgst numeric(12,2) not null default 0,
  igst numeric(12,2) not null default 0,
  total numeric(12,2) not null,
  supplier_name text not null,
  supplier_gstin text not null,
  supplier_address text not null,
  supplier_state_code text not null,
  supplier_state_name text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references profiles(id) on delete set null,
  cancel_reason text,
  unique (organization_id, invoice_number)
);
create index gst_invoices_course_idx on gst_invoices (student_course_id);
alter table gst_invoices enable row level security;

create function public.issue_gst_invoice(
  p_student_course_id uuid, p_amount numeric, p_customer_name text,
  p_customer_address text default null, p_customer_gstin text default null,
  p_place_state_code text default null, p_place_state_name text default null, p_description text default null
)
returns gst_invoices
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sc student_courses;
  v_student students;
  v_set organization_billing_settings;
  v_staff boolean;
  v_invoiced numeric;
  v_limit numeric;
  v_taxable numeric;
  v_tax numeric;
  v_total numeric;
  v_place text;
  v_cgstin text := nullif(upper(trim(coalesce(p_customer_gstin, ''))), '');
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_fy text;
  v_seq int;
  v_course text;
  v_row gst_invoices;
begin
  if auth.uid() is null or not app.can_access_student_course(p_student_course_id) then
    raise exception 'UNAUTHORIZED: not authorized to invoice this student';
  end if;
  select * into v_sc from student_courses where id = p_student_course_id for update;
  select * into v_student from students where id = v_sc.student_id;
  select * into v_set from organization_billing_settings where organization_id = v_sc.organization_id;
  if nullif(trim(coalesce(v_set.legal_name, '')), '') is null or nullif(trim(coalesce(v_set.gstin, '')), '') is null
     or nullif(trim(coalesce(v_set.address, '')), '') is null or nullif(trim(coalesce(v_set.state_code, '')), '') is null then
    raise exception 'GST_NOT_SET_UP: an admin must first add the business name, GSTIN, address and state under Settings';
  end if;
  if nullif(trim(coalesce(p_customer_name, '')), '') is null then
    raise exception 'INVALID_INVOICE: enter the customer name';
  end if;
  if v_cgstin is not null and v_cgstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$' then
    raise exception 'INVALID_INVOICE: the customer GSTIN looks wrong';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_INVOICE: enter an amount above zero';
  end if;
  v_staff := app.is_admin_or_above() or app.has_permission('finance.payments.create');
  select coalesce(sum(amount_entered), 0) into v_invoiced from gst_invoices where student_course_id = p_student_course_id and cancelled_at is null;
  -- Admin and finance may invoice up to the fee; others only money received.
  v_limit := case when v_staff then v_sc.course_fee else v_sc.amount_paid end - v_invoiced;
  if p_amount > v_limit then
    raise exception 'INVOICE_LIMIT: only % can still be invoiced (% already invoiced)', greatest(v_limit, 0), v_invoiced;
  end if;
  v_place := coalesce(nullif(trim(coalesce(p_place_state_code, '')), ''), v_set.state_code);
  if v_set.gst_inclusive then
    v_total := p_amount;
    v_taxable := round(p_amount * 100 / (100 + v_set.gst_percent), 2);
    v_tax := v_total - v_taxable;
  else
    v_taxable := p_amount;
    v_tax := round(p_amount * v_set.gst_percent / 100, 2);
    v_total := v_taxable + v_tax;
  end if;
  v_fy := case when extract(month from v_today) >= 4
               then extract(year from v_today)::int || '-' || lpad(((extract(year from v_today)::int + 1) % 100)::text, 2, '0')
               else (extract(year from v_today)::int - 1) || '-' || lpad((extract(year from v_today)::int % 100)::text, 2, '0') end;
  perform pg_advisory_xact_lock(hashtextextended('gst:' || v_sc.organization_id::text, 0));
  select coalesce(max(seq), 0) + 1 into v_seq from gst_invoices where organization_id = v_sc.organization_id and fy = v_fy;
  select name into v_course from courses where id = v_sc.course_id;
  insert into gst_invoices (organization_id, student_course_id, student_id, invoice_number, fy, seq, customer_name, customer_phone,
    customer_address, customer_gstin, place_state_code, place_state_name, description, sac_code, gst_percent, inclusive,
    amount_entered, taxable, cgst, sgst, igst, total, supplier_name, supplier_gstin, supplier_address, supplier_state_code, supplier_state_name, created_by)
  values (v_sc.organization_id, v_sc.id, v_student.id, 'GST/' || v_fy || '/' || lpad(v_seq::text, 4, '0'), v_fy, v_seq, trim(p_customer_name), v_student.phone,
    nullif(trim(coalesce(p_customer_address, '')), ''), v_cgstin, v_place,
    coalesce(nullif(trim(coalesce(p_place_state_name, '')), ''), case when v_place = v_set.state_code then v_set.state_name end),
    coalesce(nullif(trim(coalesce(p_description, '')), ''), v_course || ' - course fee'), v_set.sac_code, v_set.gst_percent, v_set.gst_inclusive,
    p_amount, v_taxable,
    case when v_place = v_set.state_code then round(v_tax / 2, 2) else 0 end,
    case when v_place = v_set.state_code then v_tax - round(v_tax / 2, 2) else 0 end,
    case when v_place = v_set.state_code then 0 else v_tax end,
    v_total, v_set.legal_name, upper(trim(v_set.gstin)), v_set.address, v_set.state_code, v_set.state_name, auth.uid())
  returning * into v_row;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'gst_invoice_issued', 'student', v_student.id, v_student.name,
    'GST invoice ' || v_row.invoice_number || ' for ' || v_row.total || '.');
  return v_row;
end;
$$;

create function public.cancel_gst_invoice(p_id uuid, p_reason text)
returns gst_invoices
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row gst_invoices;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can cancel an invoice';
  end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'INVALID_INVOICE: say why it is cancelled';
  end if;
  update gst_invoices set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = trim(p_reason)
  where id = p_id and organization_id = app.current_organization_id() and cancelled_at is null
  returning * into v_row;
  if v_row.id is null then
    raise exception 'INVOICE_NOT_FOUND: invoice not found or already cancelled';
  end if;
  return v_row;
end;
$$;

-- 6. KYC link for students ----------------------------------------------------
create table kyc_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_id uuid not null references students(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  submissions int not null default 0,
  last_submitted_at timestamptz
);
create index kyc_links_student_idx on kyc_links (student_id);
alter table kyc_links enable row level security;

create function public.create_kyc_link(p_student_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_student students;
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_expires timestamptz := now() + interval '7 days';
begin
  select * into v_student from students where id = p_student_id;
  if auth.uid() is null or v_student.id is null
     or not (v_student.associate_id = auth.uid() or app.can_access_org_unit(v_student.org_unit_id, v_student.organization_id)) then
    raise exception 'UNAUTHORIZED: not authorized to make a KYC link for this student';
  end if;
  -- Only the newest link works.
  update kyc_links set revoked_at = now() where student_id = p_student_id and revoked_at is null;
  insert into kyc_links (organization_id, student_id, token_hash, expires_at, created_by)
  values (v_student.organization_id, p_student_id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_expires, auth.uid());
  return jsonb_build_object('token', v_token, 'expires_at', v_expires);
end;
$$;

create function app.kyc_link(p_token text)
returns kyc_links
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select * from kyc_links
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    and revoked_at is null and expires_at > now() and submissions < 10
$$;

/** Used only by the public upload function. Gives away a first name and which
 * documents are still missing, nothing else. */
create function public.kyc_link_lookup(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_link kyc_links := app.kyc_link(p_token);
  v_name text;
begin
  if v_link.id is null then
    raise exception 'LINK_INVALID: this link has expired or is not valid. Ask for a new one.';
  end if;
  select split_part(name, ' ', 1) into v_name from students where id = v_link.student_id;
  return jsonb_build_object('student_id', v_link.student_id, 'first_name', v_name, 'expires_at', v_link.expires_at,
    'has_aadhaar', exists (select 1 from student_kyc_documents where student_id = v_link.student_id and document_type = 'aadhaar'),
    'has_pan', exists (select 1 from student_kyc_documents where student_id = v_link.student_id and document_type = 'pan'));
end;
$$;

create function public.kyc_link_submit(p_token text, p_document_type text, p_number text default null, p_file_path text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_link kyc_links := app.kyc_link(p_token);
  v_student students;
  v_number text := nullif(upper(regexp_replace(coalesce(p_number, ''), '\s', '', 'g')), '');
begin
  if v_link.id is null then
    raise exception 'LINK_INVALID: this link has expired or is not valid. Ask for a new one.';
  end if;
  if p_document_type not in ('aadhaar', 'pan') then
    raise exception 'INVALID_DOCUMENT: unknown document';
  end if;
  if v_number is null and p_file_path is null then
    raise exception 'INVALID_DOCUMENT: enter the number or choose a file';
  end if;
  if p_document_type = 'aadhaar' and v_number is not null and v_number !~ '^[0-9]{12}$' then
    raise exception 'INVALID_DOCUMENT: an Aadhaar number has 12 digits';
  end if;
  if p_document_type = 'pan' and v_number is not null and v_number !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then
    raise exception 'INVALID_DOCUMENT: that PAN looks wrong (example: ABCDE1234F)';
  end if;
  if p_file_path is not null and p_file_path not like v_link.student_id::text || '/%' then
    raise exception 'INVALID_DOCUMENT: bad file';
  end if;
  select * into v_student from students where id = v_link.student_id;
  insert into student_kyc_documents (organization_id, student_id, document_type, document_number, file_path)
  values (v_link.organization_id, v_link.student_id, p_document_type, v_number, p_file_path)
  on conflict (student_id, document_type) do update set
    document_number = coalesce(excluded.document_number, student_kyc_documents.document_number),
    file_path = coalesce(excluded.file_path, student_kyc_documents.file_path),
    verified_at = null, verified_by = null, updated_at = now();
  update kyc_links set submissions = submissions + 1, last_submitted_at = now() where id = v_link.id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_link.organization_id, null, 'kyc_submitted_by_student', 'student', v_student.id, v_student.name,
    upper(p_document_type) || ' sent by the student through the KYC link.');
  perform app.create_notification(v_link.organization_id, v_student.associate_id, 'kyc.submitted', 'KYC received',
    v_student.name || ' sent their ' || upper(p_document_type) || '.', 'student', v_student.id);
end;
$$;

revoke all on function public.kyc_link_lookup(text) from public, anon, authenticated;
revoke all on function public.kyc_link_submit(text, text, text, text) from public, anon, authenticated;
grant execute on function public.kyc_link_lookup(text) to service_role;
grant execute on function public.kyc_link_submit(text, text, text, text) to service_role;

-- 7. Tools issuance -----------------------------------------------------------
alter table student_tools_status
  add column issued_items text,
  add column issue_reference text;

drop function public.mark_tools_provided(uuid, text);
create function public.mark_tools_provided(p_student_course_id uuid, p_note text default null, p_items text default null, p_reference text default null)
returns student_tools_status
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_status student_tools_status;
  v_associate_id uuid;
begin
  if v_actor is null or not (app.has_permission('tools.provide') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to issue tools';
  end if;
  select * into v_status from student_tools_status where student_course_id = p_student_course_id for update;
  if v_status.student_course_id is null or v_status.organization_id is distinct from app.current_organization_id() then
    raise exception 'NOT_FOUND: tools status not found for this enrollment';
  end if;
  if v_status.status <> 'requested' then
    raise exception 'INVALID_STATE: tools must be REQUESTED before they can be issued (current status: %)', v_status.status;
  end if;
  update student_tools_status
    set status = 'provided', provided_at = now(), provided_by = v_actor, note = p_note,
        issued_items = nullif(trim(coalesce(p_items, '')), ''), issue_reference = nullif(trim(coalesce(p_reference, '')), ''), updated_at = now()
    where student_course_id = p_student_course_id
    returning * into v_status;
  select st.associate_id into v_associate_id from students st join student_courses sc on sc.student_id = st.id where sc.id = p_student_course_id;
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_status.organization_id, v_actor, 'tools_provided', 'student_tools_status', p_student_course_id,
    jsonb_build_object('previous_status', 'requested'), jsonb_build_object('note', p_note, 'items', v_status.issued_items));
  perform app.emit_payment_event('tools.provided', v_status.organization_id, v_associate_id, jsonb_build_object('student_course_id', p_student_course_id));
  if v_status.requested_by is not null then
    perform app.create_notification(
      v_status.organization_id, v_status.requested_by, 'tools.provided', 'Tools Issued',
      'The tools you requested have been issued.', 'student_course', p_student_course_id, 'normal'
    );
  end if;
  return v_status;
end;
$$;

-- 8. A payment for a known student, with its real date ------------------------
create function public.record_student_payment(
  p_student_course_id uuid, p_amount numeric, p_method payment_method,
  p_reference text default null, p_occurred_at timestamptz default null, p_notes text default null
)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_org uuid;
begin
  if auth.uid() is null or not (app.has_permission('finance.payments.create') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to record payments';
  end if;
  select organization_id into v_org from student_courses where id = p_student_course_id;
  if v_org is distinct from app.current_organization_id() then
    raise exception 'UNAUTHORIZED: student not found';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT: amount must be positive';
  end if;
  if p_occurred_at > now() + interval '1 day' then
    raise exception 'INVALID_DATE: the payment date is in the future';
  end if;
  v_payment := app.record_payment(p_student_course_id, p_amount, p_method, auth.uid(), null, nullif(trim(coalesce(p_reference, '')), ''));
  update payments set occurred_at = coalesce(p_occurred_at, occurred_at), notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = v_payment.id returning * into v_payment;
  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'manual_payment_recorded', 'payments', v_payment.id,
    jsonb_build_object('student_course_id', p_student_course_id, 'amount', p_amount, 'method', p_method));
  perform app.emit_payment_event('payment.recorded', v_org, v_payment.associate_id, jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', p_amount));
  return v_payment;
end;
$$;

-- 9. Business associate master data -------------------------------------------
alter table associate_profiles add column address text;

create function public.update_associate_master(
  p_user_id uuid, p_employee_code text default null, p_phone text default null, p_address text default null,
  p_joined_date date default null, p_date_of_birth date default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v_code text := nullif(upper(trim(coalesce(p_employee_code, ''))), '');
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can edit associate master data';
  end if;
  if not exists (select 1 from organization_members where user_id = p_user_id and organization_id = v_org and role = 'associate') then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found';
  end if;
  if v_code is not null and exists (
    select 1 from associate_profiles ap join organization_members om on om.user_id = ap.user_id
    where om.organization_id = v_org and upper(ap.employee_code) = v_code and ap.user_id <> p_user_id) then
    raise exception 'DUPLICATE_CODE: another associate already has the code %', v_code;
  end if;
  insert into associate_profiles (user_id, employee_code, address, joined_date, date_of_birth)
  values (p_user_id, v_code, nullif(trim(coalesce(p_address, '')), ''), coalesce(p_joined_date, current_date), p_date_of_birth)
  on conflict (user_id) do update set
    employee_code = excluded.employee_code, address = excluded.address,
    joined_date = coalesce(p_joined_date, associate_profiles.joined_date),
    date_of_birth = excluded.date_of_birth, updated_at = now();
  update profiles set phone = nullif(trim(coalesce(p_phone, '')), ''), updated_at = now() where id = p_user_id;
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'associate_master_updated', 'associate_profiles', p_user_id, jsonb_build_object('employee_code', v_code));
end;
$$;

/** Gives a code (BA0001, BA0002, ...) to every associate who has none. */
create function public.assign_associate_codes()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v_next int;
  v_done int := 0;
  r record;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can assign codes';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('codes:' || v_org::text, 0));
  select coalesce(max(substring(ap.employee_code from '^BA([0-9]+)$')::int), 0) into v_next
  from associate_profiles ap join organization_members om on om.user_id = ap.user_id where om.organization_id = v_org;
  for r in
    select om.user_id from organization_members om left join associate_profiles ap on ap.user_id = om.user_id
    where om.organization_id = v_org and om.role = 'associate' and nullif(trim(coalesce(ap.employee_code, '')), '') is null
    order by om.created_at
  loop
    v_next := v_next + 1;
    insert into associate_profiles (user_id, employee_code) values (r.user_id, 'BA' || lpad(v_next::text, 4, '0'))
    on conflict (user_id) do update set employee_code = excluded.employee_code, updated_at = now();
    v_done := v_done + 1;
  end loop;
  return v_done;
end;
$$;

-- Nothing here is for signed-out visitors.
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'apply_discount', 'transfer_batch', 'request_refund', 'decide_refund', 'cancel_refund_request', 'transfer_commission',
      'transfer_commission_bulk', 'issue_gst_invoice', 'cancel_gst_invoice', 'create_kyc_link', 'mark_tools_provided',
      'record_student_payment', 'update_associate_master', 'assign_associate_codes')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
