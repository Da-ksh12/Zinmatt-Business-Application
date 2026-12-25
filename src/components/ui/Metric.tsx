import type { LucideIcon } from 'lucide-react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { cn } from '@/lib/utils'

interface MetricProps {
  label: string
  value: string
  delta?: number
  deltaLabel?: string
  icon?: LucideIcon
  /** Retained for API compatibility with existing call sites; no longer drives a colored icon badge. */
  tone?: 'primary' | 'success' | 'warning' | 'danger' | 'info'
  className?: string
}

export function Metric({ label, value, delta, deltaLabel, icon: Icon, className }: MetricProps) {
  const isPositive = (delta ?? 0) >= 0
  return (
    <div className={cn('rounded-xl border border-border bg-surface p-4', className)}>
      <div className="flex items-center gap-1.5 text-fg-muted">
        {Icon && <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />}
        <p className="truncate text-[13px]">{label}</p>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <p className="text-2xl font-semibold tracking-tight text-fg">{value}</p>
        {delta !== undefined && (
          <span
            className={cn(
              'inline-flex items-center gap-0.5 text-xs font-medium',
              isPositive ? 'text-success-strong' : 'text-danger-strong',
            )}
          >
            {isPositive ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
            {Math.abs(delta)}
            {deltaLabel ?? '%'}
          </span>
        )}
      </div>
    </div>
  )
}
