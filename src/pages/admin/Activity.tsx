import { useState } from 'react'
import { Activity as ActivityIcon, ShieldCheck } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Tabs } from '@/components/ui/Tabs'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { ActivityItem } from '@/components/domain/ActivityItem'
import { OrgUnitFilterBar } from '@/components/domain/OrgUnitFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { mockApi } from '@/services/mockApi'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { formatDate } from '@/lib/utils'
import { listAuditLogs, listOrganizationActivity } from '@/services/admin/adminAnalyticsService'

type Tab = 'activity' | 'audit'

/** /admin/activity -- kept as two explicitly separate feeds (brief section
 * 33/34): "Activity" is the human/business-facing timeline (activity_logs,
 * visible org-wide by design since Phase 1), "Audit" is the
 * security/compliance record (audit_logs, admin-only via RLS). Never
 * merged into one list. */
export function AdminActivity() {
  const [tab, setTab] = useState<Tab>('activity')
  const [refreshKey] = useState(0)
  const [orgAssociateIds, setOrgAssociateIds] = useState<string[] | undefined>(undefined)

  const { data: mockActivity, loading: mockLoading } = useAsync(
    () => (!isSupabaseConfigured ? mockApi.listActivity(200) : Promise.resolve(null)),
    [refreshKey],
  )
  const { data: activity, loading: activityLoading } = useAsync(
    () => (isSupabaseConfigured && tab === 'activity' ? listOrganizationActivity({ pageSize: 50, associateIds: orgAssociateIds }) : Promise.resolve(null)),
    [tab, orgAssociateIds, refreshKey],
  )
  const { data: audit, loading: auditLoading } = useAsync(
    () => (isSupabaseConfigured && tab === 'audit' ? listAuditLogs({ pageSize: 50 }) : Promise.resolve(null)),
    [tab, refreshKey],
  )

  return (
    <>
      <Header title="Activity" subtitle="Business timeline and audit record" />
      <PageContainer className="space-y-5">
        {isSupabaseConfigured && (
          <Tabs
            value={tab}
            onChange={(v) => setTab(v as Tab)}
            options={[
              { value: 'activity', label: 'Activity' },
              { value: 'audit', label: 'Audit' },
            ]}
          />
        )}

        {isSupabaseConfigured && tab === 'activity' && <OrgUnitFilterBar onAssociateIdsChange={setOrgAssociateIds} />}

        <Card>
          <CardContent className="divide-y divide-border">
            {!isSupabaseConfigured ? (
              mockLoading ? (
                <div className="space-y-3 py-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="h-14 w-full" />
                  ))}
                </div>
              ) : (mockActivity ?? []).length === 0 ? (
                <EmptyState icon={ActivityIcon} title="No activity found" />
              ) : (
                (mockActivity ?? []).map((event) => <ActivityItem key={event.id} event={event} />)
              )
            ) : tab === 'activity' ? (
              activityLoading ? (
                <div className="space-y-3 py-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="h-14 w-full" />
                  ))}
                </div>
              ) : (activity?.items ?? []).length === 0 ? (
                <EmptyState icon={ActivityIcon} title="No activity yet" description="Business events will appear here as they happen." />
              ) : (
                activity!.items.map((e) => (
                  <div key={e.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-info-tint text-info-strong">
                      <ActivityIcon className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-fg">
                        <span className="font-medium">{e.actorName ?? 'System'}</span>{' '}
                        <span className="text-fg-muted">{e.action.replace(/_/g, ' ')}</span>{' '}
                        {e.entityName && <span className="font-medium">{e.entityName}</span>}
                      </p>
                      {e.detail && <p className="mt-0.5 truncate text-xs text-fg-muted">{e.detail}</p>}
                    </div>
                    <span className="shrink-0 text-xs text-fg-subtle">{formatDate(e.createdAt, { withTime: true })}</span>
                  </div>
                ))
              )
            ) : auditLoading ? (
              <div className="space-y-3 py-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            ) : (audit?.items ?? []).length === 0 ? (
              <EmptyState icon={ShieldCheck} title="No audit entries yet" description="Security and compliance actions will appear here." />
            ) : (
              audit!.items.map((e) => (
                <div key={e.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-warning-tint text-warning-strong">
                    <ShieldCheck className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-fg">
                      <span className="font-medium">{e.actorName ?? 'System'}</span>{' '}
                      <span className="text-fg-muted">{e.action.replace(/_/g, ' ').toLowerCase()}</span>{' '}
                      <span className="font-medium">{e.tableName}</span>
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-fg-subtle">{formatDate(e.createdAt, { withTime: true })}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </PageContainer>
    </>
  )
}
