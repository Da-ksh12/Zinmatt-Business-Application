import { create } from 'zustand'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { associateById, associates } from '@/data/mock'
import type { Associate } from '@/data/types'

export type AppRole = 'associate' | 'admin'

export interface CurrentProfile {
  id: string
  name: string
  email: string
  phone: string
  joinedAt: string
  avatarUrl?: string
  details: Record<string, unknown>
}

interface AuthState {
  role: AppRole
  currentAssociateId: string
  /** Real mode only: the signed-in user's own profile row. */
  profile: CurrentProfile | null
  /** Mock/demo mode only (no Supabase configured). Never call this in real
   * mode -- it would reset currentAssociateId to a fake demo id. */
  setRole: (role: AppRole) => void
  /** Real mode: set from the verified Supabase session. sessionStore calls
   * this before it ever reports "authenticated", so no page can render or
   * fetch with a stale/mock id. */
  syncFromSession: (role: AppRole, userId: string, profile: CurrentProfile | null) => void
  clearSession: () => void
}

const EMPTY_ID = isSupabaseConfigured ? '' : 'a-vikram'

export const useAuthStore = create<AuthState>((set) => ({
  role: 'associate',
  // Real mode never starts with a fake demo identity.
  currentAssociateId: EMPTY_ID,
  profile: null,
  setRole: (role) => set({ role, currentAssociateId: role === 'admin' ? 'a-admin-priya' : 'a-vikram' }),
  syncFromSession: (role, userId, profile) => set({ role, currentAssociateId: userId, profile }),
  clearSession: () => set({ role: 'associate', currentAssociateId: EMPTY_ID, profile: null }),
}))

/** The signed-in user, shaped like the mock Associate the layout components
 * already read. Real mode: built from the real profile row (never a demo
 * persona); mock mode: the demo associate, unchanged. */
export function useCurrentUser(): Associate {
  const id = useAuthStore((s) => s.currentAssociateId)
  const profile = useAuthStore((s) => s.profile)
  const role = useAuthStore((s) => s.role)

  if (isSupabaseConfigured) {
    return {
      id: profile?.id ?? id,
      name: profile?.name ?? '',
      email: profile?.email ?? '',
      phone: profile?.phone ?? '',
      role,
      status: 'active',
      joinedDate: profile?.joinedAt ?? new Date().toISOString(),
      avatarColor: '#C2410C',
      avatarUrl: profile?.avatarUrl,
      stats: { leads: 0, students: 0, revenue: 0, commission: 0, conversionRate: 0, callsMade: 0 },
    }
  }
  return associateById(id) ?? associates[0]
}
