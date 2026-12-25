import { create } from 'zustand'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import {
  fetchCurrentAccess,
  fetchCurrentProfile,
  getCurrentSession,
  onAuthStateChange,
  type CurrentAccess,
} from '@/services/auth/sessionService'
import { useAuthStore } from '@/store/authStore'

export type SessionStatus = 'unconfigured' | 'loading' | 'authenticated' | 'unauthenticated'

interface SessionState {
  status: SessionStatus
  session: Session | null
  access: CurrentAccess | null
  /** Starts the auth-state subscription. Idempotent and a no-op when
   * Supabase isn't configured -- safe to call from more than one component. */
  init: () => void
  refreshAccess: () => Promise<void>
  /** Resolve the current Supabase session right now (used by the login form
   * so it never navigates before the guarded routes can see the new session). */
  resolveNow: () => Promise<void>
}

let subscribed = false

async function resolveSession(
  session: Session | null,
  set: (partial: Partial<SessionState>) => void,
) {
  if (!session) {
    useAuthStore.getState().clearSession()
    set({ status: 'unauthenticated', session: null, access: null })
    return
  }
  const access = await fetchCurrentAccess().catch(() => null)
  // Sync the real identity into the app-wide auth store BEFORE flipping to
  // "authenticated" -- pages behind RequireAuth mount the moment that flips,
  // and must never see (or query with) a stale/mock associate id.
  if (access?.role && access.userId) {
    const profile = await fetchCurrentProfile(access.userId).catch(() => null)
    useAuthStore.getState().syncFromSession(access.role === 'associate' ? 'associate' : 'admin', access.userId, profile)
  } else {
    useAuthStore.getState().clearSession()
  }
  set({ status: 'authenticated', session, access })
}

export const useSessionStore = create<SessionState>((set, get) => ({
  status: isSupabaseConfigured ? 'loading' : 'unconfigured',
  session: null,
  access: null,

  init: () => {
    if (subscribed || !isSupabaseConfigured) return
    subscribed = true

    getCurrentSession()
      .then((session) => resolveSession(session, set))
      .catch(() => set({ status: 'unauthenticated', session: null, access: null }))

    onAuthStateChange((session) => {
      resolveSession(session, set)
    })
  },

  resolveNow: async () => {
    if (!isSupabaseConfigured) return
    const session = await getCurrentSession().catch(() => null)
    await resolveSession(session, set)
  },

  refreshAccess: async () => {
    if (!isSupabaseConfigured || get().status !== 'authenticated') return
    const access = await fetchCurrentAccess().catch(() => null)
    set({ access })
  },
}))
