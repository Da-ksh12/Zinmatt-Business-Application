import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, CheckCheck } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'
import { useBasePath } from '@/hooks/useBasePath'
import { notificationDestination } from '@/services/notifications/notificationService'
import { useNotificationStore } from '@/store/notificationStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { formatRelativeTime } from '@/lib/utils'
import { NOTIFICATION_ICON } from './notificationMeta'
import type { AppNotification } from '@/data/types'

/** Desktop notification bell (brief section 27): badge + dropdown showing
 * recent notifications and a "View all" link to the full Notification
 * Center. Never shows more than a handful here -- the full paginated list
 * lives on its own page. */
export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const basePath = useBasePath()
  const unreadCount = useNotificationStore((s) => s.unreadCount)
  const recent = useNotificationStore((s) => s.recent)
  const markRead = useNotificationStore((s) => s.markRead)
  const markAllRead = useNotificationStore((s) => s.markAllRead)

  if (!isSupabaseConfigured) return null

  function open_(n: AppNotification) {
    if (!n.readAt) markRead(n.id).catch(() => {})
    setOpen(false)
    navigate(notificationDestination(n, basePath) ?? `${basePath}/notifications`)
  }

  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative flex size-9 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-muted hover:text-fg"
      >
        <Bell className="size-[18px]" />
        {unreadCount > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-fg-on-solid">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-11 z-20 w-80 rounded-2xl border border-border bg-surface p-2 shadow-lg animate-scale-in">
            <div className="flex items-center justify-between px-2 py-1.5">
              <p className="text-sm font-semibold text-fg">Notifications</p>
              {unreadCount > 0 && (
                <button onClick={() => markAllRead()} className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                  <CheckCheck className="size-3.5" /> Mark all read
                </button>
              )}
            </div>
            <div className="max-h-80 overflow-y-auto">
              {recent.length === 0 ? (
                <EmptyState icon={Bell} title="No notifications yet" className="border-0 py-8" />
              ) : (
                recent.map((n) => {
                  const Icon = NOTIFICATION_ICON[n.category]
                  return (
                    <button
                      key={n.id}
                      onClick={() => open_(n)}
                      className="flex w-full items-start gap-2.5 rounded-xl px-2 py-2.5 text-left hover:bg-surface-muted"
                    >
                      <div className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${n.readAt ? 'bg-surface-muted text-fg-subtle' : 'bg-primary-tint text-primary'}`}>
                        <Icon className="size-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-sm ${n.readAt ? 'text-fg-muted' : 'font-semibold text-fg'}`}>{n.title}</p>
                        {n.body && <p className="truncate text-xs text-fg-muted">{n.body}</p>}
                      </div>
                      <span className="shrink-0 text-[11px] text-fg-subtle">{formatRelativeTime(n.createdAt)}</span>
                    </button>
                  )
                })
              )}
            </div>
            <button
              onClick={() => {
                setOpen(false)
                navigate(`${basePath}/notifications`)
              }}
              className="mt-1 block w-full rounded-lg px-2 py-2 text-center text-sm font-medium text-primary hover:bg-primary-tint"
            >
              View all
            </button>
          </div>
        </>
      )}
    </div>
  )
}
