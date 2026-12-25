-- ---------------------------------------------------------------------------
-- Full lead lifecycle state machine. Migration 0013 already guards entry
-- into 'converted' (only via app.convert_lead_to_student()). This migration
-- generalizes that into a complete transition graph, stored as data (not a
-- hardcoded CASE tree) so it's inspectable/auditable and extensible without
-- touching the trigger function itself.
--
-- Alternative outcomes the brief calls out explicitly are included
-- (contacted -> not_interested/no_answer/wrong_number, follow_up ->
-- contacted), plus reasonable symmetric re-engagement paths (a
-- not_interested/no_answer lead can still be re-contacted later) filled in
-- as a deliberate design decision, not a literal spec requirement.
-- ---------------------------------------------------------------------------

create table lead_status_transitions (
  from_status lead_status not null,
  to_status   lead_status not null,
  primary key (from_status, to_status)
);

comment on table lead_status_transitions is
  'The whole lead status graph, as data. app.guard_lead_status_transition() '
  'consults this for every transition except entry into ''converted'', which '
  'stays a hardcoded special case (only app.convert_lead_to_student() may set '
  'it -- see migration 0013).';

insert into lead_status_transitions (from_status, to_status) values
  ('new', 'community_joined'), ('new', 'webinar_assigned'), ('new', 'contacted'),
  ('new', 'not_interested'), ('new', 'no_answer'), ('new', 'wrong_number'), ('new', 'lost'),

  ('community_joined', 'webinar_assigned'), ('community_joined', 'contacted'),
  ('community_joined', 'not_interested'), ('community_joined', 'lost'),

  ('webinar_assigned', 'webinar_attended'), ('webinar_assigned', 'contacted'),
  ('webinar_assigned', 'not_interested'), ('webinar_assigned', 'lost'),

  ('webinar_attended', 'contacted'), ('webinar_attended', 'interested'),
  ('webinar_attended', 'follow_up'), ('webinar_attended', 'not_interested'), ('webinar_attended', 'lost'),

  ('contacted', 'interested'), ('contacted', 'follow_up'), ('contacted', 'not_interested'),
  ('contacted', 'no_answer'), ('contacted', 'wrong_number'), ('contacted', 'lost'),

  ('interested', 'follow_up'), ('interested', 'payment_pending'),
  ('interested', 'not_interested'), ('interested', 'lost'),

  ('follow_up', 'contacted'), ('follow_up', 'interested'), ('follow_up', 'payment_pending'),
  ('follow_up', 'not_interested'), ('follow_up', 'lost'),

  ('payment_pending', 'follow_up'), ('payment_pending', 'not_interested'), ('payment_pending', 'lost'),
  -- payment_pending -> converted: only via app.convert_lead_to_student()

  ('not_interested', 'contacted'), ('not_interested', 'follow_up'), ('not_interested', 'lost'),
  ('no_answer', 'contacted'), ('no_answer', 'follow_up'), ('no_answer', 'not_interested'), ('no_answer', 'lost'),
  ('wrong_number', 'new'), ('wrong_number', 'lost');

alter table lead_status_transitions enable row level security;
create policy lead_status_transitions_select on lead_status_transitions for select using (true); -- static reference data

create or replace function app.guard_lead_status_transition()
returns trigger
language plpgsql
as $$
begin
  if new.status = old.status then
    return new;
  end if;

  if new.status = 'converted' then
    if coalesce(current_setting('app.allow_lead_conversion', true), 'false') <> 'true' then
      -- Exact original message preserved (migration 0013) -- 001_lead_conversion.test.sql
      -- asserts on it verbatim; only the *new* transition-graph checks below use the
      -- INVALID_STATUS_TRANSITION: prefix.
      raise exception 'Leads may only be converted via app.convert_lead_to_student()';
    end if;
    return new;
  end if;

  if not exists (
    select 1 from lead_status_transitions
    where from_status = old.status and to_status = new.status
  ) then
    raise exception 'INVALID_STATUS_TRANSITION: % -> % is not a permitted lead status transition', old.status, new.status;
  end if;

  return new;
end;
$$;

-- The trigger from 0013 (leads_guard_status_transition, before update of
-- status) already points at this function by name -- redefining the body
-- here is all that's needed, no trigger DDL to touch.
