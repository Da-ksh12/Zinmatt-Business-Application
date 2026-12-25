import { supabase } from '@/lib/supabaseClient'
import type { PageRequest, PagedResult } from '@/services/lists/listService'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

const num = (v: unknown) => Number(v ?? 0)
const str = (v: unknown) => (v as string | null) ?? null

// ---- money activity --------------------------------------------------------

export type ActivityType = 'payment' | 'refund' | 'transfer'

export interface ActivityFilters {
  dateFrom?: string
  dateTo?: string
  associateId?: string
  type?: ActivityType
  search?: string
}

export interface ActivityRow {
  id: string
  type: ActivityType
  happenedAt: string
  amount: number
  method: string | null
  reference: string | null
  studentName: string | null
  studentPhone: string | null
  courseName: string | null
  associateName: string | null
  employeeCode: string | null
  channel: string
  franchiseName: string | null
  subFranchiseName: string | null
  reason: string | null
  doneBy: string | null
}

export interface ActivityPage extends PagedResult<ActivityRow> {
  totals: { received: number; refunded: number; transferred: number }
}

/** Payments, refunds and commission transfers in one list, scoped by the
 * database to what the signed-in person may see. */
export async function listMoneyActivity(filters: ActivityFilters, page: PageRequest): Promise<ActivityPage> {
  const { data, error } = await requireClient().rpc('money_activity', {
    p_date_from: filters.dateFrom || null,
    p_date_to: filters.dateTo || null,
    p_associate_id: filters.associateId || null,
    p_type: filters.type || null,
    p_search: filters.search?.trim() || null,
    p_limit: page.limit,
    p_offset: page.offset,
  })
  if (error) throw error
  const body = (data ?? {}) as Record<string, unknown>
  const totals = (body.totals ?? {}) as Record<string, unknown>
  return {
    total: num(body.total),
    totals: { received: num(totals.received), refunded: num(totals.refunded), transferred: num(totals.transferred) },
    rows: ((body.rows ?? []) as Record<string, unknown>[]).map((r) => ({
      id: `${r.type}-${r.id}`,
      type: r.type as ActivityType,
      happenedAt: r.happened_at as string,
      amount: num(r.amount),
      method: str(r.method),
      reference: str(r.reference),
      studentName: str(r.student_name),
      studentPhone: str(r.student_phone),
      courseName: str(r.course_name),
      associateName: str(r.associate_name),
      employeeCode: str(r.employee_code),
      channel: (r.channel as string) ?? 'Direct associate',
      franchiseName: str(r.franchise_name),
      subFranchiseName: str(r.sub_franchise_name),
      reason: str(r.reason),
      doneBy: str(r.done_by),
    })),
  }
}

// ---- commission statement ----------------------------------------------------

export interface BankDetails {
  accountHolder: string | null
  accountNumber: string | null
  ifsc: string | null
  bankName: string | null
  upiId: string | null
  pan: string | null
}

export interface StatementRow extends BankDetails {
  associateId: string
  name: string
  employeeCode: string | null
  phone: string | null
  channel: string
  franchiseName: string | null
  subFranchiseName: string | null
  students: number
  received: number
  refunded: number
  revenue: number
  commission: number
  tds: number
  netAfterTds: number
  transferred: number
  pending: number
  /** The TDS rate that applies to this associate (their own, or the standard one). */
  tdsRate: number
  /** TDS actually taken off payouts, and what reached the bank. */
  tdsDeducted: number
  netPaid: number
}

export interface Statement {
  tdsPercent: number
  rows: StatementRow[]
  totals: { received: number; refunded: number; revenue: number; commission: number; tds: number; netAfterTds: number; transferred: number; pending: number; tdsDeducted: number; netPaid: number }
}

function mapBank(r: Record<string, unknown>): BankDetails {
  return {
    accountHolder: str(r.account_holder),
    accountNumber: str(r.account_number),
    ifsc: str(r.ifsc),
    bankName: str(r.bank_name),
    upiId: str(r.upi_id),
    pan: str(r.pan),
  }
}

export async function getCommissionStatement(filters: { dateFrom?: string; dateTo?: string; associateId?: string }): Promise<Statement> {
  const { data, error } = await requireClient().rpc('commission_statement', {
    p_date_from: filters.dateFrom || null,
    p_date_to: filters.dateTo || null,
    p_associate_id: filters.associateId || null,
  })
  if (error) throw error
  const body = (data ?? {}) as Record<string, unknown>
  const t = (body.totals ?? {}) as Record<string, unknown>
  return {
    tdsPercent: num(body.tds_percent),
    totals: {
      tdsDeducted: num(t.tds_deducted),
      netPaid: num(t.net_paid),
      received: num(t.received),
      refunded: num(t.refunded),
      revenue: num(t.revenue),
      commission: num(t.commission),
      tds: num(t.tds),
      netAfterTds: num(t.net_after_tds),
      transferred: num(t.transferred),
      pending: num(t.pending),
    },
    rows: ((body.rows ?? []) as Record<string, unknown>[]).map((r) => ({
      associateId: r.associate_id as string,
      name: (r.name as string) ?? '',
      employeeCode: str(r.employee_code),
      phone: str(r.phone),
      channel: (r.channel as string) ?? 'Direct associate',
      franchiseName: str(r.franchise_name),
      subFranchiseName: str(r.sub_franchise_name),
      students: num(r.students),
      received: num(r.received),
      refunded: num(r.refunded),
      revenue: num(r.revenue),
      commission: num(r.commission),
      tds: num(r.tds),
      netAfterTds: num(r.net_after_tds),
      transferred: num(r.transferred),
      pending: num(r.pending),
      tdsRate: num(r.tds_rate),
      tdsDeducted: num(r.tds_deducted),
      netPaid: num(r.net_paid),
      ...mapBank(r),
    })),
  }
}

// ---- bank details --------------------------------------------------------------

export async function getBankDetails(userId: string): Promise<BankDetails | null> {
  const { data, error } = await requireClient().from('associate_bank_accounts').select('*').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data ? mapBank(data as Record<string, unknown>) : null
}

export async function saveBankDetails(userId: string, d: Record<keyof BankDetails, string>): Promise<void> {
  const { error } = await requireClient().rpc('save_bank_account', {
    p_user_id: userId,
    p_account_holder: d.accountHolder,
    p_account_number: d.accountNumber,
    p_ifsc: d.ifsc,
    p_bank_name: d.bankName,
    p_upi_id: d.upiId,
    p_pan: d.pan,
  })
  if (error) throw error
}

// ---- course commission rates -------------------------------------------------

/** course id -> its own rate. Courses not listed use the default. */
export async function getCourseRates(): Promise<Record<string, number>> {
  const { data, error } = await requireClient().from('commission_rules').select('course_id, rate').eq('is_active', true).is('associate_id', null).not('course_id', 'is', null)
  if (error) throw error
  return Object.fromEntries(((data ?? []) as { course_id: string; rate: number }[]).map((r) => [r.course_id, Number(r.rate)]))
}

export async function setCourseRate(courseId: string, rate: number | null): Promise<void> {
  const { error } = await requireClient().rpc('set_course_commission_rate', { p_course_id: courseId, p_rate: rate })
  if (error) throw error
}

// ---- instalment plans ------------------------------------------------------------

export async function createInstalmentPlan(studentCourseId: string, firstDue: string, amounts: number[]): Promise<void> {
  const { error } = await requireClient().rpc('create_installment_plan', { p_student_course_id: studentCourseId, p_first_due: firstDue, p_amounts: amounts })
  if (error) throw error
}

export async function cancelInstalmentPlan(studentCourseId: string): Promise<void> {
  const { error } = await requireClient().rpc('cancel_installment_plan', { p_student_course_id: studentCourseId })
  if (error) throw error
}

// ---- student notes ----------------------------------------------------------------

export interface StudentNote {
  id: string
  text: string
  date: string
  author: string
}

export async function listStudentNotes(studentId: string): Promise<StudentNote[]> {
  const { data, error } = await requireClient()
    .from('student_notes')
    .select('id, body, created_at, profiles ( full_name )')
    .eq('student_id', studentId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return ((data ?? []) as unknown as { id: string; body: string; created_at: string; profiles: { full_name: string } | null }[]).map((n) => ({
    id: n.id,
    text: n.body,
    date: n.created_at,
    author: n.profiles?.full_name ?? 'Team',
  }))
}

export async function addStudentNote(studentId: string, organizationId: string, authorId: string, text: string): Promise<void> {
  const { error } = await requireClient().from('student_notes').insert({ student_id: studentId, organization_id: organizationId, author_id: authorId, body: text })
  if (error) throw error
}
