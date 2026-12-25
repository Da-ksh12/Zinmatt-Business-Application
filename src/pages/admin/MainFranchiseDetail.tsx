import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Building2, Mail, Network, Phone, UserCheck, Users, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Metric } from '@/components/ui/Metric'
import { Avatar } from '@/components/ui/Avatar'
import { Tabs } from '@/components/ui/Tabs'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { BackLink } from '@/components/ui/BackLink'
import { CreateSubFranchiseModal } from '@/components/domain/CreateSubFranchiseModal'
import { OrgUnitBreadcrumb } from '@/components/domain/OrgUnitBreadcrumb'
import { useAsync } from '@/hooks/useAsync'
import { useCan } from '@/hooks/useCan'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useUiStore } from '@/store/uiStore'
import { getMainFranchiseDetail, listSubFranchises, setOrgUnitStatus } from '@/services/admin/orgUnitService'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { formatCurrency, formatDate } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

export function AdminMainFranchiseDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const can = useCan()
  const addToast = useUiStore((s) => s.addToast)
  const [tab, setTab] = useState('overview')
  const [refreshKey, setRefreshKey] = useState(0)
  const [createSubOpen, setCreateSubOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  usePaymentRealtime(() => setRefreshKey((k) => k + 1), null)

  const { data: franchise, loading } = useAsync(() => getMainFranchiseDetail(id), [id, refreshKey])
  const { data: subFranchises, loading: subsLoading } = useAsync(() => (tab === 'sub-franchises' ? listSubFranchises(id) : Promise.resolve(null)), [id, tab, refreshKey])
  const { data: roster, loading: rosterLoading } = useAsync(() => (tab === 'associates' ? getAssociateRoster(id) : Promise.resolve(null)), [id, tab, refreshKey])

  async function toggleStatus() {
    if (!franchise) return
    setBusy(true)
    try {
      await setOrgUnitStatus(franchise.orgUnitId, !franchise.isActive)
      addToast({ title: franchise.isActive ? 'Main Franchise deactivated' : 'Main Franchise activated', variant: 'success' })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not update status', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  if (loading || !franchise) {
    return (
      <>
        <Header title="Main Franchise" />
        <PageContainer className="space-y-4">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  // Every "View X" link below carries this franchise's scope in the URL --
  // the destination page reads it (OrgUnitFilterBar) and arrives already
  // filtered. No manual re-selection needed.
  const scopedQuery = `?main=${franchise.orgUnitId}`

  return (
    <>
      <Header title={franchise.name} subtitle="Main Franchise" />
      <PageContainer className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <BackLink label="Back to Main Franchises" onClick={() => navigate('/admin/main-franchises')} />
          <OrgUnitBreadcrumb steps={[{ label: 'Main Franchises', to: '/admin/main-franchises' }, { label: franchise.name }]} className="hidden sm:flex" />
        </div>

        <Card>
          <CardContent className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
                <Building2 className="size-6" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-fg">{franchise.name}</h2>
                  <Badge tone={franchise.isActive ? 'success' : 'neutral'}>{franchise.isActive ? 'Active' : 'Inactive'}</Badge>
                  {franchise.code && <span className="text-xs text-fg-subtle">{franchise.code}</span>}
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-fg-muted">
                  {franchise.contactPhone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="size-3.5" /> {franchise.contactPhone}
                    </span>
                  )}
                  {franchise.contactEmail && (
                    <span className="inline-flex min-w-0 items-center gap-1 break-all">
                      <Mail className="size-3.5 shrink-0" /> {franchise.contactEmail}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-fg-subtle">Since {formatDate(franchise.createdAt)}</p>
              </div>
            </div>
            {can.manageOrgUnitStatus && (
              <Button variant={franchise.isActive ? 'danger' : 'secondary'} onClick={toggleStatus} loading={busy}>
                {franchise.isActive ? 'Deactivate' : 'Activate'}
              </Button>
            )}
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Metric label="Sub-Franchises" value={String(franchise.subFranchiseCount)} icon={Network} tone="primary" />
          <Metric label="Associates" value={String(franchise.associateCount)} icon={Users} tone="info" />
          <Metric label="Students" value={String(franchise.studentsCount)} icon={UserCheck} tone="success" />
          <Metric label="Revenue Collected" value={formatCurrency(franchise.revenueCollected, { compact: true })} icon={Wallet} tone="warning" />
        </div>

        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'sub-franchises', label: 'Sub-Franchises' },
            { value: 'associates', label: 'Associates' },
          ]}
        />

        {tab === 'overview' && (
          <>
            <Card>
              <CardHeader title="Summary" />
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SummaryRow label="Leads" value={String(franchise.leadsCount)} />
                <SummaryRow label="Students" value={String(franchise.studentsCount)} />
                <SummaryRow label="Revenue Collected" value={formatCurrency(franchise.revenueCollected)} />
                <SummaryRow label="Outstanding Collections" value={formatCurrency(franchise.outstandingCollections)} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader title="View this Main Franchise's data" subtitle="Opens already filtered to this franchise -- no extra filter needed" />
              <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Button variant="secondary" onClick={() => navigate(`/admin/leads${scopedQuery}`)}>View Leads</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/students${scopedQuery}`)}>View Students</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/payments${scopedQuery}`)}>View Payments</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/follow-ups${scopedQuery}`)}>View Follow-ups</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/collections${scopedQuery}`)}>View Collections</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/calls${scopedQuery}`)}>View Calls</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/analytics${scopedQuery}`)}>View Analytics</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/activity${scopedQuery}`)}>View Activity</Button>
              </CardContent>
            </Card>
          </>
        )}

        {tab === 'sub-franchises' && (
          <Card>
            <CardHeader
              title="Sub-Franchises"
              action={can.createSubFranchise ? <Button size="sm" onClick={() => setCreateSubOpen(true)}>+ Create Sub-Franchise</Button> : undefined}
            />
            <CardContent className="divide-y divide-border">
              {subsLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : (subFranchises ?? []).length === 0 ? (
                <EmptyState icon={Network} title="No sub-franchises yet" description="Create one under this Main Franchise." />
              ) : (
                (subFranchises ?? []).map((s) => (
                  <Link key={s.orgUnitId} to={`/admin/sub-franchises/${s.orgUnitId}`} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-fg">{s.name}</p>
                      <p className="text-xs text-fg-muted">{s.associateCount} associate{s.associateCount === 1 ? '' : 's'}</p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-success-strong">{formatCurrency(s.revenueCollected, { compact: true })}</span>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        )}

        {tab === 'associates' && (
          <Card>
            <CardHeader title="Associates" />
            <CardContent className="divide-y divide-border">
              {rosterLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : (roster ?? []).length === 0 ? (
                <EmptyState icon={Users} title="No associates yet" description="Associates placed under this franchise or its sub-franchises will show here." />
              ) : (
                (roster ?? []).map((a) => (
                  <Link key={a.associateId} to={`/admin/associates/${a.associateId}`} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <Avatar name={a.name} src={a.avatarUrl} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-fg">{a.name}</p>
                      <p className="truncate text-xs text-fg-muted">{a.phone}</p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-success-strong">{formatCurrency(a.revenueCollected, { compact: true })}</span>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        )}
      </PageContainer>

      {can.createSubFranchise && (
        <CreateSubFranchiseModal open={createSubOpen} onClose={() => setCreateSubOpen(false)} onCreated={() => setRefreshKey((k) => k + 1)} mainFranchiseOrgUnitId={franchise.orgUnitId} />
      )}
    </>
  )
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded-xl bg-surface-muted px-3.5 py-2.5">
      <span className="text-sm text-fg-muted">{label}</span>
      <span className="text-sm font-semibold text-fg">{value}</span>
    </div>
  )
}
