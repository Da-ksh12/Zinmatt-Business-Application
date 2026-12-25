import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Percent } from 'lucide-react'
import { SearchInput } from '@/components/ui/SearchInput'
import { Select } from '@/components/ui/Input'
import { Badge } from '@/components/ui/Badge'
import { Metric } from '@/components/ui/Metric'
import { Avatar } from '@/components/ui/Avatar'
import { DataList, ListPagination, type ListColumn } from '@/components/domain/list/DataList'
import { DateRangeFilter, HierarchyFilter, presetToRange, type DatePreset } from '@/components/domain/list/ListFilterBar'
import { FilterGrid } from '@/components/domain/list/FilterGrid'
import { canSeeHierarchyFilters, usePagedList } from '@/components/domain/list/usePagedList'
import { listCommissionAssociates, type CommissionAssociateRow } from '@/services/lists/commissionAssociateService'
import { useOrgRole } from '@/hooks/useOrgRole'
import { formatCurrency } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

const STATUS_LABEL: Record<CommissionAssociateRow['commissionStatus'], string> = {
  none: 'No commission yet',
  pending: 'Pending',
  partial: 'Partly transferred',
  transferred: 'Transferred',
  recover: 'To be recovered',
}
const STATUS_TONE: Record<CommissionAssociateRow['commissionStatus'], 'neutral' | 'warning' | 'success' | 'info' | 'danger'> = {
  none: 'neutral',
  pending: 'warning',
  partial: 'info',
  transferred: 'success',
  recover: 'danger',
}
const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'partial', label: 'Partly transferred' },
  { value: 'transferred', label: 'Transferred' },
  { value: 'recover', label: 'To be recovered' },
]

function rateLabel(rate: number | null): string {
  if (rate === null) return '—'
  return `${rate.toFixed(rate % 1 ? 1 : 0)}%`
}

/** Level 1 of Commission: how much commission each associate has generated.
 * Opens straight onto the associate list; every filter and the totals are
 * computed by list_commission_associates on the server. A row opens that
 * associate's student-by-student commission (Level 2), carrying the date range
 * so both levels answer for the same period. */
export function CommissionAssociateList({
  rowBasePath,
  headerAction,
}: {
  rowBasePath: string
  headerAction?: ReactNode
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
  const [status, setStatus] = useState('')

  const range = presetToRange(preset, custom)
  const deps = [range.from ?? '', range.to ?? '', hier.mainFranchiseId, hier.subFranchiseId, hier.associateId, status, search]

  const { rows, total, loading, page, setPage, data } = usePagedList(
    (p) =>
      listCommissionAssociates(
        {
          dateFrom: range.from,
          dateTo: range.to,
          mainFranchiseId: hier.mainFranchiseId || undefined,
          subFranchiseId: hier.subFranchiseId || undefined,
          associateId: hier.associateId || undefined,
          commissionStatus: (status || undefined) as 'pending' | 'partial' | 'transferred' | 'recover' | undefined,
          search: search || undefined,
        },
        p,
      ),
    deps,
  )

  const totals = data?.totals ?? { revenue: 0, refunded: 0, generated: 0, transferred: 0, pending: 0, netPending: 0 }

  const detailUrl = (associateId: string) => {
    const qs = range.from || range.to ? `?from=${range.from ?? ''}&to=${range.to ?? ''}` : ''
    return `${rowBasePath}/commission/${associateId}${qs}`
  }

  const columns: ListColumn<CommissionAssociateRow>[] = useMemo(
    () => [
      {
        key: 'associate',
        header: 'Associate',
        cell: (r) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar name={r.name} size="sm" />
            <div className="min-w-0">
              <p className="truncate font-medium text-fg">{r.name}</p>
              <p className="truncate text-xs text-fg-subtle">{r.employeeCode ?? 'No ID'}</p>
            </div>
          </div>
        ),
      },
      {
        key: 'hierarchy',
        header: 'Main / Sub',
        hideBelow: 'lg',
        cell: (r) => (
          <p className="truncate text-xs text-fg-muted">
            {r.mainFranchiseName ?? '—'}
            {r.subFranchiseName ? ` / ${r.subFranchiseName}` : ''}
          </p>
        ),
      },
      {
        key: 'students',
        header: 'Students',
        align: 'right',
        hideBelow: 'md',
        cell: (r) => (
          <div className="text-right">
            <p className="text-sm">{r.studentsCount}</p>
            <p className="text-xs text-fg-subtle">{r.paymentsCount} payment{r.paymentsCount === 1 ? '' : 's'}</p>
          </div>
        ),
      },
      {
        key: 'revenue',
        header: 'Revenue',
        align: 'right',
        cell: (r) => (
          <div className="text-right">
            <p className="text-sm">{formatCurrency(r.revenue, { compact: true })}</p>
            {r.refunded > 0 && <p className="text-xs text-danger-strong">{formatCurrency(r.refunded, { compact: true })} refunded</p>}
          </div>
        ),
      },
      { key: 'rate', header: 'Avg. rate', align: 'right', hideBelow: 'lg', cell: (r) => <span className="text-sm text-fg-muted">{rateLabel(r.effectiveRate)}</span> },
      { key: 'generated', header: 'Generated', align: 'right', cell: (r) => <span className="text-sm font-semibold">{formatCurrency(r.generated, { compact: true })}</span> },
      { key: 'transferred', header: 'Transferred', align: 'right', hideBelow: 'lg', cell: (r) => <span className="text-sm text-success-strong">{formatCurrency(r.transferred, { compact: true })}</span> },
      {
        key: 'pending',
        header: 'Pending (after TDS)',
        align: 'right',
        cell: (r) => (
          <div className="text-right">
            <p className="text-sm font-semibold text-warning-strong">{formatCurrency(r.netPending, { compact: true })}</p>
            {r.pending !== r.netPending && <p className="text-xs text-fg-subtle">TDS {r.tdsRate}%</p>}
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        hideBelow: 'xl',
        cell: (r) => <Badge tone={STATUS_TONE[r.commissionStatus]}>{STATUS_LABEL[r.commissionStatus]}</Badge>,
      },
    ],
    [],
  )

  const showHierarchy = canSeeHierarchyFilters(orgRole)

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid w-full grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Metric label="Revenue" value={formatCurrency(totals.revenue, { compact: true })} icon={Percent} tone="primary" />
          <Metric label="Generated" value={formatCurrency(totals.generated, { compact: true })} icon={Percent} tone="success" />
          <Metric label="Transferred" value={formatCurrency(totals.transferred, { compact: true })} icon={Percent} tone="success" />
          <Metric label="Pending (after TDS)" value={formatCurrency(totals.netPending, { compact: true })} icon={Percent} tone="warning" />
        </div>
        {headerAction && <div className="shrink-0 [&>button]:w-full sm:[&>button]:w-auto">{headerAction}</div>}
      </div>
      <p className="text-xs text-fg-subtle">
        Revenue is after refunds{totals.refunded > 0 ? ` (${formatCurrency(totals.refunded)} refunded)` : ''}. A negative pending amount was paid
        before a refund and is deducted from the next transfer.
      </p>

      <div className="flex flex-col gap-3">
        <div className="w-full">
          <SearchInput value={search} onChange={setSearch} placeholder="Search associate or ID…" />
        </div>
        <FilterGrid>
          <DateRangeFilter preset={preset} onPresetChange={setPreset} custom={custom} onCustomChange={setCustom} />
          <HierarchyFilter
            mainFranchiseId={hier.mainFranchiseId}
            subFranchiseId={hier.subFranchiseId}
            associateId={hier.associateId}
            onChange={setHier}
            showMainFranchise={showHierarchy}
            showAssociate
          />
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
            rowKey={(r) => r.associateId}
            loading={loading}
            onRowClick={(r) => navigate(detailUrl(r.associateId))}
            renderCard={(r) => <AssociateCommissionCard row={r} />}
            emptyIcon={Percent}
            emptyTitle="No associates match"
            emptyDescription="Widen the date range or clear a filter."
          />
          <ListPagination page={page} pageSize={25} total={total} onPageChange={setPage} />
        </>
      )}
    </div>
  )
}

function AssociateCommissionCard({ row }: { row: CommissionAssociateRow }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-fg">{row.name}</p>
          <p className="truncate text-xs text-fg-muted">
            {row.employeeCode ?? 'No ID'} · {row.mainFranchiseName ?? 'No franchise'}
            {row.subFranchiseName ? ` / ${row.subFranchiseName}` : ''}
          </p>
        </div>
        <Badge tone={STATUS_TONE[row.commissionStatus]}>{STATUS_LABEL[row.commissionStatus]}</Badge>
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs">
        <p className="text-fg-muted">Generated<br /><span className="font-semibold text-fg">{formatCurrency(row.generated, { compact: true })}</span></p>
        <p className="text-fg-muted">Transferred<br /><span className="font-medium text-success-strong">{formatCurrency(row.transferred, { compact: true })}</span></p>
        <p className="text-fg-muted">Pending after TDS<br /><span className="font-medium text-warning-strong">{formatCurrency(row.netPending, { compact: true })}</span></p>
      </div>
      <p className="text-xs text-fg-subtle">
        {row.studentsCount} student{row.studentsCount === 1 ? '' : 's'} · {row.paymentsCount} payment{row.paymentsCount === 1 ? '' : 's'} · Rate {rateLabel(row.effectiveRate)}
      </p>
    </div>
  )
}
