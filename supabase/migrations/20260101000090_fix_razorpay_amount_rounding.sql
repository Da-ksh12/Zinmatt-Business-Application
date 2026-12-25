-- ---------------------------------------------------------------------------
-- Cosmetic bug found live-testing migration 0089's own new notification
-- text: dividing the paise amount by 100.0 produces a numeric with a huge
-- display scale ("Rs 8000.0000000000000000 received..."), because the
-- literal 100.0 forces an unbounded-precision division. Round once at
-- computation time so both the stored payments.amount and every downstream
-- notification string are clean -- matches the plain '8000' style
-- app.record_payment's manual-payment notification already uses.
-- ---------------------------------------------------------------------------

create or replace function app.process_razorpay_webhook_event(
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

  if p_event_type <> 'payment_link.paid' then
    update payment_webhook_events set processing_status = 'processed', processed_at = now() where id = v_event_id;
    return jsonb_build_object('status', 'logged', 'event_id', v_event_id);
  end if;

  v_provider_payment_id := p_payload #>> '{payload,payment,entity,id}';
  v_payment_link_provider_id := p_payload #>> '{payload,payment_link,entity,id}';
  v_amount := round(coalesce((p_payload #>> '{payload,payment,entity,amount}')::numeric, 0) / 100.0, 2); -- Razorpay amounts are in paise

  if v_provider_payment_id is null or v_payment_link_provider_id is null then
    update payment_webhook_events
      set processing_status = 'failed', processed_at = now(), processing_error = 'Payload missing payload.payment.entity.id or payload.payment_link.entity.id'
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

    perform app.create_notification(
      v_link.organization_id, v_link.associate_id, 'payment.received', 'Payment received',
      'Rs ' || v_amount || ' received via Razorpay -- not yet linked to a student.',
      'payment', v_payment.id, 'high'
    );
    declare
      v_admin_id uuid;
    begin
      for v_admin_id in
        select user_id from organization_members
        where organization_id = v_link.organization_id and role in ('admin', 'super_admin') and is_active
      loop
        perform app.create_notification(
          v_link.organization_id, v_admin_id, 'payment.received', 'Razorpay payment received',
          'Rs ' || v_amount || ' received via Razorpay for associate ' ||
            coalesce((select full_name from profiles where id = v_link.associate_id), 'unknown') || '.',
          'payment', v_payment.id, 'normal'
        );
      end loop;
    end;
  end if;

  update payment_webhook_events
    set processing_status = 'processed', processed_at = now(), payment_id = v_payment.id, organization_id = v_link.organization_id
    where id = v_event_id;

  return jsonb_build_object('status', 'processed', 'event_id', v_event_id, 'payment_id', v_payment.id);
end;
$$;
