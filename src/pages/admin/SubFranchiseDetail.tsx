import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Mail, Network, Phone, UserCheck, Users, Wallet } from 'lucide-react'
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
import { OrgUnitBreadcrumb } from '@/components/domain/OrgUnitBreadcrumb'
import { useAsync } from '@/hooks/useAsync'
import { useCan } from '@/hooks/useCan'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useUiStore } from '@/store/uiStore'
import { getSubFranchiseDetail, setOrgUnitStatus } from '@/services/admin/orgUnitService'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { formatCurrency, formatDate } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

export function AdminSubFranchiseDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const can = useCan()
  const addToast = useUiStore((s) => s.addToast)
  const [tab, setTab] = useState('overview')
  const [refreshKey, setRefreshKey] = useState(0)
  const [busy, setBusy] = useState(false)

  usePaymentRealtime(() => setRefreshKey((k) => k + 1), null)

  const { data: subFranchise, loading } = useAsync(() => getSubFranchiseDetail(id), [id, refreshKey])
  const { data: roster, loading: rosterLoading } = useAsync(() => (tab === 'associates' ? getAssociateRoster(id) : Promise.resolve(null)), [id, tab, refreshKey])

  async function toggleStatus() {
    if (!subFranchise) return
    setBusy(true)
    try {
      await setOrgUnitStatus(subFranchise.orgUnitId, !subFranchise.isActive)
      addToast({ title: subFranchise.isActive ? 'Sub-Franchise deactivated' : 'Sub-Franchise activated', variant: 'success' })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not update status', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  if (loading || !subFranchise) {
    return (
      <>
        <Header title="Sub-Franchise" />
        <PageContainer className="space-y-4">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  return (
    <>
      <Header title={subFranchise.name} subtitle="Sub-Franchise" />
      <PageContainer className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <BackLink label="Back to Sub-Franchises" onClick={() => navigate('/admin/sub-franchises')} />
          <OrgUnitBreadcrumb
            steps={[
              { label: 'Main Franchises', to: '/admin/main-franchises' },
              { label: subFranchise.mainFranchiseName, to: `/admin/main-franchises/${subFranchise.mainFranchiseOrgUnitId}` },
              { label: subFranchise.name },
            ]}
            className="hidden sm:flex"
          />
        </div>

        <Card>
          <CardContent className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
                <Network className="size-6" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-fg">{subFranchise.name}</h2>
                  <Badge tone={subFranchise.isActive ? 'success' : 'neutral'}>{subFranchise.isActive ? 'Active' : 'Inactive'}</Badge>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-fg-muted">
                  {subFranchise.contactPhone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="size-3.5" /> {subFranchise.contactPhone}
                    </span>
                  )}
                  {subFranchise.contactEmail && (
                    <span className="inline-flex min-w-0 items-center gap-1 break-all">
                      <Mail className="size-3.5 shrink-0" /> {subFranchise.contactEmail}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-fg-subtle">Since {formatDate(subFranchise.createdAt)}</p>
              </div>
            </div>
            {can.manageOrgUnitStatus && (
              <Button variant={subFranchise.isActive ? 'danger' : 'secondary'} onClick={toggleStatus} loading={busy}>
                {subFranchise.isActive ? 'Deactivate' : 'Activate'}
              </Button>
            )}
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Metric label="Associates" value={String(subFranchise.associateCount)} icon={Users} tone="primary" />
          <Metric label="Leads" value={String(subFranchise.leadsCount)} icon={Users} tone="info" />
          <Metric label="Students" value={String(subFranchise.studentsCount)} icon={UserCheck} tone="success" />
          <Metric label="Revenue Collected" value={formatCurrency(subFranchise.revenueCollected, { compact: true })} icon={Wallet} tone="warning" />
        </div>

        <Tabs value={tab} onChange={setTab} options={[{ value: 'overview', label: 'Overview' }, { value: 'associates', label: 'Associates' }]} />

        {tab === 'overview' && (
          <>
            <Card>
              <CardHeader title="Summary" />
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SummaryRow label="Leads" value={String(subFranchise.leadsCount)} />
                <SummaryRow label="Students" value={String(subFranchise.studentsCount)} />
                <SummaryRow label="Revenue Collected" value={formatCurrency(subFranchise.revenueCollected)} />
                <SummaryRow label="Outstanding Collections" value={formatCurrency(subFranchise.outstandingCollections)} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader title="View this Sub-Franchise's data" subtitle="Opens already filtered to this sub-franchise -- no extra filter needed" />
              <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Button variant="secondary" onClick={() => navigate(`/admin/leads?sub=${subFranchise.orgUnitId}`)}>View Leads</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/students?sub=${subFranchise.orgUnitId}`)}>View Students</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/payments?sub=${subFranchise.orgUnitId}`)}>View Payments</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/follow-ups?sub=${subFranchise.orgUnitId}`)}>View Follow-ups</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/collections?sub=${subFranchise.orgUnitId}`)}>View Collections</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/calls?sub=${subFranchise.orgUnitId}`)}>View Calls</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/analytics?sub=${subFranchise.orgUnitId}`)}>View Analytics</Button>
                <Button variant="secondary" onClick={() => navigate(`/admin/activity?sub=${subFranchise.orgUnitId}`)}>View Activity</Button>
              </CardContent>
            </Card>
          </>
        )}

        {tab === 'associates' && (
          <Card>
            <CardHeader title="Associates" />
            <CardContent className="divide-y divide-border">
              {rosterLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : (roster ?? []).length === 0 ? (
                <EmptyState icon={Users} title="No associates yet" description="Associates placed under this sub-franchise will show here." />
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
