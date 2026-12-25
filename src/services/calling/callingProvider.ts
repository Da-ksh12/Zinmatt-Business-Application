import type { CallStatus } from '@/data/types'

/**
 * The one seam between the calling workspace UI and however a call is
 * actually placed. No telephony provider has been selected/confirmed yet
 * (Phase 8 brief) -- everything above this interface must stay ignorant of
 * that decision, so a real provider can be dropped in later without
 * touching the workspace, the queue, or the outcome flow.
 *
 * `getCallStatus()` must only ever return a status this provider can
 * actually verify. Returning anything else (a guessed 'ringing'/'connected')
 * would be exactly the fake telephony the brief forbids.
 */
export interface CallingProvider {
  readonly name: string
  /** Best-effort: true only means "the OS dialer/app was asked to place this call", never that it connected. */
  initiateCall(phoneNumber: string): { initiated: boolean }
  /** Null when this provider has no way to know -- never a guess. */
  getCallStatus(): CallStatus | null
  /** No-op for a provider with nothing to command-terminate (see NativeDeviceProvider). */
  endCall(): void
}

/**
 * Opens the device/OS's own calling mechanism (`tel:`). This is the only
 * provider actually implemented this phase. It cannot detect ringing,
 * connection, or hang-up -- once `tel:` is opened, the browser has no
 * further visibility into the call, so it reports nothing beyond the
 * initiation itself. The workspace must ask the associate to confirm when
 * they're done (there is no other honest signal available).
 */
export class NativeDeviceProvider implements CallingProvider {
  readonly name = 'native_device'

  initiateCall(phoneNumber: string): { initiated: boolean } {
    if (!phoneNumber) return { initiated: false }
    const sanitized = phoneNumber.replace(/[^\d+]/g, '')
    if (!sanitized) return { initiated: false }
    // A throw-away anchor click rather than `window.location.href = tel:...`:
    // it hands the number to the OS dialer (Android WebView / iOS / desktop
    // handler) without navigating -- and so without any risk of unloading or
    // freezing -- the app page itself.
    const link = document.createElement('a')
    link.href = `tel:${sanitized}`
    link.rel = 'noopener'
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    return { initiated: true }
  }

  getCallStatus(): CallStatus | null {
    // No signal is available for a native/device call from inside the
    // browser -- deliberately not 'ringing'/'connected'. The UI must show
    // "Duration unavailable" / a plain "Call Initiated" state instead of
    // inventing anything past this.
    return null
  }

  endCall(): void {
    // Nothing to command-terminate: the OS/telephone app owns the call
    // once tel: has been opened.
  }
}

/*
 * FutureTelephonyProvider (not implemented -- brief section 20/33)
 * -----------------------------------------------------------------
 * Once a real provider is selected and its credentials are configured, a
 * class implementing CallingProvider would live here, e.g.:
 *
 *   export class FutureTelephonyProvider implements CallingProvider {
 *     readonly name = 'exotel' // or whichever provider is chosen
 *     initiateCall(phoneNumber) {
 *       // call an Edge Function that places an outbound call via the
 *       // provider's API using server-held credentials (never in the
 *       // frontend), returns { initiated } from that response
 *     }
 *     getCallStatus() {
 *       // read the most recent status the provider's webhook has recorded
 *       // for this call (ringing/connected/ended/failed) -- a REAL signal,
 *       // not inferred client-side
 *     }
 *     endCall() {
 *       // call the provider's "hang up" API, if it offers one
 *     }
 *   }
 *
 * See docs/calling-engine.md's "Future Telephony Integration" section for
 * exactly what this needs (credentials, webhook, caller ID, recording).
 * No provider is selected or integrated in this phase.
 */

export function getCallingProvider(): CallingProvider {
  return new NativeDeviceProvider()
}
