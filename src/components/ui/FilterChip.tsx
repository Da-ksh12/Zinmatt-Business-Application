import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface FilterChipProps {
  active?: boolean
  onClick?: () => void
  children: ReactNode
  className?: string
}

export function FilterChip({ active, onClick, children, className }: FilterChipProps) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
        active
          ? 'border-primary bg-primary text-fg-on-primary'
          : 'border-border text-fg-muted hover:bg-surface-muted hover:text-fg',
        className,
      )}
    >
      {children}
    </button>
  )
}
