-- ---------------------------------------------------------------------------
-- Phase 8: Calling Engine + Auto-Dialer Workspace. Phase 1 (migration 0005)
-- already created call_lists/call_queue/calls/call_attempts and the
-- call_direction/call_queue_status/call_outcome enums -- this phase reuses
-- and extends that schema rather than duplicating it (call_outcome already
-- has exactly the six outcomes the brief asks for: interested, call_back,
-- not_interested, no_answer, wrong_number, converted -- untouched here).
--
-- Enum value additions go in their own migration, before anything that uses
-- them (Postgres requires a new enum value to be committed before it can be
-- referenced), matching every prior phase's convention.
-- ---------------------------------------------------------------------------

-- READY/CALLING/COMPLETED/SKIPPED (brief section 2) already map onto the
-- existing pending/in_progress/completed/skipped values one-for-one -- kept
-- as-is rather than renamed, to avoid churn with zero benefit (the frontend
-- presents them under the brief's own labels). REMOVED is genuinely new:
-- "remove from queue" (section 11) is distinct from "skip" and didn't exist.
alter type call_queue_status add value if not exists 'removed';

-- One row per associate's dialer run (brief section 2: call_sessions).
create type call_session_status as enum ('active', 'paused', 'completed', 'cancelled');

-- Only states that can actually be verified without a telephony provider
-- (brief section 29): INITIATED is real (the app opened tel: or recorded an
-- explicit intent). RINGING/CONNECTED only ever get set if a real provider
-- someday reports them -- nothing in this phase sets them. ENDED means the
-- associate confirmed they finished the interaction (an explicit action),
-- never an inferred/timed telephony signal. FAILED/NO_ANSWER/CANCELLED cover
-- the cases where initiation itself didn't succeed or was abandoned.
create type call_status as enum ('initiated', 'ringing', 'connected', 'ended', 'failed', 'no_answer', 'cancelled');
