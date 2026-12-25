import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface BreadcrumbStep {
  label: string
  to?: string
}

/** A trail of where the current drill-down page sits in the Admin -> Main
 * Franchise -> Sub Franchise -> Associate hierarchy. The last step is
 * always the current page (bold, not a link). Keeps every detail page
 * feeling like the same product regardless of which level it belongs to. */
export function OrgUnitBreadcrumb({ steps, className }: { steps: BreadcrumbStep[]; className?: string }) {
  if (steps.length === 0) return null

  return (
    <nav aria-label="Breadcrumb" className={cn('flex min-w-0 items-center gap-1.5 overflow-x-auto text-sm', className)}>
      {steps.map((step, i) => {
        const isLast = i === steps.length - 1
        const content: ReactNode = step.to && !isLast ? (
          <Link to={step.to} className="shrink-0 text-fg-muted transition-colors hover:text-fg">
            {step.label}
          </Link>
        ) : (
          <span className={cn('shrink-0 truncate', isLast ? 'font-semibold text-fg' : 'text-fg-muted')}>{step.label}</span>
        )
        return (
          <Fragment key={`${step.label}-${i}`}>
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" />}
            {content}
          </Fragment>
        )
      })}
    </nav>
  )
}
