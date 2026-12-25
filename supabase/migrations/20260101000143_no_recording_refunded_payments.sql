-- A payment already refunded inside Razorpay must not be added as money held.
create function app.trg_block_refunded_razorpay()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1 from payment_webhook_events e
    where e.provider = 'razorpay' and e.event_type like 'refund.%'
      and e.payload #>> '{payload,payment,entity,id}' = new.provider_payment_id
  ) then
    raise exception 'REFUNDED_IN_RAZORPAY: this payment has a refund in Razorpay. Check it there before adding it.';
  end if;
  return new;
end;
$$;

-- Only the by-hand route; webhook ingestion keeps recording what really arrived.
create trigger payments_block_refunded_razorpay
  before insert on payments
  for each row
  when (new.provider = 'razorpay' and new.recorded_by is not null and new.student_course_id is null)
  execute function app.trg_block_refunded_razorpay();
