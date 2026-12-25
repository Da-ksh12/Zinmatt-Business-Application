import { fetchRefCodes, useRefCodes } from '@/hooks/useRefCodes'
import { downloadReceiptPdf } from '@/lib/receiptPdf'
import { generateReceipt } from '@/services/students/studentService'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Banknote, ReceiptText } from 'lucide-react'
import { SearchInput } from '@/components/ui/SearchInput'
import { Select } from '@/components/ui/Input'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { Metric } from '@/components/ui/Metric'
import { RefundBadge } from '@/components/domain/RefundBadge'
import { DataList, ListPagination, type ListColumn } from '@/components/domain/list/DataList'
import { DateRangeFilter, HierarchyFilter, presetToRange, type DatePreset } from '@/components/domain/list/ListFilterBar'
import { SourceBadge, StudentDetailsPendingChip } from '@/components/domain/list/ListBadges'
import { canSeeHierarchyFilters, usePagedList } from '@/components/domain/list/usePagedList'
import { listPaymentLedger, type PaymentLedgerFilters, type PaymentLedgerRow } from '@/services/lists/listService'
import { formatCurrency, formatDate, paymentModeLabel } from '@/lib/utils'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { ProofCell } from '@/components/domain/PaymentProof'
import { listProofs } from '@/services/payments/proofService'
import { useAsync } from '@/hooks/useAsync'
import { section, type ExportColumn } from '@/lib/export'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useOrgRole } from '@/hooks/useOrgRole'
import { FilterGrid } from '@/components/domain/list/FilterGrid'

const PAYMENT_STATUS_TONE: Record<string, 'success' | 'neutral' | 'danger' | 'warning'> = {
  paid: 'success',
  pending: 'neutral',
  failed: 'danger',
  refunded: 'danger',
  partial: 'warning',
}

const MODE_OPTIONS = [
  { value: '', label: 'All modes' },
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'razorpay', label: 'Razorpay' },
]
const SOURCE_OPTIONS = [
  { value: '', label: 'All sources' },
  { value: 'cashfree', label: 'Cashfree' },
  { value: 'razorpay', label: 'Razorpay' },
  { value: 'manual', label: 'Manual' },
]
const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'paid', label: 'Paid' },
  { value: 'pending', label: 'Pending' },
  { value: 'failed', label: 'Failed' },
  { value: 'refunded', label: 'Refunded' },
]
const REFUND_OPTIONS = [
  { value: '', label: 'All refund states' },
  { value: 'none', label: 'Not refunded' },
  { value: 'partially_refunded', label: 'Partially refunded' },
  { value: 'refunded', label: 'Fully refunded' },
]

const TYPE_LABEL = { full: 'Full payment', emi: 'EMI', other: 'Other' } as const
const TYPE_OPTIONS = [
  { value: '', label: 'All types' },
  { value: 'full', label: 'Full payment' },
  { value: 'emi', label: 'EMI' },
  { value: 'other', label: 'Other payments' },
]

/** Payment list-first view. Opens already showing the authorized payment
 * records (no search needed); search and filters narrow the server-side
 * result. Row click -> the student's existing profile, or nothing for an
 * unlinked payment that has no student yet. */
/** Which business model brought the payment in. */
function channelOf(r: PaymentLedgerRow): string {
  if (r.subFranchiseName) return `Sub-franchise: ${r.subFranchiseName}`
  if (r.mainFranchiseName) return `Franchise: ${r.mainFranchiseName}`
  return 'Direct associate'
}

const LEDGER_EXPORT: ExportColumn<PaymentLedgerRow>[] = [
  { header: 'Date', value: (r) => formatDate(r.occurredAt, { withTime: true }), width: 22 },
  { header: 'Student', value: (r) => r.studentName, width: 22 },
  { header: 'Phone', value: (r) => r.studentPhone, width: 15 },
  { header: 'Course', value: (r) => r.courseName, width: 20 },
  { header: 'Associate', value: (r) => r.associateName, width: 20 },
  { header: 'Came from', value: channelOf, width: 26 },
  { header: 'Recorded as', value: (r) => r.sourceLabel, width: 16 },
  { header: 'Mode', value: (r) => paymentModeLabel(r.method), width: 10 },
  { header: 'Reference', value: (r) => r.reference, width: 24 },
  { header: 'Type', value: (r) => TYPE_LABEL[r.paymentType], width: 13 },
  { header: 'Enrollment', value: (r) => (r.studentDetailsPending ? 'Pending' : 'Enrolled'), width: 11 },
  { header: 'Amount', value: (r) => r.amount, width: 12, total: true },
  { header: 'Refunded', value: (r) => r.refundedAmount, width: 12, total: true },
  { header: 'Net', value: (r) => r.amount - r.refundedAmount, width: 12, total: true },
]

export function PaymentLedgerList({
  fixed,
  showHierarchy,
  showSourceFilter = true,
  showRefundFilter = true,
  showMethodFilter = true,
  rowBasePath,
  compact,
  onAssociateChange,
}: {
  onAssociateChange?: (associateId: string) => void
  fixed?: Partial<PaymentLedgerFilters>
  showHierarchy: boolean
  showSourceFilter?: boolean
  showRefundFilter?: boolean
  showMethodFilter?: boolean
  rowBasePath: string
  compact?: boolean
}) {
  const navigate = useNavigate()
  const orgRole = useOrgRole()
  const [search, setSearch] = useState('')
  const [preset, setPreset] = useState<DatePreset>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [hier, setHier] = useState(() => {
    const q = new URLSearchParams(window.location.search)
    return { mainFranchiseId: q.get('main') ?? '', subFranchiseId: q.get('sub') ?? '', associateId: q.get('associate') ?? '' }
  })
  const [method, setMethod] = useState('')
  const [source, setSource] = useState<'' | 'razorpay' | 'cashfree' | 'manual'>('')
  const [status, setStatus] = useState('')
  const [refundStatus, setRefundStatus] = useState('')
  const [paymentType, setPaymentType] = useState<'' | 'full' | 'emi' | 'other'>('')

  const fixedKey = JSON.stringify(fixed ?? {})
  const range = presetToRange(preset, custom)
  const deps = [
    fixedKey,
    range.from ?? '',
    range.to ?? '',
    hier.mainFranchiseId,
    hier.subFranchiseId,
    hier.associateId,
    method,
    source,
    status,
    refundStatus,
    paymentType,
    search,
  ]

  const ledgerFilters: PaymentLedgerFilters = {
    ...(fixed ?? {}),
    dateFrom: range.from,
    dateTo: range.to,
    mainFranchiseId: hier.mainFranchiseId || undefined,
    subFranchiseId: hier.subFranchiseId || undefined,
    associateId: fixed?.associateId ?? (hier.associateId || undefined),
    method: method || undefined,
    source: source || fixed?.source,
    status: status || fixed?.status,
    refundStatus: (refundStatus || fixed?.refundStatus || undefined) as PaymentLedgerFilters['refundStatus'],
    paymentType: paymentType || undefined,
    search: search || undefined,
  }
  const { rows, total, loading, page, setPage, data } = usePagedList(
    (p) =>
      listPaymentLedger(
        ledgerFilters,
        p,
      ),
    deps,
  )

  const addToast = useUiStore((s) => s.addToast)
  async function receipt(r: PaymentLedgerRow) {
    try {
      const made = await generateReceipt(r.id)
      await downloadReceiptPdf({
        receiptNumber: made.receiptNumber,
        paymentCode: codes.get(r.id),
        issuedAt: made.issuedAt,
        studentName: r.studentName ?? '',
        courseName: r.courseName ?? '',
        amount: r.amount,
        refunded: r.refundedAmount,
        mode: r.method,
        reference: r.reference,
      })
    } catch (err) {
      addToast({ title: 'Could not make the receipt', description: errorMessage(err), variant: 'danger' })
    }
  }

  const codes = useRefCodes('payments', rows.map((r) => r.id))
  const [proofTick, setProofTick] = useState(0)
  const ids = rows.map((r) => r.id).join()
  const { data: proofs } = useAsync(() => listProofs(ids ? ids.split(',') : []), [ids, proofTick])

  const columns: ListColumn<PaymentLedgerRow>[] = useMemo(
    () => [
      {
        key: 'date',
        header: 'Date',
        cell: (r) => (
          <div className="whitespace-nowrap text-xs text-fg-muted">
            <p>{formatDate(r.occurredAt, { withTime: true })}</p>
            {codes.get(r.id) && <p className="text-fg-subtle">{codes.get(r.id)}</p>}
          </div>
        ),
      },
      {
        key: 'student',
        header: 'Student',
        cell: (r) =>
          r.studentName ? (
            <div className="flex min-w-0 items-center gap-2.5">
              <Avatar name={r.studentName} size="sm" />
              <div className="min-w-0">
                <p className="truncate font-medium text-fg">{r.studentName}</p>
                <p className="truncate text-xs text-fg-muted">{r.studentPhone ?? '—'}</p>
              </div>
            </div>
          ) : (
            <span className="text-xs text-fg-subtle">Not yet linked</span>
          ),
      },
      {
        key: 'associate',
        header: 'Associate',
        hideBelow: 'lg',
        cell: (r) => (
          <div className="min-w-0">
            <p className="truncate text-sm text-fg">{r.associateName ?? '—'}</p>
            {r.associateCode && <p className="truncate text-xs text-fg-subtle">{r.associateCode}</p>}
          </div>
        ),
      },
      {
        key: 'hierarchy',
        header: 'Main / Sub',
        hideBelow: 'xl',
        cell: (r) => (
          <p className="truncate text-xs text-fg-muted">
            {r.mainFranchiseName ?? '—'}
            {r.subFranchiseName ? ` / ${r.subFranchiseName}` : ''}
          </p>
        ),
      },
      {
        key: 'amount',
        header: 'Amount',
        align: 'right',
        cell: (r) => (
          <div className="text-right">
            <p className="font-semibold text-success-strong">{formatCurrency(r.amount)}</p>
            <p className="text-xs text-fg-subtle">{paymentModeLabel(r.method)} · {TYPE_LABEL[r.paymentType]}</p>
          </div>
        ),
      },
      {
        key: 'enrollment',
        header: 'Enrollment',
        cell: (r) => <Badge tone={r.studentDetailsPending ? 'warning' : 'success'}>{r.studentDetailsPending ? 'Pending' : 'Enrolled'}</Badge>,
      },
      {
        key: 'receipt',
        header: 'Receipt',
        cell: (r) =>
          r.studentCourseId && r.status !== 'failed' ? (
            <button
              type="button"
              className="text-xs font-medium text-primary hover:underline"
              onClick={(e) => {
                e.stopPropagation()
                void receipt(r)
              }}
            >
              PDF
            </button>
          ) : (
            <span className="text-xs text-fg-subtle">—</span>
          ),
      },
      { key: 'source', header: 'Source', cell: (r) => <SourceBadge label={r.sourceLabel} /> },
      {
        key: 'proof',
        header: 'Proof',
        cell: (r) => <ProofCell paymentId={r.id} method={r.method} fromRazorpay={r.source !== 'manual'} proofs={proofs?.[r.id]} onAdded={() => setProofTick((k) => k + 1)} />,
      },
      { key: 'channel', header: 'Came from', hideBelow: 'xl', cell: (r) => <span className="text-xs text-fg-muted">{channelOf(r)}</span> },
      {
        key: 'reference',
        header: 'Reference',
        hideBelow: 'lg',
        cell: (r) => <span className="block max-w-[10rem] truncate text-xs text-fg-muted">{r.reference ?? '—'}</span>,
      },
      {
        key: 'status',
        header: 'Status',
        hideBelow: 'md',
        cell: (r) => <Badge tone={PAYMENT_STATUS_TONE[r.status] ?? 'neutral'}>{r.status.toUpperCase()}</Badge>,
      },
      {
        key: 'refund',
        header: 'Refund',
        cell: (r) => (r.refundStatus === 'none' ? <span className="text-xs text-fg-subtle">—</span> : <RefundBadge status={r.refundStatus} compact />),
      },
      {
        key: 'created',
        header: 'Created by',
        hideBelow: 'xl',
        cell: (r) => (
          <div className="min-w-0">
            <p className="truncate text-xs text-fg-muted">{r.createdByName ?? '—'}</p>
            {r.studentDetailsPending && <StudentDetailsPendingChip />}
          </div>
        ),
      },
    ],
    [proofs, codes],
  )

  const canOpenRow = (r: PaymentLedgerRow) => Boolean(r.studentId)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <Metric label="Payments" value={String(total)} icon={ReceiptText} tone="primary" />
        <Metric label="Collected after refunds" value={formatCurrency((data?.totalAmount ?? 0) - (data?.totalRefunded ?? 0), { compact: true })} icon={Banknote} tone="success" />
        <Metric label="Refunded" value={formatCurrency(data?.totalRefunded ?? 0, { compact: true })} icon={ReceiptText} tone="danger" />
      </div>

      <div className="flex justify-end">
        <ExportButtons
          fileName="zinmatt-payments"
          title="Zinmatt - Payments"
          build={async () => {
            const all = await listPaymentLedger(ledgerFilters, { limit: 10000, offset: 0 })
            const period = range.from || range.to ? `Period: ${range.from ?? 'start'} to ${range.to ?? 'today'}` : 'Period: all dates'
            const attached = await listProofs(all.rows.map((r) => r.id))
            const ids = await fetchRefCodes('payments', all.rows.map((r) => r.id))
            const columns = [{ header: 'Payment ID', value: (r: PaymentLedgerRow) => ids.get(r.id) ?? '', width: 11 }, ...LEDGER_EXPORT, { header: 'Proof', value: (r: PaymentLedgerRow) => (r.source !== 'manual' ? 'Verified online' : attached[r.id] ? 'Attached' : r.method === 'cash' ? 'Cash' : 'Missing'), width: 10 }]
            return { info: [period], sections: [section(columns, all.rows)] }
          }}
        />
      </div>

      <div className="flex flex-col gap-3">
        <div className="w-full">
          <SearchInput value={search} onChange={setSearch} placeholder="Search student, phone, reference, associate…" />
        </div>
        <FilterGrid>
          <DateRangeFilter preset={preset} onPresetChange={setPreset} custom={custom} onCustomChange={setCustom} />
          {showHierarchy && (
            <HierarchyFilter
              mainFranchiseId={hier.mainFranchiseId}
              subFranchiseId={hier.subFranchiseId}
              associateId={hier.associateId}
              onChange={(next) => {
                setHier(next)
                onAssociateChange?.(next.associateId)
              }}
              showMainFranchise={canSeeHierarchyFilters(orgRole)}
              showAssociate={!fixed?.associateId}
            />
          )}
          {showMethodFilter && (
            <div>
              <Select label="Mode" value={method} onChange={(e) => setMethod(e.target.value)} options={MODE_OPTIONS} />
            </div>
          )}
          {showSourceFilter && (
            <div>
              <Select label="Source" value={source} onChange={(e) => setSource(e.target.value as typeof source)} options={SOURCE_OPTIONS} />
            </div>
          )}
          <div>
            <Select label="Type" value={paymentType} onChange={(e) => setPaymentType(e.target.value as typeof paymentType)} options={TYPE_OPTIONS} />
          </div>
          <div>
            <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={STATUS_OPTIONS} />
          </div>
          {showRefundFilter && (
            <div>
              <Select label="Refund" value={refundStatus} onChange={(e) => setRefundStatus(e.target.value)} options={REFUND_OPTIONS} />
            </div>
          )}
        </FilterGrid>
      </div>

      {!isSupabaseConfigured ? null : (
        <>
          <DataList
            columns={compact ? columns.filter((c) => c.key !== 'hierarchy' && c.key !== 'created') : columns}
            rows={rows}
            rowKey={(r) => r.id}
            loading={loading}
            onRowClick={(r) => {
              if (canOpenRow(r)) navigate(`${rowBasePath}/students/${r.studentId}`)
            }}
            renderCard={(r) => <PaymentCard row={r} />}
            emptyIcon={ReceiptText}
            emptyTitle="No payments match"
            emptyDescription="Clear a filter to see more records."
          />
          <ListPagination page={page} pageSize={25} total={total} onPageChange={setPage} />
        </>
      )}
    </div>
  )
}

function PaymentCard({ row }: { row: PaymentLedgerRow }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-fg">{row.studentName ?? 'Not yet linked to a student'}</p>
          <p className="truncate text-xs text-fg-muted">
            {row.studentPhone ?? '—'} · {row.associateName ?? '—'}
          </p>
        </div>
        <p className="shrink-0 text-sm font-semibold text-success-strong">{formatCurrency(row.amount)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <SourceBadge label={row.sourceLabel} />
        {row.refundStatus !== 'none' && <RefundBadge status={row.refundStatus} compact />}
        {row.studentDetailsPending && <StudentDetailsPendingChip />}
      </div>
      <p className="text-xs text-fg-subtle">
        {formatDate(row.occurredAt, { withTime: true })} · {paymentModeLabel(row.method)}
        {row.reference ? ` · ${row.reference}` : ''}
      </p>
    </div>
  )
}
