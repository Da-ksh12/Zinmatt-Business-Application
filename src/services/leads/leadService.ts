import { fetchAll } from '@/lib/utils'
import { supabase } from '@/lib/supabaseClient'
import type { Lead, LeadNextAction, LeadStatus, LeadTag, LeadTemperature, ActivityEvent } from '@/data/types'
import type { LeadFilters, NewLeadInput } from '../api'

/** Row shape returned by public.search_leads() (supabase/migrations/
 * 20260101000029_lead_next_action_and_search.sql) -- already enriched with
 * the associate name, source name, tags, and computed next_action a list/
 * detail view needs, in one round trip. */
interface SearchLeadRow {
  id: string
  assigned_to: string | null
  assigned_to_name: string | null
  name: string
  phone: string
  email: string | null
  source_name: string | null
  campaign: string | null
  webinar_id: string | null
  batch: string | null
  status: LeadStatus
  temperature: LeadTemperature
  call_attempts: number
  last_contact_at: string | null
  next_follow_up_at: string | null
  created_at: string
  tags: { id: string; name: string; color: string | null }[] | null
  next_action: LeadNextAction
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

function mapRow(row: SearchLeadRow): Lead {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email ?? '',
    source: row.source_name ?? '',
    campaign: row.campaign ?? '',
    status: row.status,
    temperature: row.temperature,
    webinarId: row.webinar_id ?? undefined,
    batch: row.batch ?? undefined,
    associateId: row.assigned_to ?? '',
    associateName: row.assigned_to_name ?? undefined,
    createdDate: row.created_at.slice(0, 10),
    lastContact: row.last_contact_at?.slice(0, 10),
    nextFollowUp: row.next_follow_up_at?.slice(0, 10),
    callAttempts: row.call_attempts,
    tags: (row.tags ?? []) as LeadTag[],
    nextAction: row.next_action,
  }
}

/** Extracts the leading `CODE:` a backend RAISE EXCEPTION message is written
 * with (see docs/lead-management.md) so the UI can branch on it without
 * showing a raw Postgres error to the user. */
export function parseLeadErrorCode(message: string): string | null {
  const match = /^([A-Z_]+):/.exec(message)
  return match ? match[1] : null
}

export async function searchLeads(filters?: LeadFilters): Promise<Lead[]> {
  const client = requireClient()

  const statuses = filters?.statuses?.length ? filters.statuses : filters?.status && filters.status !== 'all' ? [filters.status] : null

  let sourceIds: string[] | null = null
  if (filters?.sources?.length) {
    const { data: rows } = await client.from('lead_sources').select('id, name').in('name', filters.sources)
    sourceIds = ((rows ?? []) as { id: string; name: string }[]).map((r) => r.id)
  }

  const size = filters?.pageSize ?? 100
  const fetchPage = async (page: number) => {
    const { data, error } = await client.rpc('search_leads', {
      p_query: filters?.search || null,
      p_status: statuses,
      p_temperature: filters?.temperature && filters.temperature !== 'all' ? [filters.temperature] : null,
      p_assigned_to: filters?.associateIds?.length ? filters.associateIds : filters?.associateId ? [filters.associateId] : null,
      p_source_id: sourceIds,
      p_webinar_id: filters?.webinarIds?.length ? filters.webinarIds : null,
      p_tag_ids: filters?.tagIds?.length ? filters.tagIds : null,
      p_created_after: filters?.createdAfter ?? null,
      p_sort: filters?.sort ?? 'newest',
      p_page: page,
      p_page_size: size,
    })
    if (error) throw error
    return ((data as { leads: SearchLeadRow[] } | null)?.leads ?? []) as SearchLeadRow[]
  }
  // Asked for one page: give one page. Otherwise every lead, not the newest 100.
  const rows = filters?.pageSize ? await fetchPage(1) : await fetchAll((i) => fetchPage(i + 1), size)
  return rows.map(mapRow)
}

export async function getLeadById(id: string): Promise<Lead | undefined> {
  const client = requireClient()
  const { data, error } = await client.rpc('search_leads', { p_query: id, p_page_size: 1 })
  if (error) throw error
  const rows = ((data as { leads: SearchLeadRow[] } | null)?.leads ?? []) as SearchLeadRow[]
  return rows[0] ? mapRow(rows[0]) : undefined
}

export interface CreateLeadResult {
  duplicate: boolean
  lead?: Lead
  existingLeadId?: string
  existingLeadName?: string
  existingLeadStatus?: LeadStatus
}

export async function createLead(input: NewLeadInput, force = false): Promise<CreateLeadResult> {
  const client = requireClient()

  let sourceId: string | null = null
  if (input.source) {
    const { data: src } = await client.from('lead_sources').select('id').ilike('name', input.source).maybeSingle()
    sourceId = (src as { id: string } | null)?.id ?? null
  }

  const { data, error } = await client.rpc('create_lead', {
    p_name: input.name,
    p_phone: input.phone,
    p_email: input.email || null,
    p_source_id: sourceId,
    p_campaign: input.campaign || null,
    p_assigned_to: input.associateId || null,
    p_force: force,
  })
  if (error) throw error

  const result = data as {
    duplicate: boolean
    existing_lead_id?: string
    existing_lead_name?: string
    existing_lead_status?: LeadStatus
    lead?: { id: string }
  }

  if (result.duplicate) {
    return {
      duplicate: true,
      existingLeadId: result.existing_lead_id,
      existingLeadName: result.existing_lead_name,
      existingLeadStatus: result.existing_lead_status,
    }
  }

  const lead = result.lead?.id ? await getLeadById(result.lead.id) : undefined
  return { duplicate: false, lead }
}

export async function updateLeadStatus(id: string, status: LeadStatus): Promise<void> {
  const client = requireClient()
  const { error } = await client.from('leads').update({ status }).eq('id', id)
  if (error) throw error
}

export async function updateLeadTemperature(id: string, temperature: LeadTemperature): Promise<void> {
  const client = requireClient()
  const { error } = await client.from('leads').update({ temperature }).eq('id', id)
  if (error) throw error
}

export async function assignLead(id: string, newOwnerId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('reassign_lead', { p_lead_id: id, p_new_owner: newOwnerId })
  if (error) throw error
}

export async function bulkUpdateLeadStatus(ids: string[], status: LeadStatus) {
  const client = requireClient()
  const { data, error } = await client.rpc('bulk_update_lead_status', { p_lead_ids: ids, p_status: status })
  if (error) throw error
  return data as { success_count: number; failure_count: number; skipped_count: number; errors: unknown[] }
}

export async function bulkAssignLeads(ids: string[], assignedTo: string) {
  const client = requireClient()
  const { data, error } = await client.rpc('bulk_assign_leads', { p_lead_ids: ids, p_assigned_to: assignedTo })
  if (error) throw error
  return data as { success_count: number; failure_count: number; skipped_count: number; errors: unknown[] }
}

export async function bulkUpdateLeadTemperature(ids: string[], temperature: LeadTemperature) {
  const client = requireClient()
  const { data, error } = await client.rpc('bulk_update_lead_temperature', { p_lead_ids: ids, p_temperature: temperature })
  if (error) throw error
  return data as { success_count: number; failure_count: number; skipped_count: number; errors: unknown[] }
}

export async function bulkAddToCallQueue(ids: string[]) {
  const client = requireClient()
  const { data, error } = await client.rpc('bulk_add_to_call_queue', { p_lead_ids: ids })
  if (error) throw error
  return data as { success_count: number; failure_count: number; skipped_count: number; errors: unknown[] }
}

export interface LeadNoteRow {
  id: string
  body: string
  createdAt: string
  authorName?: string
}

export async function listLeadNotes(leadId: string): Promise<LeadNoteRow[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('lead_notes')
    .select('id, body, created_at, author:profiles(full_name)')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return ((data ?? []) as unknown as { id: string; body: string; created_at: string; author: { full_name: string } | null }[]).map((r) => ({
    id: r.id,
    body: r.body,
    createdAt: r.created_at,
    authorName: r.author?.full_name,
  }))
}

export async function addLeadNote(leadId: string, body: string): Promise<void> {
  const client = requireClient()
  const { data: auth } = await client.auth.getUser()
  const { error } = await client.from('lead_notes').insert({ lead_id: leadId, author_id: auth.user?.id, body })
  if (error) throw error
}

export async function listLeadActivity(leadId: string): Promise<ActivityEvent[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('activity_logs')
    .select('id, action, entity_name, detail, created_at, actor:profiles(full_name)')
    .eq('entity_type', 'lead')
    .eq('entity_id', leadId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return ((data ?? []) as unknown as { id: string; action: string; entity_name: string | null; detail: string | null; created_at: string; actor: { full_name: string } | null }[]).map((r) => ({
    id: r.id,
    actorId: '',
    actorName: r.actor?.full_name ?? 'System',
    action: r.action as ActivityEvent['action'],
    entityType: 'lead',
    entityName: r.entity_name ?? '',
    timestamp: r.created_at,
    detail: r.detail ?? undefined,
  }))
}

export async function listLeadSources(): Promise<string[]> {
  const client = requireClient()
  const { data, error } = await client.from('lead_sources').select('name').eq('is_active', true).order('name')
  if (error) throw error
  return ((data ?? []) as { name: string }[]).map((r) => r.name)
}

export async function listLeadTags(): Promise<LeadTag[]> {
  const client = requireClient()
  const { data, error } = await client.from('tags').select('id, name, color').order('name')
  if (error) throw error
  return (data ?? []) as LeadTag[]
}

export async function addLeadTag(leadId: string, tagId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.from('lead_tags').insert({ lead_id: leadId, tag_id: tagId })
  if (error) throw error
}

export async function removeLeadTag(leadId: string, tagId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.from('lead_tags').delete().eq('lead_id', leadId).eq('tag_id', tagId)
  if (error) throw error
}

export interface ParsedImportRow {
  name: string
  phone: string
  email?: string
  source?: string
  campaign?: string
}

export async function createLeadImport(filename: string, rows: ParsedImportRow[]) {
  const client = requireClient()
  const { data, error } = await client.rpc('create_lead_import', { p_filename: filename, p_rows: rows })
  if (error) throw error
  return data as {
    import_id: string
    total_rows: number
    valid_rows: number
    invalid_rows: number
    duplicate_rows: number
    status: string
  }
}

export async function commitLeadImport(importId: string) {
  const client = requireClient()
  const { data, error } = await client.rpc('commit_lead_import', { p_import_id: importId })
  if (error) throw error
  return data as { import_id: string; created_rows: number; skipped_rows: number; status: string }
}

/** Minimal, dependency-free CSV parser -- good enough for the "name, phone,
 * email, source, campaign" column shape this import expects. Quoted fields
 * (commas/newlines inside quotes) are handled; anything more exotic (mixed
 * encodings, BOM edge cases) is out of scope for a local-dev import tool. */
export function parseCsv(text: string): ParsedImportRow[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') {
        inQuotes = false
      } else {
        field += c
      }
    } else if (c === '"') {
      inQuotes = true
    } else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += c
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim().length > 0))
  if (!header) return []
  const cols = header.map((h) => h.trim().toLowerCase())
  const idx = (...names: string[]) => cols.findIndex((c) => names.includes(c))
  const nameIdx = idx('name', 'full_name', 'full name')
  const phoneIdx = idx('phone', 'mobile', 'phone number')
  const emailIdx = idx('email', 'email_id', 'email address')
  const sourceIdx = idx('source', 'utm_source', 'lead source')
  const campaignIdx = idx('campaign', 'campaign_name')

  return body
    .map((r) => ({
      name: (nameIdx >= 0 ? r[nameIdx] : '')?.trim() ?? '',
      phone: (phoneIdx >= 0 ? r[phoneIdx] : '')?.trim() ?? '',
      email: emailIdx >= 0 ? r[emailIdx]?.trim() : undefined,
      source: sourceIdx >= 0 ? r[sourceIdx]?.trim() : undefined,
      campaign: campaignIdx >= 0 ? r[campaignIdx]?.trim() : undefined,
    }))
    .filter((r) => r.name || r.phone)
}
