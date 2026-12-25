-- ---------------------------------------------------------------------------
-- CSV/Excel import. Parsing the uploaded file into row objects happens in
-- the browser/Edge Function (JS) -- turning bytes into JSON is not a
-- database's job. Everything from validation onward (this migration) is
-- server-side: normalize, validate, detect duplicates, stage a preview, then
-- a separate confirm step actually creates leads. Never a raw bulk INSERT of
-- unvalidated rows.
-- ---------------------------------------------------------------------------

create type lead_import_status as enum ('uploaded', 'validating', 'ready', 'processing', 'completed', 'failed', 'cancelled');
create type lead_import_row_status as enum ('pending', 'valid', 'invalid', 'duplicate', 'created');

create table lead_imports (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  uploaded_by     uuid references profiles(id) on delete set null,
  filename        text not null,
  total_rows      integer not null default 0,
  valid_rows      integer not null default 0,
  invalid_rows    integer not null default 0,
  duplicate_rows  integer not null default 0,
  created_rows    integer not null default 0,
  status          lead_import_status not null default 'uploaded',
  error_summary   text,
  created_at      timestamptz not null default now(),
  completed_at    timestamptz
);

create index lead_imports_organization_id_idx on lead_imports(organization_id, created_at desc);

create table lead_import_rows (
  id                uuid primary key default gen_random_uuid(),
  import_id         uuid not null references lead_imports(id) on delete cascade,
  row_number        integer not null,
  raw               jsonb not null, -- the original parsed row, untouched, for error review
  name              text,
  phone             text,
  email             text,
  source_id         uuid references lead_sources(id),
  campaign          text,
  phone_normalized  text,
  status            lead_import_row_status not null default 'pending',
  error             text,
  existing_lead_id  uuid references leads(id) on delete set null,
  created_lead_id   uuid references leads(id) on delete set null,
  created_at        timestamptz not null default now(),
  unique (import_id, row_number)
);

create index lead_import_rows_import_id_idx on lead_import_rows(import_id);
create index lead_import_rows_status_idx on lead_import_rows(import_id, status);

alter table lead_imports enable row level security;
alter table lead_import_rows enable row level security;

create policy lead_imports_select on lead_imports for select using (
  organization_id = app.current_organization_id()
  and (uploaded_by = auth.uid() or app.is_admin_or_above())
);
create policy lead_imports_write on lead_imports for all
  using (organization_id = app.current_organization_id() and (uploaded_by = auth.uid() or app.is_admin_or_above()))
  with check (organization_id = app.current_organization_id());

create policy lead_import_rows_select on lead_import_rows for select using (
  exists (
    select 1 from lead_imports i where i.id = lead_import_rows.import_id
      and i.organization_id = app.current_organization_id()
      and (i.uploaded_by = auth.uid() or app.is_admin_or_above())
  )
);

-- ---------------------------------------------------------------------------
-- Stage 1: validate + preview. Requires leads.import (Phase 2). Detects
-- duplicates against existing leads AND within the same file (two rows with
-- the same phone number).
-- ---------------------------------------------------------------------------

create function public.create_lead_import(p_filename text, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id     uuid := app.current_organization_id();
  v_actor      uuid := auth.uid();
  v_import_id  uuid;
  v_row        jsonb;
  v_idx        integer := 0;
  v_name       text;
  v_phone      text;
  v_email      text;
  v_source     text;
  v_source_id  uuid;
  v_campaign   text;
  v_phone_norm text;
  v_status     lead_import_row_status;
  v_error      text;
  v_existing_id uuid;
  v_total int := 0;
  v_valid int := 0;
  v_invalid int := 0;
  v_dup int := 0;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if not app.has_permission('leads.import') then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: missing leads.import permission';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'IMPORT_VALIDATION_FAILED: rows must be a JSON array';
  end if;

  insert into lead_imports (organization_id, uploaded_by, filename, total_rows, status)
  values (v_org_id, v_actor, coalesce(p_filename, 'untitled.csv'), jsonb_array_length(p_rows), 'validating')
  returning id into v_import_id;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_idx := v_idx + 1;
    v_total := v_total + 1;
    v_name := nullif(trim(coalesce(v_row ->> 'name', '')), '');
    v_phone := nullif(trim(coalesce(v_row ->> 'phone', '')), '');
    v_email := nullif(trim(coalesce(v_row ->> 'email', '')), '');
    v_source := nullif(trim(coalesce(v_row ->> 'source', '')), '');
    v_campaign := nullif(trim(coalesce(v_row ->> 'campaign', '')), '');
    v_phone_norm := app.normalize_phone(v_phone);
    v_existing_id := null;
    v_error := null;
    v_source_id := null;
    if v_source is not null then
      select id into v_source_id from lead_sources where lower(name) = lower(v_source) limit 1;
    end if;

    if v_name is null then
      v_status := 'invalid'; v_error := 'Missing name'; v_invalid := v_invalid + 1;
    elsif v_phone_norm is null or length(v_phone_norm) < 6 then
      v_status := 'invalid'; v_error := 'Missing or invalid phone number'; v_invalid := v_invalid + 1;
    else
      select id into v_existing_id from leads where organization_id = v_org_id and phone_normalized = v_phone_norm limit 1;
      if v_existing_id is not null then
        v_status := 'duplicate'; v_dup := v_dup + 1;
      elsif exists (
        select 1 from lead_import_rows where import_id = v_import_id and phone_normalized = v_phone_norm and status = 'valid'
      ) then
        v_status := 'duplicate'; v_error := 'Duplicate phone number within this file'; v_dup := v_dup + 1;
      else
        v_status := 'valid'; v_valid := v_valid + 1;
      end if;
    end if;

    insert into lead_import_rows (
      import_id, row_number, raw, name, phone, email, source_id, campaign, phone_normalized, status, error, existing_lead_id
    ) values (
      v_import_id, v_idx, v_row, v_name, v_phone, v_email, v_source_id, v_campaign, v_phone_norm, v_status, v_error, v_existing_id
    );
  end loop;

  update lead_imports set
    total_rows = v_total, valid_rows = v_valid, invalid_rows = v_invalid, duplicate_rows = v_dup, status = 'ready'
  where id = v_import_id;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org_id, v_actor, 'LEAD_IMPORTED', 'lead_import', v_import_id, p_filename,
    format('Staged import %s: %s valid, %s invalid, %s duplicate of %s total.', p_filename, v_valid, v_invalid, v_dup, v_total));

  return jsonb_build_object(
    'import_id', v_import_id, 'total_rows', v_total, 'valid_rows', v_valid,
    'invalid_rows', v_invalid, 'duplicate_rows', v_dup, 'status', 'ready'
  );
end;
$$;

grant execute on function public.create_lead_import to authenticated;

-- ---------------------------------------------------------------------------
-- Stage 2: confirm. Only rows marked 'valid' by stage 1 are created --
-- through public.create_lead() itself (migration 0030), so an import can
-- never bypass duplicate detection or the same validation a manual lead
-- creation would get. A row that races into becoming a duplicate between
-- validate and confirm (someone else created that phone number in the
-- meantime) is caught here too, not silently created twice.
-- ---------------------------------------------------------------------------

create function public.commit_lead_import(p_import_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_import lead_imports;
  v_actor  uuid := auth.uid();
  v_row    lead_import_rows;
  v_result jsonb;
  v_created int := 0;
  v_skipped int := 0;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  select * into v_import from lead_imports where id = p_import_id for update;
  if v_import.id is null then
    raise exception 'LEAD_NOT_FOUND: import not found';
  end if;
  if v_import.organization_id <> app.current_organization_id() then
    raise exception 'LEAD_ACCESS_DENIED: not authorized for this import';
  end if;
  if v_import.status not in ('ready', 'failed') then
    raise exception 'IMPORT_VALIDATION_FAILED: import is % and cannot be committed', v_import.status;
  end if;

  update lead_imports set status = 'processing' where id = p_import_id;

  for v_row in select * from lead_import_rows where import_id = p_import_id and status = 'valid' order by row_number loop
    begin
      v_result := public.create_lead(p_name => v_row.name, p_phone => v_row.phone, p_email => v_row.email,
        p_source_id => v_row.source_id, p_campaign => v_row.campaign);

      if (v_result ->> 'duplicate')::boolean then
        update lead_import_rows set status = 'duplicate', existing_lead_id = (v_result ->> 'existing_lead_id')::uuid
        where id = v_row.id;
        v_skipped := v_skipped + 1;
      else
        update lead_import_rows set status = 'created', created_lead_id = ((v_result -> 'lead') ->> 'id')::uuid
        where id = v_row.id;
        v_created := v_created + 1;
      end if;
    exception when others then
      update lead_import_rows set status = 'invalid', error = sqlerrm where id = v_row.id;
      v_skipped := v_skipped + 1;
    end;
  end loop;

  update lead_imports set status = 'completed', created_rows = v_created, completed_at = now() where id = p_import_id;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_import.organization_id, v_actor, 'LEAD_IMPORTED', 'lead_import', p_import_id, v_import.filename,
    format('Committed import %s: %s leads created, %s skipped.', v_import.filename, v_created, v_skipped));

  perform events.emit('lead.import_completed', jsonb_build_object('import_id', p_import_id, 'created_rows', v_created, 'skipped_rows', v_skipped), v_import.organization_id);

  return jsonb_build_object('import_id', p_import_id, 'created_rows', v_created, 'skipped_rows', v_skipped, 'status', 'completed');
end;
$$;

grant execute on function public.commit_lead_import to authenticated;

create function public.cancel_lead_import(p_import_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update lead_imports set status = 'cancelled'
  where id = p_import_id
    and organization_id = app.current_organization_id()
    and (uploaded_by = auth.uid() or app.is_admin_or_above())
    and status in ('uploaded', 'validating', 'ready');

  if not found then
    raise exception 'LEAD_NOT_FOUND: import not found, not cancellable, or not authorized';
  end if;
end;
$$;

grant execute on function public.cancel_lead_import to authenticated;
