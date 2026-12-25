import { Flame, Snowflake, Sun, type LucideIcon } from 'lucide-react'
import type { BadgeTone } from '@/components/ui/Badge'
import type { FollowUpPriority, FollowUpStatus, FollowUpType, LeadStatus, LeadTemperature, PaymentStatus, WebinarStatus } from '@/data/types'

export const leadStatusMeta: Record<LeadStatus, { label: string; tone: BadgeTone }> = {
  new: { label: 'New', tone: 'info' },
  community_joined: { label: 'Community Joined', tone: 'info' },
  webinar_assigned: { label: 'Webinar Assigned', tone: 'info' },
  webinar_attended: { label: 'Webinar Attended', tone: 'info' },
  contacted: { label: 'Contacted', tone: 'neutral' },
  interested: { label: 'Interested', tone: 'warning' },
  follow_up: { label: 'Follow-up', tone: 'warning' },
  payment_pending: { label: 'Payment Pending', tone: 'warning' },
  converted: { label: 'Converted', tone: 'success' },
  not_interested: { label: 'Not Interested', tone: 'danger' },
  no_answer: { label: 'No Answer', tone: 'neutral' },
  wrong_number: { label: 'Wrong Number', tone: 'danger' },
  lost: { label: 'Lost', tone: 'danger' },
}

export const temperatureMeta: Record<LeadTemperature, { label: string; tone: BadgeTone; icon: LucideIcon }> = {
  hot: { label: 'Hot', tone: 'danger', icon: Flame },
  warm: { label: 'Warm', tone: 'warning', icon: Sun },
  cold: { label: 'Cold', tone: 'info', icon: Snowflake },
}

export const paymentStatusMeta: Record<PaymentStatus, { label: string; tone: BadgeTone }> = {
  paid: { label: 'Paid', tone: 'success' },
  partial: { label: 'Partial', tone: 'warning' },
  pending: { label: 'Pending', tone: 'neutral' },
  overdue: { label: 'Overdue', tone: 'danger' },
  refunded: { label: 'Refunded', tone: 'danger' },
}

export const webinarStatusMeta: Record<WebinarStatus, { label: string; tone: BadgeTone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  published: { label: 'Published', tone: 'info' },
  upcoming: { label: 'Upcoming', tone: 'info' },
  live: { label: 'Live', tone: 'danger' },
  completed: { label: 'Completed', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  archived: { label: 'Archived', tone: 'neutral' },
}

// Matches the backend `followup_priority` / `followup_status` / `followup_type`
// enums (supabase/migrations/20260101000045_followup_enums.sql). 'overdue' is
// never written going forward (see docs/followup-engine.md) -- it is derived
// in the UI from (status in pending/in_progress and dueAt/scheduledAt < now),
// this tone is only here so an old row that still carries the legacy value
// still renders sensibly.
export const followUpPriorityMeta: Record<FollowUpPriority, { label: string; tone: BadgeTone }> = {
  urgent: { label: 'Urgent', tone: 'danger' },
  high: { label: 'High', tone: 'danger' },
  medium: { label: 'Medium', tone: 'warning' },
  low: { label: 'Low', tone: 'neutral' },
}

export const followUpStatusMeta: Record<FollowUpStatus, { label: string; tone: BadgeTone }> = {
  pending: { label: 'Pending', tone: 'info' },
  in_progress: { label: 'In Progress', tone: 'warning' },
  completed: { label: 'Completed', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  missed: { label: 'Missed', tone: 'danger' },
  snoozed: { label: 'Snoozed', tone: 'neutral' },
  overdue: { label: 'Overdue', tone: 'danger' },
}

export const followUpTypeMeta: Record<FollowUpType, { label: string }> = {
  call: { label: 'Call' },
  call_back: { label: 'Call Back' },
  whatsapp: { label: 'WhatsApp' },
  payment_reminder: { label: 'Payment Reminder' },
  emi_collection: { label: 'EMI Collection' },
  webinar_reminder: { label: 'Webinar Reminder' },
  webinar_followup: { label: 'Webinar Follow-up' },
  document_collection: { label: 'Document Collection' },
  general: { label: 'General' },
}

// Mirrors the `followup_outcomes` reference table exactly (supabase/migrations/
// 20260101000046_followup_extended_fields.sql) -- a fixed, per-type outcome
// set, not one giant enum (section 19). Duplicated here as static data (same
// as the enums above) so the outcome picker renders instantly without a round
// trip; the backend's own `guard_followup_outcome` trigger is still the real
// enforcement, this is presentation only.
export const followUpOutcomesByType: Record<FollowUpType, { code: string; label: string }[]> = {
  call: [
    { code: 'interested', label: 'Interested' },
    { code: 'call_back', label: 'Call Back' },
    { code: 'not_interested', label: 'Not Interested' },
    { code: 'no_answer', label: 'No Answer' },
    { code: 'wrong_number', label: 'Wrong Number' },
    { code: 'converted', label: 'Converted' },
  ],
  call_back: [
    { code: 'interested', label: 'Interested' },
    { code: 'call_back', label: 'Call Back' },
    { code: 'not_interested', label: 'Not Interested' },
    { code: 'no_answer', label: 'No Answer' },
    { code: 'wrong_number', label: 'Wrong Number' },
    { code: 'converted', label: 'Converted' },
  ],
  whatsapp: [
    { code: 'interested', label: 'Interested' },
    { code: 'call_back', label: 'Call Back' },
    { code: 'not_interested', label: 'Not Interested' },
    { code: 'no_answer', label: 'No Reply' },
  ],
  payment_reminder: [
    { code: 'payment_promised', label: 'Payment Promised' },
    { code: 'payment_received', label: 'Payment Received' },
    { code: 'payment_delayed', label: 'Payment Delayed' },
    { code: 'unable_to_pay', label: 'Unable to Pay' },
  ],
  emi_collection: [
    { code: 'payment_promised', label: 'Payment Promised' },
    { code: 'payment_received', label: 'Payment Received' },
    { code: 'payment_delayed', label: 'Payment Delayed' },
    { code: 'unable_to_pay', label: 'Unable to Pay' },
  ],
  webinar_reminder: [
    { code: 'attended', label: 'Attended' },
    { code: 'no_show', label: 'No Show' },
    { code: 'interested', label: 'Interested' },
    { code: 'not_interested', label: 'Not Interested' },
  ],
  webinar_followup: [
    { code: 'attended', label: 'Attended' },
    { code: 'no_show', label: 'No Show' },
    { code: 'interested', label: 'Interested' },
    { code: 'not_interested', label: 'Not Interested' },
  ],
  document_collection: [
    { code: 'received', label: 'Document Received' },
    { code: 'pending', label: 'Still Pending' },
    { code: 'not_applicable', label: 'Not Applicable' },
  ],
  general: [
    { code: 'completed', label: 'Completed' },
    { code: 'pending', label: 'Still Pending' },
    { code: 'not_applicable', label: 'Not Applicable' },
  ],
}

/** Mirrors public.suggest_next_followup() exactly (supabase/migrations/
 * 20260101000049_followup_crud_and_lifecycle.sql) -- used as the mock-mode
 * fallback so the "confirm next follow-up" UX also works disconnected;
 * when Supabase is configured, followupService.suggestNextFollowUp() calls
 * the real RPC instead of this copy. */
export function suggestNextFollowUpLocal(outcome: string): { type: FollowUpType; delayHours: number; title: string } | null {
  switch (outcome) {
    case 'interested':
      return { type: 'call', delayHours: 48, title: 'Follow up — interested' }
    case 'call_back':
      return { type: 'call_back', delayHours: 24, title: 'Callback requested' }
    case 'no_answer':
      return { type: 'call_back', delayHours: 6, title: 'Retry — no answer' }
    case 'payment_promised':
      return { type: 'payment_reminder', delayHours: 24, title: 'Payment follow-up' }
    case 'payment_delayed':
      return { type: 'payment_reminder', delayHours: 72, title: 'Payment follow-up' }
    case 'no_show':
      return { type: 'webinar_followup', delayHours: 24, title: 'Webinar no-show follow-up' }
    default:
      return null
  }
}
