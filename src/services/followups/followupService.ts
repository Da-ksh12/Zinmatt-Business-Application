import { fetchAll } from '@/lib/utils'
import { supabase } from '@/lib/supabaseClient'
import { toLocalDateAndTime } from '@/lib/utils'
import type { FollowUp, FollowUpPriority, FollowUpStatus, FollowUpType, LeadNextAction, LeadStatus } from '@/data/types'
import type { FollowUpFilters, NewFollowUpInput } from '../api'

/** Row shape returned by public.search_followups() (supabase/migrations/
 * 20260101000050_followup_search_and_summary.sql). */
interface SearchFollowUpRow {
  id: string
  organization_id: string
  lead_id: string | null
  student_id: string | null
  person_name: string | null
  person_phone: string | null
  lead_webinar_id: string | null
  lead_status: LeadStatus | null
  associate_id: string | null
  created_by: string | null
  type: FollowUpType
  title: string
  description: string | null
  scheduled_at: string
  due_at: string
  priority: FollowUpPriority
  status: FollowUpStatus
  is_overdue: boolean
  completed_at: string | null
  completed_by: string | null
  outcome: string | null
  notes: string | null
  source: 'manual' | 'system_generated'
  source_entity_id: string | null
  snooze_count: number
  cancel_reason: string | null
  created_at: string
  updated_at: string
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

/** Raw `followups` table row shape, e.g. `returning *` from update_followup/
 * reschedule_followup/snooze_followup/start_followup/cancel_followup, or
 * `to_jsonb(v_followup)` from complete_followup -- unlike SearchFollowUpRow,
 * it has no person_name/phone/lead_status join. `mapRawRow` below fills those
 * in from a `base` FollowUp the caller already has in hand (its own
 * personName/phone/leadStatus can't change from one of these lifecycle
 * calls), rather than a second round trip through search_followups. */
interface RawFollowUpRow {
  id: string
  lead_id: string | null
  student_id: string | null
  associate_id: string | null
  created_by: string | null
  type: FollowUpType
  reason: string
  description: string | null
  scheduled_at: string
  due_at: string | null
  priority: FollowUpPriority
  status: FollowUpStatus
  completed_at: string | null
  completed_by: string | null
  outcome: string | null
  notes: string | null
  source: 'manual' | 'system_generated'
  source_entity_id: string | null
  snooze_count: number
  cancel_reason: string | null
  created_at: string
  updated_at: string
}

function mapRawRow(raw: RawFollowUpRow, base?: FollowUp): FollowUp {
  const { date, time } = toLocalDateAndTime(raw.scheduled_at)
  return {
    id: raw.id,
    leadId: raw.lead_id ?? undefined,
    studentId: raw.student_id ?? undefined,
    personName: base?.personName ?? '',
    phone: base?.phone ?? '',
    reason: raw.reason,
    description: raw.description ?? undefined,
    notes: raw.notes ?? undefined,
    type: raw.type,
    date,
    time,
    dueAt: raw.due_at ?? undefined,
    priority: raw.priority,
    status: raw.status,
    associateId: raw.associate_id ?? '',
    createdBy: raw.created_by ?? undefined,
    source: raw.source,
    outcome: raw.outcome ?? undefined,
    completedAt: raw.completed_at ?? undefined,
    completedBy: raw.completed_by ?? undefined,
    cancelReason: raw.cancel_reason ?? undefined,
    snoozeCount: raw.snooze_count,
    leadStatus: base?.leadStatus,
    leadWebinarId: base?.leadWebinarId,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  }
}

function mapRow(row: SearchFollowUpRow): FollowUp {
  const { date, time } = toLocalDateAndTime(row.scheduled_at)
  return {
    id: row.id,
    leadId: row.lead_id ?? undefined,
    studentId: row.student_id ?? undefined,
    personName: row.person_name ?? '',
    phone: row.person_phone ?? '',
    reason: row.title,
    description: row.description ?? undefined,
    notes: row.notes ?? undefined,
    type: row.type,
    date,
    time,
    dueAt: row.due_at,
    priority: row.priority,
    status: row.status,
    associateId: row.associate_id ?? '',
    createdBy: row.created_by ?? undefined,
    source: row.source,
    outcome: row.outcome ?? undefined,
    completedAt: row.completed_at ?? undefined,
    completedBy: row.completed_by ?? undefined,
    cancelReason: row.cancel_reason ?? undefined,
    snoozeCount: row.snooze_count,
    isOverdue: row.is_overdue,
    leadStatus: row.lead_status ?? undefined,
    leadWebinarId: row.lead_webinar_id ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Extracts the leading `CODE:` a backend RAISE EXCEPTION message is written
 * with (see docs/followup-engine.md), same convention as parseLeadErrorCode. */
export function parseFollowUpErrorCode(message: string): string | null {
  const match = /^([A-Z_]+):/.exec(message)
  return match ? match[1] : null
}

export async function searchFollowUps(filters?: FollowUpFilters): Promise<FollowUp[]> {
  const client = requireClient()
  const size = filters?.pageSize ?? 100
  const fetchPage = async (page: number) => {
    const { data, error } = await client.rpc('search_followups', {
      p_query: filters?.search || null,
      p_bucket: filters?.bucket ?? null,
      p_status: filters?.statuses?.length ? filters.statuses : null,
      p_priority: filters?.priorities?.length ? filters.priorities : null,
      p_type: filters?.types?.length ? filters.types : null,
      p_assigned_to: filters?.associateIds?.length ? filters.associateIds : filters?.associateId ? [filters.associateId] : null,
      p_lead_id: filters?.leadId ?? null,
      p_student_id: filters?.studentId ?? null,
      p_webinar_id: filters?.webinarId ?? null,
      p_sort: filters?.sort ?? 'scheduled_asc',
      p_page: page,
      p_page_size: size,
    })
    if (error) throw error
    return ((data as { followups: SearchFollowUpRow[] } | null)?.followups ?? []) as SearchFollowUpRow[]
  }
  const rows = filters?.pageSize ? await fetchPage(1) : await fetchAll((i) => fetchPage(i + 1), size)
  return rows.map(mapRow)
}

export interface FollowUpWorkSummary {
  totalActiveCount: number
  overdueCount: number
  dueTodayCount: number
  upcomingCount: number
  completedTodayCount: number
}

export async function getFollowUpWorkSummary(assignedTo?: string): Promise<FollowUpWorkSummary> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_followup_work_summary', { p_assigned_to: assignedTo ?? null })
  if (error) throw error
  const s = data as {
    total_active_count: number
    overdue_count: number
    due_today_count: number
    upcoming_count: number
    completed_today_count: number
  }
  return {
    totalActiveCount: s.total_active_count,
    overdueCount: s.overdue_count,
    dueTodayCount: s.due_today_count,
    upcomingCount: s.upcoming_count,
    completedTodayCount: s.completed_today_count,
  }
}

function toTimestamp(date: string, time: string): string {
  return new Date(`${date}T${time}:00`).toISOString()
}

export async function createFollowUp(input: NewFollowUpInput): Promise<FollowUp> {
  const client = requireClient()
  const { data, error } = await client.rpc('create_followup', {
    p_lead_id: input.leadId ?? null,
    p_student_id: input.studentId ?? null,
    p_type: input.type ?? 'general',
    p_title: input.reason,
    p_description: input.notes ?? null,
    p_scheduled_at: toTimestamp(input.date, input.time),
    p_due_at: null,
    p_priority: input.priority,
    p_assigned_to: input.associateId || null,
  })
  if (error) throw error
  // create_followup returns the new row itself. From here on it is saved, so a
  // failed re-read must not be reported as a failure -- that invites a second,
  // duplicate follow-up.
  const row = data as RawFollowUpRow
  const reloaded = await getFollowUpById(row.id).catch(() => undefined)
  return reloaded ?? mapRawRow(row, { personName: input.personName, phone: input.phone } as FollowUp)
}

export async function getFollowUpById(id: string): Promise<FollowUp | undefined> {
  const client = requireClient()
  const { data, error } = await client.rpc('search_followups', { p_query: id, p_page_size: 1 })
  if (error) throw error
  const rows = ((data as { followups: SearchFollowUpRow[] } | null)?.followups ?? []) as SearchFollowUpRow[]
  return rows[0] ? mapRow(rows[0]) : undefined
}

export async function startFollowUp(id: string, base?: FollowUp): Promise<FollowUp> {
  const { data, error } = await requireClient().rpc('start_followup', { p_id: id })
  if (error) throw error
  return mapRawRow(data as RawFollowUpRow, base)
}

export async function rescheduleFollowUp(id: string, date: string, time: string, base?: FollowUp): Promise<FollowUp> {
  const { data, error } = await requireClient().rpc('reschedule_followup', {
    p_id: id,
    p_new_scheduled_at: toTimestamp(date, time),
    p_new_due_at: null,
  })
  if (error) throw error
  return mapRawRow(data as RawFollowUpRow, base)
}

export async function snoozeFollowUp(id: string, snoozeUntil: string, base?: FollowUp): Promise<FollowUp> {
  const { data, error } = await requireClient().rpc('snooze_followup', { p_id: id, p_snooze_until: snoozeUntil })
  if (error) throw error
  return mapRawRow(data as RawFollowUpRow, base)
}

export async function cancelFollowUp(id: string, reason?: string, base?: FollowUp): Promise<FollowUp> {
  const { data, error } = await requireClient().rpc('cancel_followup', { p_id: id, p_reason: reason ?? null })
  if (error) throw error
  return mapRawRow(data as RawFollowUpRow, base)
}

export interface CompleteFollowUpInput {
  outcome: string
  notes?: string
  createNext?: boolean
  nextType?: FollowUpType
  nextScheduledAt?: string
  nextTitle?: string
}

export async function completeFollowUp(id: string, input: CompleteFollowUpInput, base?: FollowUp): Promise<{ followUp: FollowUp; nextFollowUp?: FollowUp }> {
  const client = requireClient()
  const { data, error } = await client.rpc('complete_followup', {
    p_id: id,
    p_outcome: input.outcome,
    p_notes: input.notes ?? null,
    p_create_next: input.createNext ?? false,
    p_next_type: input.nextType ?? null,
    p_next_scheduled_at: input.nextScheduledAt ?? null,
    p_next_title: input.nextTitle ?? null,
  })
  if (error) throw error
  const result = data as { followup: RawFollowUpRow; next_followup: RawFollowUpRow | null }
  return {
    followUp: mapRawRow(result.followup, base),
    nextFollowUp: result.next_followup ? mapRawRow(result.next_followup, base) : undefined,
  }
}

export interface SuggestedNextFollowUp {
  type: FollowUpType
  delayHours: number
  title: string
}

export async function suggestNextFollowUp(type: FollowUpType, outcome: string): Promise<SuggestedNextFollowUp | null> {
  const { data, error } = await requireClient().rpc('suggest_next_followup', { p_type: type, p_outcome: outcome })
  if (error) throw error
  const s = data as { type: FollowUpType; delay_hours: number; title: string } | null
  return s ? { type: s.type, delayHours: s.delay_hours, title: s.title } : null
}

type BulkResult = { success_count: number; failure_count: number; skipped_count: number; errors: unknown[] }

export async function bulkAssignFollowUps(ids: string[], assignedTo: string): Promise<BulkResult> {
  const { data, error } = await requireClient().rpc('bulk_assign_followups', { p_ids: ids, p_assigned_to: assignedTo })
  if (error) throw error
  return data as BulkResult
}

export async function bulkRescheduleFollowUps(ids: string[], newScheduledAt: string): Promise<BulkResult> {
  const { data, error } = await requireClient().rpc('bulk_reschedule_followups', { p_ids: ids, p_new_scheduled_at: newScheduledAt })
  if (error) throw error
  return data as BulkResult
}

export async function bulkCancelFollowUps(ids: string[], reason?: string): Promise<BulkResult> {
  const { data, error } = await requireClient().rpc('bulk_cancel_followups', { p_ids: ids, p_reason: reason ?? null })
  if (error) throw error
  return data as BulkResult
}

export interface ActiveFollowUpSummary {
  id: string
  reason: string
  type: FollowUpType
  scheduledAt: string
  dueAt: string | null
  priority: FollowUpPriority
}

export interface NextActionResult {
  nextAction: LeadNextAction
  activeFollowUp: ActiveFollowUpSummary | null
}

function mapActiveFollowUp(raw: Record<string, unknown> | null): ActiveFollowUpSummary | null {
  if (!raw) return null
  return {
    id: raw.id as string,
    reason: raw.reason as string,
    type: raw.type as FollowUpType,
    scheduledAt: raw.scheduled_at as string,
    dueAt: (raw.due_at as string | null) ?? null,
    priority: raw.priority as FollowUpPriority,
  }
}

export async function getLeadNextAction(leadId: string): Promise<NextActionResult> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_lead_next_action', { p_lead_id: leadId })
  if (error) throw error
  const result = data as { next_action: LeadNextAction; active_followup: Record<string, unknown> | null }
  return { nextAction: result.next_action, activeFollowUp: mapActiveFollowUp(result.active_followup) }
}

export async function getStudentNextAction(studentId: string): Promise<NextActionResult> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_student_next_action', { p_student_id: studentId })
  if (error) throw error
  const result = data as { next_action: LeadNextAction; active_followup: Record<string, unknown> | null }
  return { nextAction: result.next_action, activeFollowUp: mapActiveFollowUp(result.active_followup) }
}
