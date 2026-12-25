import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export type ProfileStatus = 'active' | 'invited' | 'suspended' | 'deactivated'

/** Wraps the existing, already-built public.set_profile_status RPC
 * (migration 20260101000024) -- real role-hierarchy/self-action checks,
 * previously unused by the frontend (Activate/Deactivate went through
 * mockApi.setAssociateStatus, which only ever mutated an in-memory array,
 * even against a configured Supabase backend). */
export async function setProfileStatus(userId: string, status: Exclude<ProfileStatus, 'invited'>): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('set_profile_status', { p_user_id: userId, p_status: status })
  if (error) throw error
}
