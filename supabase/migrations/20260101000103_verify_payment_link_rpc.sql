-- ---------------------------------------------------------------------------
-- Completes the verify-payment-link capability that migration 0057/0059 left
-- as a deliberate stub (README.md: "not yet implemented -- don't block Phase
-- 6 on it"). RAZORPAY_KEY_ID/KEY_SECRET are now configured as Edge Function
-- secrets, so the Edge Function makes the real, server-side Razorpay API
-- call (Postgres has no outbound HTTP), then reports the outcome through
-- this RPC -- same split as every other Razorpay integration point in this
-- schema (edge function = untrusted network + secrets, RPC = the actual
-- authorized write + audit trail).
-- ---------------------------------------------------------------------------

create function public.mark_payment_link_verified(
  p_link_id uuid,
  p_verified boolean,
  p_provider_payment_link_id text default null,
  p_note text default null
)
returns razorpay_payment_links
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_link razorpay_payment_links;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can verify a Razorpay payment link';
  end if;

  select * into v_link from razorpay_payment_links where id = p_link_id and organization_id = app.current_organization_id();
  if v_link.id is null then
    raise exception 'PAYMENT_LINK_NOT_FOUND: payment link not found';
  end if;

  if p_verified then
    update razorpay_payment_links
      set status = 'verified',
          -- The webhook matches purely on this column (migration 0100's
          -- process_razorpay_webhook_event) -- always take the id Razorpay's
          -- own API just confirmed, even if a different/placeholder value
          -- was entered at assignment time.
          provider_payment_link_id = coalesce(nullif(trim(coalesce(p_provider_payment_link_id, '')), ''), provider_payment_link_id),
          verified_at = now(),
          verified_by = auth.uid(),
          updated_at = now()
      where id = p_link_id
      returning * into v_link;
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_link.organization_id, auth.uid(), 'payment_link_verification_attempted', 'razorpay_payment_links', v_link.id,
    jsonb_build_object('verified', p_verified, 'provider_payment_link_id', p_provider_payment_link_id, 'note', p_note));

  return v_link;
end;
$$;

revoke all on function public.mark_payment_link_verified from public, anon;
grant execute on function public.mark_payment_link_verified to authenticated;
