import { useEffect } from 'react'

let lockCount = 0

/** Prevents the page behind an open modal/sheet from scrolling on touch devices, and restores the previous state once every lock releases. Ref-counted so nested/overlapping overlays don't fight over cleanup. */
export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return
    if (lockCount === 0) {
      document.body.style.overflow = 'hidden'
      document.body.style.touchAction = 'none'
    }
    lockCount += 1
    return () => {
      lockCount -= 1
      if (lockCount === 0) {
        document.body.style.overflow = ''
        document.body.style.touchAction = ''
      }
    }
  }, [active])
}
