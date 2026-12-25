import { useMemo, useState, type ReactNode } from 'react'
import { Percent } from 'lucide-react'
import { SearchInput } from '@/components/ui/SearchInput'
import { Select } from '@/components/ui/Input'
import { Badge } from '@/components/ui/Badge'
import { Metric } from '@/components/ui/Metric'
import { Modal } from '@/components/ui/Modal'
import { DataList, ListPagination, type ListColumn } from '@/components/domain/list/DataList'
import { DateRangeFilter, presetToRange, type DatePreset } from '@/components/domain/list/ListFilterBar'
import { usePagedList } from '@/components/domain/list/usePagedList'
import { listCommissionDetails, type CommissionDetailRow } from '@/services/finance/financeService'
import { listCourses } from '@/services/courses/courseService'
import { useAsync } from '@/hooks/useAsync'
import { formatCurrency, formatDate } from '@/lib/utils'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { section, type ExportColumn } from '@/lib/export'
import { getBankDetails } from '@/services/reports/reportService'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { FilterGrid } from '@/components/domain/list/FilterGrid'

const DETAIL_EXPORT: ExportColumn<CommissionDetailRow>[] = [
  { header: 'Student', value: (r) => r.studentName, width: 22 },
  { header: 'Course', value: (r) => r.courseName, width: 20 },
  { header: 'Payment date', value: (r) => (r.paymentDate ? formatDate(r.paymentDate) : ''), width: 14 },
  { header: 'Received', value: (r) => r.grossAmount, width: 12, total: true },
  { header: 'Refunded', value: (r) => r.refundedAmount, width: 12, total: true },
  { header: 'Revenue', value: (r) => r.revenueAmount, width: 12, total: true },
  { header: 'Rate %', value: (r) => r.commissionRate, width: 8 },
  { header: 'Commission', value: (r) => r.netGenerated, width: 12, total: true },
  { header: 'TDS', value: (r) => r.tdsAmount, width: 10, total: true },
  { header: 'TDS %', value: (r) => r.tdsRate, width: 8 },
  { header: 'Net after TDS', value: (r) => Math.round((r.netGenerated - r.tdsAmount) * 100) / 100, width: 14, total: true },
  { header: 'Transferred', value: (r) => r.transferred, width: 12, total: true },
  { header: 'Pending before TDS', value: (r) => r.pending, width: 16, total: true },
  { header: 'Pending after TDS', value: (r) => r.netPending, width: 16, total: true },
  { header: 'Status', value: (r) => r.status.toUpperCase(), width: 10 },
]

const STATUS_TONE: Record<string, 'neutral' | 'warning' | 'success' | 'danger'> = {
  pending: 'neutral',
  approved: 'warning',
  paid: 'success',
  reversed: 'danger',
}
const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'paid', label: 'Paid' },
  { value: 'reversed', label: 'Reversed' },
]

/** Commission records, list first. Every filter (date, course, status,
 * search) is applied by list_commission_details on the server; the four
 * summary cards are the same filtered totals the backend returns, never a
 * client-side sum of a partial page. Row click opens the transaction
 * detail (rate used, refund adjustment, transfer date). */
export function CommissionList({
  fixedAssociateId,
  headerAction,
  initialFrom,
  initialTo,
}: {
  fixedAssociateId?: string
  headerAction?: ReactNode
  initialFrom?: string
  initialTo?: string
}) {
  const [search, setSearch] = useState('')
  const hasInitialRange = Boolean(initialFrom || initialTo)
  const [preset, setPreset] = useState<DatePreset>(hasInitialRange ? 'custom' : 'all')
  const [custom, setCustom] = useState({ from: initialFrom ?? '', to: initialTo ?? '' })
  const [courseId, setCourseId] = useState('')
  const [status, setStatus] = useState('')
  const [openRow, setOpenRow] = useState<CommissionDetailRow | null>(null)

  const { data: courses } = useAsync(() => (isSupabaseConfigured ? listCourses() : Promise.resolve([])), [])
  const range = presetToRange(preset, custom)

  const deps = [fixedAssociateId ?? '', range.from ?? '', range.to ?? '', courseId, status, search]
  const { rows, total, loading, page, setPage, data } = usePagedList(
    (p) =>
      listCommissionDetails(
        {
          associateId: fixedAssociateId,
          dateFrom: range.from,
          dateTo: range.to,
          courseId: courseId || undefined,
          commissionStatus: status || undefined,
          search: search || undefined,
        },
        p,
      ),
    deps,
  )

  const totals = data?.totals ?? { refunded: 0, revenue: 0, generated: 0, netGenerated: 0, tds: 0, refundAdjustment: 0, transferred: 0, pending: 0, netPending: 0 }
  // Generated is net of refund reversals (backend-computed), so it equals
  // transferred + pending, exactly as the associate-level view reports it.
  const netGenerated = totals.netGenerated
  const effectiveRate = totals.revenue > 0 ? (netGenerated / totals.revenue) * 100 : null

  const columns: ListColumn<CommissionDetailRow>[] = useMemo(
    () => [
      { key: 'student', header: 'Student', cell: (r) => <p className="truncate font-medium text-fg">{r.studentName}</p> },
      {
        key: 'course',
        header: 'Course',
        hideBelow: 'lg',
        cell: (r) => <span className="truncate text-xs text-fg-muted">{r.courseName ?? '—'}</span>,
      },
      {
        key: 'date',
        header: 'Payment date',
        cell: (r) => <span className="whitespace-nowrap text-xs text-fg-muted">{r.paymentDate ? formatDate(r.paymentDate) : '—'}</span>,
      },
      {
        key: 'revenue',
        header: 'Revenue',
        align: 'right',
        cell: (r) => (
          <div className="text-right">
            <p className="text-sm">{formatCurrency(r.revenueAmount)}</p>
            {r.refundedAmount > 0 && <p className="text-xs text-danger-strong">{formatCurrency(r.refundedAmount)} refunded</p>}
          </div>
        ),
      },
      {
        key: 'rate',
        header: 'Rate',
        align: 'right',
        hideBelow: 'lg',
        cell: (r) => <span className="text-xs text-fg-muted">{r.commissionRate !== null ? `${r.commissionRate}%` : '—'}</span>,
      },
      { key: 'gen', header: 'Generated', align: 'right', cell: (r) => <span className="text-sm font-semibold">{formatCurrency(r.netGenerated)}</span> },
      {
        key: 'tds',
        header: 'TDS',
        align: 'right',
        hideBelow: 'xl',
        cell: (r) => (
          <div className="text-right">
            <p className="text-sm text-fg-muted">{formatCurrency(r.tdsAmount)}</p>
            <p className="text-xs text-fg-subtle">{r.tdsRate}%</p>
          </div>
        ),
      },
      {
        key: 'xfer',
        header: 'Transferred',
        align: 'right',
        hideBelow: 'lg',
        cell: (r) => <span className="text-sm text-success-strong">{formatCurrency(r.transferred)}</span>,
      },
      {
        key: 'pend',
        header: 'Pending (after TDS)',
        align: 'right',
        cell: (r) => (
          <div className="text-right">
            <p className="text-sm font-semibold text-warning-strong">{formatCurrency(r.netPending)}</p>
            {r.pending !== r.netPending && <p className="text-xs text-fg-subtle">of {formatCurrency(r.pending)}</p>}
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        hideBelow: 'md',
        cell: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{r.status.toUpperCase()}</Badge>,
      },
    ],
    [],
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid flex-1 grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
          <Metric label="Revenue" value={formatCurrency(totals.revenue, { compact: true })} icon={Percent} tone="primary" />
          <Metric label="Average rate" value={effectiveRate === null ? '—' : `${effectiveRate.toFixed(effectiveRate % 1 ? 1 : 0)}%`} icon={Percent} tone="primary" />
          <Metric label="Generated" value={formatCurrency(netGenerated, { compact: true })} icon={Percent} tone="success" />
          <Metric label="Transferred" value={formatCurrency(totals.transferred, { compact: true })} icon={Percent} tone="success" />
          <Metric label="Pending (after TDS)" value={formatCurrency(totals.netPending, { compact: true })} icon={Percent} tone="warning" />
        </div>
        {headerAction}
      </div>

      {totals.refunded > 0 && (
        <p className="text-xs text-fg-subtle">Revenue and commission are after {formatCurrency(totals.refunded)} of refunds.</p>
      )}

      <div className="flex justify-end">
        <ExportButtons
          fileName="zinmatt-commission"
          title="Zinmatt - Commission detail"
          build={async () => {
            const all = await listCommissionDetails(
              { associateId: fixedAssociateId, dateFrom: range.from, dateTo: range.to, courseId: courseId || undefined, commissionStatus: status || undefined, search: search || undefined },
              { limit: 10000, offset: 0 },
            )
            const info = [range.from || range.to ? `Period: ${range.from ?? 'start'} to ${range.to ?? 'today'}` : 'Period: all dates']
            if (fixedAssociateId) {
              const bank = await getBankDetails(fixedAssociateId)
              if (bank?.accountNumber) info.push(`Account: ${bank.accountHolder} | A/c ${bank.accountNumber} | IFSC ${bank.ifsc} | ${bank.bankName ?? ''}`)
              if (bank?.upiId) info.push(`UPI: ${bank.upiId}`)
              if (bank?.pan) info.push(`PAN: ${bank.pan}`)
              if (!bank) info.push('Account: no bank details saved')
            }
            return { info, sections: [section(DETAIL_EXPORT, all.rows)] }
          }}
        />
      </div>

      <div className="flex flex-col gap-3">
        <div className="w-full">
          <SearchInput value={search} onChange={setSearch} placeholder="Search student or course…" />
        </div>
        <FilterGrid>
          <DateRangeFilter preset={preset} onPresetChange={setPreset} custom={custom} onCustomChange={setCustom} />
          <div>
            <Select label="Course" value={courseId} onChange={(e) => setCourseId(e.target.value)} options={[{ value: '', label: 'All courses' }, ...(courses ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
          </div>
          <div>
            <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={STATUS_OPTIONS} />
          </div>
        </FilterGrid>
      </div>

      {isSupabaseConfigured && (
        <>
          <DataList
            columns={columns}
            rows={rows}
            rowKey={(r) => r.commissionId}
            loading={loading}
            onRowClick={(r) => setOpenRow(r)}
            renderCard={(r) => <CommissionCard row={r} />}
            emptyIcon={Percent}
            emptyTitle="No commission in this range"
            emptyDescription="Widen the date range or clear a filter."
          />
          <ListPagination page={page} pageSize={25} total={total} onPageChange={setPage} />
          <p className="text-xs text-fg-subtle">TDS is 2% of the generated commission, shown for reference. Transfers and pending amounts are unchanged.</p>
        </>
      )}

      <Modal open={Boolean(openRow)} onClose={() => setOpenRow(null)} title={openRow?.studentName ?? ''} subtitle="Commission transaction" size="md">
        {openRow && <CommissionDetail row={openRow} />}
      </Modal>
    </div>
  )
}

function CommissionCard({ row }: { row: CommissionDetailRow }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-fg">{row.studentName}</p>
          <p className="truncate text-xs text-fg-muted">
            {row.courseName ?? '—'} · {row.paymentDate ? formatDate(row.paymentDate) : '—'}
          </p>
        </div>
        <Badge tone={STATUS_TONE[row.status] ?? 'neutral'}>{row.status.toUpperCase()}</Badge>
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs">
        <p className="text-fg-muted">Revenue<br /><span className="font-medium text-fg">{formatCurrency(row.revenueAmount, { compact: true })}</span></p>
        <p className="text-fg-muted">Generated<br /><span className="font-medium text-fg">{formatCurrency(row.netGenerated, { compact: true })}</span></p>
        <p className="text-fg-muted">Pending after TDS<br /><span className="font-medium text-warning-strong">{formatCurrency(row.netPending, { compact: true })}</span></p>
      </div>
    </div>
  )
}

function CommissionDetail({ row }: { row: CommissionDetailRow }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
      <Field label="Course" value={row.courseName ?? '—'} />
      <Field label="Payment date" value={row.paymentDate ? formatDate(row.paymentDate) : '—'} />
      <Field label="Received" value={formatCurrency(row.grossAmount)} />
      <Field label="Refunded" value={formatCurrency(row.refundedAmount)} />
      <Field label="Revenue" value={formatCurrency(row.revenueAmount)} />
      <Field label="Rate used" value={row.commissionRate !== null ? `${row.commissionRate}%` : '—'} hint="Frozen at the rate active when the payment was recorded" />
      <Field label="Generated" value={formatCurrency(row.netGenerated)} />
      <Field label={`TDS (${row.tdsRate}%)`} value={formatCurrency(row.tdsAmount)} />
      <Field label="Transferred" value={formatCurrency(row.transferred)} />
      <Field label="Pending after TDS" value={formatCurrency(row.netPending)} hint={`Before TDS: ${formatCurrency(row.pending)}`} />
      <Field label="Last transfer" value={row.lastTransferDate ? formatDate(row.lastTransferDate) : '—'} />
    </div>
  )
}

function Field({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <p className="text-xs text-fg-subtle">{label}</p>
      <p className="mt-0.5 font-medium text-fg">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-fg-subtle">{hint}</p>}
    </div>
  )
}
