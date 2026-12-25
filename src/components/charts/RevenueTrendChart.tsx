import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { RevenuePoint } from '@/data/types'
import { useChartTheme } from '@/lib/chartTheme'
import { formatCurrency } from '@/lib/utils'

export function RevenueTrendChart({ data }: { data: RevenuePoint[] }) {
  const palette = useChartTheme()

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="revenueFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.primary} stopOpacity={0.28} />
            <stop offset="100%" stopColor={palette.primary} stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis
          dataKey="label"
          axisLine={false}
          tickLine={false}
          tick={{ fill: palette.axis, fontSize: 12 }}
          dy={8}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          tick={{ fill: palette.axis, fontSize: 12 }}
          tickFormatter={(v) => formatCurrency(v, { compact: true })}
          width={52}
        />
        <Tooltip
          cursor={{ stroke: palette.grid }}
          contentStyle={{
            background: palette.tooltipBg,
            border: `1px solid ${palette.tooltipBorder}`,
            borderRadius: 12,
            fontSize: 13,
            boxShadow: '0 8px 24px -8px rgba(0,0,0,0.2)',
          }}
          formatter={(value) => [formatCurrency(Number(value)), 'Revenue']}
        />
        <Area
          type="monotone"
          dataKey="revenue"
          stroke={palette.primary}
          strokeWidth={2.5}
          fill="url(#revenueFill)"
          dot={{ r: 3, fill: palette.primary, strokeWidth: 0 }}
          activeDot={{ r: 5 }}
          animationDuration={450}
          animationEasing="ease-out"
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}
