-- Extensions
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- Schemas
create schema if not exists app;    -- helper functions used by RLS policies (has_role, current_org, ...)
create schema if not exists events; -- event log + automation dispatch (see 0012)

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type app_role as enum (
  'super_admin',
  'admin',
  'franchise',
  'sub_franchise',
  'associate'
);

create type org_node_type as enum (
  'organization',
  'franchise',
  'sub_franchise'
);

create type lead_status as enum (
  'new',
  'community_joined',
  'webinar_assigned',
  'webinar_attended',
  'contacted',
  'interested',
  'follow_up',
  'payment_pending',
  'converted',
  'not_interested',
  'no_answer',
  'wrong_number',
  'lost'
);

create type lead_temperature as enum ('hot', 'warm', 'cold');

create type webinar_status as enum ('upcoming', 'live', 'completed', 'cancelled');
create type webinar_mode as enum ('online', 'offline');

create type registration_status as enum ('registered', 'attended', 'no_show', 'cancelled');

create type call_direction as enum ('outbound', 'inbound');
create type call_queue_status as enum ('pending', 'in_progress', 'completed', 'skipped');
create type call_outcome as enum (
  'interested',
  'call_back',
  'not_interested',
  'no_answer',
  'wrong_number',
  'converted'
);

create type student_status as enum ('active', 'completed', 'dropped', 'on_hold');

create type payment_method as enum ('online', 'cash', 'manual_emi', 'bank_transfer', 'upi', 'cheque');
create type payment_plan_status as enum ('active', 'completed', 'cancelled');
create type installment_status as enum ('upcoming', 'due', 'paid', 'overdue', 'waived');
create type payment_transaction_status as enum ('pending', 'paid', 'partial', 'overdue', 'refunded', 'failed');

create type bill_status as enum ('draft', 'issued', 'paid', 'void');

create type followup_priority as enum ('low', 'medium', 'high');
create type followup_status as enum ('pending', 'completed', 'overdue', 'cancelled');

create type commission_basis as enum ('percentage', 'fixed_amount');
create type commission_trigger as enum ('on_conversion', 'on_payment');
create type commission_status as enum ('pending', 'approved', 'paid', 'reversed');

create type notification_channel as enum ('in_app', 'email', 'sms', 'push', 'whatsapp');
create type notification_status as enum ('queued', 'sent', 'failed', 'read');

comment on type lead_status is 'Formal lead lifecycle state machine; transitions are only made through app.transition_lead_status().';
