import { supabase } from '@/lib/supabaseClient'
import type {
  AdminCallAnalytics,
  Call,
  CallMetrics,
  CallOutcome,
  CallQueueItem,
  CallSession,
  CallSessionSnapshot,
} from '@/data/types'
import type { LeadStatus, LeadTemperature, FollowUpPriority, FollowUpType } from '@/data/types'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

/** Same convention as parseLeadErrorCode/parsePaymentExpectationErrorCode. */
export function parseCallErrorCode(message: string): string | null {
  const match = /^([A-Z_]+):/.exec(message)
  return match ? match[1] : null
}

interface QueueItemRow {
  id: string
  lead_id: string
  position: number
  status: CallQueueItem['status']
  started_at: string | null
  completed_at: string | null
  skipped_at: string | null
  removed_at: string | null
  name: string
  phone: string
  lead_status: LeadStatus
  temperature: LeadTemperature
  webinar_id: string | null
  webinar_title: string | null
  source_name: string | null
  last_contact_at: string | null
  next_follow_up_at: string | null
  call_attempts: number
  next_action: CallQueueItem['nextAction']
}

function mapQueueItem(row: QueueItemRow): CallQueueItem {
  return {
    id: row.id,
    leadId: row.lead_id,
    position: row.position,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    skippedAt: row.skipped_at,
    removedAt: row.removed_at,
    name: row.name,
    phone: row.phone,
    leadStatus: row.lead_status,
    temperature: row.temperature,
    webinarId: row.webinar_id,
    webinarTitle: row.webinar_title,
    sourceName: row.source_name,
    lastContactAt: row.last_contact_at,
    nextFollowUpAt: row.next_follow_up_at,
    callAttempts: row.call_attempts,
    nextAction: row.next_action,
  }
}

interface SessionRow {
  id: string
  status: CallSession['status']
  started_at: string
  ended_at: string | null
  total_queued: number
  total_completed: number
  total_skipped: number
}

function mapSession(row: SessionRow | null): CallSession | null {
  if (!row) return null
  return {
    id: row.id,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    totalQueued: row.total_queued,
    totalCompleted: row.total_completed,
    totalSkipped: row.total_skipped,
  }
}

interface SnapshotResponse {
  session: SessionRow | null
  queue: QueueItemRow[]
  current: QueueItemRow | null
  next_up: QueueItemRow | null
  remaining: number
}

function mapSnapshot(data: SnapshotResponse): CallSessionSnapshot {
  return {
    session: mapSession(data.session),
    queue: (data.queue ?? []).map(mapQueueItem),
    current: data.current ? mapQueueItem(data.current) : null,
    nextUp: data.next_up ? mapQueueItem(data.next_up) : null,
    remaining: data.remaining ?? 0,
  }
}

interface CallRow {
  id: string
  lead_id: string
  session_id: string | null
  queue_item_id: string | null
  provider: string | null
  provider_call_id: string | null
  status: Call['status']
  outcome: CallOutcome | null
  notes: string | null
  started_at: string
  ended_at: string | null
  duration_seconds: number | null
  recording_url: string | null
  recording_provider_id: string | null
}

function mapCall(row: CallRow): Call {
  return {
    id: row.id,
    leadId: row.lead_id,
    sessionId: row.session_id,
    queueItemId: row.queue_item_id,
    provider: row.provider,
    providerCallId: row.provider_call_id,
    status: row.status,
    outcome: row.outcome,
    notes: row.notes,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: row.duration_seconds,
    recordingUrl: row.recording_url,
    recordingProviderId: row.recording_provider_id,
  }
}

export async function getCurrentCallSession(): Promise<CallSessionSnapshot> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_current_call_session')
  if (error) throw error
  return mapSnapshot(data as SnapshotResponse)
}

export async function startCallSession(): Promise<CallSessionSnapshot> {
  const client = requireClient()
  const { data, error } = await client.rpc('start_call_session')
  if (error) throw error
  return mapSnapshot(data as SnapshotResponse)
}

export async function pauseCallSession(sessionId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('pause_call_session', { p_session_id: sessionId })
  if (error) throw error
}

export async function resumeCallSession(sessionId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('resume_call_session', { p_session_id: sessionId })
  if (error) throw error
}

export async function endCallSession(sessionId: string): Promise<CallSession | null> {
  const client = requireClient()
  const { data, error } = await client.rpc('end_call_session', { p_session_id: sessionId })
  if (error) throw error
  return mapSession(data as SessionRow)
}

export async function reorderCallQueue(sessionId: string, orderedQueueItemIds: string[]): Promise<CallSessionSnapshot> {
  const client = requireClient()
  const { data, error } = await client.rpc('reorder_call_queue', {
    p_session_id: sessionId,
    p_ordered_queue_item_ids: orderedQueueItemIds,
  })
  if (error) throw error
  return mapSnapshot(data as SnapshotResponse)
}

export async function skipCallQueueItem(queueItemId: string): Promise<CallSessionSnapshot> {
  const client = requireClient()
  const { data, error } = await client.rpc('skip_call_queue_item', { p_queue_item_id: queueItemId })
  if (error) throw error
  return mapSnapshot(data as SnapshotResponse)
}

export async function removeCallQueueItem(queueItemId: string): Promise<CallSessionSnapshot> {
  const client = requireClient()
  const { data, error } = await client.rpc('remove_call_queue_item', { p_queue_item_id: queueItemId })
  if (error) throw error
  return mapSnapshot(data as SnapshotResponse)
}

export async function addLeadToCallSession(sessionId: string, leadId: string): Promise<CallSessionSnapshot> {
  const client = requireClient()
  const { data, error } = await client.rpc('add_lead_to_call_session', { p_session_id: sessionId, p_lead_id: leadId })
  if (error) throw error
  return mapSnapshot(data as SnapshotResponse)
}

/** Brief section 3 -- "Add to Dialer" for one or several explicitly-selected leads. */
export async function bulkAddToCallQueue(leadIds: string[]): Promise<{ successCount: number; skippedCount: number }> {
  const client = requireClient()
  const { data, error } = await client.rpc('bulk_add_to_call_queue', { p_lead_ids: leadIds })
  if (error) throw error
  const row = data as { success_count: number; skipped_count: number }
  return { successCount: row.success_count ?? 0, skippedCount: row.skipped_count ?? 0 }
}

export interface FilteredDialerInput {
  query?: string
  statuses?: LeadStatus[]
  temperatures?: LeadTemperature[]
  sourceIds?: string[]
  assignedTo?: string[]
  webinarIds?: string[]
  tagIds?: string[]
  limit?: number
}

/** Brief section 12 -- "select all filtered leads -> Add to Dialer" without ever loading them into the browser. */
export async function bulkAddFilteredLeadsToCallQueue(input: FilteredDialerInput): Promise<{ successCount: number; capped: boolean }> {
  const client = requireClient()
  const { data, error } = await client.rpc('bulk_add_filtered_leads_to_call_queue', {
    p_query: input.query || null,
    p_status: input.statuses?.length ? input.statuses : null,
    p_temperature: input.temperatures?.length ? input.temperatures : null,
    p_source_id: input.sourceIds?.length ? input.sourceIds : null,
    p_assigned_to: input.assignedTo?.length ? input.assignedTo : null,
    p_webinar_id: input.webinarIds?.length ? input.webinarIds : null,
    p_tag_ids: input.tagIds?.length ? input.tagIds : null,
    p_limit: input.limit ?? 500,
  })
  if (error) throw error
  const row = data as { success_count: number; capped: boolean }
  return { successCount: row.success_count ?? 0, capped: Boolean(row.capped) }
}

/** Opens the device dialer via NativeDeviceProvider and records CALL_INITIATED -- never CONNECTED. */
export async function initiateCall(leadId: string, sessionId?: string | null, queueItemId?: string | null): Promise<Call> {
  const client = requireClient()
  const { data, error } = await client.rpc('initiate_call', {
    p_lead_id: leadId,
    p_session_id: sessionId ?? null,
    p_queue_item_id: queueItemId ?? null,
  })
  if (error) throw error
  return mapCall(data as CallRow)
}

export interface SaveCallOutcomeInput {
  leadId: string
  outcome: CallOutcome
  notes?: string
  callId?: string | null
  queueItemId?: string | null
  createFollowup?: boolean
  nextType?: FollowUpType
  nextScheduledAt?: string
  priority?: FollowUpPriority
}

export interface SaveCallOutcomeResult {
  session: CallSessionSnapshot
  followupCreated: boolean
  proceedToEnrollment: boolean
  nextAction: string
}

/** The whole SAVE / SAVE & NEXT workflow in one round trip (brief section 6). */
export async function saveCallOutcome(input: SaveCallOutcomeInput): Promise<SaveCallOutcomeResult> {
  const client = requireClient()
  const { data, error } = await client.rpc('save_call_outcome', {
    p_lead_id: input.leadId,
    p_outcome: input.outcome,
    p_notes: input.notes || null,
    p_call_id: input.callId ?? null,
    p_queue_item_id: input.queueItemId ?? null,
    p_create_followup: input.createFollowup ?? false,
    p_next_type: input.nextType ?? 'call_back',
    p_next_scheduled_at: input.nextScheduledAt ?? null,
    p_priority: input.priority ?? 'medium',
  })
  if (error) throw error
  const row = data as { session: SnapshotResponse; followup: unknown; proceed_to_enrollment: boolean; next_action: string }
  return {
    session: mapSnapshot(row.session),
    followupCreated: Boolean(row.followup),
    proceedToEnrollment: Boolean(row.proceed_to_enrollment),
    nextAction: row.next_action,
  }
}

export async function getCallMetrics(associateId?: string, dateFrom?: string, dateTo?: string): Promise<CallMetrics> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_call_metrics', {
    p_associate_id: associateId ?? null,
    p_date_from: dateFrom ?? null,
    p_date_to: dateTo ?? null,
  })
  if (error) throw error
  const row = data as Record<string, number>
  return {
    callsInitiated: Number(row.calls_initiated ?? 0),
    connected: Number(row.connected ?? 0),
    completedAttempts: Number(row.completed_attempts ?? 0),
    interested: Number(row.interested ?? 0),
    callBacks: Number(row.call_backs ?? 0),
    notInterested: Number(row.not_interested ?? 0),
    noAnswer: Number(row.no_answer ?? 0),
    wrongNumber: Number(row.wrong_number ?? 0),
  }
}

export async function getAdminCallAnalytics(dateFrom?: string, dateTo?: string): Promise<AdminCallAnalytics> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_admin_call_analytics', {
    p_date_from: dateFrom ?? null,
    p_date_to: dateTo ?? null,
  })
  if (error) throw error
  const row = data as {
    total_calls: number
    total_attempts: number
    by_outcome: { outcome: CallOutcome; count: number }[]
    by_associate: { associate_id: string; associate_name: string; count: number }[]
    by_date: { date: string; count: number }[]
    by_webinar: { webinar_id: string; webinar_title: string; count: number }[]
  }
  return {
    totalCalls: row.total_calls ?? 0,
    totalAttempts: row.total_attempts ?? 0,
    byOutcome: row.by_outcome ?? [],
    byAssociate: (row.by_associate ?? []).map((a) => ({ associateId: a.associate_id, associateName: a.associate_name, count: a.count })),
    byDate: row.by_date ?? [],
    byWebinar: (row.by_webinar ?? []).map((w) => ({ webinarId: w.webinar_id, webinarTitle: w.webinar_title, count: w.count })),
  }
}

export interface LeadCallHistoryEntry {
  id: string
  outcome: CallOutcome
  notes: string | null
  attemptedAt: string
  associateName: string | null
  durationSeconds: number | null
  callStatus: Call['status'] | null
}

/** Plain nested select, same as leadService.listLeadActivity -- call_attempts_select RLS already scopes it correctly. */
export async function getLeadCallHistory(leadId: string): Promise<LeadCallHistoryEntry[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('call_attempts')
    .select('id, outcome, notes, attempted_at, associate:profiles(full_name), calls(status, duration_seconds)')
    .eq('lead_id', leadId)
    .order('attempted_at', { ascending: false })
  if (error) throw error
  return (data ?? []).map((row) => {
    const r = row as unknown as {
      id: string
      outcome: CallOutcome
      notes: string | null
      attempted_at: string
      associate: { full_name: string } | { full_name: string }[] | null
      calls: { status: Call['status']; duration_seconds: number | null } | { status: Call['status']; duration_seconds: number | null }[] | null
    }
    const associate = Array.isArray(r.associate) ? r.associate[0] : r.associate
    const call = Array.isArray(r.calls) ? r.calls[0] : r.calls
    return {
      id: r.id,
      outcome: r.outcome,
      notes: r.notes,
      attemptedAt: r.attempted_at,
      associateName: associate?.full_name ?? null,
      durationSeconds: call?.duration_seconds ?? null,
      callStatus: call?.status ?? null,
    }
  })
}
