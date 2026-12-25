import type { ReactNode } from 'react'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'
import { hasPermission, type PermissionKey } from '@/services/auth/permissions'

/**
 * Gates a button/section (not a whole route -- see RequireAuth for that) on
 * a specific permission from public.get_current_access(). Same pass-through
 * behavior as RequireAuth when Supabase isn't configured. `fallback` renders
 * in place of `children` rather than redirecting, since hiding one action on
 * an otherwise-visible page is the common case.
 */
export function RequirePermission({
  permission,
  children,
  fallback = null,
}: {
  permission: PermissionKey
  children: ReactNode
  fallback?: ReactNode
}) {
  const access = useSessionStore((s) => s.access)

  if (!isSupabaseConfigured) return <>{children}</>
  if (!access || !hasPermission(access.permissions, permission)) return <>{fallback}</>

  return <>{children}</>
}
