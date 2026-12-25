import { useRef } from 'react'

interface LongPressHandlers {
  onTouchStart: () => void
  onTouchEnd: () => void
  onTouchMove: () => void
}

/** Fires `onLongPress` after ~450ms of a sustained touch, cancelled by movement or early release. Desktop pointer events are left untouched so click/hover behavior is unaffected. */
export function useLongPress(onLongPress: () => void, delay = 450): LongPressHandlers {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function start() {
    timer.current = setTimeout(() => {
      if (navigator.vibrate) navigator.vibrate(8)
      onLongPress()
    }, delay)
  }

  function clear() {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }

  return { onTouchStart: start, onTouchEnd: clear, onTouchMove: clear }
}
