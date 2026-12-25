import type { ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { motion } from 'framer-motion'

interface RevenueHeroProps {
  label: string
  value: string
  /** Omit when there is no real prior period to compare against. */
  deltaPct?: number
  deltaLabel?: string
  stats: { label: string; value: string }[]
  action?: ReactNode
}

export function RevenueHero({ label, value, deltaPct, deltaLabel = 'this month', stats, action }: RevenueHeroProps) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between sm:p-6">
        <div>
          <p className="text-sm font-medium text-fg-muted">{label}</p>
          <motion.p
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="mt-1.5 text-[2.5rem] font-semibold leading-none tracking-tight text-fg sm:text-[3rem]"
          >
            {value}
          </motion.p>
          {deltaPct !== undefined && (
            <div className="mt-3 inline-flex items-center gap-1 rounded-full bg-success-tint px-2.5 py-1 text-xs font-semibold text-success-strong">
            <ArrowUpRight className="size-3.5" />
            {deltaPct}% {deltaLabel}
          </div>
          )}
        </div>
        {action}
      </div>
      <div className="grid divide-x divide-border border-t border-border" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
        {stats.map((s) => (
          <div key={s.label} className="px-4 py-3.5 text-center sm:px-6 sm:py-4">
            <p className="text-lg font-semibold text-fg sm:text-xl">{s.value}</p>
            <p className="mt-0.5 truncate text-xs text-fg-muted">{s.label}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
