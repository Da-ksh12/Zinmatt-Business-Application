import type { ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { useEscapeKey } from '@/hooks/useEscapeKey'

export interface ActionSheetItem {
  icon: LucideIcon
  label: string
  onClick: () => void
  tone?: 'default' | 'danger'
  href?: string
}

interface ActionSheetProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  items: ActionSheetItem[]
  headerLeft?: ReactNode
}

export function ActionSheet({ open, onClose, title, subtitle, items, headerLeft }: ActionSheetProps) {
  useBodyScrollLock(open)
  useEscapeKey(open, onClose)
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] bg-black/40"
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-label={title}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 340 }}
            className="fixed inset-x-0 bottom-0 z-[90] rounded-t-2xl border-t border-border bg-surface pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-lg"
          >
            <div className="flex items-center gap-3 border-b border-border p-4">
              {headerLeft}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-fg">{title}</p>
                {subtitle && <p className="truncate text-xs text-fg-muted">{subtitle}</p>}
              </div>
              <button onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-muted">
                <X className="size-4" />
              </button>
            </div>
            <div className="p-2">
              {items.map((item) => (
                <button
                  key={item.label}
                  onClick={() => {
                    item.onClick()
                    onClose()
                  }}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-medium transition-colors active:bg-surface-muted',
                    item.tone === 'danger' ? 'text-danger' : 'text-fg',
                  )}
                >
                  <item.icon className={cn('size-[18px] shrink-0', item.tone === 'danger' ? 'text-danger' : 'text-fg-muted')} />
                  {item.label}
                </button>
              ))}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
