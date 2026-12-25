import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Phone } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { OrgUnitFilterBar } from '@/components/domain/OrgUnitFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { formatDate } from '@/lib/utils'
import { searchCallActivity } from '@/services/admin/adminAnalyticsService'

const OUTCOME_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  interested: 'success',
  call_back: 'info',
  not_interested: 'danger',
  no_answer: 'warning',
  wrong_number: 'neutral',
  converted: 'success',
}

/** /admin/calls -- a raw, filterable call activity log (brief section 21),
 * distinct from /admin/call-analytics' aggregate summary (Phase 8). Every
 * field is exactly what call_attempts/calls actually hold -- duration/
 * status are only ever shown when the calling architecture actually
 * supplied them, never fabricated. */
export function AdminCalls() {
  const [refreshKey] = useState(0)
  const [orgAssociateIds, setOrgAssociateIds] = useState<string[] | undefined>(undefined)

  const { data, loading } = useAsync(
    () => (isSupabaseConfigured ? searchCallActivity({ pageSize: 50, associateIds: orgAssociateIds }) : Promise.resolve({ items: [], totalCount: 0 })),
    [refreshKey, orgAssociateIds],
  )

  return (
    <>
      <Header title="Calls" subtitle="Organization-wide call activity" />
      <PageContainer className="space-y-4">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Phone} title="Requires Supabase" description="Call activity needs a real backend connection." />
        ) : (
          <>
            <p className="px-1 text-sm text-fg-muted">
              {data?.totalCount ?? 0} call{(data?.totalCount ?? 0) === 1 ? '' : 's'} logged. See{' '}
              <Link to="/admin/call-analytics" className="font-medium text-primary hover:underline">
                Call Analytics
              </Link>{' '}
              for organization-wide volume and outcome distribution.
            </p>

            <OrgUnitFilterBar onAssociateIdsChange={setOrgAssociateIds} />

            <Card>
              <CardContent className="divide-y divide-border">
                {loading ? (
                  <div className="space-y-3 py-2">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <Skeleton key={i} className="h-16 w-full" />
                    ))}
                  </div>
                ) : (data?.items ?? []).length === 0 ? (
                  <EmptyState icon={Phone} title="No calls logged yet" />
                ) : (
                  data?.items.map((c) => (
                    <Link key={c.id} to={`/admin/leads/${c.leadId}`} className="flex items-center gap-3 py-3.5 first:pt-0 last:pb-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-medium text-fg">{c.leadName ?? 'Unknown lead'}</p>
                          <Badge tone={OUTCOME_TONE[c.outcome] ?? 'neutral'}>{c.outcome.replace(/_/g, ' ')}</Badge>
                          {c.followupCreated && <Badge tone="info">Follow-up created</Badge>}
                        </div>
                        <p className="truncate text-xs text-fg-muted">
                          {c.associateName ?? 'Unassigned'} · {c.leadPhone}
                          {c.notes ? ` — "${c.notes}"` : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-right text-xs text-fg-subtle">
                        <p>{formatDate(c.attemptedAt, { withTime: true })}</p>
                        <p>{c.durationSeconds ? `${Math.round(c.durationSeconds / 60)}m ${c.durationSeconds % 60}s` : 'Duration unavailable'}</p>
                      </div>
                    </Link>
                  ))
                )}
              </CardContent>
            </Card>
          </>
        )}
      </PageContainer>
    </>
  )
}
