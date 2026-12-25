-- ---------------------------------------------------------------------------
-- Phase 6 RPCs. Same shape as every prior phase: `app.*` does the real work
-- (SECURITY DEFINER because it writes tables with no direct policy for
-- clients), a thin `public.*` wrapper re-implements the RLS-equivalent
-- authorization check explicitly before delegating (never trusting SECURITY
-- DEFINER's RLS-bypass alone), and every function sets search_path itself
-- from the start (Phase 5 had to fix this after the fact -- not repeating
-- that here).
-- ---------------------------------------------------------------------------

-- Live UI updates (brief section 18), same defensive shape as
-- app.emit_followup_event (migration 0051): events.emit() (the durable
-- notifications-dispatch queue) is separate and unaffected by this --
-- realtime.send() failing must never break the underlying mutation.
create function app.emit_payment_event(p_event text, p_organization_id uuid, p_associate_id uuid, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    perform realtime.send(p_payload, p_event, 'organization:' || p_organization_id::text, true);
    if p_associate_id is not null then
      perform realtime.send(p_payload, p_event, 'user:' || p_associate_id::text, true);
    end if;
  exception when others then
    raise warning 'realtime.send failed for event % (org %): %', p_event, p_organization_id, sqlerrm;
  end;
end;
$$;

-- app.record_payment (migration 0007) predates organization_id/associate_id
-- on `payments` (both NOT NULL as of migration 0057) -- its INSERT needs
-- updating to populate them, or every call would now fail outright. Full
-- body reproduced from 0007 with the lookup + insert columns extended;
-- everything else (balance check, installment auto-apply, amount_paid
-- update) is unchanged.
create or replace function app.record_payment(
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
  v_org_id uuid;
  v_associate_id uuid;
begin
  select sc.course_fee - sc.amount_paid, s.organization_id, s.associate_id
    into v_remaining, v_org_id, v_associate_id
    from student_courses sc join students s on s.id = sc.student_id
    where sc.id = p_student_course_id
    for update of sc;
  if v_remaining is null then
    raise exception 'Unknown student_course %', p_student_course_id;
  end if;
  if p_amount > v_remaining then
    raise exception 'Payment of % exceeds remaining balance of %', p_amount, v_remaining;
  end if;

  insert into payments (student_course_id, installment_id, amount, method, recorded_by, reference, organization_id, associate_id, provider)
  values (p_student_course_id, p_installment_id, p_amount, p_method, p_recorded_by, p_reference, v_org_id, v_associate_id, 'manual')
  returning * into v_payment;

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

-- ---------------------------------------------------------------------------
-- Enrollment (brief sections 4/5/14/15): one function handles both "convert
-- this lead" and "enroll a student directly" (source_lead_id nullable, per
-- the brief's data model) so there is one enrollment code path, not two.
-- This is new and separate from the pre-existing app.convert_lead_to_student
-- (migration 0013/0034) -- that function and its public wrapper + the
-- convert-lead Edge Function are left exactly as they were (nothing calls
-- them from the frontend; nothing about them changes here) so as not to
-- risk the one thing already depending on their exact signature.
--
-- Never auto-creates a payment from a Razorpay event: p_initial_payment is
-- only ever populated by an explicit, associate-entered amount at the
-- moment they click "Confirm Enrollment" (brief's hard rule, section 14).
-- ---------------------------------------------------------------------------

create function app.enroll_student(
  p_course_id       uuid,
  p_lead_id         uuid default null,
  p_name            text default null,
  p_phone           text default null,
  p_email           text default null,
  p_batch_id        uuid default null,
  p_course_fee      numeric default null,
  p_associate_id    uuid default null,
  p_notes           text default null,
  p_initial_payment jsonb default null, -- {amount, method, reference, provider, provider_payment_id}
  p_actor           uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lead leads;
  v_student students;
  v_student_course student_courses;
  v_payment payments;
  v_course_fee numeric;
  v_org_id uuid;
  v_org_unit_id uuid;
  v_associate_id uuid;
  v_source_lead_id uuid;
  v_course_name text;
begin
  if p_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  select coalesce(p_course_fee, default_fee), name into v_course_fee, v_course_name from courses where id = p_course_id and is_active;
  if v_course_fee is null then
    raise exception 'COURSE_NOT_FOUND: course not found or inactive';
  end if;

  if p_lead_id is not null then
    select * into v_lead from leads where id = p_lead_id for update;
    if v_lead.id is null then
      raise exception 'LEAD_NOT_FOUND: lead not found';
    end if;
    if v_lead.status = 'converted' then
      raise exception 'ALREADY_CONVERTED: this lead has already been converted to a student';
    end if;
    if v_lead.status in ('not_interested', 'lost') then
      raise exception 'INVALID_LEAD_STATUS: a % lead cannot be converted', v_lead.status;
    end if;

    v_org_id := v_lead.organization_id;
    v_org_unit_id := v_lead.org_unit_id;
    v_associate_id := coalesce(p_associate_id, v_lead.assigned_to, p_actor);
    v_source_lead_id := v_lead.id;

    insert into students (organization_id, org_unit_id, associate_id, source_lead_id, name, phone, email, notes)
    values (v_org_id, v_org_unit_id, v_associate_id, v_lead.id, v_lead.name, v_lead.phone, v_lead.email, p_notes)
    returning * into v_student;
  else
    if p_name is null or length(trim(p_name)) = 0 or p_phone is null or length(trim(p_phone)) = 0 then
      raise exception 'INVALID_STUDENT: name and phone are required to enroll a student without a lead';
    end if;
    v_org_id := app.current_organization_id();
    if v_org_id is null then
      raise exception 'AUTH_REQUIRED: no active organization membership';
    end if;
    v_org_unit_id := app.current_org_unit_id();
    v_associate_id := coalesce(p_associate_id, p_actor);
    v_source_lead_id := null;

    insert into students (organization_id, org_unit_id, associate_id, source_lead_id, name, phone, email, notes)
    values (v_org_id, v_org_unit_id, v_associate_id, null, trim(p_name), trim(p_phone), nullif(trim(coalesce(p_email, '')), ''), p_notes)
    returning * into v_student;
  end if;

  insert into student_courses (student_id, course_id, batch_id, course_fee, organization_id, associate_id, source_lead_id, created_by)
  values (v_student.id, p_course_id, p_batch_id, v_course_fee, v_org_id, v_associate_id, v_source_lead_id, p_actor)
  returning * into v_student_course;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org_id, p_actor, 'enrollment_created', 'student', v_student.id, v_student.name,
    v_student.name || ' enrolled in ' || v_course_name || ' (fee: ' || v_course_fee || ').');

  perform events.emit('enrollment.created', jsonb_build_object(
    'student_course_id', v_student_course.id, 'student_id', v_student.id, 'course_id', p_course_id, 'associate_id', v_associate_id
  ), v_org_id);
  perform app.emit_payment_event('enrollment.created', v_org_id, v_associate_id, jsonb_build_object(
    'student_course_id', v_student_course.id, 'student_id', v_student.id, 'course_id', p_course_id
  ));

  if p_lead_id is not null then
    perform set_config('app.allow_lead_conversion', 'true', true);
    update leads
      set status = 'converted', converted_student_id = v_student.id, converted_at = now(), converted_by = p_actor, updated_at = now()
      where id = p_lead_id;

    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (v_org_id, p_actor, 'student_converted', 'student', v_student.id, v_student.name,
      v_student.name || ' converted from a lead into a student.');

    if v_lead.assigned_to is not null then
      insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id)
      values (v_org_id, v_lead.assigned_to, 'student.created', 'Lead converted', v_student.name || ' is now an enrolled student.', 'student', v_student.id);
    end if;

    perform events.emit('student.created', jsonb_build_object('student_id', v_student.id, 'lead_id', v_lead.id, 'associate_id', v_associate_id), v_org_id);
    perform events.emit('lead.status_changed', jsonb_build_object('lead_id', v_lead.id, 'from', v_lead.status, 'to', 'converted'), v_org_id);
    perform events.emit('lead.converted', jsonb_build_object('lead_id', v_lead.id, 'student_id', v_student.id, 'associate_id', v_associate_id), v_org_id);
    perform app.emit_payment_event('student.created', v_org_id, v_associate_id, jsonb_build_object('student_id', v_student.id, 'lead_id', v_lead.id));
    perform app.emit_payment_event('lead.converted', v_org_id, v_associate_id, jsonb_build_object('lead_id', v_lead.id, 'student_id', v_student.id));
  else
    perform events.emit('student.created', jsonb_build_object('student_id', v_student.id, 'lead_id', null, 'associate_id', v_associate_id), v_org_id);
    perform app.emit_payment_event('student.created', v_org_id, v_associate_id, jsonb_build_object('student_id', v_student.id, 'lead_id', null));
  end if;

  if p_initial_payment is not null and coalesce((p_initial_payment ->> 'amount')::numeric, 0) > 0 then
    v_payment := app.record_payment(
      v_student_course.id,
      (p_initial_payment ->> 'amount')::numeric,
      coalesce(p_initial_payment ->> 'method', 'cash')::payment_method,
      p_actor,
      null,
      nullif(p_initial_payment ->> 'reference', '')
    );
    if (p_initial_payment ->> 'provider') = 'razorpay' then
      update payments set provider = 'razorpay', provider_payment_id = nullif(p_initial_payment ->> 'provider_payment_id', ''), updated_at = now()
      where id = v_payment.id
      returning * into v_payment;
    end if;
    perform app.calculate_commission(v_student_course.id, v_payment.id, 'on_payment');
    perform events.emit('payment.recorded', jsonb_build_object('payment_id', v_payment.id, 'student_course_id', v_student_course.id, 'amount', v_payment.amount), v_org_id);
    perform app.emit_payment_event('payment.recorded', v_org_id, v_associate_id, jsonb_build_object(
      'payment_id', v_payment.id, 'student_course_id', v_student_course.id, 'amount', v_payment.amount
    ));
    -- app.record_payment updates student_courses.amount_paid/status via its
    -- own separate UPDATE -- v_student_course was captured before that ran,
    -- so it must be re-read here or the returned JSON would show the
    -- pre-payment amount_paid/status (a real bug caught by testing this
    -- against production: the row itself was always correct, only the
    -- function's return value was stale).
    select * into v_student_course from student_courses where id = v_student_course.id;
  end if;

  return jsonb_build_object(
    'student', to_jsonb(v_student),
    'student_course', to_jsonb(v_student_course),
    'payment', case when v_payment.id is not null then to_jsonb(v_payment) else null end
  );
end;
$$;

create function public.enroll_student(
  p_course_id       uuid,
  p_lead_id         uuid default null,
  p_name            text default null,
  p_phone           text default null,
  p_email           text default null,
  p_batch_id        uuid default null,
  p_course_fee      numeric default null,
  p_associate_id    uuid default null,
  p_notes           text default null,
  p_initial_payment jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  if p_lead_id is not null and not (
    app.owns_lead(p_lead_id)
    or exists (select 1 from leads l where l.id = p_lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id))
  ) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to enroll this lead';
  end if;

  if p_associate_id is not null and p_associate_id <> auth.uid() and not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: not authorized to enroll a student for another associate';
  end if;

  return app.enroll_student(p_course_id, p_lead_id, p_name, p_phone, p_email, p_batch_id, p_course_fee, p_associate_id, p_notes, p_initial_payment, auth.uid());
end;
$$;

revoke all on function public.enroll_student(uuid, uuid, text, text, text, uuid, numeric, uuid, text, jsonb) from public, anon;
grant execute on function public.enroll_student(uuid, uuid, text, text, text, uuid, numeric, uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Reconciliation (brief section 12): attach an existing, unreconciled
-- Razorpay payment (student_course_id is null) to a real enrollment. This,
-- not the webhook, is the associate's explicit "I've checked this payment
-- and it belongs to this student" action.
-- ---------------------------------------------------------------------------

create function app.reconcile_payment(p_payment_id uuid, p_student_course_id uuid, p_actor uuid)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_remaining numeric;
begin
  select * into v_payment from payments where id = p_payment_id for update;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND: payment not found';
  end if;
  if v_payment.student_course_id is not null then
    raise exception 'ALREADY_RECONCILED: this payment is already linked to an enrollment';
  end if;

  select course_fee - amount_paid into v_remaining from student_courses where id = p_student_course_id for update;
  if v_remaining is null then
    raise exception 'ENROLLMENT_NOT_FOUND: enrollment not found';
  end if;
  if v_payment.amount > v_remaining then
    raise exception 'AMOUNT_EXCEEDS_BALANCE: this payment (%) exceeds the remaining balance (%)', v_payment.amount, v_remaining;
  end if;

  update payments set student_course_id = p_student_course_id, updated_at = now() where id = p_payment_id
  returning * into v_payment;

  update student_courses
    set amount_paid = amount_paid + v_payment.amount,
        status = case when amount_paid + v_payment.amount >= course_fee then 'completed'::student_status else status end,
        updated_at = now()
    where id = p_student_course_id;

  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_payment.organization_id, p_actor, 'payment_reconciled', 'payment', v_payment.id, null,
    'Razorpay payment of ' || v_payment.amount || ' reconciled to an enrollment.');

  perform events.emit('payment.updated', jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', v_payment.amount
  ), v_payment.organization_id);
  perform app.emit_payment_event('payment.updated', v_payment.organization_id, v_payment.associate_id, jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', v_payment.amount
  ));

  return v_payment;
end;
$$;

create function public.reconcile_payment(p_payment_id uuid, p_student_course_id uuid)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  select * into v_payment from payments where id = p_payment_id;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND: payment not found';
  end if;
  if not (v_payment.associate_id = app.current_user_id() or app.is_admin_or_above()) then
    raise exception 'PAYMENT_ACCESS_DENIED: not authorized to reconcile this payment';
  end if;
  if not app.can_access_student_course(p_student_course_id) then
    raise exception 'ENROLLMENT_ACCESS_DENIED: not authorized to attach a payment to this enrollment';
  end if;
  return app.reconcile_payment(p_payment_id, p_student_course_id, auth.uid());
end;
$$;

revoke all on function public.reconcile_payment from public, anon;
grant execute on function public.reconcile_payment to authenticated;

-- ---------------------------------------------------------------------------
-- Receipts (brief section 17): allocates the next invoice number from
-- organization_billing_settings and records a receipt against a real,
-- already-recorded payment. Never fabricates GSTIN/legal name -- those stay
-- null until an admin fills them in via organization_billing_settings.
-- ---------------------------------------------------------------------------

create function app.generate_receipt(p_payment_id uuid, p_actor uuid)
returns receipts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_student_id uuid;
  v_settings organization_billing_settings;
  v_receipt receipts;
  v_number text;
begin
  select * into v_payment from payments where id = p_payment_id;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND: payment not found';
  end if;
  if v_payment.student_course_id is null then
    raise exception 'NOT_RECONCILED: this payment is not yet linked to a student enrollment';
  end if;
  if exists (select 1 from receipts where payment_id = p_payment_id) then
    raise exception 'RECEIPT_EXISTS: a receipt has already been generated for this payment';
  end if;

  select student_id into v_student_id from student_courses where id = v_payment.student_course_id;

  select * into v_settings from organization_billing_settings where organization_id = v_payment.organization_id for update;
  if v_settings.organization_id is null then
    insert into organization_billing_settings (organization_id) values (v_payment.organization_id) returning * into v_settings;
  end if;

  v_number := v_settings.invoice_number_prefix || '-' || to_char(v_settings.next_invoice_number, 'FM000000');

  insert into receipts (organization_id, payment_id, student_id, receipt_number, amount, issued_by)
  values (v_payment.organization_id, p_payment_id, v_student_id, v_number, v_payment.amount, p_actor)
  returning * into v_receipt;

  update organization_billing_settings set next_invoice_number = next_invoice_number + 1, updated_by = p_actor, updated_at = now()
  where organization_id = v_payment.organization_id;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_payment.organization_id, p_actor, 'receipt_generated', 'payment', p_payment_id, v_number, 'Receipt ' || v_number || ' generated.');

  return v_receipt;
end;
$$;

create function public.generate_receipt(p_payment_id uuid)
returns receipts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_student_course_id uuid;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  select student_course_id into v_student_course_id from payments where id = p_payment_id;
  if v_student_course_id is null or not app.can_access_student_course(v_student_course_id) then
    raise exception 'PAYMENT_ACCESS_DENIED: not authorized to generate a receipt for this payment';
  end if;
  return app.generate_receipt(p_payment_id, auth.uid());
end;
$$;

revoke all on function public.generate_receipt from public, anon;
grant execute on function public.generate_receipt to authenticated;

-- ---------------------------------------------------------------------------
-- Payment link assignment (brief section 8): admin-only, existing links
-- supplied and mapped manually -- associates never configure Razorpay.
-- ---------------------------------------------------------------------------

create function public.assign_payment_link(
  p_associate_id uuid,
  p_payment_link_url text,
  p_provider_payment_link_id text default null
)
returns razorpay_payment_links
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_link razorpay_payment_links;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can assign a Razorpay payment link';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if not exists (select 1 from organization_members where user_id = p_associate_id and organization_id = v_org_id and is_active) then
    raise exception 'ASSOCIATE_NOT_FOUND: target user is not an active member of this organization';
  end if;
  if p_payment_link_url is null or length(trim(p_payment_link_url)) = 0 then
    raise exception 'INVALID_PAYMENT_LINK: a payment link URL is required';
  end if;

  -- The partial unique index (razorpay_payment_links_active_associate_idx)
  -- only allows one 'active' row per associate -- deactivate the old one
  -- first so reassigning a replacement link is a normal, expected operation.
  update razorpay_payment_links set status = 'inactive', updated_at = now()
  where associate_id = p_associate_id and status = 'active';

  insert into razorpay_payment_links (organization_id, associate_id, payment_link_url, provider_payment_link_id, status, created_by)
  values (v_org_id, p_associate_id, trim(p_payment_link_url), nullif(trim(coalesce(p_provider_payment_link_id, '')), ''), 'active', auth.uid())
  returning * into v_link;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, auth.uid(), 'payment_link_assigned', 'razorpay_payment_links', v_link.id,
    jsonb_build_object('associate_id', p_associate_id, 'payment_link_url', v_link.payment_link_url));

  return v_link;
end;
$$;

revoke all on function public.assign_payment_link from public, anon;
grant execute on function public.assign_payment_link to authenticated;

-- Sets a link's status directly (deactivate/reactivate) -- admin-only, no
-- Razorpay call involved (that's the separate, not-yet-configured "Verify"
-- capability -- see supabase/functions/verify-payment-link/README.md).
create function public.set_payment_link_status(p_link_id uuid, p_status text)
returns razorpay_payment_links
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_link razorpay_payment_links;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can change a payment link''s status';
  end if;
  if p_status not in ('active', 'inactive') then
    raise exception 'INVALID_STATUS: status must be active or inactive';
  end if;

  select * into v_link from razorpay_payment_links where id = p_link_id and organization_id = app.current_organization_id();
  if v_link.id is null then
    raise exception 'PAYMENT_LINK_NOT_FOUND: payment link not found';
  end if;

  if p_status = 'active' then
    update razorpay_payment_links set status = 'inactive', updated_at = now()
    where associate_id = v_link.associate_id and status = 'active' and id <> p_link_id;
  end if;

  update razorpay_payment_links set status = p_status, updated_at = now() where id = p_link_id
  returning * into v_link;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_link.organization_id, auth.uid(), 'payment_link_status_changed', 'razorpay_payment_links', v_link.id, jsonb_build_object('status', p_status));

  return v_link;
end;
$$;

revoke all on function public.set_payment_link_status from public, anon;
grant execute on function public.set_payment_link_status to authenticated;

-- ---------------------------------------------------------------------------
-- Webhook ingestion (brief section 10/11). service_role only -- called by
-- the razorpay-webhook Edge Function's service-role client, after it has
-- already verified the Razorpay signature (Postgres has no HTTP/HMAC access
-- to do that itself). Idempotent via the (provider, provider_event_id)
-- unique constraint on payment_webhook_events; never creates a student,
-- enrollment, or EMI -- only a `payments` row, and only once an
-- organization is resolvable via the payment link mapping.
-- ---------------------------------------------------------------------------

create function app.process_razorpay_webhook_event(
  p_provider_event_id text,
  p_event_type        text,
  p_payload           jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id uuid;
  v_link razorpay_payment_links;
  v_payment payments;
  v_provider_payment_id text;
  v_payment_link_provider_id text;
  v_amount numeric;
begin
  begin
    insert into payment_webhook_events (provider, provider_event_id, event_type, payload)
    values ('razorpay', p_provider_event_id, p_event_type, p_payload)
    returning id into v_event_id;
  exception when unique_violation then
    return jsonb_build_object('status', 'duplicate', 'provider_event_id', p_provider_event_id);
  end;

  if p_event_type <> 'payment.captured' then
    update payment_webhook_events set processing_status = 'processed', processed_at = now() where id = v_event_id;
    return jsonb_build_object('status', 'logged', 'event_id', v_event_id);
  end if;

  v_provider_payment_id := coalesce(p_payload #>> '{payload,payment,entity,id}', p_payload ->> 'payment_id');
  v_payment_link_provider_id := coalesce(p_payload #>> '{payload,payment,entity,notes,payment_link_id}', p_payload ->> 'payment_link_id');
  v_amount := coalesce((p_payload #>> '{payload,payment,entity,amount}')::numeric, (p_payload ->> 'amount')::numeric, 0) / 100.0; -- Razorpay amounts are in paise

  if v_provider_payment_id is null or v_payment_link_provider_id is null then
    update payment_webhook_events
      set processing_status = 'failed', processed_at = now(), processing_error = 'Payload missing payment id or payment_link_id'
      where id = v_event_id;
    return jsonb_build_object('status', 'failed', 'event_id', v_event_id, 'reason', 'malformed_payload');
  end if;

  select * into v_link from razorpay_payment_links where provider_payment_link_id = v_payment_link_provider_id;

  if v_link.id is null then
    update payment_webhook_events
      set processing_status = 'ignored', processed_at = now(),
          processing_error = 'No mapped razorpay_payment_links row for payment_link ' || v_payment_link_provider_id
      where id = v_event_id;
    return jsonb_build_object('status', 'ignored', 'event_id', v_event_id, 'reason', 'unmapped_payment_link');
  end if;

  select * into v_payment from payments where provider = 'razorpay' and provider_payment_id = v_provider_payment_id;
  if v_payment.id is null then
    insert into payments (
      student_course_id, amount, method, status, reference, occurred_at,
      organization_id, associate_id, provider, provider_payment_id, payment_link_id, currency
    ) values (
      null, v_amount, 'razorpay', 'paid', v_provider_payment_id, now(),
      v_link.organization_id, v_link.associate_id, 'razorpay', v_provider_payment_id, v_link.id, 'INR'
    )
    returning * into v_payment;

    perform events.emit('payment.received', jsonb_build_object(
      'payment_id', v_payment.id, 'associate_id', v_link.associate_id, 'amount', v_amount, 'reconciled', false
    ), v_link.organization_id);
    perform app.emit_payment_event('payment.received', v_link.organization_id, v_link.associate_id, jsonb_build_object(
      'payment_id', v_payment.id, 'amount', v_amount, 'reconciled', false
    ));
  end if;

  update payment_webhook_events
    set processing_status = 'processed', processed_at = now(), payment_id = v_payment.id, organization_id = v_link.organization_id
    where id = v_event_id;

  return jsonb_build_object('status', 'processed', 'event_id', v_event_id, 'payment_id', v_payment.id);
end;
$$;

create function public.process_razorpay_webhook_event(p_provider_event_id text, p_event_type text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if current_setting('request.jwt.claims', true)::jsonb ->> 'role' <> 'service_role' then
    raise exception 'process_razorpay_webhook_event is service_role only';
  end if;
  return app.process_razorpay_webhook_event(p_provider_event_id, p_event_type, p_payload);
end;
$$;

revoke all on function public.process_razorpay_webhook_event from public, authenticated, anon;
grant execute on function public.process_razorpay_webhook_event to service_role;

-- ---------------------------------------------------------------------------
-- public.record_payment (migrations 0017/0026): the manual "Record Payment"
-- path used by RecordPaymentModal on an existing enrollment. Unchanged
-- except for adding the same live-update broadcast every other Phase 6
-- mutation above now emits.
-- ---------------------------------------------------------------------------

create or replace function public.record_payment(
  p_student_course_id uuid,
  p_amount            numeric,
  p_method             payment_method,
  p_installment_id     uuid default null,
  p_reference          text default null
)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not app.can_access_student_course(p_student_course_id) then
    raise exception 'Not authorized to record a payment for this student';
  end if;
  v_payment := app.record_payment(p_student_course_id, p_amount, p_method, auth.uid(), p_installment_id, p_reference);
  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');
  perform events.emit('payment.received', jsonb_build_object('payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', p_amount));
  perform app.emit_payment_event('payment.recorded', v_payment.organization_id, v_payment.associate_id, jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', p_amount
  ));
  return v_payment;
end;
$$;

-- Matches migration 0051's precedent (followups added to supabase_realtime)
-- -- keeps postgres_changes-based subscriptions available later even though
-- today's frontend only uses the named broadcast events above.
alter publication supabase_realtime add table payments;
alter publication supabase_realtime add table student_courses;
