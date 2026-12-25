import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Percent, Wallet } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Tabs } from '@/components/ui/Tabs'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { formatCurrency, formatDate, paymentModeLabel } from '@/lib/utils'
import { section, type ExportColumn } from '@/lib/export'
import { buildPayoutSlipHtml, saveHtml } from '@/lib/documents'
import { DateRangeFilter, presetToRange, type DatePreset } from '@/components/domain/list/ListFilterBar'
import { getCommissionBreakup, getPayoutSlip, listPayouts, tdsByMonth, type BreakupLine, type Payout, type TdsMonthRow } from '@/services/operations/operationsService'

export async function downloadSlip(payoutId: string) {
  const slip = await getPayoutSlip(payoutId)
  if (!slip) throw new Error('That slip is not available to you.')
  saveHtml(buildPayoutSlipHtml(slip), `commission-slip-${slip.slip_number}.html`)
}

const BREAKUP_EXPORT: ExportColumn<BreakupLine>[] = [
  { header: 'Payment date', value: (r) => (r.paid_on ? formatDate(r.paid_on) : ''), width: 14 },
  { header: 'Associate', value: (r) => r.associate_name, width: 20 },
  { header: 'Student', value: (r) => r.student_name, width: 20 },
  { header: 'Product', value: (r) => r.course_name, width: 20 },
  { header: 'Payment', value: (r) => Number(r.payment_amount ?? 0), total: true },
  { header: 'Refunded', value: (r) => Number(r.refunded), total: true },
  { header: 'Rate %', value: (r) => Number(r.rate ?? 0) },
  { header: 'Commission', value: (r) => Number(r.commission), total: true },
  { header: 'Paid', value: (r) => Number(r.paid), total: true },
  { header: 'Unpaid', value: (r) => Number(r.unpaid), total: true },
  { header: 'Status', value: (r) => r.status, width: 12 },
]

const PAYOUT_EXPORT: ExportColumn<Payout>[] = [
  { header: 'Date', value: (r) => formatDate(r.paid_at), width: 12 },
  { header: 'Slip', value: (r) => r.slip_number, width: 10 },
  { header: 'Associate', value: (r) => r.associate_name, width: 20 },
  { header: 'PAN', value: (r) => r.pan, width: 12 },
  { header: 'Gross', value: (r) => Number(r.gross_amount), total: true },
  { header: 'TDS', value: (r) => Number(r.tds_amount), total: true },
  { header: 'Net', value: (r) => Number(r.net_amount), total: true },
  { header: 'Mode', value: (r) => paymentModeLabel(r.method), width: 14 },
  { header: 'Reference', value: (r) => r.reference, width: 20 },
]

// The TDS statement: who was paid, their PAN, when, and the gross, TDS and net of it.
const TDS_DETAIL: ExportColumn<Payout>[] = [
  { header: 'Associate', value: (r) => r.associate_name, width: 22 },
  { header: 'ID', value: (r) => r.associate_code, width: 10 },
  { header: 'PAN', value: (r) => r.pan ?? 'Not recorded', width: 12 },
  { header: 'Payout date', value: (r) => formatDate(r.paid_at), width: 12 },
  { header: 'Gross payout', value: (r) => Number(r.gross_amount), total: true },
  { header: 'TDS rate %', value: (r) => Number(r.tds_rate) },
  { header: 'TDS', value: (r) => Number(r.tds_amount), total: true },
  { header: 'Net payout', value: (r) => Number(r.net_amount), total: true },
  { header: 'Slip', value: (r) => r.slip_number, width: 10 },
  { header: 'Mode', value: (r) => paymentModeLabel(r.method), width: 14 },
  { header: 'Reference', value: (r) => r.reference, width: 20 },
]

const TDS_MONTHLY: ExportColumn<TdsMonthRow>[] = [
  { header: 'Month', value: (r) => r.month, width: 10 },
  { header: 'Associate', value: (r) => r.associate_name, width: 22 },
  { header: 'ID', value: (r) => r.associate_code, width: 10 },
  { header: 'PAN', value: (r) => r.pan ?? 'Not recorded', width: 12 },
  { header: 'Payouts', value: (r) => Number(r.payouts), total: true },
  { header: 'Gross payout', value: (r) => Number(r.gross_amount), total: true },
  { header: 'TDS', value: (r) => Number(r.tds_amount), total: true },
  { header: 'Net payout', value: (r) => Number(r.net_amount), total: true },
]

const statusTone = (s: BreakupLine['status']) => (s === 'Paid' ? 'success' : s === 'Unpaid' || s === 'Part paid' ? 'warning' : s === 'To recover' ? 'danger' : 'neutral')

/** Commission payment by payment (each one unpaid until a payout covers it),
 * and the payouts themselves with their slips. */
export function CommissionRecords({ associateId, refreshKey = 0 }: { associateId?: string; refreshKey?: number }) {
  const role = useOrgRole()
  const basePath = useBasePath()
  const addToast = useUiStore((s) => s.addToast)
  const [tab, setTab] = useState('breakup')
  const [only, setOnly] = useState<'open' | 'all'>('open')
  const [live, setLive] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [limit, setLimit] = useState(30)
  const [preset, setPreset] = useState<DatePreset>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const range = presetToRange(preset, custom)
  usePaymentRealtime(() => setLive((k) => k + 1), role === 'associate' ? (associateId ?? null) : null)

  const { data: breakup, loading: l1 } = useAsync(() => getCommissionBreakup(undefined, undefined, associateId), [associateId, refreshKey, live])
  const { data: payouts, loading: l2 } = useAsync(() => listPayouts(range.from, range.to, associateId), [associateId, range.from, range.to, refreshKey, live])
  const lines = (breakup ?? []).filter((r) => only === 'all' || r.status === 'Unpaid' || r.status === 'Part paid' || r.status === 'To recover')
  const unpaid = (breakup ?? []).reduce((s, r) => s + Number(r.unpaid), 0)

  async function slip(id: string) {
    setBusy(id)
    try {
      await downloadSlip(id)
    } catch (err) {
      addToast({ title: 'Could not make the slip', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card>
      <CardHeader
        title="Commission break-up and payouts"
        subtitle={`Unpaid now: ${formatCurrency(unpaid)}`}
        action={
          tab === 'breakup' ? (
            <ExportButtons fileName="zinmatt-commission-breakup" title="Zinmatt - Commission break-up" build={async () => ({ info: [`${lines.length} lines`], sections: [section(BREAKUP_EXPORT, lines)] })} />
          ) : (
            <ExportButtons fileName="zinmatt-payouts" title="Zinmatt - Commission payouts" build={async () => ({ info: [`${payouts?.length ?? 0} payouts`], sections: [section(PAYOUT_EXPORT, payouts ?? [])] })} />
          )
        }
      />
      <CardContent className="space-y-3">
        <Tabs value={tab} onChange={(v) => { setTab(v); setLimit(30) }} options={[{ value: 'breakup', label: 'Break-up' }, { value: 'payouts', label: 'Payouts and slips' }]} />
        {tab === 'payouts' && (
          <div className="space-y-3 rounded-xl border border-border p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <DateRangeFilter preset={preset} onPresetChange={(v) => { setPreset(v); setLimit(30) }} custom={custom} onCustomChange={setCustom} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-fg-muted">
                <span className="font-medium text-fg">TDS statement</span> for this period: associate, PAN, payout date, gross payout, TDS and net payout, month by month and payout by payout.
              </p>
              <ExportButtons
                fileName="zinmatt-tds-statement"
                title="Zinmatt - TDS statement"
                build={async () => {
                  const months = await tdsByMonth(range.from, range.to, associateId)
                  const rows = payouts ?? []
                  const gross = rows.reduce((t, r) => t + Number(r.gross_amount), 0)
                  const tds = rows.reduce((t, r) => t + Number(r.tds_amount), 0)
                  return {
                    info: [
                      `Period: ${range.from ?? 'start'} to ${range.to ?? 'today'}`,
                      `${rows.length} payouts | Gross ${gross.toFixed(2)} | TDS ${tds.toFixed(2)} | Net ${(gross - tds).toFixed(2)}`,
                    ],
                    sections: [section(TDS_MONTHLY, months, 'Month-wise summary'), section(TDS_DETAIL, rows, 'Payout-wise detail')],
                  }
                }}
              />
            </div>
          </div>
        )}
        {tab === 'breakup' ? (
          <>
            <div className="flex gap-2">
              <Button size="sm" variant={only === 'open' ? 'primary' : 'secondary'} onClick={() => setOnly('open')}>Unpaid</Button>
              <Button size="sm" variant={only === 'all' ? 'primary' : 'secondary'} onClick={() => setOnly('all')}>All</Button>
            </div>
            {l1 && !breakup ? (
              <Skeleton className="h-24 w-full" />
            ) : lines.length === 0 ? (
              <EmptyState icon={Percent} title={only === 'open' ? 'Nothing unpaid' : 'No commission yet'} description={only === 'open' ? 'Everything earned has been paid.' : 'Commission appears here when a payment is recorded.'} />
            ) : (
              <div className="divide-y divide-border">
                {lines.slice(0, limit).map((r) => (
                  <div key={r.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <Link to={`${basePath}/students/${r.student_id}`} className="block truncate text-sm font-medium text-fg hover:underline">{r.student_name}</Link>
                      <p className="truncate text-xs text-fg-muted">
                        {r.course_name} · {r.paid_on ? formatDate(r.paid_on) : ''}{associateId ? '' : ` · ${r.associate_name}`}
                      </p>
                      <p className="text-xs text-fg-subtle">
                        {r.rate != null ? `${Number(r.rate)}% of ` : ''}{formatCurrency(Number(r.payment_amount ?? 0))}{Number(r.refunded) > 0 ? ` (${formatCurrency(r.refunded)} refunded)` : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-semibold text-fg">{formatCurrency(r.commission)}</p>
                      <Badge tone={statusTone(r.status)}>{r.status === 'Part paid' ? `${formatCurrency(r.unpaid)} unpaid` : r.status}</Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {lines.length > limit && <Button variant="ghost" className="w-full" onClick={() => setLimit((n) => n + 50)}>Show more ({lines.length - limit} left)</Button>}
          </>
        ) : l2 && !payouts ? (
          <Skeleton className="h-24 w-full" />
        ) : (payouts ?? []).length === 0 ? (
          <EmptyState icon={Wallet} title="No payouts yet" description="Each commission payment gets a slip here." />
        ) : (
          <div className="divide-y divide-border">
            {(payouts ?? []).slice(0, limit).map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-fg">{p.slip_number}{associateId ? '' : ` · ${p.associate_name}`}</p>
                  <p className="text-xs text-fg-muted">{formatDate(p.paid_at)} · {paymentModeLabel(p.method)}{p.reference ? ` · ${p.reference}` : ''}</p>
                  <p className="text-xs text-fg-subtle">{formatCurrency(p.gross_amount)} less TDS {formatCurrency(p.tds_amount)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-success-strong">{formatCurrency(p.net_amount)}</p>
                  <Button size="sm" variant="secondary" loading={busy === p.id} onClick={() => slip(p.id)}>
                    <Download className="size-3.5" /> Slip
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === 'payouts' && (payouts ?? []).length > limit && <Button variant="ghost" className="w-full" onClick={() => setLimit((n) => n + 50)}>Show more</Button>}
      </CardContent>
    </Card>
  )
}
