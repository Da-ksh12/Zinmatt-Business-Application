import { Clock, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ToolsStatus } from '@/services/finance/financeService'

/** Consistent treatment for all three visible tools states (brief section
 * 10): ELIGIBLE and PROVIDED both use the existing premium green; REQUESTED
 * gets a distinct orange so it's never confused with either -- an orange
 * "in progress" badge waiting on Tools Department, not yet a green
 * "done" state. NOT_ELIGIBLE renders nothing anywhere (no badge is the badge). */
export function ToolsTimeBadge({ status, compact, className }: { status: ToolsStatus; compact?: boolean; className?: string }) {
  if (status === 'not_eligible') return null
  const label = status === 'provided' ? 'TOOLS PROVIDED' : status === 'requested' ? 'TOOLS REQUESTED' : 'TOOLS TIME'
  const isRequested = status === 'requested'

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold',
        isRequested ? 'bg-warning-tint text-warning-strong' : 'bg-success-tint text-success-strong',
        compact && 'px-2 py-0.5 text-[11px]',
        className,
      )}
    >
      {isRequested ? <Clock className={compact ? 'size-3' : 'size-3.5'} /> : <Sparkles className={compact ? 'size-3' : 'size-3.5'} />}
      {label}
    </span>
  )
}
