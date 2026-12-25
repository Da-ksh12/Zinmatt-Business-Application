-- ---------------------------------------------------------------------------
-- Phase 3: Lead Management Engine. This migration extends the `leads` table
-- created in 0003 with the remaining fields the brief asks for -- checked
-- against the existing schema first, so nothing here duplicates a field that
-- already exists under a different name:
--
--   brief field           existing column        decision
--   ------------------    -------------------     ----------------------------
--   last_contacted_at     last_contact_at          kept existing name
--   next_followup_at      next_follow_up_at        kept existing name
--   campaign_name          campaign                 kept existing name
--   converted_to_student  converted_student_id     derived: "is not null" IS the boolean;
--                                                   see app.lead_next_action / docs
--
-- Genuinely new columns added below: source_reference, campaign_id, ad_name,
-- ad_id, community_joined(_at), last_activity_at, converted_at, converted_by,
-- lost_reason, and phone_normalized (a generated column, for duplicate
-- detection -- see the app.normalize_phone() function this migration adds).
-- ---------------------------------------------------------------------------

-- lead_sources already exists (migration 0003) with 8 seeded rows. The
-- brief's example list (META_AD, FACEBOOK, INSTAGRAM, WEBSITE, REFERRAL,
-- WEBINAR, WHATSAPP, MANUAL, CSV_IMPORT, OTHER) mostly already has an
-- equivalent -- adding only the genuinely missing ones rather than
-- duplicating Facebook Ad/Instagram/WhatsApp/Referral/Webinar under new names.
insert into lead_sources (name) values
  ('Meta Ad'), ('Website'), ('Manual Entry'), ('CSV Import'), ('Other')
on conflict (name) do nothing;

alter table leads
  add column source_reference   text,        -- free-form: e.g. a UTM string or lead-gen platform's own id
  add column campaign_id        text,
  add column ad_name            text,
  add column ad_id              text,
  add column community_joined   boolean not null default false,
  add column community_joined_at timestamptz,
  add column last_activity_at   timestamptz, -- bumped by app.touch_lead_activity() -- see 0033
  add column converted_at       timestamptz,
  add column converted_by       uuid references profiles(id) on delete set null,
  add column lost_reason        text;

-- ---------------------------------------------------------------------------
-- Phone normalization. Indian 10-digit numbers get a +91 prefix; a number
-- that already has a country code (a leading +, or a bare 91+10-digits) is
-- preserved as-is; anything else is left as digits-only rather than
-- discarded -- an unrecognized format might still be a valid international
-- number, and the brief is explicit: don't destroy it just because it
-- doesn't match the Indian pattern.
-- ---------------------------------------------------------------------------

create function app.normalize_phone(p_phone text)
returns text
language sql
immutable
as $$
  select case
    when p_phone is null or length(trim(p_phone)) = 0 then null
    when regexp_replace(trim(p_phone), '[^0-9]', '', 'g') ~ '^91[0-9]{10}$'
      then '+' || regexp_replace(trim(p_phone), '[^0-9]', '', 'g')
    when regexp_replace(trim(p_phone), '[^0-9]', '', 'g') ~ '^[0-9]{10}$'
      then '+91' || regexp_replace(trim(p_phone), '[^0-9]', '', 'g')
    when trim(p_phone) ~ '^\+'
      then '+' || regexp_replace(trim(p_phone), '[^0-9]', '', 'g')
    else regexp_replace(trim(p_phone), '[^0-9]', '', 'g')
  end;
$$;

comment on function app.normalize_phone is
  'Duplicate-detection key, not a display format -- the original `phone` '
  'column is untouched and is still what the UI shows.';

alter table leads add column phone_normalized text generated always as (app.normalize_phone(phone)) stored;

-- One lead per (organization, normalized phone). A legitimate rare exception
-- (e.g. a shared family phone number for two different people) goes through
-- public.create_lead(..., p_force => true) -- see 0030 -- which still surfaces
-- the existing match to the caller first rather than silently duplicating.
create unique index leads_org_phone_normalized_key on leads(organization_id, phone_normalized);

create index leads_temperature_idx on leads(temperature);
create index leads_source_id_idx on leads(source_id);
-- leads_webinar_id_idx already created in migration 0004 -- not duplicated here.
create index leads_created_at_idx on leads(created_at desc);
create index leads_updated_at_idx on leads(updated_at desc);
create index leads_next_follow_up_at_idx on leads(next_follow_up_at) where next_follow_up_at is not null;
create index leads_last_contact_at_idx on leads(last_contact_at) where last_contact_at is not null;
-- The hot list-view query: "my org's leads, most recent first" / "my leads, most recent first"
create index leads_org_created_at_idx on leads(organization_id, created_at desc);
create index leads_assigned_created_at_idx on leads(assigned_to, created_at desc) where assigned_to is not null;
