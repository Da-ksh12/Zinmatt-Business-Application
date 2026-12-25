import { Capacitor } from '@capacitor/core'
import { savePushSubscription, removePushSubscription } from './notificationService'

/**
 * Browser push (brief section 20). The subscription lifecycle (permission,
 * subscribe, unsubscribe, storage) is fully implemented; actually *sending*
 * a push requires a VAPID key pair this environment doesn't have configured
 * and a send-side Edge Function using a `web-push`-equivalent library --
 * neither exists yet (no provider/credentials were confirmed). See
 * docs/notifications-and-communication.md for exactly what's left.
 *
 * VITE_VAPID_PUBLIC_KEY must be set (frontend env) for `isPushConfigured()`
 * to be true. Never commit a real key pair to the repo.
 */

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

export function isPushSupported(): boolean {
  if (Capacitor.isNativePlatform()) return false
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

export function isPushConfigured(): boolean {
  return Boolean(VAPID_PUBLIC_KEY)
}

export function getPushPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported'
  return Notification.permission
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const base64Safe = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64Safe)
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)))
}

/** User-initiated only (brief section 20: never call this on first login/
 * automatically) -- always behind an explicit "Enable notifications" click. */
export async function enablePushNotifications(): Promise<{ ok: boolean; reason?: string }> {
  if (!isPushSupported()) return { ok: false, reason: 'This browser does not support push notifications.' }
  if (!isPushConfigured()) return { ok: false, reason: 'Push notifications are not configured for this environment yet.' }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return { ok: false, reason: 'Notification permission was not granted.' }

  const registration = await navigator.serviceWorker.register('/sw.js')
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY!) as BufferSource,
  })

  const json = subscription.toJSON()
  await savePushSubscription({
    endpoint: subscription.endpoint,
    p256dh: json.keys?.p256dh ?? '',
    auth: json.keys?.auth ?? '',
    userAgent: navigator.userAgent,
  })

  return { ok: true }
}

export async function disablePushNotifications(): Promise<void> {
  if (!isPushSupported()) return
  const registration = await navigator.serviceWorker.getRegistration('/sw.js')
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return
  await removePushSubscription(subscription.endpoint)
  await subscription.unsubscribe()
}
