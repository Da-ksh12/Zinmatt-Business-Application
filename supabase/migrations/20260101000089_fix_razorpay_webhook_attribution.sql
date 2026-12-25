-- ---------------------------------------------------------------------------
-- Phase 10.6 bug fix: real Razorpay Payment Link/Payment Page payments could
-- never actually be attributed.
--
-- app.process_razorpay_webhook_event (migration 0059) only ran its
-- attribution logic on `payment.captured`, and read the payment-link id from
-- payload.payment.entity.notes.payment_link_id. Neither half of that is how
-- Razorpay actually delivers this. Confirmed against Razorpay's own webhook
-- documentation and a real Payment Page on the live Zinmatt account during
-- Phase 10.6:
--
--   - The event that carries payment-link attribution is `payment_link.paid`,
--     not `payment.captured`. A generic `payment.captured` fires for every
--     payment on the account (link-originated or not) and its own `notes`
--     are whatever the merchant set when creating the underlying payment --
--     never a payment_link_id (confirmed: Razorpay's sample payload for it
--     shows `"notes": []`).
--   - Payment_link.paid's real payload shape is
--     payload.payment_link.entity.id (the plink_.../pl_... id) and
--     payload.payment.entity.id / .amount (the actual payment) as SIBLING
--     top-level keys under `payload` -- never nested inside notes.
--
-- Net effect of the original code: every real payment ever made through any
-- Payment Link or Payment Page mapped in razorpay_payment_links would have
-- been logged and then silently ignored (no payments row created, no
-- attribution, nothing visible to the associate/admin) -- because
-- payment.captured's notes never had the field it was looking for.
--
-- Fix: key the attribution branch off `payment_link.paid` and read the link
-- id from the correct path. `payment.captured`/`payment.failed`/
-- `payment_link.cancelled`/`payment_link.expired` continue to just be
-- durably logged with no side effect (deterministic and safe -- brief
-- section 10's "either implement properly or don't subscribe" rule is
-- satisfied either way: payment_link.paid is now properly implemented, the
-- others remain safe log-only entries).
--
-- Deliberately prefix-agnostic on the link id (works for `plink_...` real
-- Payment Links and `pl_...` Payment Pages alike) -- it's a plain string
-- match against razorpay_payment_links.provider_payment_link_id, never a
-- hardcoded prefix assumption.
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
  v_amount := coalesce((p_payload #>> '{payload,payment,entity,amount}')::numeric, 0) / 100.0; -- Razorpay amounts are in paise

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

    -- Brief section 22: a verified Razorpay payment previously created NO
    -- notification at all (only record_payment's manual path ever inserted
    -- one) -- confirmed empty in production during Phase 10.6 testing. Only
    -- fires once, inside this "newly created" branch, so a webhook retry
    -- (caught earlier, either by the event-id unique constraint or by the
    -- provider_payment_id lookup above) never produces a duplicate.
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
