import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export interface PageRequest {
  limit: number
  offset: number
}

export interface PagedResult<T> {
  total: number
  rows: T[]
}

// ---------------------------------------------------------------------------
// Payment ledger (Finance payments, Manual payments, Admin payments, Refunds,
// Associate transactions, Associate-as-seen-by-Finance drill-down).
// ---------------------------------------------------------------------------

export type RefundStatusValue = 'none' | 'partially_refunded' | 'refunded'

export interface PaymentLedgerFilters {
  dateFrom?: string
  dateTo?: string
  mainFranchiseId?: string
  subFranchiseId?: string
  associateId?: string
  studentId?: string
  courseId?: string
  method?: string
  source?: 'razorpay' | 'cashfree' | 'manual'
  status?: string
  refundStatus?: RefundStatusValue
  studentDetailsPending?: boolean
  paymentType?: 'full' | 'emi' | 'other'
  search?: string
}

export interface PaymentLedgerRow {
  paymentType: 'full' | 'emi' | 'other'
  id: string
  occurredAt: string
  amount: number
  method: string
  source: 'razorpay' | 'cashfree' | 'manual'
  sourceLabel: 'RAZORPAY' | 'CASHFREE' | 'MANUAL' | 'FINANCE MANUAL'
  status: string
  reference: string | null
  notes: string | null
  studentCourseId: string | null
  studentId: string | null
  studentName: string | null
  studentPhone: string | null
  courseName: string | null
  associateId: string | null
  associateName: string | null
  associateCode: string | null
  mainFranchiseId: string | null
  mainFranchiseName: string | null
  subFranchiseId: string | null
  subFranchiseName: string | null
  createdByName: string | null
  studentDetailsPending: boolean
  refundedAmount: number
  refundStatus: RefundStatusValue
}

export interface PaymentLedgerPage extends PagedResult<PaymentLedgerRow> {
  totalAmount: number
  totalRefunded: number
}

export async function listPaymentLedger(filters: PaymentLedgerFilters, page: PageRequest): Promise<PaymentLedgerPage> {
  const { data, error } = await requireClient().rpc('list_payment_ledger', {
    p_date_from: filters.dateFrom || null,
    p_date_to: filters.dateTo || null,
    p_main_franchise_id: filters.mainFranchiseId || null,
    p_sub_franchise_id: filters.subFranchiseId || null,
    p_associate_id: filters.associateId || null,
    p_student_id: filters.studentId || null,
    p_course_id: filters.courseId || null,
    p_method: filters.method || null,
    p_source: filters.source || null,
    p_status: filters.status || null,
    p_refund_status: filters.refundStatus || null,
    p_student_details_pending: filters.studentDetailsPending ?? null,
    p_search: filters.search?.trim() || null,
    p_limit: page.limit,
    p_offset: page.offset,
    p_payment_type: filters.paymentType || null,
  })
  if (error) throw error
  const body = (data ?? {}) as Record<string, unknown>
  return {
    total: Number(body.total ?? 0),
    totalAmount: Number(body.total_amount ?? 0),
    totalRefunded: Number(body.total_refunded ?? 0),
    rows: ((body.rows ?? []) as Record<string, unknown>[]).map((r) => ({
      id: r.id as string,
      paymentType: (r.payment_type as PaymentLedgerRow['paymentType']) ?? 'other',
      occurredAt: r.occurred_at as string,
      amount: Number(r.amount),
      method: r.method as string,
      source: r.source as 'razorpay' | 'cashfree' | 'manual',
      sourceLabel: r.source_label as PaymentLedgerRow['sourceLabel'],
      status: r.status as string,
      reference: (r.reference as string) ?? null,
      notes: (r.notes as string) ?? null,
      studentCourseId: (r.student_course_id as string) ?? null,
      studentId: (r.student_id as string) ?? null,
      studentName: (r.student_name as string) ?? null,
      studentPhone: (r.student_phone as string) ?? null,
      courseName: (r.course_name as string) ?? null,
      associateId: (r.associate_id as string) ?? null,
      associateName: (r.associate_name as string) ?? null,
      associateCode: (r.associate_code as string) ?? null,
      mainFranchiseId: (r.main_franchise_id as string) ?? null,
      mainFranchiseName: (r.main_franchise_name as string) ?? null,
      subFranchiseId: (r.sub_franchise_id as string) ?? null,
      subFranchiseName: (r.sub_franchise_name as string) ?? null,
      createdByName: (r.created_by_name as string) ?? null,
      studentDetailsPending: Boolean(r.student_details_pending),
      refundedAmount: Number(r.refunded_amount ?? 0),
      refundStatus: r.refund_status as RefundStatusValue,
    })),
  }
}

// ---------------------------------------------------------------------------
// Enrolled students (Students lists for Admin / Associate / Finance).
// ---------------------------------------------------------------------------

export type PaymentStatusValue = 'paid' | 'partial' | 'pending' | 'overdue' | 'refunded'
export type KycStatusValue = 'verified' | 'incomplete' | 'pending' | 'submitted' | 'awaiting_admin' | 'rejected'
export type ToolsStatusValue = 'not_eligible' | 'eligible' | 'requested' | 'provided'

export interface EnrolledStudentFilters {
  search?: string
  mainFranchiseId?: string
  subFranchiseId?: string
  associateId?: string
  courseId?: string
  batchId?: string
  batchTiming?: string
  paymentStatus?: PaymentStatusValue
  kycStatus?: KycStatusValue
  toolsStatus?: ToolsStatusValue
  refundStatus?: RefundStatusValue
  enrolledFrom?: string
  enrolledTo?: string
}

export interface EnrolledStudentRow {
  studentCourseId: string
  studentId: string
  studentName: string
  studentPhone: string
  studentEmail: string | null
  associateId: string | null
  associateName: string | null
  associateCode: string | null
  mainFranchiseName: string | null
  subFranchiseName: string | null
  courseId: string
  courseName: string
  batchName: string | null
  batchTiming: string | null
  enrolledDate: string
  enrollmentStatus: string
  courseFee: number
  amountPaid: number
  remaining: number
  paymentStatus: PaymentStatusValue
  kycStatus: KycStatusValue
  toolsStatus: ToolsStatusValue
  refundedAmount: number
  refundStatus: RefundStatusValue
}

export async function listEnrolledStudents(filters: EnrolledStudentFilters, page: PageRequest): Promise<PagedResult<EnrolledStudentRow>> {
  const { data, error } = await requireClient().rpc('list_enrolled_students', {
    p_search: filters.search?.trim() || null,
    p_main_franchise_id: filters.mainFranchiseId || null,
    p_sub_franchise_id: filters.subFranchiseId || null,
    p_associate_id: filters.associateId || null,
    p_course_id: filters.courseId || null,
    p_payment_status: filters.paymentStatus || null,
    p_kyc_status: filters.kycStatus || null,
    p_tools_status: filters.toolsStatus || null,
    p_refund_status: filters.refundStatus || null,
    p_enrolled_from: filters.enrolledFrom || null,
    p_enrolled_to: filters.enrolledTo || null,
    p_batch_id: filters.batchId || null,
    p_timing: filters.batchTiming || null,
    p_limit: page.limit,
    p_offset: page.offset,
  })
  if (error) throw error
  const body = (data ?? {}) as Record<string, unknown>
  return {
    total: Number(body.total ?? 0),
    rows: ((body.rows ?? []) as Record<string, unknown>[]).map((r) => ({
      studentCourseId: r.student_course_id as string,
      studentId: r.student_id as string,
      studentName: r.student_name as string,
      studentPhone: r.student_phone as string,
      studentEmail: (r.student_email as string) ?? null,
      associateId: (r.associate_id as string) ?? null,
      associateName: (r.associate_name as string) ?? null,
      associateCode: (r.associate_code as string) ?? null,
      mainFranchiseName: (r.main_franchise_name as string) ?? null,
      subFranchiseName: (r.sub_franchise_name as string) ?? null,
      courseId: r.course_id as string,
      courseName: r.course_name as string,
      batchName: (r.batch_name as string) ?? null,
      batchTiming: (r.batch_timing as string) ?? null,
      enrolledDate: r.enrolled_date as string,
      enrollmentStatus: r.enrollment_status as string,
      courseFee: Number(r.course_fee ?? 0),
      amountPaid: Number(r.amount_paid ?? 0),
      remaining: Number(r.remaining ?? 0),
      paymentStatus: r.payment_status as PaymentStatusValue,
      kycStatus: r.kyc_status as KycStatusValue,
      toolsStatus: r.tools_status as ToolsStatusValue,
      refundedAmount: Number(r.refunded_amount ?? 0),
      refundStatus: r.refund_status as RefundStatusValue,
    })),
  }
}

// ---------------------------------------------------------------------------
// Associates with hierarchy and financials.
// ---------------------------------------------------------------------------

export interface AssociateFinancialFilters {
  search?: string
  mainFranchiseId?: string
  subFranchiseId?: string
  status?: string
}

export interface AssociateFinancialRow {
  associateId: string
  name: string
  email: string
  phone: string
  avatarUrl: string | null
  employeeCode: string | null
  accountStatus: string
  joinedAt: string
  mainFranchiseName: string | null
  subFranchiseName: string | null
  studentsCount: number
  revenueCollected: number
  commissionGenerated: number
  commissionTransferred: number
  commissionPending: number
}

export async function listAssociateFinancials(filters: AssociateFinancialFilters, page: PageRequest): Promise<PagedResult<AssociateFinancialRow>> {
  const { data, error } = await requireClient().rpc('list_associate_financials', {
    p_search: filters.search?.trim() || null,
    p_main_franchise_id: filters.mainFranchiseId || null,
    p_sub_franchise_id: filters.subFranchiseId || null,
    p_status: filters.status || null,
    p_limit: page.limit,
    p_offset: page.offset,
  })
  if (error) throw error
  const body = (data ?? {}) as Record<string, unknown>
  return {
    total: Number(body.total ?? 0),
    rows: ((body.rows ?? []) as Record<string, unknown>[]).map((r) => ({
      associateId: r.associate_id as string,
      name: (r.name as string) ?? '',
      email: (r.email as string) ?? '',
      phone: (r.phone as string) ?? '',
      avatarUrl: (r.avatar_url as string) ?? null,
      employeeCode: (r.employee_code as string) ?? null,
      accountStatus: (r.account_status as string) ?? 'active',
      joinedAt: r.joined_at as string,
      mainFranchiseName: (r.main_franchise_name as string) ?? null,
      subFranchiseName: (r.sub_franchise_name as string) ?? null,
      studentsCount: Number(r.students_count ?? 0),
      revenueCollected: Number(r.revenue_collected ?? 0),
      commissionGenerated: Number(r.commission_generated ?? 0),
      commissionTransferred: Number(r.commission_transferred ?? 0),
      commissionPending: Number(r.commission_pending ?? 0),
    })),
  }
}
