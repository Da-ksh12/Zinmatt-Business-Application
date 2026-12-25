import type { Session } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabaseClient'
import type { PermissionKey } from './permissions'

export type OrgRole = 'super_admin' | 'admin' | 'franchise' | 'sub_franchise' | 'associate' | 'finance' | 'tools_department'
export type ProfileStatus = 'active' | 'invited' | 'suspended' | 'deactivated'

export interface CurrentAccess {
  userId: string
  status: ProfileStatus | null
  organizationId: string | null
  orgUnitId: string | null
  role: OrgRole | null
  permissions: PermissionKey[]
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export async function signInWithPassword(email: string, password: string) {
  const { data, error } = await requireClient().auth.signInWithPassword({ email, password })
  if (error) throw error
  return data.session
}

export async function signOut() {
  const client = requireClient()
  // Best-effort: logout has no row-change to hang an audit trigger off (see
  // migration 20260101000022_auth_audit_triggers.sql), so it's reported
  // explicitly. Never block sign-out on this succeeding.
  try {
    await client.rpc('log_auth_event', { p_action: 'USER_LOGOUT' })
  } catch {
    // best-effort only
  }
  const { error } = await client.auth.signOut()
  if (error) throw error
}

export async function requestPasswordReset(email: string, redirectTo?: string) {
  const { error } = await requireClient().auth.resetPasswordForEmail(email, { redirectTo })
  if (error) throw error
}

export async function updatePassword(newPassword: string) {
  const { error } = await requireClient().auth.updateUser({ password: newPassword })
  if (error) throw error
}

export async function getCurrentSession(): Promise<Session | null> {
  const { data, error } = await requireClient().auth.getSession()
  if (error) throw error
  return data.session
}

export function onAuthStateChange(callback: (session: Session | null) => void) {
  const client = requireClient()
  const { data } = client.auth.onAuthStateChange((_event, session) => callback(session))
  return () => data.subscription.unsubscribe()
}

export interface CurrentProfileRow {
  id: string
  name: string
  email: string
  phone: string
  joinedAt: string
  avatarUrl?: string
  details: Record<string, unknown>
}

/** The signed-in user's own profiles row (RLS lets anyone read their own). */
export async function fetchCurrentProfile(userId: string): Promise<CurrentProfileRow | null> {
  const { data, error } = await requireClient()
    .from('profiles')
    .select('id, full_name, email, phone, avatar_url, created_at, details')
    .eq('id', userId)
    .maybeSingle()
  if (error || !data) return null
  const row = data as {
    id: string
    full_name: string | null
    email: string | null
    phone: string | null
    avatar_url: string | null
    created_at: string
    details: Record<string, unknown> | null
  }
  return {
    id: row.id,
    name: row.full_name ?? row.email ?? 'User',
    email: row.email ?? '',
    phone: row.phone ?? '',
    joinedAt: row.created_at,
    avatarUrl: row.avatar_url ?? undefined,
    details: row.details ?? {},
  }
}

/** One round trip -> role, org scope, account status and permission list.
 * Backed by public.get_current_access() (migration 20260101000024). */
export async function fetchCurrentAccess(): Promise<CurrentAccess | null> {
  const client = requireClient()
  const { data: auth } = await client.auth.getUser()
  if (!auth.user) return null

  const { data, error } = await client.rpc('get_current_access')
  if (error) throw error

  const row = data as {
    user_id: string
    status: ProfileStatus | null
    organization_id: string | null
    org_unit_id: string | null
    role: OrgRole | null
    permissions: PermissionKey[]
  }

  return {
    userId: row.user_id,
    status: row.status,
    organizationId: row.organization_id,
    orgUnitId: row.org_unit_id,
    role: row.role,
    permissions: row.permissions ?? [],
  }
}
