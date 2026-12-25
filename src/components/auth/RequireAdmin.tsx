import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'
import { hasPermission } from '@/services/auth/permissions'

/**
 * Route-level guard for the whole /admin/* tree (Phase 10, brief section
 * 2/42/56 -- "Associates must never be able to access Admin APIs/data
 * simply by manually changing the URL... Verify role server-side").
 *
 * The real enforcement already exists independent of this component: every
 * admin-only RPC checks app.is_admin_or_above() server-side, and every
 * table's RLS policy scopes what a non-admin can actually read regardless
 * of what the frontend thinks. What was missing was the UX-layer
 * consequence of that -- a real associate could still render the entire
 * admin UI shell by typing /admin into the address bar (confirmed: neither
 * AdminPortalRoutes.tsx nor App.tsx had any guard at all, and
 * AdminLayout.tsx unconditionally forced the client-side authStore.role to
 * 'admin' on mount regardless of the real session). This component reads
 * the same server-verified `admin.view` permission
 * (public.get_current_access(), already used by RequirePermission) and
 * bounces a real, authenticated-but-not-admin user back to their own
 * portal -- never a blank/broken screen, never trusting the client's own
 * role state.
 *
 * Pass-through in mock mode (no .env.local) -- there is no real session to
 * check, and the existing "View as Admin/Associate" demo toggle remains the
 * only way to see either portal, exactly as before.
 */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const status = useSessionStore((s) => s.status)
  const access = useSessionStore((s) => s.access)

  if (!isSupabaseConfigured) return <>{children}</>
  if (status === 'loading') return null
  if (status === 'unauthenticated') return <Navigate to="/login" replace />
  if (!access || !hasPermission(access.permissions, 'admin.view')) return <Navigate to="/app" replace />

  return <>{children}</>
}
