import { PaymentLinkCard } from '@/components/domain/PaymentLinkCard'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Users } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { BackLink } from '@/components/ui/BackLink'
import { Tabs } from '@/components/ui/Tabs'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { EnrolledStudentsList } from '@/components/domain/list/EnrolledStudentsList'
import { PaymentLedgerList } from '@/components/domain/list/PaymentLedgerList'
import { CommissionList } from '@/components/domain/list/CommissionList'
import { ProductCommission } from '@/components/domain/ProductCommission'
import { useAsync } from '@/hooks/useAsync'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

const TABS = [
  { value: 'students', label: 'Students' },
  { value: 'payments', label: 'Payments' },
  { value: 'commission', label: 'Commission' },
]

/** Finance's drill-down for one associate: Students -> Payments ->
 * Commission, each a list already scoped to this associate. Every list is
 * the same component the directory pages use, filtered by associate id. */
export function FinanceAssociateView() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [tab, setTab] = useState('students')
  const { data: roster, loading } = useAsync(() => (isSupabaseConfigured ? getAssociateRoster() : Promise.resolve([])), [])
  const associate = (roster ?? []).find((a) => a.associateId === id)

  if (loading && !associate) {
    return (
      <>
        <Header title="Associate" />
        <PageContainer className="space-y-4">
          <Skeleton className="h-32 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  if (!associate) {
    return (
      <>
        <Header title="Associate" />
        <PageContainer>
          <EmptyState icon={Users} title="Associate not found" description="They may not be in your authorized scope." />
        </PageContainer>
      </>
    )
  }

  return (
    <>
      <Header title={associate.name} subtitle="Associate · financial view" />
      <PageContainer className="space-y-5">
        <BackLink label="Back to associates" onClick={() => navigate('/finance/associates')} />

        <Card>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <Avatar name={associate.name} src={associate.avatarUrl} size="lg" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-fg">{associate.name}</h2>
                  <Badge tone={associate.status === 'active' ? 'success' : 'neutral'} className="capitalize">
                    {associate.status}
                  </Badge>
                </div>
                <p className="text-sm text-fg-muted">
                  {associate.phone || associate.email}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Tabs options={TABS} value={tab} onChange={setTab} />

        <PaymentLinkCard associateId={id} associateName={associate.name} />

        {tab === 'students' && <EnrolledStudentsList showHierarchy={false} fixedAssociateId={id} rowBasePath="/finance" compact />}
        {tab === 'payments' && <PaymentLedgerList fixed={{ associateId: id }} showHierarchy={false} rowBasePath="/finance" compact />}
        {tab === 'commission' && (
          <div className="space-y-4">
            <ProductCommission associateId={id} />
            <CommissionList fixedAssociateId={id} />
          </div>
        )}
      </PageContainer>
    </>
  )
}
