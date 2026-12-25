-- ---------------------------------------------------------------------------
-- The `app` schema is intentionally NOT exposed to PostgREST (only `public`
-- and `graphql_public` are, per supabase/config.toml [api].schemas) -- it's
-- internal plumbing. These thin `public` wrappers are the deliberate, narrow
-- surface a client is allowed to call via supabase.rpc(...); everything else
-- in `app` stays unreachable from the API even if someone finds its name.
-- ---------------------------------------------------------------------------

create function public.record_payment(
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
  v_payment := app.record_payment(p_student_course_id, p_amount, p_method, auth.uid(), p_installment_id, p_reference);
  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');
  perform events.emit('payment.received', jsonb_build_object('payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', p_amount));
  return v_payment;
end;
$$;

create function public.convert_lead_to_student(
  p_lead_id      uuid,
  p_course_id    uuid,
  p_batch_id     uuid default null,
  p_course_fee   numeric default null,
  p_installments jsonb default null
)
returns students
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  -- app.owns_lead / app.can_access_org_unit gate this the same way the
  -- leads_update RLS policy would -- enforced explicitly here since this
  -- SECURITY DEFINER wrapper otherwise bypasses RLS entirely.
  if not (
    app.owns_lead(p_lead_id)
    or exists (select 1 from leads l where l.id = p_lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id))
  ) then
    raise exception 'Not authorized to convert this lead';
  end if;
  return app.convert_lead_to_student(p_lead_id, p_course_id, auth.uid(), p_batch_id, p_course_fee, p_installments);
end;
$$;

create function public.reassign_lead(p_lead_id uuid, p_new_owner uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not app.is_admin_or_above() and not app.can_access_org_unit(
    (select org_unit_id from leads where id = p_lead_id),
    (select organization_id from leads where id = p_lead_id)
  ) then
    raise exception 'Not authorized to reassign this lead';
  end if;
  perform app.reassign_lead(p_lead_id, p_new_owner, auth.uid());
end;
$$;

grant execute on function public.record_payment to authenticated;
grant execute on function public.convert_lead_to_student to authenticated;
grant execute on function public.reassign_lead to authenticated;

-- ---------------------------------------------------------------------------
-- Queue-claim for the notifications-dispatch Edge Function (our own
-- automation worker, not Make/Zapier/n8n -- see docs/events-and-automations.md).
-- `events` isn't in the exposed API schemas, so this public wrapper is the
-- only way an Edge Function can read+claim rows via supabase-js/.rpc().
-- service_role only: this hands back events regardless of who's "logged in",
-- which is never appropriate for a user-facing session.
-- ---------------------------------------------------------------------------

create function public.claim_unprocessed_events(p_limit integer default 50)
returns setof events.event_log
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if current_setting('request.jwt.claims', true)::jsonb ->> 'role' <> 'service_role' then
    raise exception 'claim_unprocessed_events is service_role only';
  end if;

  return query
    update events.event_log
      set processed_at = now()
      where id in (
        select id from events.event_log where processed_at is null order by created_at asc limit p_limit for update skip locked
      )
      returning *;
end;
$$;

revoke execute on function public.claim_unprocessed_events from public, authenticated, anon;
grant execute on function public.claim_unprocessed_events to service_role;
