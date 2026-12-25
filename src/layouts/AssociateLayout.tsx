import { useEffect } from 'react'
import { AppShell } from '@/components/layout/AppShell'
import { associateBottomNav, associateNav, associateSecondaryNav } from '@/config/nav'
import { useAuthStore } from '@/store/authStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

export function AssociateLayout() {
  const role = useAuthStore((s) => s.role)
  const setRole = useAuthStore((s) => s.setRole)

  // Mock-mode demo convenience only -- see AdminLayout.tsx's identical note.
  useEffect(() => {
    if (!isSupabaseConfigured && role !== 'associate') setRole('associate')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <AppShell
      primaryNav={associateNav}
      secondaryNav={associateSecondaryNav}
      bottomNav={associateBottomNav}
      roleLabel="Associate"
    />
  )
}
