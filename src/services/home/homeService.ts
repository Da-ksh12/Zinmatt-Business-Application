import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export interface LeaderboardRow {
  rank: number
  userId: string
  name: string
  earned: number
  enrollments: number
  isMe: boolean
}

export interface HomeTargets {
  /** Shown as "Target: ₹…" under the monthly card. Empty = not shown. */
  monthlyCommissionTarget?: number
  /** Shown as "Calls: n/target". Empty = only the count is shown. */
  dailyCallTarget?: number
  /** false hides everyone else's names and earnings from associates. */
  showLeaderboard?: boolean
}

export interface AssociateHome {
  lifetime: number
  month: number
  today: number
  todayEnrollments: number
  monthEnrollments: number
  totalAssociates: number
  /** null while this associate has earned nothing this month. */
  myRank: number | null
  milestone: { targetRank: number | null; away: number | null; progress: number }
  leaderboard: LeaderboardRow[]
  leaderboardHidden: boolean
  targets: HomeTargets
}

export async function getAssociateHome(): Promise<AssociateHome> {
  const { data, error } = await requireClient().rpc('get_associate_home')
  if (error) throw error
  return data as AssociateHome
}

export interface HomeBanner {
  active: boolean
  title: string
  text: string
  buttonLabel: string
  buttonUrl: string
}

async function readSetting<T>(key: string): Promise<T | null> {
  const { data, error } = await requireClient().from('system_settings').select('value').eq('key', key).not('organization_id', 'is', null).maybeSingle()
  if (error) throw error
  return (data?.value as T | undefined) ?? null
}

async function writeSetting(organizationId: string, key: string, value: unknown): Promise<void> {
  const client = requireClient()
  const { data: existing, error: readError } = await client.from('system_settings').select('id').eq('organization_id', organizationId).eq('key', key).maybeSingle()
  if (readError) throw readError
  if (existing) {
    const { error } = await client.from('system_settings').update({ value, updated_at: new Date().toISOString() }).eq('id', (existing as { id: string }).id)
    if (error) throw error
  } else {
    const { error } = await client.from('system_settings').insert({ organization_id: organizationId, key, value })
    if (error) throw error
  }
}

export const getHomeBanner = () => readSetting<HomeBanner>('home_banner')
export const saveHomeBanner = (organizationId: string, banner: HomeBanner) => writeSetting(organizationId, 'home_banner', banner)
export const getHomeTargets = () => readSetting<HomeTargets>('home_targets')
export const saveHomeTargets = (organizationId: string, targets: HomeTargets) => writeSetting(organizationId, 'home_targets', targets)

// ---------------------------------------------------------------------------
// Webinar batches (the 7-day process)
// ---------------------------------------------------------------------------

export interface WebinarBatch {
  id: string
  name: string
  speaker: string | null
  joinLink: string | null
}

export interface WebinarBatchDay {
  id: string
  batchId: string
  step: number
  title: string
  topic: string | null
  date: string // YYYY-MM-DD
  time: string | null // HH:MM:SS
  joinLink: string | null
}

export async function listWebinarBatches(): Promise<WebinarBatch[]> {
  const { data, error } = await requireClient().from('webinar_batches').select('id, name, speaker, join_link').order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []).map((r) => ({ id: r.id as string, name: r.name as string, speaker: r.speaker as string | null, joinLink: r.join_link as string | null }))
}

export async function listWebinarBatchDays(from: string, to: string): Promise<WebinarBatchDay[]> {
  const { data, error } = await requireClient()
    .from('webinar_batch_days')
    .select('id, batch_id, step, title, topic, scheduled_date, scheduled_time, join_link')
    .gte('scheduled_date', from)
    .lte('scheduled_date', to)
    .order('scheduled_date')
    .order('scheduled_time')
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: r.id as string,
    batchId: r.batch_id as string,
    step: r.step as number,
    title: r.title as string,
    topic: r.topic as string | null,
    date: r.scheduled_date as string,
    time: r.scheduled_time as string | null,
    joinLink: r.join_link as string | null,
  }))
}

export interface ScheduleDayInput {
  step: number
  title: string
  topic?: string
  date: string
  time?: string
  joinLink?: string
}

export async function scheduleWebinarBatch(input: { name: string; speaker?: string; joinLink?: string; days: ScheduleDayInput[] }): Promise<string> {
  const { data, error } = await requireClient().rpc('schedule_webinar_batch', {
    p_name: input.name,
    p_speaker: input.speaker ?? null,
    p_join_link: input.joinLink ?? null,
    p_days: input.days,
  })
  if (error) throw error
  return data as string
}

export async function updateWebinarBatchDay(id: string, patch: { topic: string | null; date: string; time: string | null; joinLink: string | null }): Promise<void> {
  const { error } = await requireClient()
    .from('webinar_batch_days')
    .update({ topic: patch.topic, scheduled_date: patch.date, scheduled_time: patch.time, join_link: patch.joinLink })
    .eq('id', id)
  if (error) throw error
}

export async function deleteWebinarBatch(id: string): Promise<void> {
  const { error } = await requireClient().from('webinar_batches').delete().eq('id', id)
  if (error) throw error
}

// ---------------------------------------------------------------------------
// The public registration page
// ---------------------------------------------------------------------------

export interface ReferralInfo {
  valid: boolean
  associateFirstName?: string
  batchName?: string
  speaker?: string | null
  firstDate?: string | null
  firstTime?: string | null
  firstTitle?: string | null
}

export async function getReferralInfo(code: string, batchId: string): Promise<ReferralInfo> {
  const { data, error } = await requireClient().rpc('webinar_referral_info', { p_associate_code: code, p_batch_id: batchId })
  if (error) throw error
  return data as ReferralInfo
}

export async function registerForWebinar(input: { code: string; batchId: string; name: string; phone: string; email?: string }): Promise<'registered' | 'exists'> {
  const { data, error } = await requireClient().rpc('webinar_register', {
    p_associate_code: input.code,
    p_batch_id: input.batchId,
    p_name: input.name,
    p_phone: input.phone,
    p_email: input.email?.trim() || null,
  })
  if (error) throw error
  return (data as { status: 'registered' | 'exists' }).status
}

export type LeaderboardPeriod = 'today' | 'month' | 'all'

export interface LeaderboardPage {
  hidden: boolean
  total: number
  me: { rank: number | null; earned: number; enrollments: number } | null
  rows: LeaderboardRow[]
}

export async function getLeaderboard(period: LeaderboardPeriod, limit = 50): Promise<LeaderboardPage> {
  const { data, error } = await requireClient().rpc('get_leaderboard', { p_period: period, p_limit: limit })
  if (error) throw error
  return data as LeaderboardPage
}

/** The BA number on an associate's own link. */
export async function getAssociateCode(userId: string): Promise<string | null> {
  const { data, error } = await requireClient().from('associate_profiles').select('employee_code').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return (data?.employee_code as string | null | undefined) ?? null
}
