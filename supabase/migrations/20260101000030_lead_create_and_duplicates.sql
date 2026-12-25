-- ---------------------------------------------------------------------------
-- public.create_lead: the one path for creating a lead. SECURITY DEFINER
-- because it does several things atomically (lead + assignment history +
-- optional note + optional tags + activity log) that a plain client-side
-- insert can't -- but it replicates the exact authorization a plain insert
-- would have gotten from RLS (leads_insert, migration 0025) explicitly,
-- since being SECURITY DEFINER means RLS itself is bypassed here.
--
-- Duplicate detection: checks organization + phone_normalized before
-- inserting (the primary, clean path -- returns {duplicate:true, ...} so the
-- frontend can show "this lead already exists" instead of a raw constraint
-- error) and also catches the unique_violation from
-- leads_org_phone_normalized_key (migration 0027) as a backstop against a
-- race between two concurrent creates. Never auto-merges -- an authorized
-- caller can pass p_force to create a second record anyway (e.g. a shared
-- family phone number for two different people); reconciling duplicates
-- afterward is left as a manual step, per the brief.
-- ---------------------------------------------------------------------------

create function public.create_lead(
  p_name              text,
  p_phone             text,
  p_email             text default null,
  p_source_id         uuid default null,
  p_source_reference  text default null,
  p_campaign          text default null,
  p_campaign_id       text default null,
  p_ad_name           text default null,
  p_ad_id             text default null,
  p_org_unit_id       uuid default null,
  p_assigned_to       uuid default null,
  p_webinar_id        uuid default null,
  p_batch             text default null,
  p_temperature       lead_temperature default 'cold',
  p_status            lead_status default 'new',
  p_notes             text default null,
  p_tag_ids           uuid[] default null,
  p_force             boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id  uuid := app.current_organization_id();
  v_actor   uuid := auth.uid();
  v_phone_normalized text := app.normalize_phone(p_phone);
  v_existing leads;
  v_lead    leads;
  v_tag     uuid;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'INVALID_LEAD: name is required';
  end if;
  if v_phone_normalized is null or length(v_phone_normalized) < 6 then
    raise exception 'INVALID_PHONE: "%" is not a usable phone number', p_phone;
  end if;

  -- Mirrors leads_insert's RLS check: create for yourself, or -- if you have
  -- org-unit reach or are admin+ -- for someone else in your scope.
  if p_assigned_to is not null and p_assigned_to <> v_actor
     and not app.is_admin_or_above()
     and not (app.current_role() in ('franchise', 'sub_franchise') and app.can_access_org_unit(p_org_unit_id, v_org_id))
  then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: not authorized to create a lead assigned to another user';
  end if;

  select * into v_existing from leads
  where organization_id = v_org_id and phone_normalized = v_phone_normalized
  limit 1;

  if v_existing.id is not null and not p_force then
    return jsonb_build_object(
      'duplicate', true,
      'existing_lead_id', v_existing.id,
      'existing_lead_name', v_existing.name,
      'existing_lead_status', v_existing.status
    );
  end if;

  begin
    insert into leads (
      organization_id, org_unit_id, assigned_to, name, phone, email,
      source_id, source_reference, campaign, campaign_id, ad_name, ad_id,
      webinar_id, batch, status, temperature, created_by
    ) values (
      v_org_id, p_org_unit_id, coalesce(p_assigned_to, v_actor), trim(p_name), trim(p_phone),
      nullif(trim(coalesce(p_email, '')), ''),
      p_source_id, p_source_reference, p_campaign, p_campaign_id, p_ad_name, p_ad_id,
      p_webinar_id, p_batch, p_status, p_temperature, v_actor
    )
    returning * into v_lead;
  exception when unique_violation then
    select * into v_existing from leads
    where organization_id = v_org_id and phone_normalized = v_phone_normalized
    limit 1;
    return jsonb_build_object(
      'duplicate', true,
      'existing_lead_id', v_existing.id,
      'existing_lead_name', v_existing.name,
      'existing_lead_status', v_existing.status
    );
  end;

  insert into lead_assignments (lead_id, assigned_to, assigned_by)
  values (v_lead.id, v_lead.assigned_to, v_actor);

  if p_notes is not null and length(trim(p_notes)) > 0 then
    insert into lead_notes (lead_id, author_id, body) values (v_lead.id, v_actor, trim(p_notes));
  end if;

  if p_tag_ids is not null then
    foreach v_tag in array p_tag_ids loop
      insert into lead_tags (lead_id, tag_id) values (v_lead.id, v_tag) on conflict do nothing;
    end loop;
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org_id, v_actor, 'LEAD_CREATED', 'lead', v_lead.id, v_lead.name, v_lead.name || ' added as a new lead.');

  return jsonb_build_object('duplicate', false, 'lead', to_jsonb(v_lead));
end;
$$;

grant execute on function public.create_lead to authenticated;

comment on function public.create_lead is
  'Realtime (lead.created) and the event-log entry are emitted by the '
  'app.on_lead_change() AFTER INSERT trigger (migration 0033), not here -- '
  'so every insert path (this RPC, a bulk import) gets them uniformly.';
