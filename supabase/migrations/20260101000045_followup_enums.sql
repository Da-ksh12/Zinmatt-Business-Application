-- ---------------------------------------------------------------------------
-- Phase 5: Follow-up Engine + Next Action System.
--
-- New enum values only, in their own migration (same reasoning as migration
-- 0035 for webinars -- avoids any "unsafe use of new enum value in the same
-- transaction it was added in" ambiguity).
--
-- followup_priority gets URGENT. followup_status gets IN_PROGRESS, MISSED,
-- SNOOZED. 'overdue' already exists in the enum (migration 0001) but this
-- phase deliberately stops treating it as a *stored* status going forward --
-- see migration 0052's rewrite of the sweep: "overdue" becomes a computed
-- property (status still PENDING, scheduled_at < now()) rather than a value
-- the backend writes, per the brief's explicit "do not overwrite the
-- underlying status unnecessarily." The enum value itself can't be removed
-- (Postgres doesn't support dropping enum values) and is harmless to leave.
-- ---------------------------------------------------------------------------

alter type followup_priority add value if not exists 'urgent';

alter type followup_status add value if not exists 'in_progress' before 'completed';
alter type followup_status add value if not exists 'missed' after 'overdue';
alter type followup_status add value if not exists 'snoozed';

-- Controlled follow-up types (section 4). A real enum, not free text --
-- every value the brief names, plus GENERAL as the catch-all default.
create type followup_type as enum (
  'call', 'call_back', 'whatsapp', 'payment_reminder', 'emi_collection',
  'webinar_reminder', 'webinar_followup', 'document_collection', 'general'
);
