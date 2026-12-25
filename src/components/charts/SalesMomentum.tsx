import { motion } from 'framer-motion'
import type { FunnelStage } from '@/data/types'
import { useChartTheme } from '@/lib/chartTheme'

export function SalesMomentum({ data }: { data: FunnelStage[] }) {
  const palette = useChartTheme()

  return (
    <div className="flex items-stretch gap-0 overflow-x-auto pb-1">
      {data.map((stage, i) => {
        const prev = data[i - 1]
        const pct = prev && prev.value > 0 ? Math.round((stage.value / prev.value) * 1000) / 10 : null

        return (
          <div key={stage.label} className="flex shrink-0 items-center">
            {i > 0 && (
              <div className="flex w-12 flex-col items-center justify-center gap-1 px-1 sm:w-16">
                <div className="h-px w-full bg-border" />
                <span className="whitespace-nowrap rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-fg-muted">
                  {pct}%
                </span>
              </div>
            )}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.06, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="flex w-[92px] flex-col items-center gap-2 rounded-xl border border-border bg-surface px-2 py-3 text-center sm:w-[104px]"
            >
              <span
                className="flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                style={{ backgroundColor: palette.primary }}
              >
                {stage.value}
              </span>
              <span className="text-xs font-medium text-fg-muted">{stage.label}</span>
            </motion.div>
          </div>
        )
      })}
    </div>
  )
}
