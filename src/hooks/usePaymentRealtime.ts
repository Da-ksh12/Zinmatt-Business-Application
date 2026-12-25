import { useEffect, useRef } from 'react'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'

const PAYMENT_EVENTS = [
  'payment.received',
  'payment.recorded',
  'payment.updated',
  'enrollment.created',
  'refund.processed',
  'kyc.updated',
  'commission.transferred',
  'tools.requested',
  'tools.provided',
  'refund.requested',
  'discount.applied',
  'batch.transferred',
]

// One subscription per topic, shared by everything on screen: separate ones
// for the same topic can cancel each other when a component goes away.
const topics = new Map<string, { listeners: Set<() => void>; close: () => void }>()

function subscribe(topic: string, listener: () => void): () => void {
  const client = supabase!
  let entry = topics.get(topic)
  if (!entry) {
    const listeners = new Set<() => void>()
    let timer: number | undefined
    // Several events arrive together for one payment; re-read once.
    const notify = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => listeners.forEach((l) => l()), 300)
    }
    let channel = client.channel(topic, { config: { private: true } })
    for (const event of PAYMENT_EVENTS) channel = channel.on('broadcast', { event }, notify)
    let dropped = false
    channel.subscribe((status) => {
      // Whatever happened while disconnected was missed, so re-read on return.
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') dropped = true
      if (status === 'SUBSCRIBED' && dropped) {
        dropped = false
        notify()
      }
    })
    // Phones pause background tabs; catch up when the app is looked at again.
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now()
      else if (hiddenAt && Date.now() - hiddenAt > 15000) notify()
    }
    document.addEventListener('visibilitychange', onVisibility)
    entry = {
      listeners,
      close: () => {
        window.clearTimeout(timer)
        document.removeEventListener('visibilitychange', onVisibility)
        client.removeChannel(channel)
      },
    }
    topics.set(topic, entry)
  }
  entry.listeners.add(listener)
  return () => {
    const current = topics.get(topic)
    if (!current) return
    current.listeners.delete(listener)
    if (current.listeners.size === 0) {
      current.close()
      topics.delete(topic)
    }
  }
}

/** Calls `onEvent` when money data changes. An associate listens on their own
 * topic (a Razorpay webhook calls app.emit_payment_event, which sends there);
 * without an associate id, the organisation topic. The message carries no
 * details -- screens re-read through the access rules. */
export function usePaymentRealtime(onEvent: () => void, associateId?: string | null) {
  const organizationId = useSessionStore((s) => s.access?.organizationId)
  const latest = useRef(onEvent)
  latest.current = onEvent

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return
    const topic = associateId ? `user:${associateId}` : organizationId ? `organization:${organizationId}` : null
    if (!topic) return
    return subscribe(topic, () => latest.current())
  }, [associateId, organizationId])
}
