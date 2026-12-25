import { useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { MoreHorizontal, X } from 'lucide-react'
import type { NavItem } from '@/config/nav'
import { cn } from '@/lib/utils'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { useNotificationStore } from '@/store/notificationStore'

interface BottomNavProps {
  items: NavItem[]
  moreItems: NavItem[]
}

export function BottomNav({ items, moreItems }: BottomNavProps) {
  const [moreOpen, setMoreOpen] = useState(false)
  const location = useLocation()
  useBodyScrollLock(moreOpen)
  const unreadCount = useNotificationStore((s) => s.unreadCount)

  return (
    <>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(4rem+env(safe-area-inset-bottom))] items-stretch border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
        {items.map((item) => {
          const isActive = item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className="relative flex flex-1 flex-col items-center justify-center gap-1"
            >
              <motion.div
                animate={{ scale: isActive ? 1.05 : 1 }}
                transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                className={cn(
                  'flex size-9 items-center justify-center rounded-full transition-colors duration-150',
                  isActive && 'bg-primary-tint',
                )}
              >
                <item.icon className={cn('size-[19px]', isActive ? 'text-primary' : 'text-fg-subtle')} strokeWidth={isActive ? 2.25 : 1.9} />
              </motion.div>
              <span className={cn('text-[11px] font-medium', isActive ? 'text-primary' : 'text-fg-subtle')}>{item.label}</span>
            </NavLink>
          )
        })}
        <button
          onClick={() => setMoreOpen(true)}
          className="flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium text-fg-subtle"
        >
          <div className="relative flex size-9 items-center justify-center">
            <MoreHorizontal className="size-[19px]" />
            {unreadCount > 0 && <span className="absolute right-1 top-1 flex size-2 rounded-full bg-danger" />}
          </div>
          More
        </button>
      </nav>

      <AnimatePresence>
        {moreOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/40 lg:hidden"
              onClick={() => setMoreOpen(false)}
            />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 340 }}
              className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border-t border-border bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg lg:hidden"
            >
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[15px] font-semibold text-fg">More</p>
                <button onClick={() => setMoreOpen(false)} className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-muted">
                  <X className="size-4" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {moreItems.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMoreOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'flex flex-col items-center gap-2 rounded-xl border border-border p-3 text-xs font-medium transition-colors active:scale-[0.97]',
                        isActive ? 'border-primary/30 bg-primary-tint text-primary' : 'text-fg-muted hover:bg-surface-muted',
                      )
                    }
                  >
                    <span className="relative">
                      <item.icon className="size-5" />
                      {item.to.endsWith('/notifications') && unreadCount > 0 && (
                        <span className="absolute -right-1 -top-1 flex size-2 rounded-full bg-danger" />
                      )}
                    </span>
                    <span className="text-center leading-tight">{item.label}</span>
                  </NavLink>
                ))}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  )
}
