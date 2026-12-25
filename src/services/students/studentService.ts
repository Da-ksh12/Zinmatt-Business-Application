import { supabase } from '@/lib/supabaseClient'
import { fetchAll, toLocalDateAndTime } from '@/lib/utils'
import type { EmiInstallment, CourseTier, OpenEnrollment, PaymentExpectationStatus, PaymentMode, PaymentStatus, Student, Transaction, UnreconciledPayment } from '@/data/types'
import type { EnrollStudentInput, RecordPaymentInput, StudentFilters } from '../api'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

/** Extracts the leading `CODE:` a backend RAISE EXCEPTION message is written
 * with (see docs/student-conversion-and-payments.md), same convention as
 * parseLeadErrorCode/parseFollowUpErrorCode. */
export function parseStudentErrorCode(message: string): string | null {
  const match = /^([A-Z_]+):/.exec(message)
  return match ? match[1] : null
}

interface ExpectationRow {
  id: string
  followup_id: string
  expected_amount: number | null
  expected_date: string
  status: string
}

interface StudentCourseRow {
  id: string
  course_id: string
  batch_id: string | null
  course_fee: number
  amount_paid: number
  enrolled_at: string
  progress_percent: number
  status: 'active' | 'completed' | 'dropped' | 'on_hold'
  courses: { name: string; tier: string | null } | null
  batches: { name: string } | null
  payment_expectations: ExpectationRow[]
  // One plan per course, so it arrives as an object (or a list on older schemas).
  payment_plans: PlanRow | PlanRow[] | null
}

interface PlanRow {
  installments: { id: string; position: number; label: string; amount: number; due_date: string; status: string; paid_at: string | null }[]
}

interface StudentRow {
  id: string
  name: string
  phone: string
  email: string | null
  associate_id: string | null
  source_lead_id: string | null
  notes: string | null
  student_courses: StudentCourseRow[]
}

const STUDENT_SELECT = `
  id, name, phone, email, associate_id, source_lead_id, notes,
  student_courses (
    id, course_id, batch_id, course_fee, amount_paid, enrolled_at, progress_percent, status,
    courses ( name, tier ),
    batches ( name ),
    payment_expectations ( id, followup_id, expected_amount, expected_date, status ),
    payment_plans ( installments ( id, position, label, amount, due_date, status, paid_at ) )
  )
`

/** Today's calendar date in Asia/Kolkata -- the same "today" app.ist_day_start()
 * uses server-side (docs/payment-collection-engine.md), computed client-side
 * via the en-CA locale's YYYY-MM-DD output rather than the browser's own
 * local timezone. */
function istToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

/** Mirrors app.compute_payment_status() (migration 0066) exactly: OVERDUE
 * requires a real pending/in_progress expectation whose expected_date has
 * passed -- never inferred from amount_paid < course_fee alone (brief
 * section 12). */
/** Paid is decided by the database (it follows the money); due and overdue
 * follow today's date. */
function instalmentsOf(sc: StudentCourseRow | undefined): EmiInstallment[] {
  const plan = Array.isArray(sc?.payment_plans) ? sc.payment_plans[0] : sc?.payment_plans
  const today = istToday()
  return [...(plan?.installments ?? [])]
    .filter((i) => i.status !== 'waived')
    .sort((a, b) => a.position - b.position)
    .map((i) => ({
      id: i.id,
      label: i.label,
      amount: i.amount,
      dueDate: i.due_date,
      status: i.status === 'paid' ? 'paid' : i.due_date < today ? 'overdue' : i.due_date === today ? 'due' : 'upcoming',
      paidDate: i.paid_at ?? undefined,
    }))
}

function derivePaymentStatus(sc: StudentCourseRow | undefined): PaymentStatus {
  if (!sc) return 'pending'
  // 'dropped' is set by the database when everything was refunded.
  if (sc.status === 'dropped' && sc.amount_paid <= 0) return 'refunded'
  if (sc.amount_paid >= sc.course_fee) return 'paid'
  const today = istToday()
  const hasOverdueExpectation = sc.payment_expectations.some(
    (pe) => (pe.status === 'pending' || pe.status === 'in_progress') && pe.expected_date < today,
  )
  if (hasOverdueExpectation || instalmentsOf(sc).some((i) => i.status === 'overdue')) return 'overdue'
  if (sc.amount_paid > 0) return 'partial'
  return 'pending'
}

function activeExpectationFor(sc: StudentCourseRow | undefined) {
  if (!sc) return undefined
  const active = sc.payment_expectations
    .filter((pe) => pe.status === 'pending' || pe.status === 'in_progress')
    .sort((a, b) => a.expected_date.localeCompare(b.expected_date))[0]
  if (!active) return undefined
  return {
    id: active.id,
    studentId: '',
    studentCourseId: sc.id,
    followupId: active.followup_id,
    expectedAmount: active.expected_amount ?? undefined,
    expectedDate: active.expected_date,
    status: active.status as PaymentExpectationStatus,
  }
}

/** One person can have several courses (the same phone number reuses the
 * student record). The flat course fields describe `studentCourseId` when
 * given, otherwise the newest; `enrollments` lists them all. */
function mapStudentRow(row: StudentRow, studentCourseId?: string): Student {
  const sorted = [...row.student_courses].sort((a, b) => new Date(b.enrolled_at).getTime() - new Date(a.enrolled_at).getTime())
  const sc = sorted.find((c) => c.id === studentCourseId) ?? sorted[0]
  return {
    enrollments: sorted.map((c) => ({
      studentCourseId: c.id,
      courseName: c.courses?.name ?? '',
      courseFee: c.course_fee,
      amountPaid: c.amount_paid,
      paymentStatus: derivePaymentStatus(c),
      installments: instalmentsOf(c),
    })),
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email ?? '',
    courseId: sc?.course_id ?? '',
    courseName: sc?.courses?.name ?? '',
    courseTier: (sc?.courses?.tier ?? 'Basic') as CourseTier,
    batch: sc?.batches?.name ?? '',
    associateId: row.associate_id ?? '',
    enrolledDate: sc ? toLocalDateAndTime(sc.enrolled_at).date : '',
    courseFee: sc?.course_fee ?? 0,
    amountPaid: sc?.amount_paid ?? 0,
    paymentStatus: derivePaymentStatus(sc),
    installments: instalmentsOf(sc),
    progress: sc?.progress_percent ?? 0,
    notes: row.notes ?? undefined,
    studentCourseId: sc?.id,
    sourceLeadId: row.source_lead_id ?? undefined,
    activeExpectation: (() => {
      const exp = activeExpectationFor(sc)
      return exp ? { ...exp, studentId: row.id } : undefined
    })(),
  }
}

export async function searchStudents(filters?: StudentFilters): Promise<Student[]> {
  const client = requireClient()
  const data = await fetchAll(async (i) => {
    let query = client.from('students').select(STUDENT_SELECT)
    if (filters?.associateIds?.length) query = query.in('associate_id', filters.associateIds)
    else if (filters?.associateId) query = query.eq('associate_id', filters.associateId)
    if (filters?.search) {
      const q = filters.search.trim()
      if (q) query = query.or(`name.ilike.%${q}%,phone.ilike.%${q}%,email.ilike.%${q}%`)
    }
    const { data: rows, error } = await query.order('created_at', { ascending: false }).order('id').range(i * 1000, i * 1000 + 999)
    if (error) throw error
    return (rows ?? []) as unknown as StudentRow[]
  }, 1000)
  let students = data.map((row) => mapStudentRow(row))
  if (filters?.paymentStatus && filters.paymentStatus !== 'all') {
    students = students.filter((s) => s.paymentStatus === filters.paymentStatus)
  }
  if (filters?.courseTier && filters.courseTier !== 'all') {
    students = students.filter((s) => s.courseTier === filters.courseTier)
  }
  return students
}

export async function getStudentById(id: string, studentCourseId?: string): Promise<Student | undefined> {
  const client = requireClient()
  const { data, error } = await client.from('students').select(STUDENT_SELECT).eq('id', id).maybeSingle()
  if (error) throw error
  return data ? mapStudentRow(data as unknown as StudentRow, studentCourseId) : undefined
}

export async function enrollStudent(input: EnrollStudentInput): Promise<Student> {
  const client = requireClient()
  // An already-received payment is attached by id, never recorded again.
  const initialPayment = input.reconcilePaymentId
    ? { payment_id: input.reconcilePaymentId }
    : input.initialPaymentAmount && input.initialPaymentAmount > 0
      ? {
          amount: input.initialPaymentAmount,
          method: input.initialPaymentMethod ?? 'cash',
          reference: input.initialPaymentReference,
        }
      : null

  const { data, error } = await client.rpc('enroll_student', {
    p_course_id: input.courseId,
    p_lead_id: input.leadId ?? null,
    // Sent for leads too: what is in the form is what gets saved.
    p_name: input.name || null,
    p_phone: input.phone || null,
    p_email: input.email || null,
    p_batch_id: input.batchId ?? null,
    p_course_fee: input.courseFee ?? null,
    p_associate_id: input.associateId || null,
    p_notes: input.notes || null,
    p_initial_payment: initialPayment,
  })
  if (error) throw error

  const result = data as { student: { id: string }; student_course: { id: string }; added_to_existing?: boolean; payment?: { id: string } | null }

  // enroll_student attaches the payment itself from migration 0137 on. Check
  // rather than assume, and never swallow a failure to attach it.
  let paymentWarning: string | undefined
  if (input.reconcilePaymentId) {
    const { data: payment, error: readError } = await client.from('payments').select('student_course_id').eq('id', input.reconcilePaymentId).single()
    if (readError || !payment?.student_course_id) {
      const { error: linkError } = await client.rpc('reconcile_payment', { p_payment_id: input.reconcilePaymentId, p_student_course_id: result.student_course.id })
      if (linkError) paymentWarning = linkError.message
    }
  }

  const student = await getStudentById(result.student.id, result.student_course.id)
  if (!student) throw new Error('Student was enrolled but could not be reloaded')
  return { ...student, paymentWarning, addedToExisting: result.added_to_existing, recordedPaymentId: input.reconcilePaymentId ? undefined : result.payment?.id }
}

export async function listOpenEnrollments(): Promise<OpenEnrollment[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('student_courses')
    .select('id, course_fee, amount_paid, courses ( name ), students!inner ( id, name, phone, associate_id )')
    .in('status', ['active', 'on_hold'])
    .order('enrolled_at', { ascending: false })
    .limit(1000)
  if (error) throw error
  return (
    (data ?? []) as unknown as {
      id: string
      course_fee: number
      amount_paid: number
      courses: { name: string } | null
      students: { id: string; name: string; phone: string; associate_id: string | null }
    }[]
  )
    .filter((r) => r.course_fee > r.amount_paid)
    .map((r) => ({
      studentCourseId: r.id,
      studentId: r.students.id,
      studentName: r.students.name,
      phone: r.students.phone,
      associateId: r.students.associate_id ?? '',
      courseName: r.courses?.name ?? '',
      due: r.course_fee - r.amount_paid,
    }))
}

interface PaymentRow {
  id: string
  amount: number
  method: PaymentMode
  reference: string | null
  occurred_at: string
  associate_id: string | null
  provider: 'manual' | 'razorpay'
  provider_payment_id: string | null
  student_course_id: string | null
  refunded_amount: number
  student_courses: { student_id: string; students: { name: string } | null } | null
}

const PAYMENT_SELECT = `
  id, amount, refunded_amount, method, reference, occurred_at, associate_id, provider, provider_payment_id, student_course_id,
  student_courses ( student_id, students ( name ) )
`

function mapPaymentRow(row: PaymentRow): Transaction {
  return {
    id: row.id,
    studentId: row.student_courses?.student_id ?? '',
    studentName: row.student_courses?.students?.name ?? '',
    amount: row.amount,
    mode: row.method,
    reference: row.reference ?? undefined,
    date: toLocalDateAndTime(row.occurred_at).date,
    type: 'partial',
    associateId: row.associate_id ?? '',
    provider: row.provider,
    refunded: Number(row.refunded_amount ?? 0),
    studentCourseId: row.student_course_id ?? undefined,
  }
}

export async function listTransactions(associateId?: string | string[], studentId?: string): Promise<Transaction[]> {
  const client = requireClient()
  // One student's payments are asked for directly, not picked out of the newest 200.
  const select = studentId ? PAYMENT_SELECT.replace('student_courses (', 'student_courses!inner (') : PAYMENT_SELECT
  const data = await fetchAll(async (i) => {
    let query = client.from('payments').select(select).not('student_course_id', 'is', null)
    if (studentId) query = query.eq('student_courses.student_id', studentId)
    if (Array.isArray(associateId)) query = query.in('associate_id', associateId)
    else if (associateId) query = query.eq('associate_id', associateId)
    const { data: rows, error } = await query.order('occurred_at', { ascending: false }).order('id').range(i * 1000, i * 1000 + 999)
    if (error) throw error
    return (rows ?? []) as unknown as PaymentRow[]
  }, 1000)
  return data.map(mapPaymentRow)
}

export async function recordPayment(input: RecordPaymentInput): Promise<Transaction> {
  const client = requireClient()
  if (!input.studentCourseId) throw new Error('studentCourseId is required to record a real payment')
  const { data, error } = await client.rpc('record_payment', {
    p_student_course_id: input.studentCourseId,
    p_amount: input.amount,
    p_method: input.mode,
    p_installment_id: input.installmentId ?? null,
    p_reference: input.reference ?? null,
  })
  if (error) throw error
  const row = data as { id: string }
  const { data: full, error: fetchError } = await client.from('payments').select(PAYMENT_SELECT).eq('id', row.id).single()
  if (fetchError) throw fetchError
  return mapPaymentRow(full as unknown as PaymentRow)
}

export async function listUnreconciledPayments(associateId?: string | string[]): Promise<UnreconciledPayment[]> {
  const client = requireClient()
  let query = client
    .from('payments')
    .select('id, amount, refunded_amount, occurred_at, provider, provider_payment_id, associate_id, payer_name, payer_email, payer_phone')
    .is('student_course_id', null)
  if (Array.isArray(associateId)) query = query.in('associate_id', associateId)
  else if (associateId) query = query.eq('associate_id', associateId)
  const { data, error } = await query.order('occurred_at', { ascending: false })
  if (error) throw error
  return (
    (data ?? []) as {
      id: string
      amount: number
      refunded_amount: number
      occurred_at: string
      provider: 'manual' | 'razorpay'
      provider_payment_id: string | null
      associate_id: string | null
      payer_name: string | null
      payer_email: string | null
      payer_phone: string | null
    }[]
  )
    // Only money still held can be attached to a student.
    .filter((r) => r.amount - r.refunded_amount > 0)
    .map((r) => ({
    id: r.id,
    amount: r.amount - r.refunded_amount,
    occurredAt: r.occurred_at,
    provider: r.provider,
    providerPaymentId: r.provider_payment_id ?? undefined,
    associateId: r.associate_id ?? '',
    payerName: r.payer_name ?? undefined,
    payerEmail: r.payer_email ?? undefined,
    payerPhone: r.payer_phone ?? undefined,
  }))
}

export async function reconcilePayment(paymentId: string, studentCourseId: string): Promise<Transaction> {
  const client = requireClient()
  const { error } = await client.rpc('reconcile_payment', { p_payment_id: paymentId, p_student_course_id: studentCourseId })
  if (error) throw error
  const { data: full, error: fetchError } = await client.from('payments').select(PAYMENT_SELECT).eq('id', paymentId).single()
  if (fetchError) throw fetchError
  return mapPaymentRow(full as unknown as PaymentRow)
}

export async function generateReceipt(paymentId: string): Promise<{ receiptNumber: string; amount: number; issuedAt: string }> {
  const client = requireClient()
  const { data, error } = await client.rpc('generate_receipt', { p_payment_id: paymentId })
  if (error) throw error
  const row = data as { receipt_number: string; amount: number; issued_at: string }
  return { receiptNumber: row.receipt_number, amount: row.amount, issuedAt: row.issued_at }
}
