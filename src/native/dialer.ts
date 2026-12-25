import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/** Android-only "direct dial" (see android DialerPlugin.java). Everything is
 * optional: on the web, iOS, or if the associate hasn't allowed it, callers
 * simply use the normal tel: hand-off. */
export type CallDeviceState = 'idle' | 'ringing' | 'offhook'

interface DialerPlugin {
  checkStatus(): Promise<{ granted: boolean }>
  requestAccess(): Promise<{ granted: boolean }>
  call(options: { number: string }): Promise<void>
  startCallStateWatcher(): Promise<void>
  stopCallStateWatcher(): Promise<void>
  addListener(event: 'callState', handler: (e: { state: CallDeviceState }) => void): Promise<PluginListenerHandle>
}

const Dialer = registerPlugin<DialerPlugin>('Dialer')

export function isDirectDialSupported(): boolean {
  try {
    return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('Dialer')
  } catch {
    return false
  }
}

export async function directDialGranted(): Promise<boolean> {
  if (!isDirectDialSupported()) return false
  try {
    return (await Dialer.checkStatus()).granted
  } catch {
    return false
  }
}

/** Asks Android for the phone permissions; false if the user says no. */
export async function requestDirectDialAccess(): Promise<boolean> {
  if (!isDirectDialSupported()) return false
  try {
    return (await Dialer.requestAccess()).granted
  } catch {
    return false
  }
}

/** Places the call immediately. Resolves false (never throws) if it could not. */
export async function directDial(number: string): Promise<boolean> {
  if (!isDirectDialSupported()) return false
  try {
    await Dialer.call({ number })
    return true
  } catch {
    return false
  }
}

/** Calls `onState` for each device call-state change; returns a stop function. */
export async function watchCallState(onState: (state: CallDeviceState) => void): Promise<() => void> {
  if (!isDirectDialSupported()) return () => {}
  try {
    const handle = await Dialer.addListener('callState', (e) => onState(e.state))
    await Dialer.startCallStateWatcher()
    return () => {
      void handle.remove()
      void Dialer.stopCallStateWatcher().catch(() => {})
    }
  } catch {
    return () => {}
  }
}
