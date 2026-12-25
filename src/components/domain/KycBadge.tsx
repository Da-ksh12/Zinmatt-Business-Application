import { BadgeCheck } from 'lucide-react'
import { cn } from '@/lib/utils'

export type KycStatus = 'pending' | 'incomplete' | 'verified' | 'submitted' | 'awaiting_admin' | 'rejected'

/** Blue, only for the VERIFIED state (brief section 25/27) -- pending/
 * incomplete render nothing in compact list contexts (a badge is only
 * useful for the "done" signal; absence already communicates "not done"
 * without cluttering every row). Never shows the underlying Aadhaar/PAN
 * numbers -- this is a status badge only. */
export function KycBadge({ status, compact, className }: { status: KycStatus; compact?: boolean; className?: string }) {
  if (status !== 'verified') return null

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full bg-info-tint px-2.5 py-1 text-xs font-semibold text-info-strong',
        compact && 'px-2 py-0.5 text-[11px]',
        className,
      )}
    >
      <BadgeCheck className={compact ? 'size-3' : 'size-3.5'} />
      KYC VERIFIED
    </span>
  )
}
