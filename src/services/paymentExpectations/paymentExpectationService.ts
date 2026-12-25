import { fetchAll } from '@/lib/utils'
import { supabase } from '@/lib/supabaseClient'
import type { FollowUpStatus, PaymentExpectation } from '@/data/types'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

/** Extracts the leading `CODE:` a backend RAISE EXCEPTION message is written
 * with, same convention as parseLeadErrorCode/parseFollowUpErrorCode/
 * parseStudentErrorCode. */
export function parsePaymentExpectationErrorCode(message: string): string | null {
  const match = /^([A-Z_]+):/.exec(message)
  return match ? match[1] : null
}

interface SearchExpectationRow {
  id: string
  student_id: string
  student_name: string | null
  student_phone: string | null
  student_course_id: string
  course_id: string
  course_name: string | null
  batch_id: string | null
  batch_name: string | null
  associate_id: string | null
  followup_id: string
  expected_amount: number | null
  expected_date: string
  status: FollowUpStatus
  reason: string | null
  notes: string | null
  is_overdue: boolean
  days_overdue: number
  last_payment_at: string | null
  created_at: string
  updated_at: string
}

function mapRow(row: SearchExpectationRow): PaymentExpectation {
  return {
    id: row.id,
    studentId: row.student_id,
    studentCourseId: row.student_course_id,
    associateId: row.associate_id ?? undefined,
    followupId: row.followup_id,
    expectedAmount: row.expected_amount ?? undefined,
    expectedDate: row.expected_date,
    status: row.status,
    reason: row.reason ?? undefined,
    notes: row.notes ?? undefined,
    isOverdue: row.is_overdue,
    daysOverdue: row.days_overdue,
    lastPaymentAt: row.last_payment_at ?? undefined,
    studentName: row.student_name ?? undefined,
    studentPhone: row.student_phone ?? undefined,
    courseId: row.course_id,
    courseName: row.course_name ?? undefined,
    batchId: row.batch_id ?? undefined,
    batchName: row.batch_name ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export interface PaymentExpectationFilters {
  bucket?: 'today' | 'overdue' | 'tomorrow' | 'upcoming_7' | 'upcoming_30' | 'all'
  statuses?: FollowUpStatus[]
  associateId?: string
  /** Overrides associateId when present -- see LeadFilters.associateIds. */
  associateIds?: string[]
  courseId?: string
  batchId?: string
  sort?: 'expected_date_asc' | 'expected_date_desc' | 'amount_desc' | 'days_overdue_desc'
  pageSize?: number
}

export async function searchPaymentExpectations(filters?: PaymentExpectationFilters): Promise<PaymentExpectation[]> {
  const client = requireClient()
  const size = filters?.pageSize ?? 100
  const fetchPage = async (page: number) => {
    const { data, error } = await client.rpc('search_payment_expectations', {
      p_bucket: filters?.bucket ?? null,
      p_status: filters?.statuses?.length ? filters.statuses : null,
      p_associate_id: filters?.associateIds?.length ? filters.associateIds : filters?.associateId ? [filters.associateId] : null,
      p_course_id: filters?.courseId ? [filters.courseId] : null,
      p_batch_id: filters?.batchId ? [filters.batchId] : null,
      p_sort: filters?.sort ?? 'expected_date_asc',
      p_page: page,
      p_page_size: size,
    })
    if (error) throw error
    return ((data as { expectations: SearchExpectationRow[] } | null)?.expectations ?? []) as SearchExpectationRow[]
  }
  const rows = filters?.pageSize ? await fetchPage(1) : await fetchAll((i) => fetchPage(i + 1), size)
  return rows.map(mapRow)
}

export interface CreatePaymentExpectationInput {
  studentCourseId: string
  expectedAmount: number
  expectedDate: string
  priority?: 'urgent' | 'high' | 'medium' | 'low'
  reason?: string
  notes?: string
}

export async function createPaymentExpectation(input: CreatePaymentExpectationInput): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('create_payment_expectation', {
    p_student_course_id: input.studentCourseId,
    p_expected_amount: input.expectedAmount,
    p_expected_date: input.expectedDate,
    p_priority: input.priority ?? 'medium',
    p_reason: input.reason || null,
    p_notes: input.notes || null,
  })
  if (error) throw error
}

export async function updatePaymentExpectation(
  id: string,
  input: { expectedAmount?: number; reason?: string; notes?: string },
): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('update_payment_expectation', {
    p_id: id,
    p_expected_amount: input.expectedAmount ?? null,
    p_reason: input.reason || null,
    p_notes: input.notes ?? null,
  })
  if (error) throw error
}

export interface PaymentCollectionSummary {
  expectedToday: number
  overdue: number
  upcoming: number
  collectedToday: number
}

export async function getPaymentCollectionSummary(associateId?: string): Promise<PaymentCollectionSummary> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_payment_collection_summary', { p_associate_id: associateId ?? null })
  if (error) throw error
  const row = data as { expected_today: number; overdue: number; upcoming: number; collected_today: number }
  return {
    expectedToday: Number(row.expected_today ?? 0),
    overdue: Number(row.overdue ?? 0),
    upcoming: Number(row.upcoming ?? 0),
    collectedToday: Number(row.collected_today ?? 0),
  }
}

export async function logWhatsappInitiated(target: { studentId?: string; leadId?: string }): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('log_whatsapp_initiated', {
    p_student_id: target.studentId ?? null,
    p_lead_id: target.leadId ?? null,
  })
  if (error) throw error
}
