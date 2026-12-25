import type {
  ActivityEvent,
  CallLogEntry,
  FollowUp,
  FollowUpPriority,
  FollowUpStatus,
  FollowUpType,
  Associate,
  Lead,
  LeadStatus,
  PaymentMode,
  RevenuePoint,
  Student,
  Transaction,
  UnreconciledPayment,
  OpenEnrollment,
  Webinar,
} from '@/data/types'

/**
 * Contract the UI is written against. `mockApi.ts` implements this today;
 * a real backend client can implement the same interface later without
 * touching any component.
 */
export type LeadSort = 'newest' | 'oldest' | 'recently_contacted' | 'least_recently_contacted' | 'next_followup' | 'name_asc' | 'name_desc'

export interface LeadFilters {
  search?: string
  status?: Lead['status'] | 'all'
  temperature?: Lead['temperature'] | 'all'
  associateId?: string
  /** Overrides associateId when present -- the Main/Sub Franchise drill-down
   * filter (OrgUnitFilterBar) resolves a whole team to their ids. */
  associateIds?: string[]
  /** The rest are applied server-side by public.search_leads() when Supabase
   * is configured (see src/services/leads/leadService.ts) -- never fetched
   * in full and filtered in the browser. */
  statuses?: LeadStatus[]
  sources?: string[]
  webinarIds?: string[]
  tagIds?: string[]
  createdAfter?: string
  sort?: LeadSort
  pageSize?: number
}

export interface StudentFilters {
  search?: string
  paymentStatus?: Student['paymentStatus'] | 'all'
  courseTier?: Student['courseTier'] | 'all'
  associateId?: string
  /** Overrides associateId when present -- see LeadFilters.associateIds. */
  associateIds?: string[]
}

export interface WebinarFilters {
  status?: Webinar['status'] | 'all'
}

export interface FollowUpFilters {
  bucket?: 'today' | 'upcoming' | 'overdue' | 'completed' | 'cancelled'
  associateId?: string
  /** Overrides associateId when present -- see LeadFilters.associateIds. */
  associateIds?: string[]
  /** The rest are applied server-side by public.search_followups() when
   * Supabase is configured (see src/services/followups/followupService.ts). */
  search?: string
  statuses?: FollowUpStatus[]
  priorities?: FollowUpPriority[]
  types?: FollowUpType[]
  leadId?: string
  studentId?: string
  webinarId?: string
  sort?: 'scheduled_asc' | 'scheduled_desc' | 'priority' | 'created_desc'
  pageSize?: number
}

export interface AssociateDashboardSummary {
  associate: Associate
  revenueThisMonth: number
  revenueGrowthPct: number
  studentsConverted: number
  studentsConvertedDelta: number
  callsMade: number
  callsMadeDelta: number
  conversionRate: number
  conversionRateDelta: number
  commissionEarned: number
  activeLeads: number
  followUpsToday: number
  emiDueThisWeek: number
  nextWebinar?: Webinar
}

export interface AdminOverviewSummary {
  totalRevenue: number
  activeStudents: number
  activeAssociates: number
  pendingEmi: number
  totalLeads: number
  conversionRate: number
}

export interface NewLeadInput {
  name: string
  phone: string
  email: string
  source: string
  campaign: string
  associateId: string
}

/** duplicate=true means no new lead was created -- existingLead* identifies
 * the one that already has this phone number instead (see
 * docs/lead-management.md, "Duplicate detection"). The caller decides
 * whether to show the existing lead or retry with force=true. */
export interface AddLeadResult {
  duplicate: boolean
  lead?: Lead
  existingLeadId?: string
  existingLeadName?: string
  existingLeadStatus?: LeadStatus
}

export interface NewWebinarInput {
  title: string
  topic: string
  date: string
  time: string
  mode: Webinar['mode']
  platform: string
  batch: string
  capacity: number
  campaign?: string
  description?: string
}

export interface RecordPaymentInput {
  studentId: string
  amount: number
  mode: PaymentMode
  reference?: string
  date: string
  installmentId?: string
  associateId: string
  /** The enrollment (student_courses) id -- required for a real payment
   * once Supabase is configured; ignored in mock mode. */
  studentCourseId?: string
}

export interface NewFollowUpInput {
  personName: string
  phone: string
  reason: string
  notes?: string
  type?: FollowUp['type']
  date: string
  time: string
  priority: FollowUp['priority']
  associateId: string
  leadId?: string
  studentId?: string
}

export interface EnrollStudentInput {
  name: string
  phone: string
  email: string
  courseId: string
  batch: string
  /** Real batches.id -- used when Supabase is configured; `batch` (the name)
   * is still what the mock-mode demo path and display use. */
  batchId?: string
  /** Confirms/overrides the course's default fee (brief section 5, "Enter/
   * confirm course fee"). Falls back to the course's own default when omitted. */
  courseFee?: number
  associateId: string
  paymentMode: 'full' | 'emi'
  /** A real initial payment entered at enrollment time -- optional (brief
   * section 5/14: enrollment with no payment must remain valid). Ignored in
   * mock mode, which instead derives a full/partial split from paymentMode. */
  initialPaymentAmount?: number
  initialPaymentMethod?: PaymentMode
  initialPaymentReference?: string
  /** Instead of entering a new amount, fold an already-received (but
   * unreconciled) Razorpay payment in as this enrollment's initial payment. */
  reconcilePaymentId?: string
  notes?: string
  leadId?: string
}

export interface ZinmattApi {
  getDashboardSummary(associateId: string): Promise<AssociateDashboardSummary>
  getAdminOverview(): Promise<AdminOverviewSummary>

  listLeads(filters?: LeadFilters): Promise<Lead[]>
  getLead(id: string): Promise<Lead | undefined>
  addLead(input: NewLeadInput, force?: boolean): Promise<AddLeadResult>
  updateLeadStatus(id: string, status: LeadStatus, notes?: string): Promise<Lead>
  updateLeadTemperature(id: string, temperature: Lead['temperature']): Promise<Lead>
  logCall(leadId: string, entry: Omit<CallLogEntry, 'id' | 'leadId' | 'timestamp'>): Promise<Lead>

  listWebinars(filters?: WebinarFilters): Promise<Webinar[]>
  getWebinar(id: string): Promise<Webinar | undefined>
  addWebinar(input: NewWebinarInput): Promise<Webinar>

  listStudents(filters?: StudentFilters): Promise<Student[]>
  getStudent(id: string, studentCourseId?: string): Promise<Student | undefined>
  listOpenEnrollments(): Promise<OpenEnrollment[]>
  enrollStudent(input: EnrollStudentInput): Promise<Student>

  listTransactions(associateId?: string | string[], studentId?: string): Promise<Transaction[]>
  recordPayment(input: RecordPaymentInput): Promise<Transaction>

  /** Razorpay payments received on an associate's payment link but not yet
   * attached to any student (brief section 12) -- empty in mock mode. */
  listUnreconciledPayments(associateId?: string | string[]): Promise<UnreconciledPayment[]>
  /** Attaches an unreconciled payment to an existing enrollment -- the
   * associate's explicit "this belongs to this student" action. */
  reconcilePayment(paymentId: string, studentCourseId: string): Promise<Transaction>
  generateReceipt(paymentId: string): Promise<{ receiptNumber: string; amount: number; issuedAt: string }>

  listFollowUps(filters?: FollowUpFilters): Promise<FollowUp[]>
  addFollowUp(input: NewFollowUpInput): Promise<FollowUp>
  /** outcome must be one of followUpOutcomesByType[followUp.type] (src/lib/status.ts)
   * -- the backend rejects anything else (INVALID_OUTCOME). next* fields are only
   * used when options.createNext is true, which only ever happens after the
   * associate explicitly confirms a suggested next follow-up -- never silently. */
  completeFollowUp(
    id: string,
    outcome: string,
    notes?: string,
    options?: { createNext?: boolean; nextType?: FollowUp['type']; nextScheduledAt?: string; nextTitle?: string },
  ): Promise<{ followUp: FollowUp; nextFollowUp?: FollowUp }>
  startFollowUp(id: string): Promise<FollowUp>
  rescheduleFollowUp(id: string, date: string, time: string): Promise<FollowUp>
  snoozeFollowUp(id: string, snoozeUntil: string): Promise<FollowUp>
  cancelFollowUp(id: string, reason?: string): Promise<FollowUp>

  listAssociates(): Promise<Associate[]>
  getAssociate(id: string): Promise<Associate | undefined>
  setAssociateStatus(id: string, status: Associate['status'], adminId: string, reason?: string): Promise<Associate>
  listActivity(limit?: number): Promise<ActivityEvent[]>
  getRevenueTrend(): Promise<RevenuePoint[]>
  getWebinarPerformance(): Promise<{ label: string; revenue: number; registered: number; attended: number; converted: number }[]>
}
