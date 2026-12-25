-- ---------------------------------------------------------------------------
-- Phase 4: Webinar Management + Associate Workflow Engine.
--
-- New enum values only, in their own migration and not yet used anywhere --
-- Postgres allows a value added by ALTER TYPE ... ADD VALUE to be used
-- later in the same session, but not always safely within the exact same
-- transaction it was added in (older behavior; still the safest pattern to
-- avoid "unsafe use of new value of enum type" depending on context). A
-- separate migration removes any doubt.
--
-- webinar_status previously covered upcoming/live/completed/cancelled --
-- collapsing "not yet visible to associates" and "visible, scheduled" into
-- one value ('upcoming'). The brief's lifecycle needs that distinction
-- (DRAFT vs PUBLISHED), plus an ARCHIVED end state. Existing 'upcoming' rows
-- are migrated to 'published' in the next migration (0036) once the value
-- exists; 'upcoming' itself is left in the enum (Postgres can't drop enum
-- values) but is no longer written by anything after this phase.
--
-- registration_status gets 'invited' and 'confirmed' for the same reason --
-- the brief's registration journey is INVITED -> REGISTERED -> CONFIRMED ->
-- ATTENDED, richer than the 4 values Phase 1 had.
-- ---------------------------------------------------------------------------

alter type webinar_status add value if not exists 'draft' before 'upcoming';
alter type webinar_status add value if not exists 'published' after 'draft';
alter type webinar_status add value if not exists 'archived';

alter type registration_status add value if not exists 'invited' before 'registered';
alter type registration_status add value if not exists 'confirmed' after 'registered';
