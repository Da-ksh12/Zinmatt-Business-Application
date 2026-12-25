import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export interface DashboardSummary {
  leadsToday: number
  callsToday: number
  followupsDueToday: number
  studentsConvertedToday: number
  paymentsCollectedToday: number
  outstandingCollections: number
  activeAssociates: number
  upcomingWebinarsCount: number
}

export async function getAdminDashboardSummary(): Promise<DashboardSummary> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_admin_dashboard_summary')
  if (error) throw error
  const row = data as Record<string, number>
  return {
    leadsToday: row.leads_today ?? 0,
    callsToday: row.calls_today ?? 0,
    followupsDueToday: row.followups_due_today ?? 0,
    studentsConvertedToday: row.students_converted_today ?? 0,
    paymentsCollectedToday: Number(row.payments_collected_today ?? 0),
    outstandingCollections: Number(row.outstanding_collections ?? 0),
    activeAssociates: row.active_associates ?? 0,
    upcomingWebinarsCount: row.upcoming_webinars_count ?? 0,
  }
}

export interface AttentionItems {
  overdueCollections: number
  missedFollowups: number
  leadsWithoutNextAction: number
  failedPaymentSyncs: number
  unreconciledPayments: number
}

export async function getAdminAttentionItems(): Promise<AttentionItems> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_admin_attention_items')
  if (error) throw error
  const row = data as Record<string, number>
  return {
    overdueCollections: row.overdue_collections ?? 0,
    missedFollowups: row.missed_followups ?? 0,
    leadsWithoutNextAction: row.leads_without_next_action ?? 0,
    failedPaymentSyncs: row.failed_payment_syncs ?? 0,
    unreconciledPayments: row.unreconciled_payments ?? 0,
  }
}

export interface AnalyticsFilters {
  dateFrom?: string
  dateTo?: string
  associateIds?: string[]
  webinarIds?: string[]
  courseIds?: string[]
  batchIds?: string[]
  sourceIds?: string[]
}

export interface LeadFunnel {
  total: number
  byStatus: { status: string; count: number; percentage: number }[]
  bySource: { source: string; count: number }[]
  converted: number
  conversionRate: number
}

export async function getLeadFunnelAnalytics(f?: AnalyticsFilters): Promise<LeadFunnel> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_lead_funnel_analytics', {
    p_date_from: f?.dateFrom ?? null,
    p_date_to: f?.dateTo ?? null,
    p_associate_id: f?.associateIds?.length ? f.associateIds : null,
    p_webinar_id: f?.webinarIds?.length ? f.webinarIds : null,
    p_source_id: f?.sourceIds?.length ? f.sourceIds : null,
  })
  if (error) throw error
  const row = data as { total: number; by_status: { status: string; count: number; percentage: number }[]; by_source: { source: string; count: number }[]; converted: number; conversion_rate: number }
  return {
    total: row.total ?? 0,
    byStatus: row.by_status ?? [],
    bySource: row.by_source ?? [],
    converted: row.converted ?? 0,
    conversionRate: Number(row.conversion_rate ?? 0),
  }
}

export interface RevenueAnalytics {
  totalCollected: number
  manualCollected: number
  razorpayCollected: number
  byCourse: { courseId: string; courseName: string; amount: number }[]
  byAssociate: { associateId: string; associateName: string; amount: number }[]
  outstanding: number
  overdue: number
}

export async function getRevenueAnalytics(f?: AnalyticsFilters): Promise<RevenueAnalytics> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_revenue_analytics', {
    p_date_from: f?.dateFrom ?? null,
    p_date_to: f?.dateTo ?? null,
    p_associate_id: f?.associateIds?.length ? f.associateIds : null,
    p_course_id: f?.courseIds?.length ? f.courseIds : null,
    p_batch_id: f?.batchIds?.length ? f.batchIds : null,
    p_webinar_id: f?.webinarIds?.length ? f.webinarIds : null,
  })
  if (error) throw error
  const row = data as {
    total_collected: number; manual_collected: number; razorpay_collected: number
    by_course: { course_id: string; course_name: string; amount: number }[]
    by_associate: { associate_id: string; associate_name: string; amount: number }[]
    outstanding: number; overdue: number
  }
  return {
    totalCollected: Number(row.total_collected ?? 0),
    manualCollected: Number(row.manual_collected ?? 0),
    razorpayCollected: Number(row.razorpay_collected ?? 0),
    byCourse: (row.by_course ?? []).map((c) => ({ courseId: c.course_id, courseName: c.course_name, amount: Number(c.amount) })),
    byAssociate: (row.by_associate ?? []).map((a) => ({ associateId: a.associate_id, associateName: a.associate_name, amount: Number(a.amount) })),
    outstanding: Number(row.outstanding ?? 0),
    overdue: Number(row.overdue ?? 0),
  }
}

export interface CollectionAnalytics {
  expected: number
  collected: number
  outstanding: number
  overdue: number
  completionRate: number
}

export async function getCollectionAnalytics(f?: Pick<AnalyticsFilters, 'dateFrom' | 'dateTo' | 'associateIds'>): Promise<CollectionAnalytics> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_collection_analytics', {
    p_date_from: f?.dateFrom ?? null,
    p_date_to: f?.dateTo ?? null,
    p_associate_id: f?.associateIds?.length ? f.associateIds : null,
  })
  if (error) throw error
  const row = data as { expected: number; collected: number; outstanding: number; overdue: number; completion_rate: number }
  return {
    expected: Number(row.expected ?? 0),
    collected: Number(row.collected ?? 0),
    outstanding: Number(row.outstanding ?? 0),
    overdue: Number(row.overdue ?? 0),
    completionRate: Number(row.completion_rate ?? 0),
  }
}

export interface SourceAnalytics {
  leadsBySource: { source: string; count: number }[]
  studentsBySource: { source: string; count: number }[]
  revenueBySource: { source: string; amount: number }[]
}

export async function getSourceAnalytics(f?: Pick<AnalyticsFilters, 'dateFrom' | 'dateTo'>): Promise<SourceAnalytics> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_source_analytics', { p_date_from: f?.dateFrom ?? null, p_date_to: f?.dateTo ?? null })
  if (error) throw error
  const row = data as { leads_by_source: { source: string; count: number }[]; students_by_source: { source: string; count: number }[]; revenue_by_source: { source: string; amount: number }[] }
  return {
    leadsBySource: row.leads_by_source ?? [],
    studentsBySource: row.students_by_source ?? [],
    revenueBySource: (row.revenue_by_source ?? []).map((r) => ({ source: r.source, amount: Number(r.amount) })),
  }
}

export async function getRevenueTrend(dateFrom?: string, dateTo?: string): Promise<{ label: string; revenue: number }[]> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_revenue_trend', { p_date_from: dateFrom ?? null, p_date_to: dateTo ?? null })
  if (error) throw error
  return ((data ?? []) as { date: string; amount: number }[]).map((r) => ({ label: r.date, revenue: Number(r.amount) }))
}

export interface AssociateRosterEntry {
  associateId: string
  name: string
  email: string
  phone: string
  avatarUrl?: string
  status: string
  joinedAt: string
  leadsCount: number
  callsCount: number
  followupsCount: number
  studentsCount: number
  revenueCollected: number
  outstandingCollections: number
  lastActivityAt?: string
  currentWebinarId?: string
}

export async function getAssociateRoster(orgUnitId?: string): Promise<AssociateRosterEntry[]> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_associate_roster', { p_org_unit_id: orgUnitId ?? null })
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    associateId: r.associate_id as string,
    name: r.name as string,
    email: r.email as string,
    phone: r.phone as string,
    avatarUrl: (r.avatar_url as string) ?? undefined,
    status: r.status as string,
    joinedAt: r.joined_at as string,
    leadsCount: Number(r.leads_count ?? 0),
    callsCount: Number(r.calls_count ?? 0),
    followupsCount: Number(r.followups_count ?? 0),
    studentsCount: Number(r.students_count ?? 0),
    revenueCollected: Number(r.revenue_collected ?? 0),
    outstandingCollections: Number(r.outstanding_collections ?? 0),
    lastActivityAt: (r.last_activity_at as string) ?? undefined,
    currentWebinarId: (r.current_webinar_id as string) ?? undefined,
  }))
}

export interface ActivityLogEntry {
  id: string
  actorId?: string
  actorName?: string
  action: string
  entityType?: string
  entityId?: string
  entityName?: string
  detail?: string
  createdAt: string
}

export async function listOrganizationActivity(opts?: { entityType?: string; page?: number; pageSize?: number; associateIds?: string[] }): Promise<{ items: ActivityLogEntry[]; totalCount: number }> {
  const client = requireClient()
  const { data, error } = await client.rpc('list_organization_activity', {
    p_entity_type: opts?.entityType ?? null,
    p_page: opts?.page ?? 1,
    p_page_size: opts?.pageSize ?? 20,
    p_actor_id: opts?.associateIds?.length ? opts.associateIds : null,
  })
  if (error) throw error
  const row = data as { items: Record<string, unknown>[]; total_count: number }
  return {
    items: (row.items ?? []).map((i) => ({
      id: i.id as string, actorId: (i.actor_id as string) ?? undefined, actorName: (i.actor_name as string) ?? undefined,
      action: i.action as string, entityType: (i.entity_type as string) ?? undefined, entityId: (i.entity_id as string) ?? undefined,
      entityName: (i.entity_name as string) ?? undefined, detail: (i.detail as string) ?? undefined, createdAt: i.created_at as string,
    })),
    totalCount: row.total_count ?? 0,
  }
}

export interface AuditLogEntry {
  id: string
  actorId?: string
  actorName?: string
  action: string
  tableName: string
  recordId?: string
  oldValues?: unknown
  newValues?: unknown
  createdAt: string
}

export async function listAuditLogs(opts?: { tableName?: string; page?: number; pageSize?: number }): Promise<{ items: AuditLogEntry[]; totalCount: number }> {
  const client = requireClient()
  const { data, error } = await client.rpc('list_audit_logs', {
    p_table_name: opts?.tableName ?? null,
    p_page: opts?.page ?? 1,
    p_page_size: opts?.pageSize ?? 20,
  })
  if (error) throw error
  const row = data as { items: Record<string, unknown>[]; total_count: number }
  return {
    items: (row.items ?? []).map((i) => ({
      id: i.id as string, actorId: (i.actor_id as string) ?? undefined, actorName: (i.actor_name as string) ?? undefined,
      action: i.action as string, tableName: i.table_name as string, recordId: (i.record_id as string) ?? undefined,
      oldValues: i.old_values, newValues: i.new_values, createdAt: i.created_at as string,
    })),
    totalCount: row.total_count ?? 0,
  }
}

export interface PaymentSyncIssue {
  id: string
  provider: string
  providerEventId: string
  eventType: string
  processingStatus: string
  processingError?: string
  paymentId?: string
  receivedAt: string
  processedAt?: string
}

export async function listPaymentSyncIssues(opts?: { page?: number; pageSize?: number }): Promise<{ items: PaymentSyncIssue[]; totalCount: number }> {
  const client = requireClient()
  const { data, error } = await client.rpc('list_payment_sync_issues', { p_page: opts?.page ?? 1, p_page_size: opts?.pageSize ?? 20 })
  if (error) throw error
  const row = data as { items: Record<string, unknown>[]; total_count: number }
  return {
    items: (row.items ?? []).map((i) => ({
      id: i.id as string, provider: i.provider as string, providerEventId: i.provider_event_id as string,
      eventType: i.event_type as string, processingStatus: i.processing_status as string,
      processingError: (i.processing_error as string) ?? undefined, paymentId: (i.payment_id as string) ?? undefined,
      receivedAt: i.received_at as string, processedAt: (i.processed_at as string) ?? undefined,
    })),
    totalCount: row.total_count ?? 0,
  }
}

export interface CallActivityEntry {
  id: string
  leadId: string
  leadName?: string
  leadPhone?: string
  associateId: string
  associateName?: string
  outcome: string
  notes?: string
  attemptedAt: string
  callStatus?: string
  durationSeconds?: number
  provider?: string
  sessionId?: string
  followupCreated: boolean
}

export async function searchCallActivity(opts?: {
  associateIds?: string[]
  dateFrom?: string
  dateTo?: string
  outcomes?: string[]
  leadId?: string
  webinarIds?: string[]
  page?: number
  pageSize?: number
}): Promise<{ items: CallActivityEntry[]; totalCount: number }> {
  const client = requireClient()
  const { data, error } = await client.rpc('search_call_activity', {
    p_associate_id: opts?.associateIds?.length ? opts.associateIds : null,
    p_date_from: opts?.dateFrom ?? null,
    p_date_to: opts?.dateTo ?? null,
    p_outcome: opts?.outcomes?.length ? opts.outcomes : null,
    p_lead_id: opts?.leadId ?? null,
    p_webinar_id: opts?.webinarIds?.length ? opts.webinarIds : null,
    p_page: opts?.page ?? 1,
    p_page_size: opts?.pageSize ?? 20,
  })
  if (error) throw error
  const row = data as { items: Record<string, unknown>[]; total_count: number }
  return {
    items: (row.items ?? []).map((i) => ({
      id: i.id as string, leadId: i.lead_id as string, leadName: (i.lead_name as string) ?? undefined, leadPhone: (i.lead_phone as string) ?? undefined,
      associateId: i.associate_id as string, associateName: (i.associate_name as string) ?? undefined,
      outcome: i.outcome as string, notes: (i.notes as string) ?? undefined, attemptedAt: i.attempted_at as string,
      callStatus: (i.call_status as string) ?? undefined, durationSeconds: (i.duration_seconds as number) ?? undefined,
      provider: (i.provider as string) ?? undefined, sessionId: (i.session_id as string) ?? undefined,
      followupCreated: Boolean(i.followup_created),
    })),
    totalCount: row.total_count ?? 0,
  }
}
