import { DueCollectionsPopup } from '@/components/domain/DueCollectionsPopup'
import { Outlet } from 'react-router-dom'
import type { NavItem } from '@/config/nav'
import { Sidebar } from './Sidebar'
import { BottomNav } from './BottomNav'
import { MobileNavDrawer } from './MobileNavDrawer'
import { useNotificationRealtime } from '@/hooks/useNotificationRealtime'

interface AppShellProps {
  primaryNav: NavItem[]
  secondaryNav: NavItem[]
  bottomNav: NavItem[]
  roleLabel: string
}

export function AppShell({ primaryNav, secondaryNav, bottomNav, roleLabel }: AppShellProps) {
  // AppShell is the layout Route's own element -- it persists across every
  // child-route navigation (only <Outlet/>'s contents change), so this is
  // the one place a single realtime channel subscription should live, not
  // Header (rendered fresh by every page).
  useNotificationRealtime()

  const moreItems = [
    ...primaryNav.filter((item) => !bottomNav.some((b) => b.to === item.to)).flatMap((item) => [item, ...(item.children ?? [])]),
    ...secondaryNav,
  ]

  return (
    <div className="flex min-h-screen bg-bg">
      <Sidebar primaryNav={primaryNav} secondaryNav={secondaryNav} roleLabel={roleLabel} />
      <MobileNavDrawer primaryNav={primaryNav} secondaryNav={secondaryNav} roleLabel={roleLabel} />
      <div className="flex min-w-0 flex-1 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0">
        <Outlet />
      </div>
      <BottomNav items={bottomNav} moreItems={moreItems} />
      <DueCollectionsPopup />
    </div>
  )
}
