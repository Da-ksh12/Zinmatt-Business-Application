import { Capacitor } from '@capacitor/core'

const WEBSITE = (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined) ?? 'https://zinmatt.aflix.co.in'

/** The address students open: the website, even when the app runs inside the
 * Android wrapper, where the page's own address is a private local one. */
export function publicOrigin(): string {
  const local = window.location.hostname === 'localhost' && !window.location.port
  return Capacitor.isNativePlatform() || local ? WEBSITE : window.location.origin
}
