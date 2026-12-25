-- ---------------------------------------------------------------------------
-- Client changes of 15 Dec (second round):
--  * Refunds: the business associate asks, an ADMIN approves, FINANCE transfers.
--    The refund is marked done (revenue and commission reduce) when finance
--    records the transfer. After the 24-hour window only an admin can raise a
--    refund, and it goes straight to finance.
--  * TDS: an admin can set a rate per associate (the organisation's rate is the
--    default); the PAN is kept on each payout; TDS can be listed by month.
--  * Discounts after enrollment are off until the client decides (a setting).
-- ---------------------------------------------------------------------------

-- 1. Settings and columns ----------------------------------------------------
alter table organization_billing_settings add column discount_enabled boolean not null default false;
alter table associate_profiles add column tds_percent numeric(5,2) check (tds_percent >= 0 and tds_percent <= 30);
alter table commission_payouts add column associate_pan text;
update commission_payouts p set associate_pan = k.pan from associate_bank_accounts k where k.user_id = p.associate_id and p.associate_pan is null;

-- 2. Refund requests: new steps ------------------------------------------------
alter table refund_requests drop constraint refund_requests_status_check;
drop index refund_requests_one_open;

alter table refund_requests
  add column late boolean not null default false,
  add column admin_by uuid references profiles(id) on delete set null,
  add column admin_at timestamptz,
  add column admin_note text,
  add column transfer_by uuid references profiles(id) on delete set null,
  add column transfer_at timestamptz,
  add column transfer_note text,
  add column transfer_reference text;

-- Anything in flight under the old two-approval flow goes back to the admin;
-- anything already approved had its money moved, so it counts as transferred.
update refund_requests set status = 'transferred', admin_by = l2_by, admin_at = l2_at, admin_note = l2_note,
                           transfer_by = l2_by, transfer_at = l2_at where status = 'approved';
update refund_requests set status = 'pending_admin' where status in ('pending_l1', 'pending_l2');

alter table refund_requests
  drop column l1_by, drop column l1_at, drop column l1_note,
  drop column l2_by, drop column l2_at, drop column l2_note;
alter table refund_requests add constraint refund_requests_status_check
  check (status in ('pending_admin', 'pending_transfer', 'transferred', 'rejected', 'cancelled', 'expired'));
create unique index refund_requests_one_open on refund_requests (student_course_id) where status in ('pending_admin', 'pending_transfer');

-- Only a request still waiting for the admin can run out of time.
create or replace function app.refund_request_expired(p_request refund_requests)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_request.status = 'pending_admin' and coalesce(
    now() > p_request.requested_at + make_interval(days => (select refund_approval_tat_days from organization_billing_settings where organization_id = p_request.organization_id)),
    false)
$$;

drop function app.process_refund_for_payment(uuid, numeric, text, uuid, timestamptz);
create or replace function app.process_refund_for_payment(p_payment_id uuid, p_amount numeric, p_reason text, p_actor uuid, p_as_of timestamptz default null, p_ignore_window boolean default false)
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
  if not p_ignore_window and not app.in_refund_window(v_payment.occurred_at, v_org_id, coalesce(p_as_of, now())) then
    raise exception 'REFUND_WINDOW_CLOSED: this payment could be refunded until %', to_char(app.refund_deadline(v_payment.occurred_at, v_org_id) at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM');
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

drop function public.request_refund(uuid, numeric, text);
create function public.request_refund(p_student_course_id uuid, p_amount numeric, p_reason text, p_late boolean default false)
returns refund_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sc student_courses;
  v_name text;
  v_refundable numeric;
  v_hours int;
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
  if p_late and not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can refund after the refund window has closed';
  end if;
  if p_late then
    select coalesce(sum(p.amount - p.refunded_amount), 0) into v_refundable
    from payments p where p.student_course_id = p_student_course_id and p.status = 'paid';
    if p_amount > v_refundable then
      raise exception 'REFUND_EXCEEDS_REFUNDABLE: only % was received and not yet refunded.', v_refundable;
    end if;
  else
    v_refundable := app.refundable_amount(p_student_course_id, now());
    select coalesce((select refund_window_hours from organization_billing_settings where organization_id = v_sc.organization_id), 24) into v_hours;
    if p_amount > v_refundable then
      raise exception 'REFUND_EXCEEDS_REFUNDABLE: only % can be refunded. A payment can be refunded for % hours after it is received.', v_refundable, v_hours;
    end if;
  end if;
  if exists (select 1 from refund_requests where student_course_id = p_student_course_id and status in ('pending_admin', 'pending_transfer')) then
    raise exception 'REFUND_ALREADY_PENDING: a refund request for this course is already open';
  end if;
  -- An admin raising a late refund is the admin approval; it goes to finance.
  insert into refund_requests (organization_id, student_course_id, amount, reason, requested_by, late, status, admin_by, admin_at)
  values (v_sc.organization_id, p_student_course_id, p_amount, trim(p_reason), auth.uid(), p_late,
          case when p_late then 'pending_transfer' else 'pending_admin' end,
          case when p_late then auth.uid() end, case when p_late then now() end)
  returning * into v_request;
  select name into v_name from students where id = v_sc.student_id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'refund_requested', 'student', v_sc.student_id, v_name,
    case when p_late then 'Refund after the window, ' else 'Refund ' end || 'of ' || p_amount || ' requested: ' || trim(p_reason) || '.');
  if p_late then
    perform app.notify_roles(v_sc.organization_id, array['finance']::app_role[], auth.uid(),
      'refund.requested', 'Refund to transfer', 'Rs ' || p_amount || ' for ' || v_name || ' (approved by an admin, after the window).', 'student', v_sc.student_id);
  else
    perform app.notify_roles(v_sc.organization_id, array['admin', 'super_admin']::app_role[], auth.uid(),
      'refund.requested', 'Refund waiting for approval', 'Rs ' || p_amount || ' for ' || v_name || '.', 'student', v_sc.student_id);
  end if;
  perform app.emit_payment_event('refund.requested', v_sc.organization_id, v_sc.associate_id, jsonb_build_object('student_course_id', p_student_course_id));
  return v_request;
end;
$$;

-- Admin approves or rejects a request. Finance may send an approved request
-- back (reject) if it cannot be transferred. The money moves in complete_refund_transfer.
create or replace function public.decide_refund(p_request_id uuid, p_approve boolean, p_note text default null)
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
begin
  select * into v_request from refund_requests where id = p_request_id for update;
  if auth.uid() is null or v_request.id is null or v_request.organization_id is distinct from app.current_organization_id() then
    raise exception 'REFUND_NOT_FOUND: refund request not found';
  end if;
  if v_request.status not in ('pending_admin', 'pending_transfer') then
    raise exception 'REFUND_CLOSED: this request is already %', v_request.status;
  end if;
  if v_request.status = 'pending_admin' then
    if not app.is_admin_or_above() then
      raise exception 'UNAUTHORIZED: only an admin can approve a refund';
    end if;
    if app.refund_request_expired(v_request) then
      raise exception 'REFUND_EXPIRED: this request was not approved in time';
    end if;
  else
    if p_approve then
      raise exception 'INVALID_STATE: this refund is already approved; finance records the transfer';
    end if;
    if not (app.has_permission('finance.refunds.create') or app.is_admin_or_above()) then
      raise exception 'UNAUTHORIZED: only finance or an admin can send a refund back';
    end if;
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
  else
    update refund_requests set status = 'pending_transfer', admin_by = auth.uid(), admin_at = now(), admin_note = v_note
    where id = p_request_id returning * into v_request;
    perform app.notify_roles(v_sc.organization_id, array['finance']::app_role[], auth.uid(),
      'refund.requested', 'Refund to transfer', 'Rs ' || v_request.amount || ' for ' || v_name || ' (approved by an admin).', 'student', v_sc.student_id);
    perform app.create_notification(v_sc.organization_id, v_request.requested_by, 'refund.approved', 'Refund approved',
      v_name || ': approved by an admin, finance will transfer it.', 'student', v_sc.student_id, 'high');
  end if;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'refund_decided', 'student', v_sc.student_id, v_name,
    'Refund of ' || v_request.amount || ': ' || case when p_approve then 'approved by admin' else 'rejected' end || coalesce(' - ' || v_note, '') || '.');
  perform app.emit_payment_event('refund.requested', v_sc.organization_id, v_sc.associate_id, jsonb_build_object('student_course_id', v_sc.id));
  return v_request;
end;
$$;

-- Finance has sent the money back to the student: records the transfer and marks the refund done.
create function public.complete_refund_transfer(p_request_id uuid, p_reference text, p_note text default null)
returns refund_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request refund_requests;
  v_sc student_courses;
  v_name text;
  v_ref text := nullif(trim(coalesce(p_reference, '')), '');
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
    raise exception 'UNAUTHORIZED: only finance can record a refund transfer';
  end if;
  if v_request.status <> 'pending_transfer' then
    raise exception 'REFUND_CLOSED: this request is %', replace(v_request.status, '_', ' ');
  end if;
  if v_ref is null then
    raise exception 'INVALID_REFERENCE: enter the transfer reference (UTR or note)';
  end if;
  select * into v_sc from student_courses where id = v_request.student_course_id for update;
  select name into v_name from students where id = v_sc.student_id;

  v_remaining := v_request.amount;
  for v_payment in
    select p.id, p.amount - p.refunded_amount as left_on_it
    from payments p
    where p.student_course_id = v_request.student_course_id and p.status = 'paid' and p.amount > p.refunded_amount
      and (v_request.late or app.in_refund_window(p.occurred_at, p.organization_id, v_request.requested_at))
    order by p.occurred_at, p.created_at
  loop
    exit when v_remaining <= 0;
    v_chunk := least(v_remaining, v_payment.left_on_it);
    if v_chunk > 0 then
      v_refund := app.process_refund_for_payment(v_payment.id, v_chunk, v_request.reason, auth.uid(), v_request.requested_at, v_request.late);
      v_ids := array_append(v_ids, v_refund.id);
      v_remaining := v_remaining - v_chunk;
    end if;
  end loop;
  if v_remaining > 0 then
    raise exception 'REFUND_EXCEEDS_REFUNDABLE: % of this request can no longer be refunded. Send it back and raise a new one.', v_remaining;
  end if;
  update refund_requests set status = 'transferred', transfer_by = auth.uid(), transfer_at = now(), transfer_reference = v_ref,
         transfer_note = nullif(trim(coalesce(p_note, '')), ''), closed_at = now(), refund_ids = v_ids
  where id = p_request_id returning * into v_request;
  perform app.create_notification(v_sc.organization_id, v_request.requested_by, 'refund.transferred', 'Refund transferred',
    'Rs ' || v_request.amount || ' for ' || v_name || ' was transferred (ref ' || v_ref || ').', 'student', v_sc.student_id, 'high');
  if v_sc.associate_id is distinct from v_request.requested_by then
    perform app.create_notification(v_sc.organization_id, v_sc.associate_id, 'refund.transferred', 'Refund transferred',
      'Rs ' || v_request.amount || ' for ' || v_name || ' was transferred.', 'student', v_sc.student_id, 'high');
  end if;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'refund_transferred', 'student', v_sc.student_id, v_name,
    'Refund of ' || v_request.amount || ' transferred (ref ' || v_ref || ').');
  perform app.emit_payment_event('refund.requested', v_sc.organization_id, v_sc.associate_id, jsonb_build_object('student_course_id', v_sc.id));
  return v_request;
end;
$$;

create or replace function public.cancel_refund_request(p_request_id uuid)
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
     or not ((v_request.requested_by = auth.uid() and v_request.status = 'pending_admin') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: only the person who asked (before approval), or an admin, can withdraw a request';
  end if;
  if v_request.status not in ('pending_admin', 'pending_transfer') then
    raise exception 'REFUND_CLOSED: this request is already %', v_request.status;
  end if;
  update refund_requests set status = 'cancelled', closed_by = auth.uid(), closed_at = now()
  where id = p_request_id returning * into v_request;
  return v_request;
end;
$$;

create or replace function public.list_refund_requests(p_status text default null, p_student_course_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with rows as (
    select r.id, r.student_course_id, r.amount, r.reason, r.late,
      case when app.refund_request_expired(r) then 'expired' else r.status end as status,
      r.requested_at, r.requested_by, p1.full_name as requested_by_name,
      r.admin_by, p2.full_name as admin_by_name, r.admin_at, r.admin_note,
      r.transfer_by, p3.full_name as transfer_by_name, r.transfer_at, r.transfer_note, r.transfer_reference,
      p4.full_name as closed_by_name, r.closed_at, r.close_note,
      s.id as student_id, s.name as student_name, s.phone as student_phone,
      c.name as course_name, b.name as batch_name, pa.full_name as associate_name, sc.amount_paid
    from refund_requests r
    join student_courses sc on sc.id = r.student_course_id
    join app.report_students() s on s.id = sc.student_id
    join courses c on c.id = sc.course_id
    left join batches b on b.id = sc.batch_id
    left join profiles pa on pa.id = s.associate_id
    left join profiles p1 on p1.id = r.requested_by
    left join profiles p2 on p2.id = r.admin_by
    left join profiles p3 on p3.id = r.transfer_by
    left join profiles p4 on p4.id = r.closed_by
    where r.organization_id = app.current_organization_id()
      and (p_student_course_id is null or r.student_course_id = p_student_course_id)
  )
  select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at desc), '[]'::jsonb)
  from rows x
  where p_status is null or x.status = p_status or (p_status = 'pending' and x.status in ('pending_admin', 'pending_transfer'))
$$;

CREATE OR REPLACE FUNCTION public.get_student_refund_profile(p_student_course_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'student_course_id', sc.id,
    'student_id', st.id,
    'student_name', st.name,
    'student_phone', st.phone,
    'student_email', st.email,
    'associate_id', st.associate_id,
    'associate_name', pr.full_name,
    'course_id', c.id,
    'course_name', c.name,
    'batch_name', b.name,
    'course_fee', sc.course_fee,
    'total_paid', coalesce((select sum(p.amount) from payments p where p.student_course_id = sc.id and p.status = 'paid'), 0),
    'total_refunded', coalesce((select sum(r.amount) from refunds r join payments p on p.id = r.payment_id where p.student_course_id = sc.id and r.status <> 'failed'), 0),
    'net_paid', sc.amount_paid,
    'refundable', coalesce((select sum(p.amount - p.refunded_amount) from payments p
                            where p.student_course_id = sc.id and p.status = 'paid' and app.in_refund_window(p.occurred_at, p.organization_id)), 0),
    'refundable_total', coalesce((select sum(p.amount - p.refunded_amount) from payments p where p.student_course_id = sc.id and p.status = 'paid'), 0),
    'refundable_until', (select max(app.refund_deadline(p.occurred_at, p.organization_id)) from payments p
                         where p.student_course_id = sc.id and p.status = 'paid' and p.amount > p.refunded_amount
                           and app.in_refund_window(p.occurred_at, p.organization_id)),
    'remaining', greatest(sc.course_fee - sc.amount_paid, 0),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'amount', p.amount,
        'method', p.method,
        'status', p.status,
        'provider', p.provider,
        'reference', p.reference,
        'occurred_at', p.occurred_at,
        'refunded_amount', coalesce((select sum(r.amount) from refunds r where r.payment_id = p.id and r.status <> 'failed'), 0)
      ) order by p.occurred_at desc)
      from payments p where p.student_course_id = sc.id
    ), '[]'::jsonb),
    'refunds', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'payment_id', r.payment_id,
        'amount', r.amount,
        'reason', r.reason,
        'status', r.status,
        'refunded_at', r.refunded_at,
        'refunded_by_name', rp.full_name
      ) order by r.refunded_at desc nulls last, r.created_at desc)
      from refunds r
      join payments p on p.id = r.payment_id
      left join profiles rp on rp.id = r.refunded_by
      where p.student_course_id = sc.id
    ), '[]'::jsonb)
  )
  from student_courses sc
  join students st on st.id = sc.student_id
  join courses c on c.id = sc.course_id
  left join batches b on b.id = sc.batch_id
  left join profiles pr on pr.id = st.associate_id
  where sc.id = p_student_course_id and app.can_access_student_course(sc.id);
$function$;

create or replace function public.business_report(
  p_report text, p_date_from date default null, p_date_to date default null,
  p_associate_id uuid default null, p_course_id uuid default null, p_batch_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v jsonb;
  v_today date := app.ist_date(now());
begin
  if auth.uid() is null or v_org is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  if p_report in ('students', 'enrollments', 'batches', 'timings', 'products', 'discounts') then
    with e as (
      select sc.id, sc.student_id, sc.course_id, sc.batch_id, sc.status::text as status, sc.enrolled_at,
        s.name, s.phone, s.email, s.associate_id, a.name as associate_name, a.franchise_name, a.sub_franchise_name,
        c.name as course_name, b.name as batch_name, b.timing, b.start_date,
        coalesce(sc.list_fee, sc.course_fee) as list_fee, sc.discount_amount, sc.discount_reason, sc.discount_at, pd.full_name as discount_by_name,
        sc.course_fee, sc.amount_paid,
        case when sc.status = 'dropped' then 0 else greatest(sc.course_fee - sc.amount_paid, 0) end as balance,
        coalesce((select sum(p.refunded_amount) from payments p where p.student_course_id = sc.id and p.status = 'paid'), 0) as refunded,
        coalesce((select sum(cm.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = cm.id and t.type = 'reversal'), 0))
                  from commissions cm where cm.student_course_id = sc.id), 0) as commission
      from student_courses sc
      join app.report_students() s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join batches b on b.id = sc.batch_id
      left join app.associate_directory() a on a.user_id = s.associate_id
      left join profiles pd on pd.id = sc.discount_by
      where (p_associate_id is null or s.associate_id = p_associate_id)
        and (p_course_id is null or sc.course_id = p_course_id)
        and (p_batch_id is null or sc.batch_id = p_batch_id)
        and (p_date_from is null or app.ist_date(sc.enrolled_at) >= p_date_from)
        and (p_date_to is null or app.ist_date(sc.enrolled_at) <= p_date_to)
    )
    select case p_report
      when 'students' then (select jsonb_agg(to_jsonb(x) order by x.name) from (
        select student_id, name, phone, email, associate_name, franchise_name, sub_franchise_name,
          string_agg(course_name, ', ' order by enrolled_at) as courses, app.ist_date(min(enrolled_at)) as enrolled_date,
          sum(course_fee) as course_fee, sum(discount_amount) as discount, sum(amount_paid) as paid, sum(refunded) as refunded,
          sum(balance) as balance, app.kyc_status_for_student(student_id) as kyc_status
        from e group by student_id, name, phone, email, associate_name, franchise_name, sub_franchise_name) x)
      when 'enrollments' then (select jsonb_agg(to_jsonb(x) order by x.course_name, x.batch_name, x.name) from (
        select student_id, name, phone, associate_name, course_name, coalesce(batch_name, 'No batch') as batch_name,
          coalesce(timing, 'Not set') as timing, app.ist_date(enrolled_at) as enrolled_date, course_fee, discount_amount as discount,
          amount_paid as paid, refunded, balance, status
        from e) x)
      when 'batches' then (select jsonb_agg(to_jsonb(x) order by x.course_name, x.batch_name) from (
        select batch_id, course_name, coalesce(batch_name, 'No batch') as batch_name, coalesce(timing, 'Not set') as timing, start_date,
          count(distinct student_id) filter (where status <> 'dropped') as students, sum(course_fee) filter (where status <> 'dropped') as course_fee,
          sum(discount_amount) as discount, sum(amount_paid) as paid, sum(refunded) as refunded, sum(balance) as balance
        from e group by batch_id, course_name, batch_name, timing, start_date) x)
      when 'timings' then (select jsonb_agg(to_jsonb(x) order by x.timing) from (
        select coalesce(timing, 'Not set') as timing, count(distinct batch_id) as batches,
          count(distinct student_id) filter (where status <> 'dropped') as students, sum(course_fee) filter (where status <> 'dropped') as course_fee,
          sum(amount_paid) as paid, sum(balance) as balance
        from e group by coalesce(timing, 'Not set')) x)
      when 'products' then (select jsonb_agg(to_jsonb(x) order by x.course_name) from (
        select course_name, count(distinct student_id) filter (where status <> 'dropped') as students, sum(list_fee) as list_fee,
          sum(discount_amount) as discount, sum(course_fee) as course_fee, sum(amount_paid) as paid, sum(refunded) as refunded,
          sum(balance) as balance, sum(commission) as commission
        from e group by course_name) x)
      else (select jsonb_agg(to_jsonb(x) order by x.discount_date desc) from (
        select student_id, name, phone, course_name, associate_name, list_fee, discount_amount as discount,
          round(discount_amount * 100 / nullif(list_fee, 0), 2) as percent, course_fee, discount_reason as reason,
          discount_by_name as given_by, app.ist_date(coalesce(discount_at, enrolled_at)) as discount_date
        from e where discount_amount > 0) x)
    end into v;

  elsif p_report = 'ledger' then
    select jsonb_agg(to_jsonb(x) order by x.at desc) into v from (
      select t.at, t.type, coalesce(s.name, t.payer_name) as name, coalesce(s.phone, t.payer_phone) as phone, c.name as course_name,
        b.name as batch_name, t.amount, t.method, t.reference, pr.full_name as recorded_by, pa.full_name as associate_name, t.student_course_id
      from (
        select p.occurred_at as at, 'Payment' as type, p.student_course_id, p.amount, p.method::text as method,
          coalesce(p.reference, p.provider_payment_id) as reference, p.recorded_by, p.associate_id, p.payer_name, p.payer_phone
        from payments p where p.organization_id = v_org and p.status = 'paid'
        union all
        select coalesce(r.refunded_at, r.created_at), 'Refund', p.student_course_id, r.amount, p.method::text,
          coalesce(p.reference, p.provider_payment_id), r.refunded_by, p.associate_id, p.payer_name, p.payer_phone
        from refunds r join payments p on p.id = r.payment_id where p.organization_id = v_org and r.status <> 'failed'
      ) t
      left join student_courses sc on sc.id = t.student_course_id
      left join students s on s.id = sc.student_id
      left join courses c on c.id = sc.course_id
      left join batches b on b.id = sc.batch_id
      left join profiles pr on pr.id = t.recorded_by
      left join profiles pa on pa.id = t.associate_id
      where (s.id in (select id from app.report_students())
             or (sc.id is null and (app.is_admin_or_above() or app.has_permission('finance.payments.view') or t.associate_id = auth.uid())))
        and (p_associate_id is null or t.associate_id = p_associate_id)
        and (p_course_id is null or sc.course_id = p_course_id)
        and (p_batch_id is null or sc.batch_id = p_batch_id)
        and (p_date_from is null or app.ist_date(t.at) >= p_date_from)
        and (p_date_to is null or app.ist_date(t.at) <= p_date_to)
    ) x;

  elsif p_report = 'refunds' then
    select jsonb_agg(to_jsonb(x) order by x.at desc) into v from (
      select q.requested_at as at, q.student_name as name, q.student_phone as phone, q.course_name, q.associate_name, q.amount,
        q.status, case when q.late then 'Yes' else '' end as after_window, q.requested_by_name as requested_by,
        q.admin_by_name as approved_by, q.admin_at as approved_at, q.transfer_by_name as transferred_by, q.transfer_at as transferred_at,
        q.transfer_reference as transfer_ref, q.reason, q.close_note
      from jsonb_to_recordset(public.list_refund_requests()) as q(
        requested_at timestamptz, student_name text, student_phone text, course_name text, associate_name text, amount numeric,
        status text, late boolean, requested_by_name text, admin_by_name text, admin_at timestamptz, transfer_by_name text,
        transfer_at timestamptz, transfer_reference text, reason text, close_note text)
      union all
      -- Refunds that did not come through a request (Razorpay, or before approvals).
      select coalesce(r.refunded_at, r.created_at), s.name, s.phone, c.name, pa.full_name, r.amount,
        case when r.provider_refund_id is not null then 'refunded by Razorpay' else 'refunded' end,
        '', pr.full_name, null, null, null, null, null, r.reason, null
      from refunds r
      join payments p on p.id = r.payment_id
      join student_courses sc on sc.id = p.student_course_id
      join app.report_students() s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join profiles pa on pa.id = s.associate_id
      left join profiles pr on pr.id = r.refunded_by
      where r.status <> 'failed'
        and not exists (select 1 from refund_requests q where r.id = any (q.refund_ids))
    ) x
    where (p_date_from is null or app.ist_date(x.at) >= p_date_from) and (p_date_to is null or app.ist_date(x.at) <= p_date_to);

  elsif p_report = 'transfers' then
    select jsonb_agg(to_jsonb(x) order by x.at desc) into v from (
      select t.created_at as at, s.name, s.phone, c.name as course_name, f.name as from_batch, f.timing as from_timing,
        n.name as to_batch, n.timing as to_timing, t.reason, pr.full_name as moved_by
      from batch_transfers t
      join student_courses sc on sc.id = t.student_course_id
      join app.report_students() s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join batches f on f.id = t.from_batch_id
      left join batches n on n.id = t.to_batch_id
      left join profiles pr on pr.id = t.created_by
      where t.organization_id = v_org
        and (p_date_from is null or app.ist_date(t.created_at) >= p_date_from)
        and (p_date_to is null or app.ist_date(t.created_at) <= p_date_to)
    ) x;

  elsif p_report in ('due', 'missed') then
    select jsonb_agg(to_jsonb(x) order by x.due_date, x.name) into v from (
      select s.id as student_id, s.name, s.phone, pa.full_name as associate_name, c.name as course_name, b.name as batch_name,
        case d.kind when 'emi' then 'EMI' else 'Promised' end as type, d.due_date, d.amount,
        greatest(v_today - d.due_date, 0) as days_overdue,
        (select n.body from student_notes n where n.student_id = s.id order by n.created_at desc limit 1) as last_note
      from app.open_dues() d
      join student_courses sc on sc.id = d.student_course_id
      join students s on s.id = d.student_id
      join courses c on c.id = sc.course_id
      left join batches b on b.id = sc.batch_id
      left join profiles pa on pa.id = s.associate_id
      where (p_report = 'due' or d.due_date < v_today)
        and (p_associate_id is null or s.associate_id = p_associate_id)
        and (p_course_id is null or sc.course_id = p_course_id)
        and (p_batch_id is null or sc.batch_id = p_batch_id)
        and (p_date_from is null or d.due_date >= p_date_from)
        and (p_date_to is null or d.due_date <= p_date_to)
    ) x;

  elsif p_report = 'commission_products' then
    select jsonb_agg(to_jsonb(x) order by x.course_name) into v from (
      select q.course_name, count(*) as payments, sum(q.payment_amount - q.refunded) as revenue,
        sum(q.commission) as commission, sum(q.paid) as paid, sum(q.unpaid) as unpaid
      from jsonb_to_recordset(public.commission_breakup(p_date_from, p_date_to, p_associate_id))
        as q(course_name text, payment_amount numeric, refunded numeric, commission numeric, paid numeric, unpaid numeric)
      group by q.course_name
    ) x;

  elsif p_report = 'kyc' then
    select jsonb_agg(to_jsonb(x) order by x.name) into v from (
      select s.id as student_id, s.name, s.phone, pa.full_name as associate_name,
        exists (select 1 from student_kyc_documents k where k.student_id = s.id and k.document_type = 'aadhaar') as aadhaar,
        exists (select 1 from student_kyc_documents k where k.student_id = s.id and k.document_type = 'pan') as pan,
        app.kyc_status_for_student(s.id) as status
      from app.report_students() s
      left join profiles pa on pa.id = s.associate_id
      where p_associate_id is null or s.associate_id = p_associate_id
    ) x;

  elsif p_report = 'tools' then
    select jsonb_agg(to_jsonb(x) order by x.name) into v from (
      select s.id as student_id, s.name, s.phone, c.name as course_name, pa.full_name as associate_name, t.status,
        app.ist_date(t.eligible_at) as eligible_on, app.ist_date(t.requested_at) as requested_on,
        app.ist_date(t.provided_at) as issued_on, t.issued_items, t.issue_reference, pi.full_name as issued_by
      from student_tools_status t
      join student_courses sc on sc.id = t.student_course_id
      join students s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join profiles pa on pa.id = s.associate_id
      left join profiles pi on pi.id = t.provided_by
      where t.organization_id = v_org and t.status <> 'not_eligible'
        and (app.has_permission('tools.view') or app.has_permission('finance.tools.view') or s.id in (select id from app.report_students()))
        and (p_associate_id is null or s.associate_id = p_associate_id)
        and (p_course_id is null or sc.course_id = p_course_id)
        and (p_date_from is null or app.ist_date(coalesce(t.provided_at, t.requested_at, t.eligible_at)) >= p_date_from)
        and (p_date_to is null or app.ist_date(coalesce(t.provided_at, t.requested_at, t.eligible_at)) <= p_date_to)
    ) x;

  elsif p_report = 'leads' then
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) into v from (
      select l.id as lead_id, l.name, l.phone, l.email, l.status::text as status, l.temperature::text as temperature, src.name as source,
        pa.full_name as associate_name, l.created_at, l.last_contact_at, l.next_follow_up_at, l.call_attempts
      from leads l
      left join lead_sources src on src.id = l.source_id
      left join profiles pa on pa.id = l.assigned_to
      where l.organization_id = v_org
        and (app.is_admin_or_above() or l.assigned_to = auth.uid() or app.can_access_org_unit(l.org_unit_id, l.organization_id))
        and (p_associate_id is null or l.assigned_to = p_associate_id)
        and (p_date_from is null or app.ist_date(l.created_at) >= p_date_from)
        and (p_date_to is null or app.ist_date(l.created_at) <= p_date_to)
    ) x;

  else
    raise exception 'UNKNOWN_REPORT: no such report';
  end if;

  return coalesce(v, '[]'::jsonb);
end;
$$;

-- 3. TDS -----------------------------------------------------------------------
create or replace function app.pay_commission(p_associate_id uuid, p_amount numeric, p_reference text, p_method text, p_batch uuid)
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
  v_pan text;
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
  -- An associate's own rate (set by an admin) wins over the organisation's.
  select coalesce((select ap.tds_percent from associate_profiles ap where ap.user_id = p_associate_id),
                  (select tds_percent from organization_billing_settings where organization_id = v_org_id), 2) into v_rate;
  select pan into v_pan from associate_bank_accounts where user_id = p_associate_id;
  v_tds := round(p_amount * v_rate / 100, 2);
  insert into commission_payouts (organization_id, associate_id, slip_number, gross_amount, tds_rate, tds_amount, net_amount, method, reference, batch_id, created_by, associate_pan)
  values (v_org_id, p_associate_id, app.next_slip_number(v_org_id), p_amount, v_rate, v_tds, p_amount - v_tds,
          coalesce(p_method, 'bank_transfer'), nullif(trim(coalesce(p_reference, '')), ''), p_batch, v_actor, v_pan)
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

create or replace function public.list_payouts(p_date_from date default null, p_date_to date default null, p_associate_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.paid_at desc, x.slip_number desc), '[]'::jsonb)
  from (
    select p.id, p.slip_number, p.paid_at, p.associate_id, a.name as associate_name, a.code as associate_code, a.channel,
      p.gross_amount, p.tds_rate, p.tds_amount, p.net_amount, p.method, p.reference, p.batch_id, pr.full_name as paid_by_name, coalesce(p.associate_pan, k.pan) as pan
    from commission_payouts p
    join app.associate_directory() a on a.user_id = p.associate_id and a.visible
    left join profiles pr on pr.id = p.created_by
    left join associate_bank_accounts k on k.user_id = p.associate_id
    where p.organization_id = app.current_organization_id()
      and (p_associate_id is null or p.associate_id = p_associate_id)
      and (p_date_from is null or app.ist_date(p.paid_at) >= p_date_from)
      and (p_date_to is null or app.ist_date(p.paid_at) <= p_date_to)
  ) x
$$;

create or replace function public.payout_slip(p_payout_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'slip_number', p.slip_number, 'paid_at', p.paid_at, 'gross_amount', p.gross_amount, 'tds_rate', p.tds_rate,
    'tds_amount', p.tds_amount, 'net_amount', p.net_amount, 'method', p.method, 'reference', p.reference,
    'associate_name', a.name, 'associate_code', a.code, 'associate_phone', a.phone, 'associate_email', a.email,
    'channel', a.channel, 'franchise_name', a.franchise_name, 'sub_franchise_name', a.sub_franchise_name,
    'account_holder', k.account_holder, 'account_number', k.account_number, 'ifsc', k.ifsc, 'bank_name', k.bank_name,
    'upi_id', k.upi_id, 'pan', coalesce(p.associate_pan, k.pan),
    'company_name', coalesce(b.legal_name, o.name), 'company_address', b.address, 'company_gstin', b.gstin,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('paid_on', pm.occurred_at, 'student_name', s.name, 'course_name', c.name,
                                          'payment_amount', pm.amount, 'commission', t.amount) order by pm.occurred_at, t.created_at)
      from commission_transactions t
      join commissions cm on cm.id = t.commission_id
      join student_courses sc on sc.id = cm.student_course_id
      join students s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join payments pm on pm.id = cm.payment_id
      where t.payout_id = p.id), '[]'::jsonb))
  from commission_payouts p
  join app.associate_directory() a on a.user_id = p.associate_id and a.visible
  join organizations o on o.id = p.organization_id
  left join organization_billing_settings b on b.organization_id = p.organization_id
  left join associate_bank_accounts k on k.user_id = p.associate_id
  where p.id = p_payout_id and p.organization_id = app.current_organization_id()
    and (app.is_admin_or_above() or app.has_permission('finance.commission.view') or p.associate_id = auth.uid())
$$;

create or replace function public.commission_statement(p_date_from date default null, p_date_to date default null, p_associate_id uuid default null)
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
rate as (
  select coalesce((select tds_percent from organization_billing_settings where organization_id = (select org from me)), 2) as pct
),
visible as (
  select d.* from app.associate_directory() d
  where d.visible and (p_associate_id is null or d.user_id = p_associate_id)
),
ledger as (
  select c.associate_id, sc.student_id, c.basis_amount,
         app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as revenue,
         c.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'reversal'), 0) as commission,
         coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'payout'), 0) as paid_out,
         coalesce((select sum(t.amount * cp.tds_amount / nullif(cp.gross_amount, 0))
                   from commission_transactions t join commission_payouts cp on cp.id = t.payout_id
                   where t.commission_id = c.id and t.type = 'payout'), 0) as tds_taken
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
         sum(paid_out) as transferred,
         sum(commission - paid_out) as pending,
         round(sum(tds_taken), 2) as tds_deducted
  from ledger group by associate_id
),
result as (
  select v.user_id as associate_id, v.name, v.code as employee_code, v.phone, v.channel, v.franchise_name, v.sub_franchise_name,
         g.students, g.received, g.refunded, g.revenue, g.commission, coalesce(apx.tds_percent, (select pct from rate)) as tds_rate,
         round(greatest(g.commission, 0) * coalesce(apx.tds_percent, (select pct from rate)) / 100, 2) as tds,
         g.commission - round(greatest(g.commission, 0) * coalesce(apx.tds_percent, (select pct from rate)) / 100, 2) as net_after_tds,
         g.transferred, g.pending, g.tds_deducted, g.transferred - g.tds_deducted as net_paid,
         b.account_holder, b.account_number, b.ifsc, b.bank_name, b.upi_id, b.pan
  from agg g
  join visible v on v.user_id = g.associate_id
  left join associate_profiles apx on apx.user_id = v.user_id
  left join associate_bank_accounts b on b.user_id = v.user_id
    and ((select sees_all from me) or b.user_id = (select uid from me))
)
select jsonb_build_object(
  'tds_percent', (select pct from rate),
  'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.name) from result r), '[]'::jsonb),
  'totals', jsonb_build_object(
    'received', coalesce((select sum(received) from result), 0),
    'refunded', coalesce((select sum(refunded) from result), 0),
    'revenue', coalesce((select sum(revenue) from result), 0),
    'commission', coalesce((select sum(commission) from result), 0),
    'tds', coalesce((select sum(tds) from result), 0),
    'net_after_tds', coalesce((select sum(net_after_tds) from result), 0),
    'transferred', coalesce((select sum(transferred) from result), 0),
    'pending', coalesce((select sum(pending) from result), 0),
    'tds_deducted', coalesce((select sum(tds_deducted) from result), 0),
    'net_paid', coalesce((select sum(net_paid) from result), 0)
  )
);
$$;

create or replace function public.associate_master()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with sees_bank as (select app.is_admin_or_above() or app.has_permission('finance.commission.view') as yes)
  select coalesce(jsonb_agg(to_jsonb(x) order by x.name), '[]'::jsonb) from (
    select d.user_id, d.code as employee_code, d.name, d.phone, d.email, pr.status::text as status, d.channel,
      d.franchise_name, d.sub_franchise_name, coalesce(ap.joined_date, app.ist_date(pr.created_at)) as joined_date,
      ap.date_of_birth, ap.address, ap.location, ap.tds_percent,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.pan end as pan,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.account_holder end as account_holder,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.account_number end as account_number,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.ifsc end as ifsc,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.bank_name end as bank_name,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.upi_id end as upi_id,
      (select l.payment_link_url from razorpay_payment_links l where l.associate_id = d.user_id and l.status = 'active' order by l.created_at desc limit 1) as payment_link,
      (select count(*) from students s where s.associate_id = d.user_id) as students,
      (select count(*) from leads l where l.assigned_to = d.user_id) as leads
    from app.associate_directory() d
    join profiles pr on pr.id = d.user_id
    left join associate_profiles ap on ap.user_id = d.user_id
    left join associate_bank_accounts k on k.user_id = d.user_id
    where d.visible
  ) x
$$;

drop function public.update_associate_master(uuid, text, text, text, date, date);
create or replace function public.update_associate_master(
  p_user_id uuid, p_employee_code text default null, p_phone text default null, p_address text default null,
  p_joined_date date default null, p_date_of_birth date default null,
  p_tds_percent numeric default null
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
  if p_tds_percent is not null and (p_tds_percent < 0 or p_tds_percent > 30) then
    raise exception 'INVALID_TDS: the TDS rate must be from 0 to 30 percent';
  end if;
  if not exists (select 1 from organization_members where user_id = p_user_id and organization_id = v_org and role = 'associate') then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found';
  end if;
  if v_code is not null and exists (
    select 1 from associate_profiles ap join organization_members om on om.user_id = ap.user_id
    where om.organization_id = v_org and upper(ap.employee_code) = v_code and ap.user_id <> p_user_id) then
    raise exception 'DUPLICATE_CODE: another associate already has the code %', v_code;
  end if;
  insert into associate_profiles (user_id, employee_code, address, joined_date, date_of_birth, tds_percent)
  values (p_user_id, v_code, nullif(trim(coalesce(p_address, '')), ''), coalesce(p_joined_date, current_date), p_date_of_birth, p_tds_percent)
  on conflict (user_id) do update set
    employee_code = excluded.employee_code, address = excluded.address,
    joined_date = coalesce(p_joined_date, associate_profiles.joined_date),
    date_of_birth = excluded.date_of_birth, tds_percent = excluded.tds_percent, updated_at = now();
  update profiles set phone = nullif(trim(coalesce(p_phone, '')), ''), updated_at = now() where id = p_user_id;
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'associate_master_updated', 'associate_profiles', p_user_id, jsonb_build_object('employee_code', v_code));
end;
$$;

-- The rate that will be used on this associate's next payout.
create function public.tds_rate_for(p_associate_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select ap.tds_percent from associate_profiles ap join app.associate_directory() d on d.user_id = ap.user_id and d.visible where ap.user_id = p_associate_id),
    (select tds_percent from organization_billing_settings where organization_id = app.current_organization_id()), 2)
$$;

-- TDS by calendar month (Indian time) for each associate: gross payout, TDS and net payout of that month, with the PAN.
create function public.tds_by_month(p_date_from date default null, p_date_to date default null, p_associate_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.month_start desc, x.associate_name), '[]'::jsonb)
  from (
    select (date_trunc('month', p.paid_at at time zone 'Asia/Kolkata'))::date as month_start,
      to_char(date_trunc('month', p.paid_at at time zone 'Asia/Kolkata'), 'Mon YYYY') as month,
      p.associate_id, a.name as associate_name, a.code as associate_code,
      (array_agg(coalesce(p.associate_pan, k.pan) order by p.paid_at desc) filter (where coalesce(p.associate_pan, k.pan) is not null))[1] as pan,
      count(*)::int as payouts, sum(p.gross_amount) as gross_amount, sum(p.tds_amount) as tds_amount, sum(p.net_amount) as net_amount
    from commission_payouts p
    join app.associate_directory() a on a.user_id = p.associate_id and a.visible
    left join associate_bank_accounts k on k.user_id = p.associate_id
    where p.organization_id = app.current_organization_id()
      and (p_associate_id is null or p.associate_id = p_associate_id)
      and (p_date_from is null or app.ist_date(p.paid_at) >= p_date_from)
      and (p_date_to is null or app.ist_date(p.paid_at) <= p_date_to)
    group by 1, 2, 3, 4, 5
  ) x
$$;

-- 4. Discounts after enrollment: off until the client decides ---------------------
create or replace function public.apply_discount(p_student_course_id uuid, p_discount numeric, p_reason text default null)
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
  if not coalesce((select discount_enabled from organization_billing_settings where organization_id = app.current_organization_id()), false) then
    raise exception 'DISCOUNT_OFF: discounts after enrollment are switched off for now';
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

-- Nothing here is for signed-out visitors.
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'request_refund', 'decide_refund', 'complete_refund_transfer', 'cancel_refund_request', 'list_refund_requests',
      'update_associate_master', 'associate_master', 'tds_rate_for', 'tds_by_month', 'list_payouts', 'payout_slip',
      'commission_statement', 'business_report', 'get_student_refund_profile', 'apply_discount')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
