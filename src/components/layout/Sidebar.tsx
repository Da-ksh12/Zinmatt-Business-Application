import { useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, ChevronRight, ChevronsLeft } from 'lucide-react'
import type { NavItem } from '@/config/nav'
import { useUiStore } from '@/store/uiStore'
import { useCurrentUser } from '@/store/authStore'
import { Avatar } from '@/components/ui/Avatar'
import { Tooltip } from '@/components/ui/Tooltip'
import { Logo } from '@/components/ui/Logo'
import { cn } from '@/lib/utils'
import { useNotificationStore } from '@/store/notificationStore'

interface SidebarProps {
  primaryNav: NavItem[]
  secondaryNav: NavItem[]
  roleLabel: string
}

export function Sidebar({ primaryNav, secondaryNav, roleLabel }: SidebarProps) {
  const collapsed = useUiStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)
  const user = useCurrentUser()
  const settingsPath = secondaryNav[0]?.to

  return (
    <motion.aside
      animate={{ width: collapsed ? 76 : 252 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className="sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-surface lg:flex"
    >
      <div className={cn('flex h-16 items-center gap-2.5 px-5', collapsed && 'justify-center px-0')}>
        <Logo size={26} />
        <AnimatePresence>
          {!collapsed && (
            <motion.span
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="text-[16px] font-semibold tracking-tight text-fg"
            >
              Zinmatt
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      <nav className="flex-1 space-y-[3px] overflow-y-auto overflow-x-hidden px-3 py-1.5">
        {!collapsed && (
          <p className="px-3 pb-1.5 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">
            Workspace
          </p>
        )}
        {primaryNav.map((item, i) => (
          <div key={item.to}>
            {!collapsed && item.sectionLabel && item.sectionLabel !== primaryNav[i - 1]?.sectionLabel && (
              <p className="px-3 pb-1.5 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">
                {item.sectionLabel}
              </p>
            )}
            {item.children?.length ? (
              <SidebarGroup item={item} collapsed={collapsed} />
            ) : (
              <SidebarLink item={item} collapsed={collapsed} groupId="primary" />
            )}
          </div>
        ))}
      </nav>

      <div className="space-y-[3px] border-t border-border px-3 py-3">
        {secondaryNav.map((item) => (
          <SidebarLink key={item.to} item={item} collapsed={collapsed} groupId="secondary" />
        ))}
        <button
          onClick={toggleSidebar}
          className={cn(
            'flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-sm text-fg-subtle transition-colors duration-150 hover:bg-surface-muted hover:text-fg-muted',
            collapsed && 'justify-center',
          )}
        >
          <ChevronsLeft className={cn('size-[17px] shrink-0 transition-transform duration-300 ease-out', collapsed && 'rotate-180')} />
          {!collapsed && 'Collapse'}
        </button>
      </div>

      <NavLink
        to={settingsPath ?? '#'}
        className={cn(
          'group flex items-center gap-3 border-t border-border p-4 transition-colors duration-150 hover:bg-surface-muted',
          collapsed && 'justify-center px-2',
        )}
      >
        <Avatar name={user.name} color={user.avatarColor} src={user.avatarUrl} size="sm" className="shrink-0 ring-2 ring-transparent transition-all duration-150 group-hover:ring-border-strong" />
        {!collapsed && (
          <>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-fg">{user.name}</p>
              <p className="truncate text-xs text-fg-subtle">{roleLabel}</p>
            </div>
            <ChevronRight className="size-3.5 shrink-0 text-fg-subtle opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
          </>
        )}
      </NavLink>
    </motion.aside>
  )
}

/** An item with sub-items (Webinars → Webinar Calendar). */
function SidebarGroup({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const location = useLocation()
  const childActive = (item.children ?? []).some((c) => location.pathname.startsWith(c.to))
  const parentActive = location.pathname.startsWith(item.to) && !childActive
  const [open, setOpen] = useState(true)
  return (
    <div>
      <div className="relative">
        <SidebarLink item={item} collapsed={collapsed} groupId="primary" forceActive={parentActive} />
        {!collapsed && (
          <button
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? `Hide ${item.label} menu` : `Show ${item.label} menu`}
            aria-expanded={open}
            className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-fg-subtle hover:bg-surface-muted hover:text-fg"
          >
            <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
          </button>
        )}
      </div>
      {!collapsed && open && (
        <div className="ml-[21px] mt-[3px] space-y-[3px] border-l border-border pl-2">
          {(item.children ?? []).map((c) => (
            <SidebarLink key={c.to} item={c} collapsed={false} groupId="primary" />
          ))}
        </div>
      )}
    </div>
  )
}

function SidebarLink({ item, collapsed, groupId, forceActive }: { item: NavItem; collapsed: boolean; groupId: string; forceActive?: boolean }) {
  const Icon = item.icon
  const location = useLocation()
  const isActive = forceActive ?? (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to))
  const unreadCount = useNotificationStore((s) => (item.to.endsWith('/notifications') ? s.unreadCount : 0))

  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      className={cn(
        'relative flex items-center gap-3 rounded-[8px] px-3 py-[9px] text-[13.5px] font-medium transition-colors duration-150',
        collapsed && 'justify-center px-0',
        isActive ? 'bg-primary-tint/50 text-fg' : 'text-fg-muted hover:bg-surface-muted/70 hover:text-fg',
      )}
    >
      {isActive && (
        <motion.span
          layoutId={`sidebar-indicator-${groupId}`}
          className="absolute inset-y-[7px] left-0 w-[3px] rounded-full bg-primary"
          transition={{ type: 'spring', stiffness: 500, damping: 40 }}
        />
      )}
      <span className="relative shrink-0">
        <Icon className={cn('size-[17px]', isActive && 'text-primary')} strokeWidth={isActive ? 2.1 : 1.75} />
        {unreadCount > 0 && collapsed && <span className="absolute -right-1 -top-1 flex size-2 rounded-full bg-danger" />}
      </span>
      {!collapsed && <span className={cn('relative flex-1 truncate', item.children && 'pr-6')}>{item.label}</span>}
      {!collapsed && unreadCount > 0 && (
        <span className="relative flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-fg-on-solid">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </NavLink>
  )

  if (collapsed) {
    return (
      <Tooltip content={item.label} side="top">
        {link}
      </Tooltip>
    )
  }
  return link
}
