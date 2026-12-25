import type { MessageTemplate } from '@/data/types'
import { renderTemplate } from './templateEngine'

/**
 * User-initiated WhatsApp sharing only (brief section 17). Opens the user's
 * own WhatsApp (wa.me deep link) with a prepared message -- there is no
 * WhatsApp Business API here, and the caller must never claim the message
 * was sent/delivered/read once this returns; only that sharing was
 * initiated (see logWhatsappInitiated, Phase 7).
 */
export function openWhatsApp(phone: string, message: string) {
  const sanitizedPhone = phone.replace(/\D/g, '')
  const url = `https://wa.me/${sanitizedPhone}${message ? `?text=${encodeURIComponent(message)}` : ''}`
  window.open(url, '_blank', 'noopener,noreferrer')
}

/** Picks a saved template by key and renders it, or falls back to a plain
 * default message if the organization hasn't configured that template yet
 * -- a missing template must never block the associate from sharing. */
export function buildMessage(templates: MessageTemplate[] | null | undefined, key: string, variables: Record<string, string | number | undefined>, fallback: string): string {
  const template = templates?.find((t) => t.key === key)
  return template ? renderTemplate(template.body, variables) : fallback
}

export type WebShareResult = 'shared' | 'unsupported' | 'cancelled'

/** Web Share API (brief section 18) where the browser/device supports it --
 * never fabricates a result if the API is absent or the user cancels. */
export async function shareViaWebShare(input: { title?: string; text: string; url?: string }): Promise<WebShareResult> {
  if (typeof navigator === 'undefined' || !navigator.share) return 'unsupported'
  try {
    await navigator.share(input)
    return 'shared'
  } catch {
    return 'cancelled'
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
