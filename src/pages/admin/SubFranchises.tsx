import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, GraduationCap, Network, UserCheck, Users, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card } from '@/components/ui/Card'
import { Metric } from '@/components/ui/Metric'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { SearchInput } from '@/components/ui/SearchInput'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { CreateSubFranchiseModal } from '@/components/domain/CreateSubFranchiseModal'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useCan } from '@/hooks/useCan'
import { listMainFranchises, listSubFranchises } from '@/services/admin/orgUnitService'
import { formatCurrency, formatDate } from '@/lib/utils'

/** Directory of Sub Franchises -- admin sees every one across the
 * organization; a Main Franchise sees only its own (list_sub_franchises is
 * already scoped server-side, so no client-side filtering is needed here). */
export function AdminSubFranchises() {
  const can = useCan()
  const scope = can.scope
  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  usePaymentRealtime(() => setRefreshKey((k) => k + 1), null)

  const { data: subFranchises, loading } = useAsync(() => listSubFranchises(), [refreshKey])
  const { data: mainFranchises } = useAsync(() => (scope.isAdmin ? listMainFranchises() : Promise.resolve([])), [scope.isAdmin])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (subFranchises ?? []).filter((f) => !q || f.name.toLowerCase().includes(q) || (f.code ?? '').toLowerCase().includes(q))
  }, [subFranchises, search])

  const totals = useMemo(() => {
    const all = subFranchises ?? []
    return {
      count: all.length,
      active: all.filter((f) => f.isActive).length,
      associates: all.reduce((s, f) => s + f.associateCount, 0),
      students: all.reduce((s, f) => s + f.studentsCount, 0),
      revenue: all.reduce((s, f) => s + f.revenueCollected, 0),
    }
  }, [subFranchises])

  return (
    <>
      <Header
        title="Sub-Franchises"
        subtitle={scope.isAdmin ? 'Every sub-franchise across the organization' : 'Your sub-franchises'}
        actions={
          can.createSubFranchise ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Network className="size-4" /> Create Sub-Franchise
            </Button>
          ) : undefined
        }
      />
      <PageContainer className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          <Metric label="Sub-Franchises" value={String(totals.count)} icon={Network} tone="primary" />
          <Metric label="Active" value={String(totals.active)} icon={UserCheck} tone="success" />
          <Metric label="Associates" value={String(totals.associates)} icon={Users} tone="info" />
          <Metric label="Students" value={String(totals.students)} icon={GraduationCap} tone="info" />
          <Metric label="Revenue Collected" value={formatCurrency(totals.revenue, { compact: true })} icon={Wallet} tone="success" />
        </div>

        <SearchInput value={search} onChange={setSearch} placeholder="Search Sub-Franchises…" />

        <Card className="p-4">
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState icon={Network} title="No Sub-Franchises yet" description="Create the first one under a Main Franchise." />
          ) : (
            <div>
              {filtered.map((f) => (
                <Link
                  key={f.orgUnitId}
                  to={`/admin/sub-franchises/${f.orgUnitId}`}
                  className="flex items-center gap-3 border-b border-border px-1 py-3.5 last:border-0 sm:gap-4"
                >
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
                    <Network className="size-[18px]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium text-fg">{f.name}</p>
                      {!f.isActive && <Badge tone="neutral">Inactive</Badge>}
                    </div>
                    <p className="truncate text-xs text-fg-muted">
                      {f.mainFranchiseName} · {f.associateCount} associate{f.associateCount === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="hidden w-28 shrink-0 text-xs text-fg-subtle md:block">Since {formatDate(f.createdAt)}</div>
                  <div className="hidden w-24 shrink-0 items-center gap-1 text-right text-xs text-fg-muted lg:flex lg:justify-end">
                    <UserCheck className="size-3.5" /> {f.studentsCount}
                  </div>
                  <span className="w-24 shrink-0 text-right text-sm font-semibold text-success-strong">{formatCurrency(f.revenueCollected, { compact: true })}</span>
                  <ChevronRight className="size-4 shrink-0 text-fg-subtle" />
                </Link>
              ))}
            </div>
          )}
        </Card>
      </PageContainer>

      {can.createSubFranchise && (
        <CreateSubFranchiseModal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          onCreated={() => setRefreshKey((k) => k + 1)}
          mainFranchises={mainFranchises ?? []}
        />
      )}
    </>
  )
}
