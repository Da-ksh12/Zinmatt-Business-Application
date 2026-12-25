import { useEffect } from 'react'
import { AppShell } from '@/components/layout/AppShell'
import { adminBottomNav, adminNav, adminSecondaryNav, type NavItem } from '@/config/nav'
import { useAuthStore } from '@/store/authStore'
import { useOrgScope } from '@/hooks/useOrgScope'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

function visibleTo(items: NavItem[], role: string) {
  return items.filter((item) => !item.roles || item.roles.includes(role as never))
}

export function AdminLayout() {
  const role = useAuthStore((s) => s.role)
  const setRole = useAuthStore((s) => s.setRole)
  const scope = useOrgScope()

  // Mock-mode demo convenience only -- in real mode, role is derived from
  // the actual session (App.tsx) and RequireAdmin has already verified
  // access before this layout ever renders, so forcing it here would only
  // ever paper over a real mismatch rather than reflect one.
  useEffect(() => {
    if (!isSupabaseConfigured && role !== 'admin') setRole('admin')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // scope.role is the REAL role (admin/super_admin/franchise/sub_franchise) --
  // authStore.role is deliberately collapsed to just 'admin' for shell
  // selection and can't tell these apart (see useOrgScope.ts).
  const roleLabel = scope.isMainFranchise ? 'Main Franchise' : scope.isSubFranchise ? 'Sub-Franchise' : 'Admin'

  return (
    <AppShell
      primaryNav={visibleTo(adminNav, scope.role)}
      secondaryNav={visibleTo(adminSecondaryNav, scope.role)}
      bottomNav={adminBottomNav}
      roleLabel={roleLabel}
    />
  )
}
