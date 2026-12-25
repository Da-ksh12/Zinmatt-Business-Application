-- ---------------------------------------------------------------------------
-- Brief section 3 (Batch/Timing model) explicitly lists status and capacity
-- as fields a batch should support "if needed later" -- cheap to add now
-- alongside the rest of the enrollment schema rather than as a follow-up
-- migration. `batches.name` already carries the timing/label (e.g. "Morning",
-- "Batch 15") -- a batch stays a row under its course, never a second course,
-- exactly as the brief asks.
-- ---------------------------------------------------------------------------

alter table batches
  add column status   text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  add column capacity  integer check (capacity is null or capacity > 0);

create index batches_status_idx on batches(status);
