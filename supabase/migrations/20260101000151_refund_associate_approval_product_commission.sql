-- ---------------------------------------------------------------------------
-- Refunds now pass two approvals before finance: the student's associate,
-- then an admin. An associate raising a refund for their own student has given
-- the first approval by doing so; anyone else (finance, admin, franchise) has
-- to wait for the associate. A refund after the window stays admin-only and
-- goes straight to finance.
-- Also: commission by product, listing every product with its rate even before
-- any money has come in.
-- ---------------------------------------------------------------------------

alter table refund_requests drop constraint refund_requests_status_check;
drop index refund_requests_one_open;
alter table refund_requests
  add column associate_by uuid references profiles(id) on delete set null,
  add column associate_at timestamptz,
  add column associate_note text;
alter table refund_requests add constraint refund_requests_status_check
  check (status in ('pending_associate', 'pending_admin', 'pending_transfer', 'transferred', 'rejected', 'cancelled', 'expired'));
create unique index refund_requests_one_open on refund_requests (student_course_id)
  where status in ('pending_associate', 'pending_admin', 'pending_transfer');

-- A request can run out of time while it waits for either approval.
create or replace function app.refund_request_expired(p_request refund_requests)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_request.status in ('pending_associate', 'pending_admin') and coalesce(
    now() > p_request.requested_at + make_interval(days => (select refund_approval_tat_days from organization_billing_settings where organization_id = p_request.organization_id)),
    false)
$$;

-- Whether this person can give the first approval: an active associate (or
-- franchise owner who enrolled the student). Otherwise that step is skipped,
-- so a request can never wait for someone who cannot sign in.
create function app.can_give_first_approval(p_user uuid, p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from organization_members m
                 where m.user_id = p_user and m.organization_id = p_org and m.is_active
                   and m.role in ('associate', 'franchise', 'sub_franchise'))
$$;

create or replace function public.request_refund(p_student_course_id uuid, p_amount numeric, p_reason text, p_late boolean default false)
returns refund_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sc student_courses;
  v_name text;
  v_owner uuid;
  v_refundable numeric;
  v_hours int;
  v_status text;
  v_own boolean := false;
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
  if exists (select 1 from refund_requests where student_course_id = p_student_course_id and status in ('pending_associate', 'pending_admin', 'pending_transfer')) then
    raise exception 'REFUND_ALREADY_PENDING: a refund request for this course is already open';
  end if;

  select s.name, s.associate_id into v_name, v_owner from students s where s.id = v_sc.student_id;
  if p_late then
    v_status := 'pending_transfer';
  elsif v_owner = auth.uid() then
    v_status := 'pending_admin';
    v_own := true;
  elsif app.can_give_first_approval(v_owner, v_sc.organization_id) then
    v_status := 'pending_associate';
  else
    v_status := 'pending_admin';
  end if;

  insert into refund_requests (organization_id, student_course_id, amount, reason, requested_by, late, status,
                               associate_by, associate_at, admin_by, admin_at)
  values (v_sc.organization_id, p_student_course_id, p_amount, trim(p_reason), auth.uid(), p_late, v_status,
          case when v_own then auth.uid() end, case when v_own then now() end,
          case when p_late then auth.uid() end, case when p_late then now() end)
  returning * into v_request;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'refund_requested', 'student', v_sc.student_id, v_name,
    case when p_late then 'Refund after the window, ' else 'Refund ' end || 'of ' || p_amount || ' requested: ' || trim(p_reason) || '.');
  if v_status = 'pending_transfer' then
    perform app.notify_roles(v_sc.organization_id, array['finance']::app_role[], auth.uid(),
      'refund.requested', 'Refund to transfer', 'Rs ' || p_amount || ' for ' || v_name || ' (approved by an admin, after the window).', 'student', v_sc.student_id);
  elsif v_status = 'pending_associate' then
    perform app.create_notification(v_sc.organization_id, v_owner, 'refund.requested', 'Refund waiting for your approval',
      'Rs ' || p_amount || ' for ' || v_name || '.', 'student', v_sc.student_id, 'high');
  else
    perform app.notify_roles(v_sc.organization_id, array['admin', 'super_admin']::app_role[], auth.uid(),
      'refund.requested', 'Refund waiting for approval', 'Rs ' || p_amount || ' for ' || v_name || '.', 'student', v_sc.student_id);
  end if;
  perform app.emit_payment_event('refund.requested', v_sc.organization_id, v_owner, jsonb_build_object('student_course_id', p_student_course_id));
  return v_request;
end;
$$;

-- First approval: the student's associate. Second: an admin. Either may reject;
-- finance may send an approved one back. The money moves in complete_refund_transfer.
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
  v_owner uuid;
  v_step text;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into v_request from refund_requests where id = p_request_id for update;
  if auth.uid() is null or v_request.id is null or v_request.organization_id is distinct from app.current_organization_id() then
    raise exception 'REFUND_NOT_FOUND: refund request not found';
  end if;
  if v_request.status not in ('pending_associate', 'pending_admin', 'pending_transfer') then
    raise exception 'REFUND_CLOSED: this request is already %', v_request.status;
  end if;
  select * into v_sc from student_courses where id = v_request.student_course_id for update;
  select s.name, s.associate_id into v_name, v_owner from students s where s.id = v_sc.student_id;
  v_step := v_request.status;

  if v_step = 'pending_associate' then
    -- An admin may close a request here, but cannot approve in the associate's place.
    if not (v_owner = auth.uid() or (app.is_admin_or_above() and not p_approve)) then
      raise exception 'UNAUTHORIZED: the associate of this student has to approve first';
    end if;
  elsif v_step = 'pending_admin' then
    if not app.is_admin_or_above() then
      raise exception 'UNAUTHORIZED: only an admin can approve a refund';
    end if;
  else
    if p_approve then
      raise exception 'INVALID_STATE: this refund is already approved; finance records the transfer';
    end if;
    if not (app.has_permission('finance.refunds.create') or app.is_admin_or_above()) then
      raise exception 'UNAUTHORIZED: only finance or an admin can send a refund back';
    end if;
  end if;
  if app.refund_request_expired(v_request) then
    raise exception 'REFUND_EXPIRED: this request was not approved in time';
  end if;

  if not p_approve then
    if v_note is null then
      raise exception 'INVALID_REASON: say why it is rejected';
    end if;
    update refund_requests set status = 'rejected', closed_by = auth.uid(), closed_at = now(), close_note = v_note
    where id = p_request_id returning * into v_request;
    perform app.create_notification(v_sc.organization_id, v_request.requested_by, 'refund.rejected', 'Refund rejected',
      v_name || ': ' || v_note, 'student', v_sc.student_id, 'high');
    if v_owner is distinct from v_request.requested_by and v_owner is distinct from auth.uid() then
      perform app.create_notification(v_sc.organization_id, v_owner, 'refund.rejected', 'Refund rejected',
        v_name || ': ' || v_note, 'student', v_sc.student_id, 'high');
    end if;
  elsif v_step = 'pending_associate' then
    update refund_requests set status = 'pending_admin', associate_by = auth.uid(), associate_at = now(), associate_note = v_note
    where id = p_request_id returning * into v_request;
    perform app.notify_roles(v_sc.organization_id, array['admin', 'super_admin']::app_role[], auth.uid(),
      'refund.requested', 'Refund waiting for approval', 'Rs ' || v_request.amount || ' for ' || v_name || ' (approved by the associate).', 'student', v_sc.student_id);
  else
    update refund_requests set status = 'pending_transfer', admin_by = auth.uid(), admin_at = now(), admin_note = v_note
    where id = p_request_id returning * into v_request;
    perform app.notify_roles(v_sc.organization_id, array['finance']::app_role[], auth.uid(),
      'refund.requested', 'Refund to transfer', 'Rs ' || v_request.amount || ' for ' || v_name || ' (approved by an admin).', 'student', v_sc.student_id);
    perform app.create_notification(v_sc.organization_id, v_request.requested_by, 'refund.approved', 'Refund approved',
      v_name || ': approved, finance will transfer it.', 'student', v_sc.student_id, 'high');
    if v_owner is distinct from v_request.requested_by then
      perform app.create_notification(v_sc.organization_id, v_owner, 'refund.approved', 'Refund approved',
        v_name || ': approved, finance will transfer it.', 'student', v_sc.student_id, 'high');
    end if;
  end if;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, auth.uid(), 'refund_decided', 'student', v_sc.student_id, v_name,
    'Refund of ' || v_request.amount || ': ' || case
      when not p_approve then 'rejected'
      when v_step = 'pending_associate' then 'approved by the associate'
      else 'approved by admin' end || coalesce(' - ' || v_note, '') || '.');
  perform app.emit_payment_event('refund.requested', v_sc.organization_id, v_owner, jsonb_build_object('student_course_id', v_sc.id));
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
     or not ((v_request.requested_by = auth.uid() and v_request.status in ('pending_associate', 'pending_admin')) or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: only the person who asked (before approval), or an admin, can withdraw a request';
  end if;
  if v_request.status not in ('pending_associate', 'pending_admin', 'pending_transfer') then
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
      r.associate_by, p5.full_name as associate_by_name, r.associate_at, r.associate_note,
      r.admin_by, p2.full_name as admin_by_name, r.admin_at, r.admin_note,
      r.transfer_by, p3.full_name as transfer_by_name, r.transfer_at, r.transfer_note, r.transfer_reference,
      p4.full_name as closed_by_name, r.closed_at, r.close_note,
      s.id as student_id, s.name as student_name, s.phone as student_phone, s.associate_id as student_associate_id,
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
    left join profiles p5 on p5.id = r.associate_by
    where r.organization_id = app.current_organization_id()
      and (p_student_course_id is null or r.student_course_id = p_student_course_id)
  )
  select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at desc), '[]'::jsonb)
  from rows x
  where p_status is null or x.status = p_status
     or (p_status = 'pending' and x.status in ('pending_associate', 'pending_admin', 'pending_transfer'))
$$;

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
        q.associate_by_name as associate_approval, q.associate_at as associate_approved_at,
        q.admin_by_name as approved_by, q.admin_at as approved_at, q.transfer_by_name as transferred_by, q.transfer_at as transferred_at,
        q.transfer_reference as transfer_ref, q.reason, q.close_note
      from jsonb_to_recordset(public.list_refund_requests()) as q(
        requested_at timestamptz, student_name text, student_phone text, course_name text, associate_name text, amount numeric,
        status text, late boolean, requested_by_name text, associate_by_name text, associate_at timestamptz, admin_by_name text, admin_at timestamptz, transfer_by_name text,
        transfer_at timestamptz, transfer_reference text, reason text, close_note text)
      union all
      -- Refunds that did not come through a request (Razorpay, or before approvals).
      select coalesce(r.refunded_at, r.created_at), s.name, s.phone, c.name, pa.full_name, r.amount,
        case when r.provider_refund_id is not null then 'refunded by Razorpay' else 'refunded' end,
        '', pr.full_name, null, null, null, null, null, null, null, r.reason, null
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

-- Commission by product ---------------------------------------------------------
-- Every active product with the rate that applies and what it has earned.
create function public.commission_by_product(p_date_from date default null, p_date_to date default null, p_associate_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with me as (
    select app.current_organization_id() as org, app.current_user_id() as uid, app.current_role()::text as role
  ),
  who as (
    -- an associate only ever sees their own
    select case when (select role from me) = 'associate' then (select uid from me) else p_associate_id end as associate_id
  ),
  lines as (
    select sc.course_id, cm.id, sc.student_id,
      app.net_of_refunds(cm.basis_amount, pm.amount, pm.refunded_amount) as revenue,
      cm.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = cm.id and t.type = 'reversal'), 0) as commission,
      coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = cm.id and t.type = 'payout'), 0) as paid
    from commissions cm
    join app.associate_directory() a on a.user_id = cm.associate_id and a.visible
    join student_courses sc on sc.id = cm.student_course_id
    left join payments pm on pm.id = cm.payment_id
    where cm.organization_id = (select org from me)
      and ((select associate_id from who) is null or cm.associate_id = (select associate_id from who))
      and (p_date_from is null or app.ist_date(pm.occurred_at) >= p_date_from)
      and (p_date_to is null or app.ist_date(pm.occurred_at) <= p_date_to)
  )
  select coalesce(jsonb_agg(to_jsonb(x) order by x.product), '[]'::jsonb)
  from (
    select c.id as course_id, c.name as product, c.default_fee as fee,
      (app.resolve_commission_rule((select org from me), (select associate_id from who), c.id, 'on_payment')).rate as rate,
      count(l.id)::int as payments,
      count(distinct l.student_id)::int as students,
      coalesce(sum(l.revenue), 0) as revenue,
      coalesce(sum(l.commission), 0) as commission,
      coalesce(sum(l.paid), 0) as paid,
      coalesce(sum(l.commission - l.paid), 0) as unpaid
    from courses c
    left join lines l on l.course_id = c.id
    where c.organization_id = (select org from me) and (c.is_active or l.id is not null)
    group by c.id, c.name, c.default_fee
  ) x
$$;

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('request_refund', 'decide_refund', 'cancel_refund_request',
      'list_refund_requests', 'business_report', 'commission_by_product')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
