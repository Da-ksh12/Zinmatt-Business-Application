import { useEffect } from 'react'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'
import { useNotificationStore } from '@/store/notificationStore'

/**
 * The first real Supabase Realtime subscription in this codebase (every
 * prior phase used the refetch-after-mutation / refreshKey pattern instead).
 * Subscribes to the private `user:{id}` broadcast topic that
 * app.create_notification() (Phase 9) sends `notification.created` events
 * to -- the same topic shape app.emit_payment_event/emit_followup_event/
 * emit_call_event already use, authorized by the Realtime Authorization
 * policies on realtime.messages (migration 0023). An associate only ever
 * subscribes to their *own* user id -- there is no organization-wide
 * notification-content channel (brief section 4/28: never broadcast
 * another user's notification content, even to an admin).
 */
export function useNotificationRealtime() {
  const userId = useSessionStore((s) => s.session?.user.id)
  const refresh = useNotificationStore((s) => s.refresh)
  const bumpUnread = useNotificationStore((s) => s.bumpUnread)

  useEffect(() => {
    const client = supabase
    if (!isSupabaseConfigured || !client || !userId) return

    refresh().catch(() => {})

    const channel = client
      .channel(`user:${userId}`, { config: { private: true } })
      .on('broadcast', { event: 'notification.created' }, () => {
        bumpUnread()
        refresh().catch(() => {})
      })
      .subscribe()

    return () => {
      client.removeChannel(channel)
    }
  }, [userId, refresh, bumpUnread])
}
