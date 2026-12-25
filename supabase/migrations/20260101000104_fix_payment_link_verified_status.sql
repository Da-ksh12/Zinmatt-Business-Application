-- ---------------------------------------------------------------------------
-- Fixes a real bug in migration 0103, caught before it could bite: the table
-- already has a dedicated verified_at/verified_by pair for "has this been
-- confirmed against Razorpay", orthogonal to status active/inactive (the
-- admin-controlled "is this link currently in use" toggle, migration 0059's
-- set_payment_link_status). mark_payment_link_verified was wrongly setting
-- status = 'verified' on success -- which stomps 'active' (assign_payment_link
-- always inserts as 'active', never 'unverified'), so a freshly-verified
-- link would silently vanish from the associate's "find(status === active)"
-- lookup in MyPaymentLink.tsx and stop reading as Active in the admin table.
-- Verification must only ever touch verified_at/verified_by, never status.
-- ---------------------------------------------------------------------------

create or replace function public.mark_payment_link_verified(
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
      set -- status (active/inactive) is untouched -- verification is a
          -- separate dimension from whether the link is currently in use.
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
