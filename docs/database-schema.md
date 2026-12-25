# Database Schema

Every table below was created by a migration in `supabase/migrations/`, in
this order. Read the migration file for the exact columns/constraints — this
document explains the *shape* and the deliberate departures from a literal
reading of the original table list.

## Migration order

| # | File | Domain |
|---|---|---|
| 1 | `20260101000001_extensions_and_enums.sql` | pgcrypto/pg_trgm, every enum type |
| 2 | `20260101000002_organizations_and_roles.sql` | organizations, org_units (tree), roles, profiles, organization_members, associate/franchise/sub_franchise profiles |
| 3 | `20260101000003_leads.sql` | lead_sources, tags, leads, lead_tags, lead_notes, lead_assignments |
| 4 | `20260101000004_webinars.sql` | webinars, webinar_registrations, webinar_attendance |
| 5 | `20260101000005_calling.sql` | call_lists, call_queue, calls, call_attempts |
| 6 | `20260101000006_students.sql` | courses, course_curriculum_modules, batches, students, student_courses, student_progress |
| 7 | `20260101000007_payments.sql` | payment_plans, installments, payments, payment_transactions, refunds, `record_payment()` |
| 8 | `20260101000008_billing.sql` | bills, bill_items |
| 9 | `20260101000009_followups.sql` | followups |
| 10 | `20260101000010_commissions.sql` | commission_rules, commissions, commission_transactions, `calculate_commission()` |
| 11 | `20260101000011_system.sql` | activity_logs, audit_logs, notifications, notification_preferences, attachments, system_settings |
| 12 | `20260101000012_functions_triggers_and_events.sql` | `updated_at` trigger (applied to every table with that column), RLS helper functions, `events.event_log` + `events.emit()` |
| 13 | `20260101000013_lead_conversion.sql` | `convert_lead_to_student()`, the status-transition guard trigger |
| 14 | `20260101000014_row_level_security.sql` | RLS enabled + policies, every table |
| 15 | `20260101000015_storage.sql` | Storage buckets + org-isolation policies |
| 16 | `20260101000016_scheduled_jobs.sql` | pg_cron: installment/follow-up aging sweeps |
| 17 | `20260101000017_public_rpc_wrappers.sql` | The narrow `public` RPC surface Edge Functions call |
| 18 | `20260101000018_attach_audit_triggers.sql` | Attaches `app.audit_row_change()` to organization_members, leads, students, payments, refunds, commission_rules |
| 19 | `20260101000019_account_status.sql` | `profiles.status` (ACTIVE/INVITED/SUSPENDED/DEACTIVATED), gates `app.current_membership()` |
| 20 | `20260101000020_permissions.sql` | permissions, role_permissions, `app.has_permission()` |
| 21 | `20260101000021_invitations.sql` | invitations, `create_invitation()`/`accept_invitation()`/`revoke_invitation()` |
| 22 | `20260101000022_auth_audit_triggers.sql` | auth.users/organization_members/profiles/role_permissions -> audit_logs, `log_auth_event()` |
| 23 | `20260101000023_realtime_authorization.sql` | RLS on `realtime.messages` for private broadcast channels |
| 24 | `20260101000024_auth_rpc_wrappers.sql` | `get_current_access()`, `set_profile_status()` |
| 25 | `20260101000025_status_gated_ownership.sql` | `app.current_user_id()`; routes ownership-based RLS through it instead of raw `auth.uid()` |
| 26 | `20260101000026_record_payment_authorization.sql` | Closes a gap: `record_payment()` now checks the caller can access the target student_course |

Migrations 19–26 are Phase 2 (authentication/RBAC) — see
[authentication.md](./authentication.md) for the full architecture, not just
the table list.

| 27 | `20260101000027_leads_extended_fields.sql` | New lead columns, `app.normalize_phone()`, `phone_normalized`, duplicate-detection unique index, indexes |
| 28 | `20260101000028_lead_status_state_machine.sql` | `lead_status_transitions`, full transition-guard trigger |
| 29 | `20260101000029_lead_next_action_and_search.sql` | `app.lead_next_action()`, `public.search_leads()` |
| 30 | `20260101000030_lead_create_and_duplicates.sql` | `public.create_lead()` |
| 31 | `20260101000031_lead_bulk_operations.sql` | `bulk_update_lead_status/temperature`, `bulk_assign_leads/webinar`, `bulk_add_lead_tag`, `bulk_add_to_call_queue`, `bulk_schedule_followup` |
| 32 | `20260101000032_lead_imports.sql` | `lead_imports`, `lead_import_rows`, `create_lead_import()`, `commit_lead_import()`, `cancel_lead_import()` |
| 33 | `20260101000033_lead_activity_and_realtime.sql` | `app.on_lead_change()` (activity + realtime), lead_tags/lead_notes activity triggers, `leads` added to `supabase_realtime` |
| 34 | `20260101000034_lead_conversion_fields_and_constraints.sql` | Wires `converted_at`/`converted_by` into `convert_lead_to_student()`, non-negative constraints |

Migrations 27–34 are Phase 3 (Lead Management Engine) — see
[lead-management.md](./lead-management.md) for the full architecture,
including the complete status state machine and a security gap (found
during this phase, not Phase 3-specific) fixed in migration 0025/0026.

| 35 | `20260101000035_webinar_enums.sql` | `webinar_status` gains draft/published/archived; `registration_status` gains invited/confirmed |
| 36 | `20260101000036_webinar_extended_fields.sql` | `webinars.end_time/timezone/published_at`; `webinar_registrations.assigned_by/assigned_at/attended_at/notes/updated_at` |
| 37 | `20260101000037_webinar_lifecycle.sql` | `webinar_status_transitions`, guard trigger, `create/update/publish/start/complete/cancel/archive/duplicate_webinar()` |
| 38 | `20260101000038_webinar_work_sessions.sql` | `webinar_work_sessions`, `associate_current_webinar`, `select/start/pause/end_webinar_work()` |
| 39 | `20260101000039_webinar_registrations_and_assignment.sql` | `registration_status_transitions`, `add/bulk_add/remove_lead_(to/from)_webinar()`, `create_lead_for_webinar()`, `update_registration_status()`, `assign_webinar_leads()` |
| 40 | `20260101000040_webinar_activity_and_realtime.sql` | `app.on_webinar_change()`, `app.on_registration_change()`, `webinars`/`webinar_registrations` added to `supabase_realtime` |
| 41 | `20260101000041_webinar_search_and_analytics.sql` | `public.search_webinars()`, `public.get_webinar_analytics()` |
| 42 | `20260101000042_webinar_permissions_and_rls.sql` | New `webinars.*` permissions, tightened `webinars_select` (drafts hidden from non-admins), audit trigger on `webinars` |
| 43 | `20260101000043_webinar_starting_sweep.sql` | `webinars.starting_notified`, `app.sweep_webinar_starting()` (pg_cron) |
| 44 | `20260101000044_production_advisor_fixes.sql` | Phase 4.5: tightens EXECUTE grants (revoke public/anon, grant authenticated) on every SECURITY DEFINER RPC; adds `set search_path` to 18 functions missing it — both found by running Supabase's own advisor against the real production project |
| 45 | `20260101000045_followup_enums.sql` | `followup_priority` gains `urgent`; `followup_status` gains `in_progress`/`missed`/`snoozed`; new `followup_type` enum |
| 46 | `20260101000046_followup_extended_fields.sql` | `followups.type/description/due_at/completed_by/outcome/source/source_entity_id/started_at/snoozed_at/snoozed_by/snooze_count/cancelled_at/cancelled_by/cancel_reason/missed_at/overdue_notified/assigned_by/assigned_at`; `followup_outcomes` reference table + guard trigger; `app.followup_due_at()` |
| 47 | `20260101000047_followup_status_state_machine.sql` | `followup_status_transitions`, `app.guard_followup_status_transition()` |
| 48 | `20260101000048_next_action_engine.sql` | `app.compute_lead_next_action()`, `app.compute_student_next_action()` (supersede `app.lead_next_action`); `get_lead_next_action()`, `get_student_next_action()` |
| 49 | `20260101000049_followup_crud_and_lifecycle.sql` | `create/update/reschedule/snooze/start/cancel_followup()`, `suggest_next_followup()`, `complete_followup()` |
| 50 | `20260101000050_followup_search_and_summary.sql` | `app.ist_day_start()`, `public.search_followups()`, `get_followup_work_summary()`, `bulk_assign/reschedule/cancel_followups()` |
| 51 | `20260101000051_followup_activity_and_realtime.sql` | `app.on_followup_change()`, `followups` added to `supabase_realtime` |
| 52 | `20260101000052_followup_missed_sweep_and_permissions.sql` | Rewrites `app.sweep_followup_overdue()` to stop mutating status; new `app.sweep_followup_missed()` (pg_cron, configurable grace period); `followups.assign` permission |
| 53 | `20260101000053_fix_sweep_followup_missed_interval.sql` | Fixes `make_interval(hours => numeric)` (does not exist — `make_interval` needs an integer) surfaced by pushing 0052 to production |
| 54 | `20260101000054_followup_advisor_fixes.sql` | Same two advisor categories as 0044, now for the 10 new follow-up RPCs, plus re-fixing `search_leads`'s search_path (a `create or replace` in 0048 had silently dropped it) |
| 55 | `20260101000055_search_followups_by_id.sql` | Adds an `id::text = p_query` match to `search_followups`, mirroring `search_leads` |
| 56 | `20260101000056_payment_enums.sql` | `payment_method` gains `card`/`razorpay`; `payment_transaction_status` gains `cancelled` |
| 57 | `20260101000057_payment_ledger_and_razorpay_schema.sql` | `payments.student_course_id` becomes nullable + `organization_id`/`associate_id`/`provider`/`provider_payment_id`/`payment_link_id`/`currency`/`notes`/`updated_at`; new `razorpay_payment_links`, `payment_webhook_events`, `organization_billing_settings`, `receipts`; `student_courses` gains `organization_id`/`associate_id`/`source_lead_id`/`created_by` |
| 58 | `20260101000058_payment_ledger_rls.sql` | RLS for the four new tables; updates `payments_select` for the now-nullable `student_course_id` |
| 59 | `20260101000059_enrollment_and_payment_rpcs.sql` | `app.enroll_student()`/`public.enroll_student()` (lead-based or direct), `app.reconcile_payment()`, `app.generate_receipt()`, `public.assign_payment_link()`/`set_payment_link_status()`, `app.process_razorpay_webhook_event()` (service-role only), `app.emit_payment_event()`; extends `app.record_payment()`/`public.record_payment()` |
| 60 | `20260101000060_batch_status_and_capacity.sql` | `batches.status`/`capacity` |
| 61 | `20260101000061_fix_enroll_student_stale_return.sql` | Fixes `app.enroll_student()` returning a pre-payment `student_course` snapshot — a real bug caught by testing against production |
| 62 | `20260101000062_fix_is_admin_or_above_security_definer.sql` | Adds missing `security definer` to `app.is_admin_or_above()`/`app.is_super_admin()` — a real, pre-existing (since migration 0012) cross-cutting RLS bug affecting ~26 policies, found while testing Phase 6 |
| 63 | `20260101000063_payment_expectations_schema.sql` | New `payment_expectations` table (1:1 companion to a `followups` row via `followup_id`); `payments.reminder_generated_at` |
| 64 | `20260101000064_payment_expectations_rls.sql` | RLS for `payment_expectations` (associate-owned or org-unit admin access) |
| 65 | `20260101000065_payment_expectation_rpcs_and_sync.sql` | `app.create_payment_expectation()`/`public.create_payment_expectation()`, `app.update_payment_expectation()`/`public.update_payment_expectation()`, `public.log_whatsapp_initiated()`; extends `app.on_followup_change()` to sync status/`expected_date`/`associate_id` onto the linked expectation |
| 66 | `20260101000066_payment_next_action_and_search.sql` | Extends `app.compute_student_next_action()`/`public.get_student_next_action()` to branch on a linked expectation's amount; new `app.compute_payment_status()`, `public.get_payment_collection_summary()`, `public.search_payment_expectations()` |
| 67 | `20260101000067_payment_reminder_sweeps.sql` | Extends `app.record_payment()` (payment.recorded notification) and `app.sweep_followup_overdue()` (payment_expectation.overdue); new `app.sweep_payment_expectation_upcoming()`, `app.sweep_payment_reminders()` (the 27/28-day sweep) + their `pg_cron` schedules |
| 68 | `20260101000068_fix_payment_expectation_due_at.sql` | Fixes `app.create_payment_expectation()` setting a `due_at` that `reschedule_followup` never keeps current — a real bug caught by testing against production |
| 69 | `20260101000069_calling_enums.sql` | `call_queue_status` gains `removed`; new `call_session_status`, `call_status` |
| 70 | `20260101000070_calling_schema.sql` | New `call_sessions` table; `call_queue` gains `organization_id`/`session_id`/`skipped_at`/`removed_at`; `calls` gains `organization_id`/`associate_id`/`lead_id`/`session_id`/`queue_item_id`/`status`/`outcome`/`notes`/`recording_provider_id`; `call_attempts` gains `organization_id` |
| 71 | `20260101000071_calling_rls.sql` | RLS for `call_sessions`; corrects `call_queue`/`calls`/`call_attempts` policies to check `organization_id` (the originals predated that column and only checked `is_admin_or_above()` with no org scoping) |
| 72 | `20260101000072_calling_session_and_queue_rpcs.sql` | `app.emit_call_event()`, `app.current_call_session_id()`; `public.start_call_session()`, `get_current_call_session()`, `pause_call_session()`, `resume_call_session()`, `end_call_session()`, `reorder_call_queue()`, `skip_call_queue_item()`, `remove_call_queue_item()`, `add_lead_to_call_session()`; extends `public.bulk_add_to_call_queue()`; new `public.bulk_add_filtered_leads_to_call_queue()` |
| 73 | `20260101000073_calling_outcome_rpcs.sql` | `public.initiate_call()`, `app.apply_call_outcome_to_lead_status()`, `public.save_call_outcome()` (the SAVE & NEXT workflow) |
| 74 | `20260101000074_calling_analytics.sql` | `public.get_call_metrics()`, `public.get_admin_call_analytics()` |
| 75 | `20260101000075_fix_missing_security_definer_helpers.sql` | A first (incorrect) attempt at the bug fixed properly in 0076 — kept for the historical migration record; see 0076's comment for why this approach doesn't work and was reverted |
| 76 | `20260101000076_fix_schema_app_usage_grant.sql` | Reverts 0075's function bodies; the real fix — `grant usage on schema app to authenticated` — a real, pre-existing (since schema `app` was created) bug affecting `search_leads`/`get_lead_next_action`/`get_student_next_action`/`get_followup_work_summary` and this phase's own next-action/analytics RPCs, found while testing Phase 8 |
| 77 | `20260101000077_notification_schema.sql` | New `notification_priority` enum; `notifications` gains `priority`/`action_url`/`expires_at` + indexes; new `push_subscriptions`, `message_templates`, `associate_warnings`; `followups` gains `due_soon_notified` |
| 78 | `20260101000078_notification_rls.sql` | RLS for `push_subscriptions`/`message_templates`/`associate_warnings` |
| 79 | `20260101000079_notification_helpers.sql` | `app.notification_category()`, `app.is_notification_critical()`, `app.create_notification()` (the central notification entry point) |
| 80 | `20260101000080_notification_rpcs.sql` | `public.list_notifications()`, `get_unread_notification_count()`, `mark_notification_read()`, `mark_all_notifications_read()`, `get_notification_preferences()`, `set_notification_preference()`, `create_associate_warning()`, `list_associate_warnings()`, `list_message_templates()`, `upsert_message_template()`, `save_push_subscription()`, `remove_push_subscription()` |
| 81 | `20260101000081_notification_sweeps_and_hooks.sql` | Extends `app.reassign_lead()`, `public.commit_lead_import()`, `app.sweep_followup_overdue()`, `app.sweep_webinar_starting()`, `public.end_call_session()` to create real notifications (fixing several previously-silent gaps); new `app.sweep_followup_due_soon()` + its `pg_cron` schedule |
| 82 | `20260101000082_fix_preference_change_audit_log.sql` | Fixes `public.set_notification_preference()` logging to `activity_logs` instead of `audit_logs` — a same-session correction, not a separate bug |
| 83 | `20260101000083_grant_admin_view_to_franchise_roles.sql` | Grants `admin.view` to `franchise`/`sub_franchise` — a real, pre-existing (since migration 0020) gap found while building Phase 10's `RequireAdmin` route guard |
| 84 | `20260101000084_admin_dashboard_summary.sql` | `public.get_admin_dashboard_summary()`, `public.get_admin_attention_items()` |
| 85 | `20260101000085_business_analytics.sql` | `public.get_lead_funnel_analytics()`, `get_revenue_analytics()`, `get_collection_analytics()`, `get_source_analytics()`, `get_associate_roster()` |
| 86 | `20260101000086_admin_activity_audit_and_call_log.sql` | `public.list_organization_activity()`, `list_audit_logs()`, `list_payment_sync_issues()`, `search_call_activity()` |
| 87 | `20260101000087_revenue_trend.sql` | `public.get_revenue_trend()` |

Migrations 35–43 are Phase 4 (Webinar Management + Associate Workflow
Engine) — see [webinar-management.md](./webinar-management.md) for the full
architecture, including the complete lifecycle and why registration state
and lead state are kept independent. Migrations 45–55 are Phase 5 (Follow-up
Engine + Next Action System) — see [followup-engine.md](./followup-engine.md).
Migrations 56–62 are Phase 6 (Student Conversion + Central Razorpay Payment
Foundation) — see
[student-conversion-and-payments.md](./student-conversion-and-payments.md).
Migrations 63–68 are Phase 7 (Flexible Payment / EMI Follow-up + Collection
Engine) — see
[payment-collection-engine.md](./payment-collection-engine.md).
Migrations 69–76 are Phase 8 (Calling Engine + Auto-Dialer Workspace) — see
[calling-engine.md](./calling-engine.md).
Migrations 77–82 are Phase 9 (Notifications + Communication Center) — see
[notifications-and-communication.md](./notifications-and-communication.md).
Migrations 83–87 are Phase 10 (Admin Command Center + Business Analytics) —
see
[admin-command-center-and-analytics.md](./admin-command-center-and-analytics.md).

## Deliberate departures from the brief's literal table list

The brief said "you may adjust this schema if a better normalized
architecture is appropriate... do not blindly create unnecessary tables." A
few names in the brief became something slightly different:

- **`lead_activities`** → folded into the general-purpose `activity_logs`
  table (`entity_type = 'lead'`) instead of a separate table. Two tables
  that both mean "something happened to this lead" would just be two
  places a bug can hide.
- **`call_outcomes`** and **`payment_methods`** → Postgres `enum` types
  (`call_outcome`, `payment_method`), not reference tables. Both sets are
  fixed by product behavior today, not admin-editable; an enum gives the
  same referential safety with a simpler schema. If either ever needs to be
  admin-configurable, it's a straightforward migration to a reference table
  later.
- **`student_batches`** → there's no separate junction table; a student's
  batch is just `student_courses.batch_id`. `student_courses` already *is*
  the enrollment record, so a second junction table would only exist to
  duplicate a foreign key.
- **`courses`** and **`batches`** were added even though they weren't in the
  original list. `student_courses` needs *something* to reference for a
  course name/fee/tier and a batch's schedule/mentor — without them, every
  student would carry its own copy of "Digital Marketing Pro, ₹29,000,
  Batch 14" as free text, which is exactly the kind of duplication a
  database is supposed to prevent.
- **`payments` vs `payment_transactions`** — kept as two distinct tables on
  purpose, mirroring `calls` vs `call_attempts`: `payments` is the business
  record ("₹8,000 was paid, by UPI, for this enrollment"); `payment_transactions`
  is where a real payment gateway's raw response/retries would live once
  Razorpay is wired up. Cash payments recorded by an associate never touch
  `payment_transactions` — there's no gateway involved.

## Organizational hierarchy

`org_units` is a single self-referencing tree (`organization` → `franchise`
→ `sub_franchise`), not three separate rigid tables, so a future
reorganization (an extra layer, or a franchise moving under a different
region) is a data change, not a migration. `franchise_profiles` and
`sub_franchise_profiles` still exist as thin extension tables (contact info,
owner) exactly as the brief asked, keyed 1:1 to an `org_units` row of the
matching `node_type` (enforced by trigger, since Postgres CHECK constraints
can't subquery another table).

Every business record that needs ownership (`leads`, `students`, `followups`)
carries both a fast-path `assigned_to`/`associate_id` column *and* is
reachable through `org_unit_id` for hierarchy-based access — see
[roles-and-permissions.md](./roles-and-permissions.md) for exactly how those
two are combined in RLS.

## Lead lifecycle

```
NEW → COMMUNITY_JOINED → WEBINAR_ASSIGNED → WEBINAR_ATTENDED → CONTACTED
    → INTERESTED → FOLLOW_UP → PAYMENT_PENDING → CONVERTED
                                                → NOT_INTERESTED / NO_ANSWER / WRONG_NUMBER / LOST
```

All thirteen states from the brief exist as the `lead_status` enum. Nothing
in this schema enforces a strict linear order between the *non-terminal*
states (a lead can go from `new` straight to `interested` if that's what
actually happened on a call) — but the **terminal** transition into
`converted` is hard-blocked at the database level for any path except
`app.convert_lead_to_student()` (see `leads_guard_status_transition` trigger
in migration 13). That's the one transition the brief called out explicitly
("do not allow arbitrary invalid state transitions from the frontend"), so
it's the one enforced structurally rather than just by convention.

## Payment model

`payment_plans` + `installments` are fully configurable per enrollment —
nothing hard-codes the ₹8,000/₹6,000/₹6,000 example. `app.convert_lead_to_student`
accepts an optional `p_installments jsonb` array; pass none and the
enrollment simply has no plan yet (full payment, or a plan attached later).
`app.record_payment()` is the single write path for `payments` — it:

1. Locks the enrollment row and re-derives the remaining balance itself
   (`course_fee - amount_paid`) — never trusts a "remaining" value from the
   client.
2. Rejects the payment outright if it exceeds that balance.
3. Applies it to the targeted installment, or the oldest unpaid one.
4. Updates `student_courses.amount_paid` and flips `status` to `completed`
   once the balance reaches zero.

See `supabase/tests/database/002_payments.test.sql` for the overpayment and
double-payment-after-settlement cases this is tested against.

## Commission engine

`commission_rules` supports every axis the brief asked for: percentage or
fixed amount, per-course, per-associate, min/max slabs, effective date
ranges, and either `on_conversion` or `on_payment` as the trigger.
`app.resolve_commission_rule()` picks the *most specific* active rule
(associate+course > associate-only > course-only > org default), and
`app.calculate_commission()` explicitly returns nothing (no commission row)
if no rule applies, rather than guessing a rate.

## Activity vs. audit

Two tables, two audiences:

- `activity_logs` — the human-readable business feed ("Rahul Sharma recorded
  a ₹6,000 payment from Priya Verma"). Anyone in the organization can read
  it; it's exactly what the existing "Recent Activity" UI already renders.
- `audit_logs` — before/after JSON snapshots (`old_values`/`new_values`),
  admin-only, meant for compliance/security review rather than a feed a
  normal user would scroll through. The generic `app.audit_row_change()`
  trigger is defined but **not** attached to every table by default — attach
  it selectively (see the trigger's comment in migration 12) to the tables
  where a before/after diff actually matters, rather than doubling the
  write volume of the whole schema.
