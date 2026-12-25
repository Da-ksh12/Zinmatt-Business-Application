import { CommissionPeriods } from '@/components/domain/CommissionPeriods'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Percent } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { BackLink } from '@/components/ui/BackLink'
import { EmptyState } from '@/components/ui/EmptyState'
import { CommissionList } from '@/components/domain/list/CommissionList'
import { CommissionRecords } from '@/components/domain/CommissionRecords'
import { ProductCommission } from '@/components/domain/ProductCommission'
import { useAsync } from '@/hooks/useAsync'
import { useAuthStore } from '@/store/authStore'
import { listCommissionAssociates, type CommissionAssociateRow } from '@/services/lists/commissionAssociateService'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

const STATUS_LABEL: Record<CommissionAssociateRow['commissionStatus'], string> = {
  none: 'No commission yet',
  pending: 'Pending',
  partial: 'Partly transferred',
  transferred: 'Transferred',
  recover: 'To be recovered',
}

/** Level 2 of Commission: one associate's commission, student by student.
 * Summary cards and the student list come from the same ledger as Level 1,
 * and the date range carried from Level 1 (?from=&to=) applies here too.
 * Used by Finance and Admin (with a back link to the associate list) and by an
 * associate viewing their own commission (no back link). */
export function CommissionAssociateView({ base, associateId: fixedAssociateId, showBack = true }: { base?: string; associateId?: string; showBack?: boolean }) {
  const params = useParams()
  const [query] = useSearchParams()
  const navigate = useNavigate()
  const selfId = useAuthStore((s) => s.currentAssociateId)
  const selfName = useAuthStore((s) => s.profile?.name) ?? ''
  const associateId = fixedAssociateId ?? params.associateId ?? ''
  const initialFrom = query.get('from') || undefined
  const initialTo = query.get('to') || undefined

  const { data: found, loading } = useAsync(
    () => (isSupabaseConfigured && associateId ? listCommissionAssociates({ associateId }, { limit: 1, offset: 0 }) : Promise.resolve(null)),
    [associateId],
  )
  const associate = found?.rows[0]
  const isSelf = associateId !== '' && associateId === selfId
  const name = associate?.name ?? (isSelf ? selfName : '')

  if (!loading && !associate && !isSelf) {
    return (
      <>
        <Header title="Commission" />
        <PageContainer>
          <EmptyState icon={Percent} title="Associate not found" description="They may not be in your authorized scope." />
        </PageContainer>
      </>
    )
  }

  return (
    <>
      <Header title={name || 'Commission'} subtitle="By product, by student, and what has been paid" />
      <PageContainer className="space-y-5">
        {showBack && base && <BackLink label="Back to commission" onClick={() => navigate(`${base}/commission`)} />}

        {associate && (
          <Card>
            <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <Avatar name={associate.name} size="lg" />
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-fg">{associate.name}</h2>
                  <p className="text-sm text-fg-muted">
                    {associate.employeeCode ? `ID ${associate.employeeCode}` : 'No associate ID'}
                    {associate.mainFranchiseName ? ` · ${associate.mainFranchiseName}` : ''}
                    {associate.subFranchiseName ? ` / ${associate.subFranchiseName}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
                <span>
                  {associate.studentsCount} student{associate.studentsCount === 1 ? '' : 's'} · {associate.paymentsCount} payment{associate.paymentsCount === 1 ? '' : 's'}
                </span>
                <Badge tone={associate.commissionStatus === 'transferred' ? 'success' : associate.commissionStatus === 'none' ? 'neutral' : 'warning'}>
                  {STATUS_LABEL[associate.commissionStatus]}
                </Badge>
              </div>
            </CardContent>
          </Card>
        )}

        {associateId && isSupabaseConfigured && <ProductCommission associateId={associateId} />}
        {associateId && <CommissionList fixedAssociateId={associateId} initialFrom={initialFrom} initialTo={initialTo} />}
        {associateId && isSupabaseConfigured && <CommissionPeriods associateId={associateId} />}
        {associateId && isSupabaseConfigured && <CommissionRecords associateId={associateId} />}
      </PageContainer>
    </>
  )
}
