export type LeadTemperature = 'hot' | 'warm' | 'cold'

// Matches the backend `lead_status` enum exactly (supabase/migrations/
// 20260101000001_extensions_and_enums.sql) -- the database rejects any value
// outside this set and any transition outside the graph in
// 20260101000028_lead_status_state_machine.sql, so the frontend type must
// mirror it 1:1, not invent its own subset. 'callback' from the pre-Phase-3
// mock data doesn't exist server-side; it mapped to 'follow_up'.
export type LeadStatus =
  | 'new'
  | 'community_joined'
  | 'webinar_assigned'
  | 'webinar_attended'
  | 'contacted'
  | 'interested'
  | 'follow_up'
  | 'payment_pending'
  | 'converted'
  | 'not_interested'
  | 'no_answer'
  | 'wrong_number'
  | 'lost'

// Matches app.compute_lead_next_action's return values exactly (supabase/
// migrations/20260101000048_next_action_engine.sql) -- the Next Action Engine
// (Phase 5) that public.search_leads()/get_lead_next_action() now compute
// this from, superseding the older app.lead_next_action (which used
// CALL_NOW/SEND_REMINDER/WAITING_FOR_RESPONSE; nothing in the frontend read
// those before this type was updated, so this is not a breaking rename).
export type LeadNextAction =
  | 'CALL'
  | 'FOLLOW_UP'
  | 'ATTEND_WEBINAR'
  | 'WEBINAR_FOLLOWUP'
  | 'COLLECT_PAYMENT'
  | 'SEND_PAYMENT_REMINDER'
  | 'WAIT'
  | 'NO_ACTION'

export interface LeadTag {
  id: string
  name: string
  color?: string | null
}

export type CourseTier = 'Basic' | 'Pro' | 'Premium'

export interface Course {
  id: string
  name: string
  tier: CourseTier
  price: number
}

export interface Associate {
  id: string
  name: string
  email: string
  phone: string
  role: 'associate' | 'admin'
  status: 'active' | 'inactive' | 'warned'
  joinedDate: string
  avatarColor: string
  avatarUrl?: string
  stats: {
    leads: number
    students: number
    revenue: number
    commission: number
    conversionRate: number
    callsMade: number
  }
}

export interface Lead {
  id: string
  name: string
  phone: string
  email: string
  source: string
  campaign: string
  status: LeadStatus
  temperature: LeadTemperature
  webinarId?: string
  batch?: string
  associateId: string
  /** Real mode only: the owner's display name, from the backend join. */
  associateName?: string
  createdDate: string
  lastContact?: string
  nextFollowUp?: string
  notes?: string
  callAttempts: number
  tags?: LeadTag[]
  nextAction?: LeadNextAction
}

// Matches the backend `webinar_status` enum (supabase/migrations/
// 20260101000035_webinar_enums.sql). 'upcoming' is a legacy value nothing
// writes anymore (see docs/webinar-management.md) but is kept here since a
// pre-Phase-4 row could still carry it.
export type WebinarStatus = 'draft' | 'published' | 'upcoming' | 'live' | 'completed' | 'cancelled' | 'archived'
export type WebinarMode = 'online' | 'offline'

// Matches `registration_status` -- a lead's state *within one webinar*,
// independent of the lead's own global `LeadStatus` (see docs/webinar-management.md,
// "webinar-specific lead state").
export type RegistrationStatus = 'invited' | 'registered' | 'confirmed' | 'attended' | 'no_show' | 'cancelled'

export interface WebinarRegistration {
  id: string
  webinarId: string
  leadId: string
  status: RegistrationStatus
  registeredAt: string
  attendedAt?: string
}

export interface Webinar {
  id: string
  title: string
  topic: string
  date: string
  time: string
  endTime?: string
  timezone?: string
  mode: WebinarMode
  platform: string
  meetingUrl?: string
  batch: string
  capacity: number
  campaign?: string
  description?: string
  status: WebinarStatus
  coverColor: string
  publishedAt?: string
  registered: number
  attended: number
  interested: number
  followUp?: number
  converted: number
  revenue: number
  isFull?: boolean
  attendanceRate?: number
  conversionRate?: number
}

export type PaymentStatus = 'paid' | 'partial' | 'pending' | 'overdue' | 'refunded'
// Values of the database's payment_method type; anything else is refused on save.
export type PaymentMode = 'online' | 'cash' | 'upi' | 'bank_transfer' | 'card' | 'razorpay'

export interface EmiInstallment {
  id: string
  label: string
  amount: number
  dueDate: string
  status: 'paid' | 'due' | 'upcoming' | 'overdue'
  paidDate?: string
  paidMode?: PaymentMode
  reference?: string
}

export interface Student {
  id: string
  name: string
  phone: string
  email: string
  courseId: string
  courseName: string
  courseTier: CourseTier
  batch: string
  associateId: string
  enrolledDate: string
  courseFee: number
  amountPaid: number
  paymentStatus: PaymentStatus
  installments: EmiInstallment[]
  progress: number
  notes?: string
  /** The enrollment (student_courses) id -- required to record a real
   * payment against this specific course once Supabase is configured (a
   * student can in principle have more than one enrollment; the mock model
   * flattens to one, so this mirrors the student's own id there). */
  studentCourseId?: string
  sourceLeadId?: string
  /** The soonest active (pending/in_progress) expected collection for this
   * enrollment, if any -- what makes compute_payment_status() able to say
   * OVERDUE instead of just "has a remaining balance" (Phase 7, brief
   * section 12). Undefined in mock mode (no expectations exist there). */
  activeExpectation?: PaymentExpectation
  /** Every course this person is enrolled in, newest first. The fields above
   * describe one of them (the newest unless another was asked for). */
  enrollments?: EnrollmentSummary[]
  /** Set when enrollment succeeded but the already-received payment could not
   * be attached to it. */
  paymentWarning?: string
  /** Set when enrolling a number already in that course: the money went to the
   * existing student and nothing new was created. */
  addedToExisting?: boolean
  /** The payment recorded by this enrollment, if money was entered. */
  recordedPaymentId?: string
}

export interface EnrollmentSummary {
  studentCourseId: string
  courseName: string
  courseFee: number
  amountPaid: number
  paymentStatus: PaymentStatus
  installments: EmiInstallment[]
}

/** An enrollment that still has money due -- something a received payment can
 * be added to. */
export interface OpenEnrollment {
  studentCourseId: string
  studentId: string
  studentName: string
  phone: string
  associateId: string
  courseName: string
  due: number
}

// Matches the backend's followup_status enum, mirrored 1:1 from the linked
// followup (Phase 7) -- NOT an EMI/installment obligation, only an optional
// expected future collection (brief section 1). 'in_progress'/'overdue' are
// never written to this field (collapsed to 'pending'/derived respectively)
// but are included here so a raw row is never a type error to read.
export type PaymentExpectationStatus = FollowUpStatus

export interface PaymentExpectation {
  id: string
  studentId: string
  studentCourseId: string
  associateId?: string
  followupId: string
  expectedAmount?: number
  expectedDate: string
  status: PaymentExpectationStatus
  reason?: string
  notes?: string
  isOverdue?: boolean
  daysOverdue?: number
  lastPaymentAt?: string
  studentName?: string
  studentPhone?: string
  courseId?: string
  courseName?: string
  batchId?: string
  batchName?: string
  createdAt?: string
  updatedAt?: string
}

export interface Transaction {
  id: string
  studentId: string
  studentName: string
  amount: number
  mode: PaymentMode
  reference?: string
  date: string
  type: 'full_payment' | 'emi' | 'partial'
  installmentLabel?: string
  associateId: string
  /** 'manual' (an associate entered it) vs 'razorpay' (synced from a
   * webhook) -- see docs/student-conversion-and-payments.md. Undefined for
   * mock-mode transactions, which are always manual. */
  provider?: 'manual' | 'razorpay'
  /** Money later given back on this payment. Revenue = amount - refunded. */
  refunded?: number
  /** Which of the student's courses this payment belongs to. */
  studentCourseId?: string
}

/** A Razorpay payment received on an associate's payment link but not yet
 * attached to any student/enrollment -- brief section 12: the associate
 * must explicitly reconcile it (Enroll Student, or attach to an existing
 * one) before it becomes part of anyone's payment history. */
export interface UnreconciledPayment {
  id: string
  amount: number
  occurredAt: string
  provider: 'manual' | 'razorpay'
  providerPaymentId?: string
  associateId: string
  payerName?: string
  payerEmail?: string
  payerPhone?: string
}

// Matches the backend `followup_priority` / `followup_status` / `followup_type`
// enums (supabase/migrations/20260101000045_followup_enums.sql). 'overdue' is
// a legacy stored value nothing writes anymore -- see docs/followup-engine.md,
// "overdue is derived, not stored" -- kept here only so an old row that still
// carries it renders sensibly; the UI derives "is this overdue" itself from
// (status in pending/in_progress and dueAt/scheduledAt < now), never from status.
export type FollowUpPriority = 'urgent' | 'high' | 'medium' | 'low'
export type FollowUpStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled' | 'missed' | 'snoozed' | 'overdue'
export type FollowUpType =
  | 'call'
  | 'call_back'
  | 'whatsapp'
  | 'payment_reminder'
  | 'emi_collection'
  | 'webinar_reminder'
  | 'webinar_followup'
  | 'document_collection'
  | 'general'

export interface FollowUp {
  id: string
  leadId?: string
  studentId?: string
  personName: string
  phone: string
  reason: string
  description?: string
  notes?: string
  type: FollowUpType
  date: string
  time: string
  dueAt?: string
  priority: FollowUpPriority
  status: FollowUpStatus
  associateId: string
  createdBy?: string
  source?: 'manual' | 'system_generated'
  outcome?: string
  completedAt?: string
  completedBy?: string
  cancelReason?: string
  snoozeCount?: number
  isOverdue?: boolean
  leadStatus?: LeadStatus
  leadWebinarId?: string
  createdAt?: string
  updatedAt?: string
}

// Matches the real `call_outcome` Postgres enum exactly (Phase 8) -- used
// uniformly by both the real backend and mockApi's fallback (CallLogEntry
// below), so there is one outcome vocabulary throughout, not two.
export type CallOutcome = 'interested' | 'call_back' | 'not_interested' | 'no_answer' | 'wrong_number' | 'converted'

export interface CallLogEntry {
  id: string
  leadId: string
  associateId: string
  timestamp: string
  outcome: CallOutcome
  notes?: string
  durationSec?: number
}

// Only ever reflects what is actually known. INITIATED is the only state
// this app ever sets itself; RINGING/CONNECTED stay reserved for a future
// real telephony provider (see callingProvider.ts) -- never fabricated.
export type CallStatus = 'initiated' | 'ringing' | 'connected' | 'ended' | 'failed' | 'no_answer' | 'cancelled'
export type CallQueueItemStatus = 'pending' | 'in_progress' | 'completed' | 'skipped' | 'removed'
export type CallSessionStatus = 'active' | 'paused' | 'completed' | 'cancelled'

export interface Call {
  id: string
  leadId: string
  sessionId?: string | null
  queueItemId?: string | null
  provider?: string | null
  providerCallId?: string | null
  status: CallStatus
  outcome?: CallOutcome | null
  notes?: string | null
  startedAt: string
  endedAt?: string | null
  /** Never fabricated -- stays undefined/null unless a real telephony provider ever supplies it. */
  durationSeconds?: number | null
  recordingUrl?: string | null
  recordingProviderId?: string | null
}

export interface CallQueueItem {
  id: string
  leadId: string
  position: number
  status: CallQueueItemStatus
  startedAt?: string | null
  completedAt?: string | null
  skippedAt?: string | null
  removedAt?: string | null
  name: string
  phone: string
  leadStatus: LeadStatus
  temperature: LeadTemperature
  webinarId?: string | null
  webinarTitle?: string | null
  sourceName?: string | null
  lastContactAt?: string | null
  nextFollowUpAt?: string | null
  callAttempts: number
  nextAction: LeadNextAction
}

export interface CallSession {
  id: string
  status: CallSessionStatus
  startedAt: string
  endedAt?: string | null
  totalQueued: number
  totalCompleted: number
  totalSkipped: number
}

export interface CallSessionSnapshot {
  session: CallSession | null
  queue: CallQueueItem[]
  current: CallQueueItem | null
  nextUp: CallQueueItem | null
  remaining: number
}

export interface CallMetrics {
  callsInitiated: number
  connected: number
  completedAttempts: number
  interested: number
  callBacks: number
  notInterested: number
  noAnswer: number
  wrongNumber: number
}

export interface AdminCallAnalytics {
  totalCalls: number
  totalAttempts: number
  byOutcome: { outcome: CallOutcome; count: number }[]
  byAssociate: { associateId: string; associateName: string; count: number }[]
  byDate: { date: string; count: number }[]
  byWebinar: { webinarId: string; webinarTitle: string; count: number }[]
}

export type ActivityAction =
  | 'lead_created'
  | 'lead_status_changed'
  | 'payment_recorded'
  | 'student_converted'
  | 'emi_updated'
  | 'associate_deactivated'
  | 'associate_activated'
  | 'warning_issued'
  | 'webinar_created'
  | 'follow_up_scheduled'
  | 'enrollment_created'
  | 'payment_reconciled'
  | 'receipt_generated'
  | 'payment_link_assigned'
  | 'payment_expectation_created'
  | 'payment_expectation_modified'
  | 'whatsapp_initiated'
  | 'call_initiated'
  | 'call_completed'
  | 'call_skipped'
  | 'call_removed_from_queue'

export interface ActivityEvent {
  id: string
  actorId: string
  actorName: string
  action: ActivityAction
  entityType: 'lead' | 'student' | 'payment' | 'associate' | 'webinar' | 'follow_up'
  entityName: string
  timestamp: string
  detail?: string
}

export interface RevenuePoint {
  label: string
  revenue: number
}

export interface FunnelStage {
  label: string
  value: number
}

// ---------------------------------------------------------------------------
// Phase 9: Notifications + Communication Center
// ---------------------------------------------------------------------------

export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent'
export type NotificationCategory = 'leads' | 'followups' | 'payments' | 'webinars' | 'calls' | 'students' | 'admin' | 'other'

export interface AppNotification {
  id: string
  type: string
  title: string
  body?: string
  entityType?: string
  entityId?: string
  actionUrl?: string
  priority: NotificationPriority
  category: NotificationCategory
  readAt?: string
  createdAt: string
  expiresAt?: string
}

/** Category -> enabled. Missing keys default to enabled=true (server-side
 * default, matches public.get_notification_preferences). */
export type NotificationPreferences = Partial<Record<Exclude<NotificationCategory, 'admin' | 'other'>, boolean>>

export interface AssociateWarning {
  id: string
  organizationId: string
  associateId: string
  title: string
  message: string
  priority: NotificationPriority
  createdBy?: string
  createdAt: string
}

export type MessageTemplateChannel = 'in_app' | 'email' | 'sms' | 'push' | 'whatsapp'

export interface MessageTemplate {
  id: string
  key: string
  name: string
  channel: MessageTemplateChannel
  body: string
  variables: string[]
  createdAt: string
  updatedAt: string
}
