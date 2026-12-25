import { cn } from '@/lib/utils'
import { clamp } from '@/lib/utils'

interface ProgressProps {
  value: number
  max?: number
  tone?: 'primary' | 'success' | 'warning' | 'danger'
  className?: string
  trackClassName?: string
}

const toneClasses = {
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
}

export function Progress({ value, max = 100, tone = 'primary', className, trackClassName }: ProgressProps) {
  const pct = clamp((value / max) * 100, 0, 100)
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-muted', trackClassName)}>
      <div
        className={cn('h-full rounded-full transition-all duration-500 ease-out', toneClasses[tone], className)}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}
