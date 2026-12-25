import { useUiStore } from '@/store/uiStore'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'

/**
 * Wires the app up to the native shell when running inside the Capacitor
 * Android wrapper (no-ops entirely on the web, where these plugins don't
 * apply). Handles: status bar styling per theme, splash screen hand-off,
 * and the hardware back button (navigate history, or confirm-exit at root).
 */
export function useNativeShell(theme: 'light' | 'dark') {
  const navigate = useNavigate()

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return

    let cancelled = false
    ;(async () => {
      const { SplashScreen } = await import('@capacitor/splash-screen')
      if (!cancelled) await SplashScreen.hide()
    })()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return

    let cancelled = false
    ;(async () => {
      const { StatusBar, Style } = await import('@capacitor/status-bar')
      if (cancelled) return
      await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light })
      await StatusBar.setBackgroundColor({ color: theme === 'dark' ? '#09090b' : '#ffffff' })
    })()

    return () => {
      cancelled = true
    }
  }, [theme])

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return

    let lastBackPress = 0
    let listenerHandle: { remove: () => void } | undefined

    ;(async () => {
      const { App } = await import('@capacitor/app')
      listenerHandle = await App.addListener('backButton', () => {
        if (window.history.length > 1) {
          navigate(-1)
          return
        }
        const now = Date.now()
        if (now - lastBackPress < 2000) {
          App.exitApp()
        } else {
          lastBackPress = now
          useUiStore.getState().addToast({ title: 'Press back again to exit', variant: 'default' })
        }
      })
    })()

    return () => {
      listenerHandle?.remove()
    }
  }, [navigate])
}
