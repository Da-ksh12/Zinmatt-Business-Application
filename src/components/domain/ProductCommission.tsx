import { useState } from 'react'
import { Percent } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { DateRangeFilter, presetToRange, type DatePreset } from '@/components/domain/list/ListFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { useOrgRole } from '@/hooks/useOrgRole'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { errorMessage } from '@/lib/errors'
import { formatCurrency } from '@/lib/utils'
import { section, type ExportColumn } from '@/lib/export'
import { getCommissionByProduct, type ProductCommissionRow } from '@/services/operations/operationsService'

const COLUMNS: ExportColumn<ProductCommissionRow>[] = [
  { header: 'Product', value: (r) => r.product, width: 24 },
  { header: 'Course fee', value: (r) => Number(r.fee) },
  { header: 'Commission %', value: (r) => (r.rate == null ? null : Number(r.rate)) },
  { header: 'Students', value: (r) => Number(r.students), total: true },
  { header: 'Payments', value: (r) => Number(r.payments), total: true },
  { header: 'Revenue', value: (r) => Number(r.revenue), total: true },
  { header: 'Commission', value: (r) => Number(r.commission), total: true },
  { header: 'Paid', value: (r) => Number(r.paid), total: true },
  { header: 'Unpaid', value: (r) => Number(r.unpaid), total: true },
]

/** Commission product by product: the percentage each product pays, and what it
 * has earned. Every product is listed, sold or not. */
export function ProductCommission({ associateId, refreshKey = 0 }: { associateId?: string; refreshKey?: number }) {
  const role = useOrgRole()
  const [preset, setPreset] = useState<DatePreset>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [live, setLive] = useState(0)
  const range = presetToRange(preset, custom)
  usePaymentRealtime(() => setLive((k) => k + 1), role === 'associate' ? (associateId ?? null) : null)
  const { data: rows, loading, error } = useAsync(() => getCommissionByProduct(range.from, range.to, associateId), [associateId, range.from, range.to, refreshKey, live])

  const sum = (key: 'revenue' | 'commission' | 'paid' | 'unpaid') => (rows ?? []).reduce((t, r) => t + Number(r[key]), 0)

  return (
    <Card>
      <CardHeader
        title="Commission by product"
        subtitle="The percentage each product pays, and what it has earned (after refunds)"
        action={
          <ExportButtons
            fileName="zinmatt-commission-by-product"
            title="Zinmatt - Commission by product"
            build={async () => ({ info: [`Period: ${range.from ?? 'start'} to ${range.to ?? 'today'}`], sections: [section(COLUMNS, rows ?? [])] })}
          />
        }
      />
      <CardContent className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <DateRangeFilter preset={preset} onPresetChange={setPreset} custom={custom} onCustomChange={setCustom} />
        </div>
        {loading && !rows ? (
          <Skeleton className="h-24 w-full" />
        ) : error && !rows ? (
          <EmptyState icon={Percent} title="Could not load product commission" description={errorMessage(error) ?? 'Please try again.'} />
        ) : (rows ?? []).length === 0 ? (
          <EmptyState icon={Percent} title="No products yet" description="An admin adds products under Courses." />
        ) : (
          <>
          {/* Phones: one block per product, so no amount sits off the screen. */}
          <ul className="divide-y divide-border sm:hidden">
            {[...(rows ?? []).map((r) => ({ key: r.course_id, name: r.product, note: `${r.rate == null ? '—' : `${Number(r.rate)}%`} · ${r.payments} payment${Number(r.payments) === 1 ? '' : 's'}`, revenue: r.revenue, commission: r.commission, paid: r.paid, unpaid: r.unpaid })),
              { key: 'total', name: 'Total', note: '', revenue: sum('revenue'), commission: sum('commission'), paid: sum('paid'), unpaid: sum('unpaid') }].map((r) => (
              <li key={r.key} className="py-3 first:pt-0 last:pb-0">
                <p className="text-sm font-semibold text-fg">{r.name}</p>
                {r.note && <p className="text-xs text-fg-subtle">{r.note}</p>}
                <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  {([['Revenue', r.revenue, 'text-fg'], ['Commission', r.commission, 'font-semibold text-fg'], ['Paid', r.paid, 'text-success-strong'], ['Unpaid', r.unpaid, 'text-warning-strong']] as const).map(([label, value, tone]) => (
                    <div key={label} className="flex min-w-0 flex-wrap justify-between gap-x-2">
                      <dt className="text-fg-subtle">{label}</dt>
                      <dd className={`${tone} min-w-0 break-words`}>{formatCurrency(value)}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-fg-subtle">
                  <th className="py-2 pr-3 font-medium">Product</th>
                  <th className="py-2 pr-3 text-right font-medium">Rate</th>
                  <th className="py-2 pr-3 text-right font-medium">Payments</th>
                  <th className="py-2 pr-3 text-right font-medium">Revenue</th>
                  <th className="py-2 pr-3 text-right font-medium">Commission</th>
                  <th className="py-2 pr-3 text-right font-medium">Paid</th>
                  <th className="py-2 text-right font-medium">Unpaid</th>
                </tr>
              </thead>
              <tbody>
                {(rows ?? []).map((r) => (
                  <tr key={r.course_id} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3 font-medium text-fg">{r.product}</td>
                    <td className="py-2 pr-3 text-right text-fg-muted">{r.rate == null ? '—' : `${Number(r.rate)}%`}</td>
                    <td className="py-2 pr-3 text-right text-fg-muted">{r.payments}</td>
                    <td className="py-2 pr-3 text-right text-fg">{formatCurrency(r.revenue)}</td>
                    <td className="py-2 pr-3 text-right font-semibold text-fg">{formatCurrency(r.commission)}</td>
                    <td className="py-2 pr-3 text-right text-success-strong">{formatCurrency(r.paid)}</td>
                    <td className="py-2 text-right text-warning-strong">{formatCurrency(r.unpaid)}</td>
                  </tr>
                ))}
                <tr className="border-t border-border-strong text-fg">
                  <td className="py-2 pr-3 font-semibold">Total</td>
                  <td />
                  <td />
                  <td className="py-2 pr-3 text-right font-semibold">{formatCurrency(sum('revenue'))}</td>
                  <td className="py-2 pr-3 text-right font-semibold">{formatCurrency(sum('commission'))}</td>
                  <td className="py-2 pr-3 text-right font-semibold">{formatCurrency(sum('paid'))}</td>
                  <td className="py-2 text-right font-semibold">{formatCurrency(sum('unpaid'))}</td>
                </tr>
              </tbody>
            </table>
          </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
