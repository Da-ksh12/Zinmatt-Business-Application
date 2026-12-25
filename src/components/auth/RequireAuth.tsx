import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'

/**
 * Pass-through whenever Supabase isn't configured -- which is the state of
 * this repo today, with no .env.local (see docs/authentication.md). That
 * keeps the existing mock-data demo working exactly as before. Once a local
 * Supabase project exists, .env.local is filled in, and this is wired into a
 * route tree, it enforces a real session and a non-suspended/deactivated
 * account -- both checked server-side already (RLS), this is just the UI
 * redirect so a locked-out session doesn't sit on a blank/broken screen.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useSessionStore((s) => s.status)
  const access = useSessionStore((s) => s.access)

  if (!isSupabaseConfigured) return <>{children}</>
  if (status === 'loading') return null
  if (status === 'unauthenticated') return <Navigate to="/login" replace />
  // Fail closed: a valid Supabase session alone is not enough -- the account
  // must also hold an active organization membership (a role). A stray/
  // half-created auth user with no membership must never see the app shell.
  if (!access || !access.role || access.status !== 'active') return <Navigate to="/login" replace />

  return <>{children}</>
}
