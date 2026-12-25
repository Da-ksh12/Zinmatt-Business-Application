import { Check, Clock, AlertTriangle } from 'lucide-react'
import type { EmiInstallment } from '@/data/types'
import { cn, formatCurrency, formatDate } from '@/lib/utils'

const statusStyle: Record<EmiInstallment['status'], { dot: string; icon: typeof Check; text: string }> = {
  paid: { dot: 'bg-success text-fg-on-solid', icon: Check, text: 'text-success-strong' },
  due: { dot: 'bg-warning text-fg-on-solid', icon: Clock, text: 'text-warning-strong' },
  upcoming: { dot: 'bg-surface-muted text-fg-subtle', icon: Clock, text: 'text-fg-subtle' },
  overdue: { dot: 'bg-danger text-fg-on-solid', icon: AlertTriangle, text: 'text-danger-strong' },
}

export function EmiTimeline({ installments }: { installments: EmiInstallment[] }) {
  return (
    <div className="space-y-0">
      {installments.map((installment, i) => {
        const style = statusStyle[installment.status]
        const Icon = style.icon
        return (
          <div key={installment.id} className="flex gap-3">
            <div className="flex flex-col items-center">
              <div className={cn('flex size-7 shrink-0 items-center justify-center rounded-full', style.dot)}>
                <Icon className="size-3.5" />
              </div>
              {i < installments.length - 1 && <div className="w-px flex-1 bg-border" />}
            </div>
            <div className="min-w-0 flex-1 pb-5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <p className="text-sm font-medium text-fg">{installment.label}</p>
                <p className="text-sm font-semibold text-fg">{formatCurrency(installment.amount)}</p>
              </div>
              <p className={cn('text-xs capitalize', style.text)}>
                {installment.status === 'paid' && installment.paidDate
                  ? `Paid ${formatDate(installment.paidDate)}${installment.paidMode ? ` · ${installment.paidMode.toUpperCase()}` : ''}`
                  : `${installment.status} · ${formatDate(installment.dueDate)}`}
              </p>
            </div>
          </div>
        )
      })}
    </div>
  )
}
