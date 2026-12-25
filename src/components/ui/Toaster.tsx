import { AnimatePresence, motion } from 'framer-motion'
import { CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { useUiStore } from '@/store/uiStore'
import { cn } from '@/lib/utils'

const iconByVariant = {
  default: Info,
  success: CheckCircle2,
  danger: XCircle,
}

export function Toaster() {
  const toasts = useUiStore((s) => s.toasts)
  const removeToast = useUiStore((s) => s.removeToast)

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-16 z-[100] flex flex-col items-center gap-2 p-4 sm:bottom-0 sm:items-end">
      <AnimatePresence>
        {toasts.map((toast) => {
          const Icon = iconByVariant[toast.variant ?? 'default']
          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border border-border bg-surface p-4 shadow-lg"
            >
              <Icon
                className={cn(
                  'mt-0.5 size-5 shrink-0',
                  toast.variant === 'success' && 'text-success',
                  toast.variant === 'danger' && 'text-danger',
                  (!toast.variant || toast.variant === 'default') && 'text-info',
                )}
              />
              <div className="flex-1">
                <p className="text-sm font-semibold text-fg">{toast.title}</p>
                {toast.description && <p className="mt-0.5 text-sm text-fg-muted">{toast.description}</p>}
              </div>
              <button
                onClick={() => removeToast(toast.id)}
                className="rounded-md p-1 text-fg-subtle transition-colors hover:bg-surface-muted hover:text-fg"
              >
                <X className="size-4" />
              </button>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
