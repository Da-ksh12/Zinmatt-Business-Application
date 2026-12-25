-- ---------------------------------------------------------------------------
-- The refund window is 24 hours from the moment of payment (it was 7 days from
-- the payment date). It is a setting in hours, so it can be changed later.
-- As before, the window is judged at the time the refund is REQUESTED: an
-- approval that comes later cannot undo a request made in time.
-- ---------------------------------------------------------------------------

alter table organization_billing_settings
  add column refund_window_hours integer not null default 24 check (refund_window_hours between 0 and 2160);

create function app.refund_deadline(p_occurred_at timestamptz, p_organization_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_occurred_at + make_interval(hours => coalesce(
    (select refund_window_hours from organization_billing_settings where organization_id = p_organization_id), 24))
$$;
grant execute on function app.refund_deadline(timestamptz, uuid) to authenticated, service_role;

drop function app.in_refund_window(timestamptz, uuid);
create function app.in_refund_window(p_occurred_at timestamptz, p_organization_id uuid, p_at timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_at <= app.refund_deadline(p_occurred_at, p_organization_id)
$$;
grant execute on function app.in_refund_window(timestamptz, uuid, timestamptz) to authenticated, service_role;

create or replace function app.refundable_amount(p_student_course_id uuid, p_as_of timestamptz)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(p.amount - p.refunded_amount), 0)
  from payments p
  where p.student_course_id = p_student_course_id and p.status = 'paid'
    and app.in_refund_window(p.occurred_at, p.organization_id, p_as_of)
$$;

create or replace function app.process_refund_for_payment(p_payment_id uuid, p_amount numeric, p_reason text, p_actor uuid, p_as_of timestamptz default null)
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
  if not app.in_refund_window(v_payment.occurred_at, v_org_id, coalesce(p_as_of, now())) then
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

create or replace function public.request_refund(p_student_course_id uuid, p_amount numeric, p_reason text)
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
  v_refundable := app.refundable_amount(p_student_course_id, now());
  select coalesce((select refund_window_hours from organization_billing_settings where organization_id = v_sc.organization_id), 24) into v_hours;
  if p_amount > v_refundable then
    raise exception 'REFUND_EXCEEDS_REFUNDABLE: only % can be refunded. A payment can be refunded for % hours after it is received.', v_refundable, v_hours;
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
        and app.in_refund_window(p.occurred_at, p.organization_id, v_request.requested_at)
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

-- Nothing uses the old day-based window any more.
drop function app.refundable_until(timestamptz, uuid);
alter table organization_billing_settings drop column refund_window_days;
