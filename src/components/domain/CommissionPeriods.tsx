import { useState } from 'react'
import { CalendarRange } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useOrgRole } from '@/hooks/useOrgRole'
import { errorMessage } from '@/lib/errors'
import { section, type ExportColumn } from '@/lib/export'
import { formatCurrency, istToday } from '@/lib/utils'
import { commissionPeriods, type CommissionPeriodRow } from '@/services/operations/clientService'

const lastDay = (month: string) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
const periodName = (month: string, period: number) => (period === 1 ? '1st to 15th' : `16th to ${lastDay(month)}th`).replace('31th', '31st')

/** A month's commission in its two settlement periods, with TDS and what is
 * still to be paid after it. */
export function CommissionPeriods({ associateId }: { associateId?: string }) {
  const role = useOrgRole()
  const [month, setMonth] = useState(istToday().slice(0, 7))
  const [live, setLive] = useState(0)
  usePaymentRealtime(() => setLive((k) => k + 1), role === 'associate' ? (associateId ?? null) : null)
  const { data: rows, loading, error } = useAsync(() => commissionPeriods(month, associateId), [month, associateId, live])

  const columns: ExportColumn<CommissionPeriodRow>[] = [
    { header: 'Month', value: () => month },
    { header: 'Period', value: (r) => periodName(month, r.period), width: 14 },
    { header: 'Associate', value: (r) => r.name, width: 22 },
    { header: 'Generated', value: (r) => Number(r.generated), total: true },
    { header: 'Transferred', value: (r) => Number(r.transferred), total: true },
    { header: 'TDS deducted', value: (r) => Number(r.tds_deducted), total: true },
    { header: 'Pending', value: (r) => Number(r.pending), total: true },
    { header: 'TDS %', value: (r) => Number(r.tds_rate) },
    { header: 'TDS on pending', value: (r) => Number(r.tds), total: true },
    { header: 'Net payable', value: (r) => Number(r.net_payable), total: true },
  ]

  return (
    <Card>
      <CardHeader
        title="Settlement periods"
        subtitle="Commission for the 1st to 15th and from the 16th to the end of the month"
        action={<ExportButtons fileName={`zinmatt-commission-periods-${month}`} title="Zinmatt - Commission periods" build={async () => ({ info: [`Month: ${month}`], sections: [section(columns, rows ?? [])] })} />}
      />
      <CardContent className="space-y-3">
        <div className="max-w-[14rem]">
          <Input label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </div>
        {loading && !rows ? (
          <Skeleton className="h-24 w-full" />
        ) : error && !rows ? (
          <EmptyState icon={CalendarRange} title="Could not load" description={errorMessage(error) ?? 'Please try again.'} />
        ) : (rows ?? []).length === 0 ? (
          <EmptyState icon={CalendarRange} title="No commission this month" description="Choose another month to see it." />
        ) : (
          <ul className="divide-y divide-border">
            {(rows ?? []).map((r) => (
              <li key={`${r.associate_id}-${r.period}`} className="py-3 first:pt-0 last:pb-0">
                <p className="text-sm font-semibold text-fg">
                  {periodName(month, r.period)}
                  {!associateId && <span className="font-medium text-fg-muted"> · {r.name}</span>}
                </p>
                <dl className="mt-1.5 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-5">
                  {([['Generated', formatCurrency(r.generated), 'text-fg'], ['Transferred', formatCurrency(r.transferred), 'text-success-strong'], ['Pending', formatCurrency(r.pending), 'text-warning-strong'], [`TDS ${Number(r.tds_rate)}%`, formatCurrency(r.tds), 'text-fg-muted'], ['Net payable', formatCurrency(r.net_payable), 'font-semibold text-fg']] as const).map(([label, value, tone]) => (
                    <div key={label} className="flex min-w-0 flex-wrap justify-between gap-x-2 lg:block">
                      <dt className="text-xs text-fg-subtle">{label}</dt>
                      <dd className={`${tone} min-w-0 break-words`}>{value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
