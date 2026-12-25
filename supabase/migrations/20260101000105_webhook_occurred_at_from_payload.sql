-- ---------------------------------------------------------------------------
-- occurred_at was always now() -- fine for a live webhook delivered within
-- milliseconds of the real payment, but wrong for the reconciliation path
-- just added (a payment backfilled hours or days after it actually happened
-- would otherwise show the backfill time, not when the money moved).
-- Razorpay's payment.entity.created_at (unix seconds) is the real
-- authoritative payment time; use it when present, now() only as a
-- last-resort fallback for a malformed/legacy payload.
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
  v_occurred_at timestamptz;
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
  v_amount := round(coalesce((p_payload #>> '{payload,payment,entity,amount}')::numeric, 0) / 100.0, 2);
  v_occurred_at := coalesce(to_timestamp((p_payload #>> '{payload,payment,entity,created_at}')::double precision), now());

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
      null, v_amount, 'razorpay', 'paid', v_provider_payment_id, v_occurred_at,
      v_link.organization_id, v_link.associate_id, 'razorpay', v_provider_payment_id, v_link.id, 'INR'
    )
    returning * into v_payment;

    perform events.emit('payment.received', jsonb_build_object(
      'payment_id', v_payment.id, 'associate_id', v_link.associate_id, 'amount', v_amount, 'reconciled', false
    ), v_link.organization_id);
    perform app.emit_payment_event('payment.received', v_link.organization_id, v_link.associate_id, jsonb_build_object(
      'payment_id', v_payment.id, 'amount', v_amount, 'reconciled', false
    ));
    perform app.ingest_razorpay_payment_notify_owners(v_link.organization_id, v_link.associate_id, v_amount, v_payment.id);
  end if;

  update payment_webhook_events
    set processing_status = 'processed', processed_at = now(), payment_id = v_payment.id, organization_id = v_link.organization_id
    where id = v_event_id;

  return jsonb_build_object('status', 'processed', 'event_id', v_event_id, 'payment_id', v_payment.id);
end;
$$;
