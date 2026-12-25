import { useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Percent, ReceiptText, Undo2, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Badge } from '@/components/ui/Badge'
import { Metric } from '@/components/ui/Metric'
import { Select } from '@/components/ui/Input'
import { SearchInput } from '@/components/ui/SearchInput'
import { Tabs } from '@/components/ui/Tabs'
import { DataList, ListPagination, type ListColumn } from '@/components/domain/list/DataList'
import { DateRangeFilter, HierarchyFilter, presetToRange, type DatePreset } from '@/components/domain/list/ListFilterBar'
import { FilterGrid } from '@/components/domain/list/FilterGrid'
import { usePagedList } from '@/components/domain/list/usePagedList'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { section, type ExportColumn } from '@/lib/export'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useAuthStore } from '@/store/authStore'
import { useSessionStore } from '@/store/sessionStore'
import { getCommissionStatement, listMoneyActivity, type ActivityRow, type ActivityType, type StatementRow } from '@/services/reports/reportService'
import { formatCurrency, formatDate, paymentModeLabel } from '@/lib/utils'

const TYPE_META: Record<ActivityType, { label: string; tone: 'success' | 'danger' | 'info' }> = {
  payment: { label: 'Payment', tone: 'success' },
  refund: { label: 'Refund', tone: 'danger' },
  transfer: { label: 'Commission paid', tone: 'info' },
}

const source = (r: { channel: string; franchiseName: string | null; subFranchiseName: string | null }) =>
  [r.channel, r.subFranchiseName ?? r.franchiseName].filter(Boolean).join(': ')

const signed = (r: ActivityRow) => (r.type === 'refund' ? -r.amount : r.amount)

const bankLine = (r: StatementRow) =>
  r.accountNumber ? `${r.bankName ?? 'Bank'} ····${r.accountNumber.slice(-4)}` : r.upiId ? r.upiId : null

const ACTIVITY_EXPORT: ExportColumn<ActivityRow>[] = [
  { header: 'Date', value: (r) => formatDate(r.happenedAt, { withTime: true }), width: 22 },
  { header: 'Type', value: (r) => TYPE_META[r.type].label, width: 16 },
  { header: 'Amount', value: signed, width: 12 },
  { header: 'Student', value: (r) => r.studentName, width: 22 },
  { header: 'Phone', value: (r) => r.studentPhone, width: 15 },
  { header: 'Course', value: (r) => r.courseName, width: 20 },
  { header: 'Associate', value: (r) => r.associateName, width: 20 },
  { header: 'Source', value: source, width: 26 },
  { header: 'Method', value: (r) => paymentModeLabel(r.method), width: 10 },
  { header: 'Reference', value: (r) => r.reference, width: 24 },
  { header: 'Recorded by', value: (r) => r.doneBy, width: 18 },
  { header: 'Reason', value: (r) => r.reason, width: 24 },
]

const AMOUNT_EXPORT: ExportColumn<StatementRow>[] = [
  { header: 'Associate', value: (r) => r.name, width: 22 },
  { header: 'ID', value: (r) => r.employeeCode, width: 10 },
  { header: 'Source', value: source, width: 24 },
  { header: 'Students', value: (r) => r.students, width: 9, total: true },
  { header: 'Received', value: (r) => r.received, width: 12, total: true },
  { header: 'Refunded', value: (r) => r.refunded, width: 12, total: true },
  { header: 'Revenue', value: (r) => r.revenue, width: 12, total: true },
  { header: 'Commission', value: (r) => r.commission, width: 12, total: true },
  { header: 'TDS rate %', value: (r) => r.tdsRate, width: 10 },
  { header: 'TDS on commission', value: (r) => r.tds, width: 14, total: true },
  { header: 'Net after TDS', value: (r) => r.netAfterTds, width: 14, total: true },
  { header: 'Transferred', value: (r) => r.transferred, width: 12, total: true },
  { header: 'Pending', value: (r) => r.pending, width: 12, total: true },
]

const BANK_EXPORT: ExportColumn<StatementRow>[] = [
  { header: 'Associate', value: (r) => r.name },
  { header: 'Phone', value: (r) => r.phone },
  { header: 'Account holder', value: (r) => r.accountHolder ?? 'Not added' },
  { header: 'Account number', value: (r) => r.accountNumber ?? 'Not added' },
  { header: 'IFSC', value: (r) => r.ifsc ?? 'Not added' },
  { header: 'Bank', value: (r) => r.bankName ?? 'Not added' },
  { header: 'UPI ID', value: (r) => r.upiId ?? 'Not added' },
  { header: 'PAN', value: (r) => r.pan ?? 'Not added' },
  { header: 'Pending', value: (r) => r.pending },
  { header: 'TDS deducted', value: (r) => r.tdsDeducted },
  { header: 'Net paid', value: (r) => r.netPaid },
  { header: 'Unpaid (before TDS)', value: (r) => r.pending },
]

/** Money in one place for every panel: each person sees what the database
 * lets them see -- admin and finance everything, a franchise its network,
 * an associate their own. */
export function StatementsPage() {
  const [tab, setTab] = useState('activity')
  const orgRole = useSessionStore((s) => s.access?.role)
  const storeRole = useAuthStore((s) => s.role)
  const role = orgRole ?? storeRole
  const seesOthers = role !== 'associate'
  const [preset, setPreset] = useState<DatePreset>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [associateId, setAssociateId] = useState('')
  const range = presetToRange(preset, custom)
  const period = range.from || range.to ? `Period: ${range.from ?? 'start'} to ${range.to ?? 'today'}` : 'Period: all dates'
  const filters = (
    <>
      <DateRangeFilter preset={preset} onPresetChange={setPreset} custom={custom} onCustomChange={setCustom} />
      {seesOthers && (
        <HierarchyFilter
          mainFranchiseId=""
          subFranchiseId=""
          associateId={associateId}
          onChange={(next) => setAssociateId(next.associateId)}
          showMainFranchise={false}
          showAssociate
        />
      )}
    </>
  )
  const scope = { dateFrom: range.from, dateTo: range.to, associateId: associateId || undefined }

  return (
    <>
      <Header title="Statements" subtitle="Payments, refunds and commission, with their source" />
      <PageContainer className="space-y-5">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'activity', label: 'All activity' },
            { value: 'commission', label: 'Commission statement' },
          ]}
        />
        {tab === 'activity' ? (
          <Activity filters={filters} scope={scope} period={period} />
        ) : (
          <CommissionStatement filters={filters} scope={scope} period={period} showBank={role !== 'franchise' && role !== 'sub_franchise'} />
        )}
      </PageContainer>
    </>
  )
}

interface SectionProps {
  filters: React.ReactNode
  scope: { dateFrom?: string; dateTo?: string; associateId?: string }
  period: string
}

function Activity({ filters, scope, period }: SectionProps) {
  const [type, setType] = useState<'' | ActivityType>('')
  const [search, setSearch] = useState('')
  const query = { ...scope, type: type || undefined, search: search || undefined }
  const { rows, total, loading, page, setPage, data } = usePagedList(
    (p) => listMoneyActivity(query, p),
    [scope.dateFrom, scope.dateTo, scope.associateId, type, search],
  )
  const totals = data?.totals ?? { received: 0, refunded: 0, transferred: 0 }

  const columns: ListColumn<ActivityRow>[] = useMemo(
    () => [
      { key: 'date', header: 'Date', cell: (r) => <span className="whitespace-nowrap text-xs text-fg-muted">{formatDate(r.happenedAt, { withTime: true })}</span> },
      { key: 'type', header: 'Type', cell: (r) => <Badge tone={TYPE_META[r.type].tone}>{TYPE_META[r.type].label}</Badge> },
      {
        key: 'who',
        header: 'Student / Associate',
        cell: (r) => (
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-fg">{r.studentName ?? r.associateName ?? '—'}</p>
            <p className="truncate text-xs text-fg-subtle">{r.studentName ? (r.associateName ?? '—') : (r.employeeCode ?? '')}</p>
          </div>
        ),
      },
      { key: 'source', header: 'Source', hideBelow: 'lg', cell: (r) => <span className="text-xs text-fg-muted">{source(r)}</span> },
      {
        key: 'ref',
        header: 'Reference',
        hideBelow: 'xl',
        cell: (r) => <span className="block max-w-[14rem] truncate text-xs text-fg-muted">{[paymentModeLabel(r.method), r.reference, r.reason].filter(Boolean).join(' · ') || '—'}</span>,
      },
      {
        key: 'amount',
        header: 'Amount',
        align: 'right',
        cell: (r) => <span className={r.type === 'refund' ? 'text-sm font-semibold text-danger-strong' : 'text-sm font-semibold'}>{formatCurrency(signed(r))}</span>,
      },
    ],
    [],
  )

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Metric label="Received" value={formatCurrency(totals.received)} icon={ArrowDownLeft} tone="success" />
        <Metric label="Refunded" value={formatCurrency(totals.refunded)} icon={Undo2} tone="danger" />
        <Metric label="Net received" value={formatCurrency(totals.received - totals.refunded)} icon={Wallet} tone="primary" />
        <Metric label="Commission paid" value={formatCurrency(totals.transferred)} icon={ArrowUpRight} tone="primary" />
      </div>
      <SearchInput value={search} onChange={setSearch} placeholder="Search student, phone, reference, associate…" />
      <FilterGrid>
        {filters}
        <div>
          <Select
            label="Type"
            value={type}
            onChange={(e) => setType(e.target.value as '' | ActivityType)}
            options={[{ value: '', label: 'Everything' }, ...Object.entries(TYPE_META).map(([value, m]) => ({ value, label: m.label }))]}
          />
        </div>
      </FilterGrid>
      <div className="flex justify-end">
        <ExportButtons
          fileName="zinmatt-activity"
          title="Zinmatt - Money activity"
          build={async () => {
            const all = await listMoneyActivity(query, { limit: 10000, offset: 0 })
            return { info: [period, `Received ${all.totals.received} | Refunded ${all.totals.refunded} | Commission paid ${all.totals.transferred}`], sections: [section(ACTIVITY_EXPORT, all.rows)] }
          }}
        />
      </div>
      <DataList
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading && !data}
        renderCard={(r) => (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-fg">{r.studentName ?? r.associateName ?? '—'}</p>
              <p className="truncate text-xs text-fg-muted">{source(r)}</p>
              <p className="text-xs text-fg-subtle">{formatDate(r.happenedAt, { withTime: true })}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-sm font-semibold">{formatCurrency(signed(r))}</p>
              <Badge tone={TYPE_META[r.type].tone}>{TYPE_META[r.type].label}</Badge>
            </div>
          </div>
        )}
        emptyIcon={ReceiptText}
        emptyTitle="Nothing in this range"
        emptyDescription="Widen the date range or clear a filter."
      />
      <ListPagination page={page} pageSize={25} total={total} onPageChange={setPage} />
    </div>
  )
}

function CommissionStatement({ filters, scope, period, showBank }: SectionProps & { showBank: boolean }) {
  const [refresh, setRefresh] = useState(0)
  const role = useAuthStore((s) => s.role)
  const ownId = useAuthStore((s) => s.currentAssociateId)
  usePaymentRealtime(() => setRefresh((k) => k + 1), role === 'associate' ? ownId : null)
  const { data, loading, error } = useAsync(() => getCommissionStatement(scope), [scope.dateFrom, scope.dateTo, scope.associateId, refresh])
  const rows = data?.rows ?? []
  const t = data?.totals ?? { received: 0, refunded: 0, revenue: 0, commission: 0, tds: 0, netAfterTds: 0, transferred: 0, pending: 0, tdsDeducted: 0, netPaid: 0 }

  const columns: ListColumn<StatementRow>[] = useMemo(() => {
    const money = (key: keyof StatementRow, header: string, hideBelow?: 'md' | 'lg' | 'xl'): ListColumn<StatementRow> => ({
      key,
      header,
      align: 'right',
      hideBelow,
      cell: (r) => <span className="text-sm">{formatCurrency(r[key] as number)}</span>,
    })
    return [
      {
        key: 'name',
        header: 'Associate',
        cell: (r) => (
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-fg">{r.name}</p>
            <p className="truncate text-xs text-fg-subtle">{source(r)}</p>
          </div>
        ),
      },
      money('revenue', 'Revenue'),
      money('refunded', 'Refunded', 'xl'),
      money('commission', 'Commission'),
      money('tds', 'TDS', 'lg'),
      money('netAfterTds', 'Net', 'lg'),
      money('transferred', 'Paid', 'md'),
      money('pending', 'Pending'),
      { key: 'bank', header: 'Pay to', hideBelow: 'xl', cell: (r) => (bankLine(r) ? <span className="text-xs text-fg-muted">{bankLine(r)}</span> : <Badge tone="warning">No bank details</Badge>) },
    ]
  }, [])

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        <Metric label="Revenue" value={formatCurrency(t.revenue)} icon={Wallet} tone="primary" />
        <Metric label="Commission" value={formatCurrency(t.commission)} icon={Percent} tone="success" />
        <Metric label={`TDS ${data?.tdsPercent ?? 2}%`} value={formatCurrency(t.tds)} icon={ReceiptText} tone="warning" />
        <Metric label="Paid" value={formatCurrency(t.transferred)} icon={ArrowUpRight} tone="success" />
        <Metric label="Pending" value={formatCurrency(t.pending)} icon={Percent} tone="warning" />
      </div>
      <FilterGrid>{filters}</FilterGrid>
      <div className="flex justify-end">
        <ExportButtons
          fileName="zinmatt-commission-statement"
          title="Zinmatt - Commission statement"
          build={async () => {
            const all = await getCommissionStatement(scope)
            return {
              info: [period, `Revenue ${all.totals.revenue} | Commission ${all.totals.commission} | TDS ${all.totals.tds} | Pending ${all.totals.pending}`],
              sections: [section(AMOUNT_EXPORT, all.rows, 'Amounts'), ...(showBank ? [section(BANK_EXPORT, all.rows, 'Account details')] : [])],
            }
          }}
        />
      </div>
      {error ? (
        <p className="text-sm text-danger-strong">{error.message}</p>
      ) : (
        <DataList
          columns={columns}
          rows={rows}
          rowKey={(r) => r.associateId}
          loading={loading && !data}
          renderCard={(r) => (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-fg">{r.name}</p>
              <p className="text-xs text-fg-muted">
                Revenue {formatCurrency(r.revenue)} · Commission {formatCurrency(r.commission)} · TDS {formatCurrency(r.tds)}
              </p>
              <p className="text-xs text-fg-muted">
                Paid {formatCurrency(r.transferred)} · Pending {formatCurrency(r.pending)}
              </p>
            </div>
          )}
          emptyIcon={Percent}
          emptyTitle="No commission in this range"
          emptyDescription="Widen the date range or clear a filter."
        />
      )}
      <p className="text-xs text-fg-subtle">
        TDS is deducted when commission is paid: the slip shows the gross amount, the TDS and what was sent. Paid so far: {formatCurrency(t.transferred)} gross, TDS {formatCurrency(t.tdsDeducted)}, net {formatCurrency(t.netPaid)}.
      </p>
    </div>
  )
}
