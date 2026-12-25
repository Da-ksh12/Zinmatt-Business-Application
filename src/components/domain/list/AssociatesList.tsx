import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { UserCheck, Users } from 'lucide-react'
import { SearchInput } from '@/components/ui/SearchInput'
import { Select } from '@/components/ui/Input'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { Metric } from '@/components/ui/Metric'
import { DataList, ListPagination, type ListColumn } from '@/components/domain/list/DataList'
import { HierarchyFilter } from '@/components/domain/list/ListFilterBar'
import { canSeeHierarchyFilters, usePagedList } from '@/components/domain/list/usePagedList'
import { listAssociateFinancials, type AssociateFinancialRow } from '@/services/lists/listService'
import { formatCurrency, formatDate } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useOrgRole } from '@/hooks/useOrgRole'
import { FilterGrid } from '@/components/domain/list/FilterGrid'

const STATUS_TONE = { active: 'success', suspended: 'warning', deactivated: 'neutral', invited: 'info' } as const
const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'deactivated', label: 'Deactivated' },
]

/** Associate list-first directory. Commission columns are shown only where
 * the role's RLS actually grants commission visibility (`showCommission`);
 * a role without it never sees a column of misleading zeros. */
export function AssociatesList({
  showCommission,
  showHierarchy,
  rowBasePath,
}: {
  showCommission: boolean
  showHierarchy: boolean
  rowBasePath: string
}) {
  const navigate = useNavigate()
  const orgRole = useOrgRole()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [hier, setHier] = useState({ mainFranchiseId: '', subFranchiseId: '', associateId: '' })

  const deps = [search, status, hier.mainFranchiseId, hier.subFranchiseId]
  const { rows, total, loading, page, setPage, data } = usePagedList(
    (p) =>
      listAssociateFinancials(
        {
          search: search || undefined,
          status: status || undefined,
          mainFranchiseId: hier.mainFranchiseId || undefined,
          subFranchiseId: hier.subFranchiseId || undefined,
        },
        p,
      ),
    deps,
  )

  const columns: ListColumn<AssociateFinancialRow>[] = useMemo(() => {
    const base: ListColumn<AssociateFinancialRow>[] = [
      {
        key: 'associate',
        header: 'Associate',
        cell: (r) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar name={r.name} src={r.avatarUrl ?? undefined} size="sm" />
            <div className="min-w-0">
              <p className="truncate font-medium text-fg">{r.name}</p>
              <p className="truncate text-xs text-fg-muted">{r.phone || r.email}</p>
            </div>
          </div>
        ),
      },
      { key: 'code', header: 'ID', hideBelow: 'lg', cell: (r) => <span className="text-xs text-fg-muted">{r.employeeCode ?? '—'}</span> },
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
      { key: 'students', header: 'Students', align: 'right', cell: (r) => <span className="text-sm">{r.studentsCount}</span> },
      {
        key: 'revenue',
        header: 'Revenue collected',
        align: 'right',
        cell: (r) => <span className="text-sm font-semibold text-success-strong">{formatCurrency(r.revenueCollected, { compact: true })}</span>,
      },
    ]
    if (showCommission) {
      base.push(
        { key: 'gen', header: 'Commission generated', align: 'right', hideBelow: 'xl', cell: (r) => <span className="text-sm">{formatCurrency(r.commissionGenerated, { compact: true })}</span> },
        { key: 'xfer', header: 'Transferred', align: 'right', hideBelow: 'xl', cell: (r) => <span className="text-sm text-success-strong">{formatCurrency(r.commissionTransferred, { compact: true })}</span> },
        { key: 'pend', header: 'Pending', align: 'right', hideBelow: 'xl', cell: (r) => <span className="text-sm text-warning-strong">{formatCurrency(r.commissionPending, { compact: true })}</span> },
      )
    }
    base.push(
      {
        key: 'status',
        header: 'Status',
        hideBelow: 'md',
        cell: (r) => <Badge tone={STATUS_TONE[r.accountStatus as keyof typeof STATUS_TONE] ?? 'neutral'} className="capitalize">{r.accountStatus}</Badge>,
      },
      { key: 'joined', header: 'Joined', hideBelow: 'xl', cell: (r) => <span className="whitespace-nowrap text-xs text-fg-muted">{formatDate(r.joinedAt)}</span> },
    )
    return base
  }, [showCommission])

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <Metric label="Associates" value={String(total)} icon={Users} tone="primary" />
        {data && (
          <Metric
            label="Revenue collected (this list)"
            value={formatCurrency(rows.reduce((s, r) => s + r.revenueCollected, 0), { compact: true })}
            icon={UserCheck}
            tone="success"
          />
        )}
      </div>

      <div className="flex flex-col gap-3">
        <div className="w-full">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, ID, phone or email…" />
        </div>
        <FilterGrid>
          {showHierarchy && (
            <HierarchyFilter
              mainFranchiseId={hier.mainFranchiseId}
              subFranchiseId={hier.subFranchiseId}
              associateId=""
              onChange={setHier}
              showMainFranchise={canSeeHierarchyFilters(orgRole)}
              showAssociate={false}
            />
          )}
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
            onRowClick={(r) => navigate(`${rowBasePath}/associates/${r.associateId}`)}
            renderCard={(r) => <AssociateCard row={r} showCommission={showCommission} />}
            emptyIcon={Users}
            emptyTitle="No associates match"
            emptyDescription="Clear a filter to see more associates."
          />
          <ListPagination page={page} pageSize={25} total={total} onPageChange={setPage} />
        </>
      )}
    </div>
  )
}

function AssociateCard({ row, showCommission }: { row: AssociateFinancialRow; showCommission: boolean }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-3">
        <Avatar name={row.name} src={row.avatarUrl ?? undefined} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-fg">{row.name}</p>
          <p className="truncate text-xs text-fg-muted">
            {row.employeeCode ? `${row.employeeCode} · ` : ''}
            {row.mainFranchiseName ?? 'No franchise'}
            {row.subFranchiseName ? ` / ${row.subFranchiseName}` : ''}
          </p>
        </div>
        <Badge tone={STATUS_TONE[row.accountStatus as keyof typeof STATUS_TONE] ?? 'neutral'} className="capitalize">
          {row.accountStatus}
        </Badge>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <p className="text-fg-muted">Students <span className="font-medium text-fg">{row.studentsCount}</span></p>
        <p className="text-fg-muted">Collected <span className="font-medium text-success-strong">{formatCurrency(row.revenueCollected, { compact: true })}</span></p>
        {showCommission && (
          <>
            <p className="text-fg-muted">Commission <span className="font-medium text-fg">{formatCurrency(row.commissionGenerated, { compact: true })}</span></p>
            <p className="text-fg-muted">Pending <span className="font-medium text-warning-strong">{formatCurrency(row.commissionPending, { compact: true })}</span></p>
          </>
        )}
      </div>
    </div>
  )
}
