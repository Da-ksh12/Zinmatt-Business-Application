-- ---------------------------------------------------------------------------
-- Lets the new associate-creation flow (CreateAssociateModal) assign a
-- Razorpay payment link in the same request as creating the associate,
-- without jumping straight to 'active' before the link has actually been
-- verified against the central Razorpay account. The standalone
-- /admin/payment-links page keeps its exact existing behaviour (p_activate
-- defaults to true, so an unqualified assign_payment_link call still goes
-- straight to 'active' as before); only the new caller passes
-- p_activate => false, then explicitly calls set_payment_link_status('active')
-- once mark_payment_link_verified has confirmed the link for real.
-- ---------------------------------------------------------------------------

create or replace function public.assign_payment_link(
  p_associate_id uuid,
  p_payment_link_url text,
  p_provider_payment_link_id text default null,
  p_activate boolean default true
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

  if p_activate then
    -- The partial unique index (razorpay_payment_links_active_associate_idx)
    -- only allows one 'active' row per associate -- deactivate the old one
    -- first so reassigning a replacement link is a normal, expected operation.
    update razorpay_payment_links set status = 'inactive', updated_at = now()
    where associate_id = p_associate_id and status = 'active';
  end if;

  insert into razorpay_payment_links (organization_id, associate_id, payment_link_url, provider_payment_link_id, status, created_by)
  values (
    v_org_id, p_associate_id, trim(p_payment_link_url), nullif(trim(coalesce(p_provider_payment_link_id, '')), ''),
    case when p_activate then 'active' else 'unverified' end,
    auth.uid()
  )
  returning * into v_link;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, auth.uid(), 'payment_link_assigned', 'razorpay_payment_links', v_link.id,
    jsonb_build_object('associate_id', p_associate_id, 'payment_link_url', v_link.payment_link_url, 'activated', p_activate));

  return v_link;
exception
  when unique_violation then
    raise exception 'DUPLICATE_PAYMENT_LINK: this payment link is already connected to another associate';
end;
$$;

-- Defense in depth: the same unique_violation can also surface here, if a
-- link was assigned without its provider id (p_activate = false, id supplied
-- later) and a second associate's verification resolves to the same
-- Razorpay id first. Without this, the admin would see a raw Postgres
-- constraint message instead of a clear, actionable one.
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
    begin
      update razorpay_payment_links
        set -- status (active/inactive) is untouched -- verification is a
            -- separate dimension from whether the link is currently in use.
            provider_payment_link_id = coalesce(nullif(trim(coalesce(p_provider_payment_link_id, '')), ''), provider_payment_link_id),
            verified_at = now(),
            verified_by = auth.uid(),
            updated_at = now()
        where id = p_link_id
        returning * into v_link;
    exception
      when unique_violation then
        raise exception 'DUPLICATE_PAYMENT_LINK: this payment link is already connected to another associate';
    end;
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_link.organization_id, auth.uid(), 'payment_link_verification_attempted', 'razorpay_payment_links', v_link.id,
    jsonb_build_object('verified', p_verified, 'provider_payment_link_id', p_provider_payment_link_id, 'note', p_note));

  return v_link;
end;
$$;
