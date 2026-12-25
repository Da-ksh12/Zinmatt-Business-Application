import { NavLink } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import type { NavItem } from '@/config/nav'
import { useUiStore } from '@/store/uiStore'
import { useCurrentUser } from '@/store/authStore'
import { Avatar } from '@/components/ui/Avatar'
import { Logo } from '@/components/ui/Logo'
import { cn } from '@/lib/utils'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'

interface MobileNavDrawerProps {
  primaryNav: NavItem[]
  secondaryNav: NavItem[]
  roleLabel: string
}

export function MobileNavDrawer({ primaryNav, secondaryNav, roleLabel }: MobileNavDrawerProps) {
  const open = useUiStore((s) => s.mobileNavOpen)
  const setOpen = useUiStore((s) => s.setMobileNavOpen)
  const user = useCurrentUser()
  useBodyScrollLock(open)

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-black/40 lg:hidden"
            onClick={() => setOpen(false)}
          />
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 320 }}
            className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-surface shadow-lg lg:hidden"
          >
            <div className="flex h-16 items-center justify-between px-5">
              <div className="flex items-center gap-2.5">
                <Logo size={26} />
                <span className="text-[17px] font-semibold tracking-tight text-fg">Zinmatt</span>
              </div>
              <button onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-muted">
                <X className="size-5" />
              </button>
            </div>

            <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">
              {primaryNav.flatMap((item): Array<NavItem & { child?: boolean }> => [item, ...(item.children ?? []).map((c) => ({ ...c, child: true }))]).map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end || Boolean(item.children)}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      'relative flex items-center gap-3 rounded-[8px] px-3 py-2.5 text-sm font-medium transition-colors duration-150',
                      item.child && 'ml-5',
                      isActive ? 'bg-primary-tint/50 text-fg' : 'text-fg-muted hover:bg-surface-muted hover:text-fg',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary" />}
                      <item.icon className={cn('size-[18px]', isActive && 'text-primary')} strokeWidth={isActive ? 2.1 : 1.75} />
                      {item.label}
                    </>
                  )}
                </NavLink>
              ))}
              <div className="my-2 border-t border-border" />
              {secondaryNav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      'relative flex items-center gap-3 rounded-[8px] px-3 py-2.5 text-sm font-medium transition-colors duration-150',
                      isActive ? 'bg-primary-tint/50 text-fg' : 'text-fg-muted hover:bg-surface-muted hover:text-fg',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary" />}
                      <item.icon className={cn('size-[18px]', isActive && 'text-primary')} strokeWidth={isActive ? 2.1 : 1.75} />
                      {item.label}
                    </>
                  )}
                </NavLink>
              ))}
            </nav>

            <div className="flex items-center gap-3 border-t border-border p-4">
              <Avatar name={user.name} color={user.avatarColor} src={user.avatarUrl} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-fg">{user.name}</p>
                <p className="truncate text-xs text-fg-muted">{roleLabel}</p>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
