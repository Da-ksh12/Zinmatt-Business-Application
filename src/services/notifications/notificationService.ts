import { supabase } from '@/lib/supabaseClient'
import type { AppNotification, AssociateWarning, MessageTemplate, MessageTemplateChannel, NotificationCategory, NotificationPreferences, NotificationPriority } from '@/data/types'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

/** Where tapping a notification should go. A new payment opens the Payments
 * page, where the associate finds it and enrolls the student. */
export function notificationDestination(n: AppNotification, basePath: string): string | undefined {
  if (n.actionUrl) return n.actionUrl
  if (n.entityType === 'payment' && basePath !== '/tools') return `${basePath}/payments`
  return undefined
}

export function parseNotificationErrorCode(message: string): string | null {
  const match = /^([A-Z_]+):/.exec(message)
  return match ? match[1] : null
}

interface NotificationRow {
  id: string
  type: string
  title: string
  body: string | null
  entity_type: string | null
  entity_id: string | null
  action_url: string | null
  priority: NotificationPriority
  category: NotificationCategory
  read_at: string | null
  created_at: string
  expires_at: string | null
}

function mapNotification(row: NotificationRow): AppNotification {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body ?? undefined,
    entityType: row.entity_type ?? undefined,
    entityId: row.entity_id ?? undefined,
    actionUrl: row.action_url ?? undefined,
    priority: row.priority,
    category: row.category,
    readAt: row.read_at ?? undefined,
    createdAt: row.created_at,
    expiresAt: row.expires_at ?? undefined,
  }
}

export interface ListNotificationsResult {
  notifications: AppNotification[]
  totalCount: number
  page: number
  pageSize: number
}

export async function listNotifications(opts?: { category?: NotificationCategory; unreadOnly?: boolean; page?: number; pageSize?: number }): Promise<ListNotificationsResult> {
  const client = requireClient()
  const { data, error } = await client.rpc('list_notifications', {
    p_category: opts?.category ?? null,
    p_unread_only: opts?.unreadOnly ?? false,
    p_page: opts?.page ?? 1,
    p_page_size: opts?.pageSize ?? 20,
  })
  if (error) throw error
  const row = data as { notifications: NotificationRow[]; total_count: number; page: number; page_size: number }
  return {
    notifications: (row.notifications ?? []).map(mapNotification),
    totalCount: row.total_count ?? 0,
    page: row.page ?? 1,
    pageSize: row.page_size ?? 20,
  }
}

export async function getUnreadNotificationCount(): Promise<number> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_unread_notification_count')
  if (error) throw error
  return Number(data ?? 0)
}

export async function markNotificationRead(id: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('mark_notification_read', { p_id: id })
  if (error) throw error
}

export async function markAllNotificationsRead(category?: NotificationCategory): Promise<number> {
  const client = requireClient()
  const { data, error } = await client.rpc('mark_all_notifications_read', { p_category: category ?? null })
  if (error) throw error
  return Number(data ?? 0)
}

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_notification_preferences')
  if (error) throw error
  return (data ?? {}) as NotificationPreferences
}

export async function setNotificationPreference(category: Exclude<NotificationCategory, 'admin' | 'other'>, enabled: boolean): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('set_notification_preference', { p_category: category, p_enabled: enabled })
  if (error) throw error
}

interface WarningRow {
  id: string
  organization_id: string
  associate_id: string
  title: string
  message: string
  priority: NotificationPriority
  created_by: string | null
  created_at: string
}

function mapWarning(row: WarningRow): AssociateWarning {
  return {
    id: row.id,
    organizationId: row.organization_id,
    associateId: row.associate_id,
    title: row.title,
    message: row.message,
    priority: row.priority,
    createdBy: row.created_by ?? undefined,
    createdAt: row.created_at,
  }
}

export async function createAssociateWarning(input: { associateId: string; title: string; message: string; priority?: NotificationPriority }): Promise<AssociateWarning> {
  const client = requireClient()
  const { data, error } = await client.rpc('create_associate_warning', {
    p_associate_id: input.associateId,
    p_title: input.title,
    p_message: input.message,
    p_priority: input.priority ?? 'urgent',
  })
  if (error) throw error
  return mapWarning(data as WarningRow)
}

export async function listAssociateWarnings(associateId?: string): Promise<AssociateWarning[]> {
  const client = requireClient()
  const { data, error } = await client.rpc('list_associate_warnings', { p_associate_id: associateId ?? null })
  if (error) throw error
  return ((data ?? []) as WarningRow[]).map(mapWarning)
}

interface TemplateRow {
  id: string
  key: string
  name: string
  channel: MessageTemplateChannel
  body: string
  variables: string[]
  created_at: string
  updated_at: string
}

function mapTemplate(row: TemplateRow): MessageTemplate {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    channel: row.channel,
    body: row.body,
    variables: row.variables ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listMessageTemplates(): Promise<MessageTemplate[]> {
  const client = requireClient()
  const { data, error } = await client.rpc('list_message_templates')
  if (error) throw error
  return ((data ?? []) as TemplateRow[]).map(mapTemplate)
}

export async function upsertMessageTemplate(input: { key: string; name: string; channel: MessageTemplateChannel; body: string; variables: string[] }): Promise<MessageTemplate> {
  const client = requireClient()
  const { data, error } = await client.rpc('upsert_message_template', {
    p_key: input.key,
    p_name: input.name,
    p_channel: input.channel,
    p_body: input.body,
    p_variables: input.variables,
  })
  if (error) throw error
  return mapTemplate(data as TemplateRow)
}

export async function savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string; userAgent?: string }): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('save_push_subscription', {
    p_endpoint: sub.endpoint,
    p_p256dh: sub.p256dh,
    p_auth: sub.auth,
    p_user_agent: sub.userAgent ?? null,
  })
  if (error) throw error
}

export async function removePushSubscription(endpoint: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('remove_push_subscription', { p_endpoint: endpoint })
  if (error) throw error
}
