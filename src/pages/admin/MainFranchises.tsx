import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, ChevronRight, Network, UserCheck, Users, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card } from '@/components/ui/Card'
import { Metric } from '@/components/ui/Metric'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { SearchInput } from '@/components/ui/SearchInput'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { CreateMainFranchiseModal } from '@/components/domain/CreateMainFranchiseModal'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useCan } from '@/hooks/useCan'
import { listMainFranchises } from '@/services/admin/orgUnitService'
import { formatCurrency, formatDate } from '@/lib/utils'

/** Admin-only directory of every Main Franchise -- the top level of the
 * Admin -> Main Franchise -> Sub Franchise -> Associate hierarchy. */
export function AdminMainFranchises() {
  const can = useCan()
  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  usePaymentRealtime(() => setRefreshKey((k) => k + 1), null)

  const { data: franchises, loading } = useAsync(() => listMainFranchises(), [refreshKey])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (franchises ?? []).filter((f) => !q || f.name.toLowerCase().includes(q) || (f.code ?? '').toLowerCase().includes(q))
  }, [franchises, search])

  const totals = useMemo(() => {
    const all = franchises ?? []
    return {
      count: all.length,
      active: all.filter((f) => f.isActive).length,
      subFranchises: all.reduce((s, f) => s + f.subFranchiseCount, 0),
      associates: all.reduce((s, f) => s + f.associateCount, 0),
      revenue: all.reduce((s, f) => s + f.revenueCollected, 0),
    }
  }, [franchises])

  return (
    <>
      <Header
        title="Main Franchises"
        subtitle="Every franchise partner and its own hierarchy"
        actions={
          can.createMainFranchise ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Building2 className="size-4" /> Create Main Franchise
            </Button>
          ) : undefined
        }
      />
      <PageContainer className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          <Metric label="Main Franchises" value={String(totals.count)} icon={Building2} tone="primary" />
          <Metric label="Active" value={String(totals.active)} icon={UserCheck} tone="success" />
          <Metric label="Sub-Franchises" value={String(totals.subFranchises)} icon={Network} tone="info" />
          <Metric label="Associates (all)" value={String(totals.associates)} icon={Users} tone="info" />
          <Metric label="Revenue Collected" value={formatCurrency(totals.revenue, { compact: true })} icon={Wallet} tone="success" />
        </div>

        <SearchInput value={search} onChange={setSearch} placeholder="Search Main Franchises…" />

        <Card className="p-4">
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState icon={Building2} title="No Main Franchises yet" description="Create the first one to start onboarding franchise partners." />
          ) : (
            <div>
              {filtered.map((f) => (
                <Link
                  key={f.orgUnitId}
                  to={`/admin/main-franchises/${f.orgUnitId}`}
                  className="flex items-center gap-3 border-b border-border px-1 py-3.5 last:border-0 sm:gap-4"
                >
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
                    <Building2 className="size-[18px]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium text-fg">{f.name}</p>
                      {!f.isActive && <Badge tone="neutral">Inactive</Badge>}
                    </div>
                    <p className="truncate text-xs text-fg-muted">
                      {f.subFranchiseCount} sub-franchise{f.subFranchiseCount === 1 ? '' : 's'} · {f.associateCount} associate{f.associateCount === 1 ? '' : 's'}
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

      <CreateMainFranchiseModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => setRefreshKey((k) => k + 1)} />
    </>
  )
}
