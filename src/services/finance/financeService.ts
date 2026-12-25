import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export interface FinanceDashboardSummary {
  totalCollected: number
  collectedToday: number
  outstanding: number
  pendingCollections: number
  totalRefunds: number
  pendingRefunds: number
  commissionPending: number
  commissionTransferred: number
  studentsToolsEligible: number
  studentsToolsProvided: number
}

export async function getFinanceDashboardSummary(): Promise<FinanceDashboardSummary> {
  const { data, error } = await requireClient().rpc('get_finance_dashboard_summary')
  if (error) throw error
  const row = data as Record<string, number>
  return {
    totalCollected: Number(row.total_collected ?? 0),
    collectedToday: Number(row.collected_today ?? 0),
    outstanding: Number(row.outstanding ?? 0),
    pendingCollections: Number(row.pending_collections ?? 0),
    totalRefunds: Number(row.total_refunds ?? 0),
    pendingRefunds: Number(row.pending_refunds ?? 0),
    commissionPending: Number(row.commission_pending ?? 0),
    commissionTransferred: Number(row.commission_transferred ?? 0),
    studentsToolsEligible: Number(row.students_tools_eligible ?? 0),
    studentsToolsProvided: Number(row.students_tools_provided ?? 0),
  }
}

export interface CommissionRule {
  id: string
  rate: number
  createdBy: string | null
  createdAt: string
}

export async function getCommissionDefaultRate(): Promise<CommissionRule | null> {
  const { data, error } = await requireClient().rpc('get_commission_default_rate')
  if (error) throw error
  if (!data) return null
  const row = data as { id: string; rate: number; created_by: string | null; created_at: string }
  return { id: row.id, rate: Number(row.rate), createdBy: row.created_by, createdAt: row.created_at }
}

export async function setCommissionDefaultRate(rate: number): Promise<void> {
  const { error } = await requireClient().rpc('set_commission_default_rate', { p_rate: rate })
  if (error) throw error
}

export interface CommissionSummary {
  associateId: string
  totalCommission: number
  transferred: number
  pending: number
  reversed: number
}

export async function getCommissionSummary(associateId?: string): Promise<CommissionSummary> {
  const { data, error } = await requireClient().rpc('get_commission_summary', { p_associate_id: associateId ?? null })
  if (error) throw error
  const row = data as Record<string, unknown>
  return {
    associateId: row.associate_id as string,
    totalCommission: Number(row.total_commission ?? 0),
    transferred: Number(row.transferred ?? 0),
    pending: Number(row.pending ?? 0),
    reversed: Number(row.reversed ?? 0),
  }
}

export async function transferCommission(associateId: string, amount: number, reference?: string): Promise<void> {
  const { error } = await requireClient().rpc('transfer_commission', { p_associate_id: associateId, p_amount: amount, p_reference: reference ?? null })
  if (error) throw error
}

export interface RefundRow {
  id: string
  paymentId: string
  amount: number
  reason: string | null
  status: string
  refundedAt: string | null
}

export async function listRefundsForPayment(paymentId: string): Promise<RefundRow[]> {
  const { data, error } = await requireClient().rpc('list_refunds_for_payment', { p_payment_id: paymentId })
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    paymentId: r.payment_id as string,
    amount: Number(r.amount),
    reason: (r.reason as string) ?? null,
    status: r.status as string,
    refundedAt: (r.refunded_at as string) ?? null,
  }))
}

export interface StudentPaymentHistoryRow {
  id: string
  amount: number
  method: string
  status: string
  provider: string | null
  reference: string | null
  occurredAt: string
  refundedAmount: number
}

export interface StudentRefundHistoryRow {
  id: string
  paymentId: string
  amount: number
  reason: string | null
  status: string
  refundedAt: string | null
  refundedByName: string | null
}

export interface StudentRefundProfile {
  studentCourseId: string
  studentId: string
  studentName: string
  studentPhone: string
  studentEmail: string | null
  associateId: string | null
  associateName: string | null
  courseId: string
  courseName: string
  batchName: string | null
  courseFee: number
  totalPaid: number
  totalRefunded: number
  netPaid: number
  remaining: number
  /** What can still be refunded: money received inside the refund window. */
  refundable: number
  /** Everything received and not yet refunded, ignoring the window (what an admin may still refund). */
  refundableTotal: number
  refundableUntil: string | null
  payments: StudentPaymentHistoryRow[]
  refunds: StudentRefundHistoryRow[]
}

/** The whole "Finance -> Refunds -> select student" screen's data in one
 * call -- fee/paid/refunded/net/remaining plus complete payment AND refund
 * history, so Mark Refund never needs a second round trip to know the
 * refundable balance. Same can_access_student_course scoping every other
 * student-facing RPC already uses -- Associate/Finance/Admin/MF/SF all get
 * a naturally correct view with zero new RLS. */
export async function getStudentRefundProfile(studentCourseId: string): Promise<StudentRefundProfile | null> {
  const { data, error } = await requireClient().rpc('get_student_refund_profile', { p_student_course_id: studentCourseId })
  if (error) throw error
  if (!data) return null
  const row = data as Record<string, unknown>
  return {
    studentCourseId: row.student_course_id as string,
    studentId: row.student_id as string,
    studentName: row.student_name as string,
    studentPhone: row.student_phone as string,
    studentEmail: (row.student_email as string) ?? null,
    associateId: (row.associate_id as string) ?? null,
    associateName: (row.associate_name as string) ?? null,
    courseId: row.course_id as string,
    courseName: row.course_name as string,
    batchName: (row.batch_name as string) ?? null,
    courseFee: Number(row.course_fee ?? 0),
    totalPaid: Number(row.total_paid ?? 0),
    totalRefunded: Number(row.total_refunded ?? 0),
    netPaid: Number(row.net_paid ?? 0),
    remaining: Number(row.remaining ?? 0),
    refundable: Number(row.refundable ?? row.net_paid ?? 0),
    refundableTotal: Number(row.refundable_total ?? 0),
    refundableUntil: (row.refundable_until as string) ?? null,
    payments: ((row.payments ?? []) as Record<string, unknown>[]).map((p) => ({
      id: p.id as string,
      amount: Number(p.amount),
      method: p.method as string,
      status: p.status as string,
      provider: (p.provider as string) ?? null,
      reference: (p.reference as string) ?? null,
      occurredAt: p.occurred_at as string,
      refundedAmount: Number(p.refunded_amount ?? 0),
    })),
    refunds: ((row.refunds ?? []) as Record<string, unknown>[]).map((r) => ({
      id: r.id as string,
      paymentId: r.payment_id as string,
      amount: Number(r.amount),
      reason: (r.reason as string) ?? null,
      status: r.status as string,
      refundedAt: (r.refunded_at as string) ?? null,
      refundedByName: (r.refunded_by_name as string) ?? null,
    })),
  }
}

export type ToolsStatus = 'not_eligible' | 'eligible' | 'requested' | 'provided'

export interface ToolsStatusRow {
  studentCourseId: string
  studentId: string
  studentName: string
  studentPhone: string | null
  studentEmail: string | null
  associateId: string | null
  associateName: string | null
  courseFee: number
  amountPaid: number
  status: ToolsStatus
  eligibleAt: string | null
  requestedAt: string | null
  providedAt: string | null
  issuedItems: string | null
  issueReference: string | null
}

export async function listToolsStatus(status?: ToolsStatus): Promise<ToolsStatusRow[]> {
  const { data, error } = await requireClient().rpc('list_tools_status', { p_status: status ?? null })
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    studentCourseId: r.student_course_id as string,
    studentId: r.student_id as string,
    studentName: r.student_name as string,
    studentPhone: (r.student_phone as string) ?? null,
    studentEmail: (r.student_email as string) ?? null,
    associateId: (r.associate_id as string) ?? null,
    associateName: (r.associate_name as string) ?? null,
    courseFee: Number(r.course_fee),
    amountPaid: Number(r.amount_paid),
    status: r.status as ToolsStatus,
    eligibleAt: (r.eligible_at as string) ?? null,
    requestedAt: (r.requested_at as string) ?? null,
    providedAt: (r.provided_at as string) ?? null,
    issuedItems: (r.issued_items as string) ?? null,
    issueReference: (r.issue_reference as string) ?? null,
  }))
}

/** Finance's action: ELIGIBLE -> REQUESTED. Notifies Tools Department. */
export async function requestTools(studentCourseId: string, note?: string): Promise<void> {
  const { error } = await requireClient().rpc('request_tools', { p_student_course_id: studentCourseId, p_note: note ?? null })
  if (error) throw error
}

/** Tools Department's action: REQUESTED -> PROVIDED. */
export async function markToolsProvided(studentCourseId: string, items?: string, reference?: string): Promise<void> {
  const { error } = await requireClient().rpc('mark_tools_provided', { p_student_course_id: studentCourseId, p_note: null, p_items: items || null, p_reference: reference || null })
  if (error) throw error
}

export type RefundStatusValue = 'none' | 'partially_refunded' | 'refunded'

export interface RefundStatusRow {
  studentCourseId: string
  totalPaid: number
  totalRefunded: number
  status: RefundStatusValue
}

export async function listRefundStatus(studentCourseIds?: string[]): Promise<RefundStatusRow[]> {
  const { data, error } = await requireClient().rpc('list_refund_status', { p_student_course_ids: studentCourseIds ?? null })
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    studentCourseId: r.student_course_id as string,
    totalPaid: Number(r.total_paid),
    totalRefunded: Number(r.total_refunded),
    status: r.status as RefundStatusValue,
  }))
}

export interface CommissionDetailRow {
  commissionId: string
  studentId: string
  studentName: string
  courseId: string | null
  courseName: string | null
  paymentId: string | null
  paymentDate: string | null
  /** After refunds; the amount the commission now stands on. */
  revenueAmount: number
  grossAmount: number
  refundedAmount: number
  commissionRate: number | null
  commissionGenerated: number
  refundAdjustment: number
  netGenerated: number
  tdsAmount: number
  tdsRate: number
  netPending: number
  transferred: number
  pending: number
  status: string
  lastTransferDate: string | null
}

export interface CommissionDetailFilters {
  associateId?: string
  dateFrom?: string
  dateTo?: string
  studentId?: string
  courseId?: string
  commissionStatus?: string
  search?: string
}

export interface CommissionCourseTotal {
  courseId: string | null
  courseName: string | null
  revenue: number
  refunded: number
  generated: number
  rate: number | null
  paymentsCount: number
}

export interface CommissionDetailPage {
  total: number
  byCourse: CommissionCourseTotal[]
  totals: { refunded: number; revenue: number; generated: number; netGenerated: number; tds: number; refundAdjustment: number; transferred: number; pending: number; netPending: number }
  rows: CommissionDetailRow[]
}

/** Server-side filtered and paginated -- the browser only ever receives one
 * page. Returns the filtered totals too so summary cards match the list. */
export async function listCommissionDetails(filters: CommissionDetailFilters | undefined, page: { limit: number; offset: number }): Promise<CommissionDetailPage> {
  const { data, error } = await requireClient().rpc('list_commission_details', {
    p_associate_id: filters?.associateId ?? null,
    p_date_from: filters?.dateFrom ?? null,
    p_date_to: filters?.dateTo ?? null,
    p_student_id: filters?.studentId ?? null,
    p_course_id: filters?.courseId ?? null,
    p_commission_status: filters?.commissionStatus ?? null,
    p_search: filters?.search?.trim() || null,
    p_limit: page.limit,
    p_offset: page.offset,
  })
  if (error) throw error
  const body = (data ?? {}) as Record<string, unknown>
  const totals = (body.totals ?? {}) as Record<string, unknown>
  const rows = ((body.rows ?? []) as Record<string, unknown>[]).map((r) => ({
    commissionId: r.commission_id as string,
    studentId: r.student_id as string,
    studentName: r.student_name as string,
    courseId: (r.course_id as string) ?? null,
    courseName: (r.course_name as string) ?? null,
    paymentId: (r.payment_id as string) ?? null,
    paymentDate: (r.payment_date as string) ?? null,
    revenueAmount: Number(r.revenue_amount ?? 0),
    grossAmount: Number(r.gross_amount ?? r.revenue_amount ?? 0),
    refundedAmount: Number(r.refunded_amount ?? 0),
    commissionRate: r.commission_rate !== null && r.commission_rate !== undefined ? Number(r.commission_rate) : null,
    commissionGenerated: Number(r.commission_generated ?? 0),
    refundAdjustment: Number(r.refund_adjustment ?? 0),
    netGenerated: Number(r.net_generated ?? 0),
    tdsAmount: Number(r.tds_amount ?? 0),
    tdsRate: Number(r.tds_rate ?? 0),
    netPending: Number(r.net_pending ?? r.pending ?? 0),
    transferred: Number(r.transferred ?? 0),
    pending: Number(r.pending ?? 0),
    status: r.status as string,
    lastTransferDate: (r.last_transfer_date as string) ?? null,
  }))
  return {
    total: Number(body.total ?? 0),
    byCourse: ((body.by_course ?? []) as Record<string, unknown>[]).map((c) => ({
      courseId: (c.course_id as string) ?? null,
      courseName: (c.course_name as string) ?? null,
      revenue: Number(c.revenue ?? 0),
      refunded: Number(c.refunded ?? 0),
      generated: Number(c.generated ?? 0),
      rate: c.rate === null || c.rate === undefined ? null : Number(c.rate),
      paymentsCount: Number(c.payments_count ?? 0),
    })),
    totals: {
      refunded: Number(totals.refunded ?? 0),
      revenue: Number(totals.revenue ?? 0),
      generated: Number(totals.generated ?? 0),
      refundAdjustment: Number(totals.refund_adjustment ?? 0),
      netGenerated: Number(totals.net_generated ?? 0),
      tds: Number(totals.tds ?? 0),
      transferred: Number(totals.transferred ?? 0),
      pending: Number(totals.pending ?? 0),
      netPending: Number(totals.net_pending ?? totals.pending ?? 0),
    },
    rows,
  }
}

export interface RecordPendingPaymentInput {
  associateId: string
  amount: number
  method: string
  reference?: string
  occurredAt?: string
  studentName?: string
  studentPhone?: string
  studentEmail?: string
  notes?: string
}

export interface ToolsDepartmentDashboardSummary {
  pendingRequests: number
  requestsToday: number
  providedToday: number
  totalRequested: number
  totalProvided: number
}

export async function getToolsDepartmentDashboardSummary(): Promise<ToolsDepartmentDashboardSummary> {
  const { data, error } = await requireClient().rpc('get_tools_department_dashboard_summary')
  if (error) throw error
  const row = data as Record<string, number>
  return {
    pendingRequests: Number(row.pending_requests ?? 0),
    requestsToday: Number(row.requests_today ?? 0),
    providedToday: Number(row.provided_today ?? 0),
    totalRequested: Number(row.total_requested ?? 0),
    totalProvided: Number(row.total_provided ?? 0),
  }
}

/** Records a manual payment with NO student yet -- attributed only to an
 * associate. It flows into the same "New Payments" / unreconciled list the
 * associate already sees for Razorpay payments, and the associate completes
 * enrollment via the same existing EnrollStudentModal (brief section 15/18:
 * never a fake student record). */
/** Returns the new payment's id, so a proof can be attached to it. */
export async function recordPendingPayment(input: RecordPendingPaymentInput): Promise<string> {
  const { data, error } = await requireClient().rpc('record_pending_payment', {
    p_associate_id: input.associateId,
    p_amount: input.amount,
    p_method: input.method,
    p_reference: input.reference ?? null,
    p_occurred_at: input.occurredAt ?? null,
    p_student_name: input.studentName ?? null,
    p_student_phone: input.studentPhone ?? null,
    p_student_email: input.studentEmail ?? null,
    p_notes: input.notes ?? null,
  })
  if (error) throw error
  return (data as { id: string }).id
}
