import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export interface OrgUnitRollup {
  orgUnitId: string
  name: string
  code?: string
  isActive: boolean
  createdAt: string
  contactPhone?: string
  contactEmail?: string
  address?: string
  associateCount: number
  leadsCount: number
  studentsCount: number
  revenueCollected: number
  outstandingCollections: number
}

export interface MainFranchise extends OrgUnitRollup {
  subFranchiseCount: number
}

export interface SubFranchise extends OrgUnitRollup {
  mainFranchiseOrgUnitId: string
  mainFranchiseName: string
}

interface MainFranchiseRow {
  org_unit_id: string
  name: string
  code: string | null
  is_active: boolean
  created_at: string
  contact_phone: string | null
  contact_email: string | null
  address: string | null
  sub_franchise_count: number
  associate_count: number
  leads_count: number
  students_count: number
  revenue_collected: number
  outstanding_collections: number
}

interface SubFranchiseRow extends Omit<MainFranchiseRow, 'sub_franchise_count'> {
  main_franchise_org_unit_id: string
  main_franchise_name: string
}

function mapMainFranchise(r: MainFranchiseRow): MainFranchise {
  return {
    orgUnitId: r.org_unit_id,
    name: r.name,
    code: r.code ?? undefined,
    isActive: r.is_active,
    createdAt: r.created_at,
    contactPhone: r.contact_phone ?? undefined,
    contactEmail: r.contact_email ?? undefined,
    address: r.address ?? undefined,
    subFranchiseCount: Number(r.sub_franchise_count ?? 0),
    associateCount: Number(r.associate_count ?? 0),
    leadsCount: Number(r.leads_count ?? 0),
    studentsCount: Number(r.students_count ?? 0),
    revenueCollected: Number(r.revenue_collected ?? 0),
    outstandingCollections: Number(r.outstanding_collections ?? 0),
  }
}

function mapSubFranchise(r: SubFranchiseRow): SubFranchise {
  return {
    orgUnitId: r.org_unit_id,
    name: r.name,
    code: r.code ?? undefined,
    isActive: r.is_active,
    createdAt: r.created_at,
    contactPhone: r.contact_phone ?? undefined,
    contactEmail: r.contact_email ?? undefined,
    address: r.address ?? undefined,
    mainFranchiseOrgUnitId: r.main_franchise_org_unit_id,
    mainFranchiseName: r.main_franchise_name,
    associateCount: Number(r.associate_count ?? 0),
    leadsCount: Number(r.leads_count ?? 0),
    studentsCount: Number(r.students_count ?? 0),
    revenueCollected: Number(r.revenue_collected ?? 0),
    outstandingCollections: Number(r.outstanding_collections ?? 0),
  }
}

export async function listMainFranchises(): Promise<MainFranchise[]> {
  const { data, error } = await requireClient().rpc('list_main_franchises')
  if (error) throw error
  return ((data ?? []) as MainFranchiseRow[]).map(mapMainFranchise)
}

export async function getMainFranchiseDetail(orgUnitId: string): Promise<MainFranchise | null> {
  const { data, error } = await requireClient().rpc('get_main_franchise_detail', { p_org_unit_id: orgUnitId })
  if (error) throw error
  return data ? mapMainFranchise(data as MainFranchiseRow) : null
}

export async function listSubFranchises(mainFranchiseOrgUnitId?: string): Promise<SubFranchise[]> {
  const { data, error } = await requireClient().rpc('list_sub_franchises', { p_main_franchise_org_unit_id: mainFranchiseOrgUnitId ?? null })
  if (error) throw error
  return ((data ?? []) as SubFranchiseRow[]).map(mapSubFranchise)
}

export async function getSubFranchiseDetail(orgUnitId: string): Promise<SubFranchise | null> {
  const { data, error } = await requireClient().rpc('get_sub_franchise_detail', { p_org_unit_id: orgUnitId })
  if (error) throw error
  return data ? mapSubFranchise(data as SubFranchiseRow) : null
}

export interface CreateOrgUnitInput {
  name: string
  code?: string
  contactPhone?: string
  contactEmail?: string
  address?: string
}

export async function createMainFranchise(input: CreateOrgUnitInput): Promise<{ orgUnitId: string }> {
  const { data, error } = await requireClient().rpc('create_main_franchise', {
    p_name: input.name,
    p_code: input.code || null,
    p_contact_phone: input.contactPhone || null,
    p_contact_email: input.contactEmail || null,
    p_address: input.address || null,
  })
  if (error) throw error
  return { orgUnitId: (data as { id: string }).id }
}

export async function createSubFranchise(mainFranchiseOrgUnitId: string, input: CreateOrgUnitInput): Promise<{ orgUnitId: string }> {
  const { data, error } = await requireClient().rpc('create_sub_franchise', {
    p_main_franchise_org_unit_id: mainFranchiseOrgUnitId,
    p_name: input.name,
    p_code: input.code || null,
    p_contact_phone: input.contactPhone || null,
    p_contact_email: input.contactEmail || null,
    p_address: input.address || null,
  })
  if (error) throw error
  return { orgUnitId: (data as { id: string }).id }
}

export async function setOrgUnitStatus(orgUnitId: string, isActive: boolean): Promise<void> {
  const { error } = await requireClient().rpc('set_org_unit_status', { p_org_unit_id: orgUnitId, p_is_active: isActive })
  if (error) throw error
}

export async function moveAssociateOrgUnit(associateId: string, newOrgUnitId: string): Promise<void> {
  const { error } = await requireClient().rpc('move_associate_org_unit', { p_associate_id: associateId, p_new_org_unit_id: newOrgUnitId })
  if (error) throw error
}

export interface OrgUnitOwnerCredentials {
  userId: string
  email: string
  password: string
}

/** functions.invoke() reports any non-2xx as a generic "Edge Function
 * returned a non-2xx status code" -- pull the function's own { error }
 * message out of the response so the admin sees the real reason (same
 * helper as associateCredentialsService.ts). */
async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await requireClient().functions.invoke(name, { body })
  if (error) {
    let message = error.message
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      try {
        const payload = (await ctx.json()) as { error?: string }
        if (payload?.error) message = payload.error
      } catch {
        // keep the generic message
      }
    }
    throw new Error(message)
  }
  return data as T
}

async function invokeCreateOwner(fn: 'create-franchise-owner' | 'create-sub-franchise-owner', input: {
  fullName: string
  email: string
  phone?: string
  password?: string
  orgUnitId: string
}): Promise<OrgUnitOwnerCredentials> {
  const row = await invoke<{ user_id: string; email: string; password: string }>(fn, {
    full_name: input.fullName,
    email: input.email,
    phone: input.phone || undefined,
    password: input.password || undefined,
    org_unit_id: input.orgUnitId,
  })
  return { userId: row.user_id, email: row.email, password: row.password }
}

export function createMainFranchiseOwner(input: { fullName: string; email: string; phone?: string; password?: string; orgUnitId: string }) {
  return invokeCreateOwner('create-franchise-owner', input)
}

export function createSubFranchiseOwner(input: { fullName: string; email: string; phone?: string; password?: string; orgUnitId: string }) {
  return invokeCreateOwner('create-sub-franchise-owner', input)
}
