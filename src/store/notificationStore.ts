import { create } from 'zustand'
import type { AppNotification } from '@/data/types'
import { getUnreadNotificationCount, listNotifications, markAllNotificationsRead, markNotificationRead } from '@/services/notifications/notificationService'

interface NotificationState {
  unreadCount: number
  recent: AppNotification[]
  loaded: boolean
  refresh: () => Promise<void>
  markRead: (id: string) => Promise<void>
  markAllRead: () => Promise<void>
  /** Called by useNotificationRealtime on a `notification.created` broadcast
   * -- bumps the badge immediately, then a full refresh fills in the row. */
  bumpUnread: () => void
}

export const useNotificationStore = create<NotificationState>((set, get) => ({
  unreadCount: 0,
  recent: [],
  loaded: false,

  refresh: async () => {
    const [count, page] = await Promise.all([getUnreadNotificationCount(), listNotifications({ pageSize: 8 })])
    set({ unreadCount: count, recent: page.notifications, loaded: true })
  },

  markRead: async (id) => {
    const wasUnread = get().recent.find((n) => n.id === id && !n.readAt)
    set((s) => ({
      recent: s.recent.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)),
      unreadCount: wasUnread ? Math.max(0, s.unreadCount - 1) : s.unreadCount,
    }))
    await markNotificationRead(id)
  },

  markAllRead: async () => {
    set((s) => ({ recent: s.recent.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })), unreadCount: 0 }))
    await markAllNotificationsRead()
  },

  bumpUnread: () => set((s) => ({ unreadCount: s.unreadCount + 1 })),
}))
