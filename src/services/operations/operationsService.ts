/** Discounts, batch moves, refund approvals, commission payouts, GST bills, KYC
 * links, dues, ledger and reports (migrations 0146/0147). Every call is checked
 * again by the database; these only carry the values. */
import { publicOrigin } from '@/lib/publicOrigin'
import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await requireClient().rpc(fn, args)
  if (error) throw error
  return data as T
}

// ---- batches ----------------------------------------------------------------

export interface BatchOption {
  id: string
  courseId: string
  name: string
  timing: string | null
}

export async function listAllBatches(): Promise<BatchOption[]> {
  const { data, error } = await requireClient().from('batches').select('id, course_id, name, timing').order('name')
  if (error) throw error
  return (data as { id: string; course_id: string; name: string; timing: string | null }[]).map((b) => ({ id: b.id, courseId: b.course_id, name: b.name, timing: b.timing }))
}

export const transferBatch = (studentCourseId: string, batchId: string, reason: string) =>
  call<{ batch_name: string }>('transfer_batch', { p_student_course_id: studentCourseId, p_batch_id: batchId, p_reason: reason || null })

// ---- discounts --------------------------------------------------------------

export const applyDiscount = (studentCourseId: string, discount: number, reason: string) =>
  call<{ course_fee: number }>('apply_discount', { p_student_course_id: studentCourseId, p_discount: discount, p_reason: reason || null })

export interface DiscountInfo {
  listFee: number
  discount: number
  reason: string | null
}

export async function getDiscountInfo(studentCourseId: string): Promise<DiscountInfo | null> {
  const { data, error } = await requireClient().from('student_courses').select('list_fee, course_fee, discount_amount, discount_reason').eq('id', studentCourseId).maybeSingle()
  if (error) throw error
  const row = data as { list_fee: number | null; course_fee: number; discount_amount: number; discount_reason: string | null } | null
  return row ? { listFee: Number(row.list_fee ?? row.course_fee), discount: Number(row.discount_amount), reason: row.discount_reason } : null
}

// ---- refunds ----------------------------------------------------------------

export type RefundRequestStatus = 'pending_associate' | 'pending_admin' | 'pending_transfer' | 'transferred' | 'rejected' | 'cancelled' | 'expired'

export interface RefundRequest {
  id: string
  ref_code?: string
  student_course_id: string
  amount: number
  reason: string
  status: RefundRequestStatus
  /** Raised by an admin after the refund window had closed. */
  late: boolean
  requested_at: string
  requested_by: string | null
  requested_by_name: string | null
  /** First approval: the student's associate. */
  associate_by: string | null
  associate_by_name: string | null
  associate_at: string | null
  associate_note: string | null
  admin_by: string | null
  admin_by_name: string | null
  admin_at: string | null
  admin_note: string | null
  transfer_by: string | null
  transfer_by_name: string | null
  transfer_at: string | null
  transfer_note: string | null
  transfer_reference: string | null
  closed_by_name: string | null
  closed_at: string | null
  close_note: string | null
  student_id: string
  student_name: string
  student_phone: string
  student_associate_id: string | null
  course_name: string
  batch_name: string | null
  associate_name: string | null
  amount_paid: number
}

export const REFUND_STATUS_LABEL: Record<RefundRequestStatus, string> = {
  pending_associate: 'Waiting for the associate to approve',
  pending_admin: 'Waiting for admin approval',
  pending_transfer: 'Approved, waiting for finance to transfer',
  transferred: 'Refund transferred',
  rejected: 'Rejected',
  cancelled: 'Withdrawn',
  expired: 'Expired',
}

export const listRefundRequests = (status?: string, studentCourseId?: string) =>
  call<RefundRequest[]>('list_refund_requests', { p_status: status ?? null, p_student_course_id: studentCourseId ?? null })

/** late = after the refund window; only an admin may do that, and it goes straight to finance. */
export const requestRefund = (studentCourseId: string, amount: number, reason: string, late = false) =>
  call<{ status: RefundRequestStatus }>('request_refund', { p_student_course_id: studentCourseId, p_amount: amount, p_reason: reason, p_late: late })

/** Admin approves or rejects; finance may send an approved request back. */
export const decideRefund = (requestId: string, approve: boolean, note?: string) =>
  call<{ status: RefundRequestStatus }>('decide_refund', { p_request_id: requestId, p_approve: approve, p_note: note || null })

/** Finance has sent the money to the student. */
export const completeRefundTransfer = (requestId: string, reference: string, note?: string) =>
  call<{ status: RefundRequestStatus }>('complete_refund_transfer', { p_request_id: requestId, p_reference: reference, p_note: note || null })

export const cancelRefundRequest = (requestId: string) => call<unknown>('cancel_refund_request', { p_request_id: requestId })

// ---- commission -------------------------------------------------------------

export interface ProductCommissionRow {
  course_id: string
  product: string
  fee: number
  /** The percentage that applies to new payments on this product. */
  rate: number | null
  payments: number
  students: number
  revenue: number
  commission: number
  paid: number
  unpaid: number
}

export const getCommissionByProduct = (dateFrom?: string, dateTo?: string, associateId?: string) =>
  call<ProductCommissionRow[]>('commission_by_product', { p_date_from: dateFrom ?? null, p_date_to: dateTo ?? null, p_associate_id: associateId ?? null })

export type PayoutMethod = 'bank_transfer' | 'upi' | 'cash' | 'cheque'

export const PAYOUT_METHODS: { value: PayoutMethod; label: string }[] = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'upi', label: 'UPI' },
  { value: 'cash', label: 'Cash' },
  { value: 'cheque', label: 'Cheque' },
]

export interface Payout {
  id: string
  slip_number: string
  paid_at: string
  associate_id: string
  associate_name: string
  associate_code: string | null
  channel: string
  gross_amount: number
  tds_rate: number
  tds_amount: number
  net_amount: number
  method: PayoutMethod
  reference: string | null
  paid_by_name: string | null
  pan: string | null
}

export interface PayoutSlip {
  slip_number: string
  paid_at: string
  gross_amount: number
  tds_rate: number
  tds_amount: number
  net_amount: number
  method: PayoutMethod
  reference: string | null
  associate_name: string
  associate_code: string | null
  associate_phone: string | null
  associate_email: string | null
  channel: string
  franchise_name: string | null
  sub_franchise_name: string | null
  account_holder: string | null
  account_number: string | null
  ifsc: string | null
  bank_name: string | null
  upi_id: string | null
  pan: string | null
  company_name: string
  company_address: string | null
  company_gstin: string | null
  lines: { paid_on: string | null; student_name: string; course_name: string; payment_amount: number | null; commission: number }[]
}

export interface BreakupLine {
  id: string
  paid_on: string | null
  associate_id: string
  associate_name: string
  associate_code: string | null
  student_id: string
  student_name: string
  student_phone: string
  course_name: string
  batch_name: string | null
  payment_amount: number | null
  refunded: number
  rate: number | null
  commission: number
  paid: number
  unpaid: number
  status: 'Unpaid' | 'Part paid' | 'Paid' | 'Reversed' | 'To recover'
}

export const listPayouts = (dateFrom?: string, dateTo?: string, associateId?: string) =>
  call<Payout[]>('list_payouts', { p_date_from: dateFrom ?? null, p_date_to: dateTo ?? null, p_associate_id: associateId ?? null })

export const getPayoutSlip = (payoutId: string) => call<PayoutSlip | null>('payout_slip', { p_payout_id: payoutId })

export const getCommissionBreakup = (dateFrom?: string, dateTo?: string, associateId?: string) =>
  call<BreakupLine[]>('commission_breakup', { p_date_from: dateFrom ?? null, p_date_to: dateTo ?? null, p_associate_id: associateId ?? null })

export interface PayResult {
  payout_id: string
  slip_number: string
  tds_amount: number
  net_amount: number
}

export const payCommission = (associateId: string, amount: number, reference: string, method: PayoutMethod) =>
  call<PayResult>('transfer_commission', { p_associate_id: associateId, p_amount: amount, p_reference: reference || null, p_method: method })

export const payCommissionBulk = (items: { associate_id: string; amount: number; reference?: string }[], method: PayoutMethod) =>
  call<{ payouts: { id: string; slip_number: string; net_amount: number }[] }>('transfer_commission_bulk', { p_items: items, p_method: method })

export async function getTdsPercent(): Promise<number> {
  const { data, error } = await requireClient().from('organization_billing_settings').select('tds_percent').maybeSingle()
  if (error) throw error
  return Number((data as { tds_percent: number } | null)?.tds_percent ?? 2)
}

/** The standard TDS rate (an associate can have their own, set in Associate Master). Admin only. */
export async function setTdsPercent(value: number): Promise<void> {
  const client = requireClient()
  const { data: org, error: orgError } = await client.from('organizations').select('id').limit(1).single()
  if (orgError) throw orgError
  const { error } = await client
    .from('organization_billing_settings')
    .upsert({ organization_id: (org as { id: string }).id, tds_percent: value, updated_at: new Date().toISOString() }, { onConflict: 'organization_id' })
  if (error) throw error
}

/** The rate that will be used on this associate's next payout. */
export const tdsRateFor = (associateId: string) => call<number>('tds_rate_for', { p_associate_id: associateId })

export interface TdsMonthRow {
  month_start: string
  month: string
  associate_id: string
  associate_name: string
  associate_code: string | null
  pan: string | null
  payouts: number
  gross_amount: number
  tds_amount: number
  net_amount: number
}

/** Gross payout, TDS and net payout of each associate for each month. */
export const tdsByMonth = (dateFrom?: string, dateTo?: string, associateId?: string) =>
  call<TdsMonthRow[]>('tds_by_month', { p_date_from: dateFrom ?? null, p_date_to: dateTo ?? null, p_associate_id: associateId ?? null })

// ---- GST --------------------------------------------------------------------

export interface GstInvoice {
  id: string
  student_course_id: string
  student_id: string
  invoice_number: string
  invoice_date: string
  customer_name: string
  customer_phone: string | null
  customer_address: string | null
  customer_gstin: string | null
  place_state_code: string
  place_state_name: string | null
  description: string
  sac_code: string
  gst_percent: number
  inclusive: boolean
  amount_entered: number
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
  supplier_name: string
  supplier_gstin: string
  supplier_address: string
  supplier_state_code: string
  supplier_state_name: string | null
  cancelled_at: string | null
  cancel_reason: string | null
}

export const listGstInvoices = (studentCourseId?: string, dateFrom?: string, dateTo?: string) =>
  call<GstInvoice[]>('list_gst_invoices', { p_student_course_id: studentCourseId ?? null, p_date_from: dateFrom ?? null, p_date_to: dateTo ?? null })

export const issueGstInvoice = (input: {
  studentCourseId: string
  amount: number
  customerName: string
  customerAddress?: string
  customerGstin?: string
  placeStateCode?: string
  placeStateName?: string
}) =>
  call<GstInvoice>('issue_gst_invoice', {
    p_student_course_id: input.studentCourseId,
    p_amount: input.amount,
    p_customer_name: input.customerName,
    p_customer_address: input.customerAddress || null,
    p_customer_gstin: input.customerGstin || null,
    p_place_state_code: input.placeStateCode || null,
    p_place_state_name: input.placeStateName || null,
    p_description: null,
  })

export const cancelGstInvoice = (id: string, reason: string) => call<GstInvoice>('cancel_gst_invoice', { p_id: id, p_reason: reason })

// ---- KYC link ---------------------------------------------------------------

export async function createKycLink(studentId: string): Promise<{ url: string; expiresAt: string }> {
  const data = await call<{ token: string; expires_at: string }>('create_kyc_link', { p_student_id: studentId })
  const origin = publicOrigin()
  // The token goes after "#", so it never reaches a server log.
  return { url: `${origin}/kyc-upload#${data.token}`, expiresAt: data.expires_at }
}

// ---- ledger and dues --------------------------------------------------------

export interface LedgerRow {
  student_course_id: string
  course_name: string
  at: string
  particulars: string
  charge: number
  discount: number
  received: number
  refunded: number
  balance: number
  method: string | null
  reference: string | null
}

export interface Ledger {
  student: { id: string; name: string; phone: string; email: string | null }
  rows: LedgerRow[]
  totals: { charged: number; discount: number; received: number; refunded: number; balance: number }
}

export const getStudentLedger = (studentId: string) => call<Ledger | null>('student_ledger', { p_student_id: studentId })

export interface DueItem {
  kind: 'emi' | 'expected'
  ref_id: string
  student_id: string
  student_course_id: string
  student_name: string
  phone: string
  associate_name: string | null
  associate_id: string | null
  course_name: string
  batch_name: string | null
  due_date: string
  amount: number
  days_overdue: number
  balance: number
  history: { at: string; kind: string; text: string | null; by: string | null }[]
}

export const listDueCollections = (missedOnly = false) => call<DueItem[]>('due_collections', { p_missed_only: missedOnly })

// ---- reports and master data ------------------------------------------------

export type ReportRow = Record<string, string | number | boolean | null>

export const runReport = (
  report: string,
  filters: { dateFrom?: string; dateTo?: string; associateId?: string; courseId?: string; batchId?: string } = {},
) =>
  call<ReportRow[]>('business_report', {
    p_report: report,
    p_date_from: filters.dateFrom ?? null,
    p_date_to: filters.dateTo ?? null,
    p_associate_id: filters.associateId ?? null,
    p_course_id: filters.courseId ?? null,
    p_batch_id: filters.batchId ?? null,
  })

export interface AssociateMasterRow {
  user_id: string
  employee_code: string | null
  name: string
  phone: string | null
  email: string | null
  status: string
  channel: string
  franchise_name: string | null
  sub_franchise_name: string | null
  joined_date: string | null
  date_of_birth: string | null
  address: string | null
  location: string | null
  pan: string | null
  account_holder: string | null
  account_number: string | null
  ifsc: string | null
  bank_name: string | null
  upi_id: string | null
  payment_link: string | null
  /** This associate's own TDS rate; null means the standard rate. */
  tds_percent: number | null
  students: number
  leads: number
}

export const listAssociateMaster = () => call<AssociateMasterRow[]>('associate_master')

export const updateAssociateMaster = (
  userId: string,
  values: { employeeCode: string; phone: string; address: string; joinedDate: string; dateOfBirth: string; tdsPercent: string },
) =>
  call<void>('update_associate_master', {
    p_user_id: userId,
    p_employee_code: values.employeeCode || null,
    p_phone: values.phone || null,
    p_address: values.address || null,
    p_joined_date: values.joinedDate || null,
    p_date_of_birth: values.dateOfBirth || null,
    p_tds_percent: values.tdsPercent.trim() === '' ? null : Number(values.tdsPercent),
  })

export const assignAssociateCodes = () => call<number>('assign_associate_codes')

// ---- payments ---------------------------------------------------------------

export const recordStudentPayment = (input: {
  studentCourseId: string
  amount: number
  method: string
  reference?: string
  occurredAt?: string
  notes?: string
}) =>
  call<{ id: string }>('record_student_payment', {
    p_student_course_id: input.studentCourseId,
    p_amount: input.amount,
    p_method: input.method,
    p_reference: input.reference || null,
    p_occurred_at: input.occurredAt || null,
    p_notes: input.notes || null,
  })
