import { supabase } from '@/lib/supabaseClient'
import type { Webinar, WebinarStatus, WebinarMode, RegistrationStatus } from '@/data/types'
import type { WebinarFilters, NewWebinarInput } from '../api'

const COVER_COLORS = ['#EA4A0E', '#2563EB', '#15883F', '#7C3AED', '#B46207', '#DB2777']

function coverColorFor(id: string): string {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return COVER_COLORS[hash % COVER_COLORS.length]
}

interface SearchWebinarRow {
  id: string
  title: string
  topic: string | null
  description: string | null
  cover_image_url: string | null
  status: WebinarStatus
  mode: WebinarMode
  platform: string | null
  scheduled_date: string
  scheduled_time: string
  end_time: string | null
  timezone: string
  batch: string | null
  capacity: number | null
  live_link: string | null
  published_at: string | null
  created_at: string
  updated_at: string
  registered_count: number
}

function mapRow(row: SearchWebinarRow): Webinar {
  return {
    id: row.id,
    title: row.title,
    topic: row.topic ?? '',
    date: row.scheduled_date,
    time: row.scheduled_time?.slice(0, 5),
    endTime: row.end_time?.slice(0, 5),
    timezone: row.timezone,
    mode: row.mode,
    platform: row.platform ?? '',
    meetingUrl: row.live_link ?? undefined,
    batch: row.batch ?? '',
    capacity: row.capacity ?? 0,
    description: row.description ?? undefined,
    status: row.status,
    coverColor: coverColorFor(row.id),
    publishedAt: row.published_at ?? undefined,
    registered: row.registered_count,
    attended: 0,
    interested: 0,
    converted: 0,
    revenue: 0,
  }
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export async function searchWebinars(filters?: WebinarFilters): Promise<Webinar[]> {
  const client = requireClient()
  const { data, error } = await client.rpc('search_webinars', {
    p_status: filters?.status && filters.status !== 'all' ? [filters.status] : null,
    p_page_size: 100,
  })
  if (error) throw error
  const rows = ((data as { webinars: SearchWebinarRow[] } | null)?.webinars ?? []) as SearchWebinarRow[]
  const webinars = rows.map(mapRow)
  if (webinars.length === 0) return webinars

  // Same org-wide numbers the detail page shows, for every card in one call.
  const { data: statsData, error: statsError } = await client.rpc('get_webinar_list_stats', { p_webinar_ids: webinars.map((w) => w.id) })
  if (statsError) throw statsError
  const stats = new Map(
    ((statsData ?? []) as { webinar_id: string; registered_count: number; interested_count: number; converted_count: number; revenue: number }[]).map((s) => [s.webinar_id, s]),
  )
  return webinars.map((w) => {
    const s = stats.get(w.id)
    return s
      ? { ...w, registered: Number(s.registered_count), interested: Number(s.interested_count), converted: Number(s.converted_count), revenue: Number(s.revenue) }
      : w
  })
}

export async function getWebinarById(id: string): Promise<Webinar | undefined> {
  const client = requireClient()
  const { data, error } = await client.rpc('search_webinars', { p_query: id, p_page_size: 1 })
  if (error) throw error
  const rows = ((data as { webinars: SearchWebinarRow[] } | null)?.webinars ?? []) as SearchWebinarRow[]
  return rows[0] ? mapRow(rows[0]) : undefined
}

export interface WebinarAssociateWorkload {
  associateId: string
  associateName: string
  assignedCount: number
  contactedCount: number
  interestedCount: number
  followupCount: number
  convertedCount: number
}

export interface WebinarAnalytics {
  webinar: Webinar
  registeredCount: number
  attendedCount: number
  noShowCount: number
  interestedCount: number
  followupCount: number
  convertedCount: number
  contactedCount: number
  capacity: number | null
  isFull: boolean
  attendanceRate: number
  conversionRate: number
  revenue: number
  associates: WebinarAssociateWorkload[]
  myWorkload: { assignedCount: number; contactedCount: number; interestedCount: number; followupCount: number; convertedCount: number }
}

export async function getWebinarAnalytics(id: string): Promise<WebinarAnalytics> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_webinar_analytics', { p_webinar_id: id })
  if (error) throw error
  const result = data as {
    webinar: SearchWebinarRow
    stats: Record<string, number | boolean>
    associates: { associate_id: string; associate_name: string; assigned_count: number; contacted_count: number; interested_count: number; followup_count: number; converted_count: number }[]
    my_workload: { assigned_count: number; contacted_count: number; interested_count: number; followup_count: number; converted_count: number } | null
  }
  const s = result.stats
  const webinar = mapRow(result.webinar as unknown as SearchWebinarRow)
  return {
    webinar: {
      ...webinar,
      registered: Number(s.registered_count ?? 0),
      attended: Number(s.attended_count ?? 0),
      interested: Number(s.interested_count ?? 0),
      followUp: Number(s.followup_count ?? 0),
      converted: Number(s.converted_count ?? 0),
      revenue: Number(s.revenue ?? 0),
      isFull: Boolean(s.is_full),
      attendanceRate: Number(s.attendance_rate ?? 0),
      conversionRate: Number(s.conversion_rate ?? 0),
    },
    registeredCount: Number(s.registered_count ?? 0),
    attendedCount: Number(s.attended_count ?? 0),
    noShowCount: Number(s.no_show_count ?? 0),
    interestedCount: Number(s.interested_count ?? 0),
    followupCount: Number(s.followup_count ?? 0),
    convertedCount: Number(s.converted_count ?? 0),
    contactedCount: Number(s.contacted_count ?? 0),
    capacity: s.capacity == null ? null : Number(s.capacity),
    isFull: Boolean(s.is_full),
    attendanceRate: Number(s.attendance_rate ?? 0),
    conversionRate: Number(s.conversion_rate ?? 0),
    revenue: Number(s.revenue ?? 0),
    associates: (result.associates ?? []).map((a) => ({
      associateId: a.associate_id,
      associateName: a.associate_name,
      assignedCount: a.assigned_count,
      contactedCount: a.contacted_count,
      interestedCount: a.interested_count,
      followupCount: a.followup_count,
      convertedCount: a.converted_count,
    })),
    myWorkload: result.my_workload
      ? {
          assignedCount: result.my_workload.assigned_count,
          contactedCount: result.my_workload.contacted_count,
          interestedCount: result.my_workload.interested_count,
          followupCount: result.my_workload.followup_count,
          convertedCount: result.my_workload.converted_count,
        }
      : { assignedCount: 0, contactedCount: 0, interestedCount: 0, followupCount: 0, convertedCount: 0 },
  }
}

export async function createWebinar(input: NewWebinarInput): Promise<Webinar> {
  const client = requireClient()
  const { data, error } = await client.rpc('create_webinar', {
    p_title: input.title,
    p_description: input.description ?? null,
    p_topic: input.topic || null,
    p_scheduled_date: input.date,
    p_start_time: input.time,
    p_mode: input.mode,
    p_platform: input.platform || null,
    p_batch: input.batch || null,
    p_capacity: input.capacity || null,
  })
  if (error) throw error
  const row = data as { id: string }
  const webinar = await getWebinarById(row.id)
  if (!webinar) throw new Error('Webinar was created but could not be reloaded')
  return webinar
}

export async function updateWebinar(id: string, input: Partial<NewWebinarInput>): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('update_webinar', {
    p_webinar_id: id,
    p_title: input.title ?? null,
    p_description: input.description ?? null,
    p_topic: input.topic ?? null,
    p_scheduled_date: input.date ?? null,
    p_start_time: input.time ?? null,
    p_mode: input.mode ?? null,
    p_platform: input.platform ?? null,
    p_batch: input.batch ?? null,
    p_capacity: input.capacity ?? null,
  })
  if (error) throw error
}

export async function publishWebinar(id: string): Promise<void> {
  const { error } = await requireClient().rpc('publish_webinar', { p_webinar_id: id })
  if (error) throw error
}

export async function startWebinar(id: string): Promise<void> {
  const { error } = await requireClient().rpc('start_webinar', { p_webinar_id: id })
  if (error) throw error
}

export async function completeWebinar(id: string): Promise<void> {
  const { error } = await requireClient().rpc('complete_webinar', { p_webinar_id: id })
  if (error) throw error
}

export async function cancelWebinar(id: string, reason?: string): Promise<void> {
  const { error } = await requireClient().rpc('cancel_webinar', { p_webinar_id: id, p_reason: reason ?? null })
  if (error) throw error
}

export async function archiveWebinar(id: string): Promise<void> {
  const { error } = await requireClient().rpc('archive_webinar', { p_webinar_id: id })
  if (error) throw error
}

export async function duplicateWebinar(id: string): Promise<Webinar> {
  const client = requireClient()
  const { data, error } = await client.rpc('duplicate_webinar', { p_webinar_id: id })
  if (error) throw error
  const row = data as { id: string }
  const webinar = await getWebinarById(row.id)
  if (!webinar) throw new Error('Webinar was duplicated but could not be reloaded')
  return webinar
}

// ---------------------------------------------------------------------------
// Working context: select / start / pause / end
// ---------------------------------------------------------------------------

export async function selectWebinar(id: string): Promise<void> {
  const { error } = await requireClient().rpc('select_webinar', { p_webinar_id: id })
  if (error) throw error
}

export async function startWebinarWork(id: string): Promise<void> {
  const { error } = await requireClient().rpc('start_webinar_work', { p_webinar_id: id })
  if (error) throw error
}

export async function pauseWebinarWork(id: string): Promise<void> {
  const { error } = await requireClient().rpc('pause_webinar_work', { p_webinar_id: id })
  if (error) throw error
}

export async function endWebinarWork(id: string): Promise<void> {
  const { error } = await requireClient().rpc('end_webinar_work', { p_webinar_id: id })
  if (error) throw error
}

export interface MyWebinarWorkState {
  webinarId: string | null
  status: 'active' | 'paused' | 'ended' | null
  startedAt: string | null
}

export async function getMyCurrentWebinarWork(webinarId: string): Promise<MyWebinarWorkState> {
  const client = requireClient()
  const { data: auth } = await client.auth.getUser()
  if (!auth.user) return { webinarId: null, status: null, startedAt: null }
  const { data, error } = await client
    .from('webinar_work_sessions')
    .select('webinar_id, status, started_at')
    .eq('webinar_id', webinarId)
    .eq('associate_id', auth.user.id)
    .neq('status', 'ended')
    .maybeSingle()
  if (error) throw error
  const row = data as { webinar_id: string; status: 'active' | 'paused'; started_at: string } | null
  return row ? { webinarId: row.webinar_id, status: row.status, startedAt: row.started_at } : { webinarId: null, status: null, startedAt: null }
}

// ---------------------------------------------------------------------------
// Webinar-scoped lead management -- reuses Phase 3's create_lead/search_leads
// through these thin RPC wrappers, never a second lead system.
// ---------------------------------------------------------------------------

export async function addLeadToWebinar(webinarId: string, leadId: string): Promise<{ duplicate: boolean }> {
  const { data, error } = await requireClient().rpc('add_lead_to_webinar', { p_webinar_id: webinarId, p_lead_id: leadId })
  if (error) throw error
  return data as { duplicate: boolean }
}

export async function bulkAddLeadsToWebinar(webinarId: string, leadIds: string[]) {
  const { data, error } = await requireClient().rpc('bulk_add_leads_to_webinar', { p_webinar_id: webinarId, p_lead_ids: leadIds })
  if (error) throw error
  return data as { success_count: number; failure_count: number; skipped_count: number; errors: unknown[] }
}

export async function createLeadForWebinar(
  webinarId: string,
  input: { name: string; phone: string; email?: string; source?: string; campaign?: string },
) {
  const client = requireClient()
  let sourceId: string | null = null
  if (input.source) {
    const { data: src } = await client.from('lead_sources').select('id').ilike('name', input.source).maybeSingle()
    sourceId = (src as { id: string } | null)?.id ?? null
  }
  const { data, error } = await client.rpc('create_lead_for_webinar', {
    p_webinar_id: webinarId,
    p_name: input.name,
    p_phone: input.phone,
    p_email: input.email || null,
    p_source_id: sourceId,
    p_campaign: input.campaign || null,
  })
  if (error) throw error
  return data as { duplicate: boolean; existing_lead_id?: string }
}

export async function removeLeadFromWebinar(webinarId: string, leadId: string): Promise<void> {
  const { error } = await requireClient().rpc('remove_lead_from_webinar', { p_webinar_id: webinarId, p_lead_id: leadId })
  if (error) throw error
}

export async function updateRegistrationStatus(webinarId: string, leadId: string, status: RegistrationStatus): Promise<void> {
  const { error } = await requireClient().rpc('update_registration_status', { p_webinar_id: webinarId, p_lead_id: leadId, p_status: status })
  if (error) throw error
}

export async function assignWebinarLeads(webinarId: string, leadIds: string[], assignedTo: string) {
  const { data, error } = await requireClient().rpc('assign_webinar_leads', { p_webinar_id: webinarId, p_lead_ids: leadIds, p_assigned_to: assignedTo })
  if (error) throw error
  return data as { success_count: number; failure_count: number; skipped_count: number; errors: unknown[] }
}
