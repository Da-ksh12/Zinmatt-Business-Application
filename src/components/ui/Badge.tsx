import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'primary'

const toneClasses: Record<BadgeTone, string> = {
  success: 'bg-success-tint text-success-strong',
  warning: 'bg-warning-tint text-warning-strong',
  danger: 'bg-danger-tint text-danger-strong',
  info: 'bg-info-tint text-info-strong',
  neutral: 'bg-surface-muted text-fg-muted',
  primary: 'bg-primary-tint text-primary-700',
}

interface BadgeProps {
  tone?: BadgeTone
  children: ReactNode
  dot?: boolean
  className?: string
}

export function Badge({ tone = 'neutral', children, dot, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium leading-none',
        toneClasses[tone],
        className,
      )}
    >
      {dot && <span className={cn('size-1.5 rounded-full', dotColor(tone))} />}
      {children}
    </span>
  )
}

function dotColor(tone: BadgeTone) {
  switch (tone) {
    case 'success':
      return 'bg-success'
    case 'warning':
      return 'bg-warning'
    case 'danger':
      return 'bg-danger'
    case 'info':
      return 'bg-info'
    case 'primary':
      return 'bg-primary'
    default:
      return 'bg-fg-subtle'
  }
}
