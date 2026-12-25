import { AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

export type RefundStatus = 'none' | 'partially_refunded' | 'refunded'

/** Red, everywhere, per brief section 21/22 -- REFUNDED vs PARTIALLY_REFUNDED
 * are visually distinct only by label, both use the same red treatment so
 * a red badge always means "look at the refund ledger". 'none' renders
 * nothing (no badge is the badge). */
export function RefundBadge({ status, compact, className }: { status: RefundStatus; compact?: boolean; className?: string }) {
  if (status === 'none') return null
  const label = status === 'refunded' ? 'REFUNDED' : 'PARTIALLY REFUNDED'

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full bg-danger-tint px-2.5 py-1 text-xs font-semibold text-danger-strong',
        compact && 'px-2 py-0.5 text-[11px]',
        className,
      )}
    >
      <AlertCircle className={compact ? 'size-3' : 'size-3.5'} />
      {label}
    </span>
  )
}
