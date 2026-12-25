import { motion } from 'framer-motion'
import { useChartTheme } from '@/lib/chartTheme'
import { formatCurrency } from '@/lib/utils'

/** `revenue` is just the bar value; pass format="count" for non-money values
 * (lead/student counts) so they aren't rendered as rupees. */
export function HorizontalBarList({ data, format = 'currency' }: { data: { label: string; revenue: number }[]; format?: 'currency' | 'count' }) {
  const palette = useChartTheme()
  const max = Math.max(...data.map((d) => d.revenue), 1)

  return (
    <div className="flex flex-col gap-3.5">
      {data.map((item, i) => (
        <div key={item.label} className="flex items-center gap-3">
          <span className="w-28 shrink-0 text-sm text-fg-muted">{item.label}</span>
          <div className="h-3 flex-1 overflow-hidden rounded-full bg-surface-muted">
            <motion.div
              className="h-full rounded-full"
              style={{ backgroundColor: palette.primary }}
              initial={{ width: 0 }}
              animate={{ width: `${(item.revenue / max) * 100}%` }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: i * 0.05 }}
            />
          </div>
          <span className="w-16 shrink-0 text-right text-sm font-semibold text-fg">{format === 'count' ? item.revenue.toLocaleString('en-IN') : formatCurrency(item.revenue, { compact: true })}</span>
        </div>
      ))}
    </div>
  )
}
