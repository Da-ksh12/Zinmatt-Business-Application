import { useState } from 'react'
import { Phone, PhoneCall, Users } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Metric } from '@/components/ui/Metric'
import { Input } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getAdminCallAnalytics } from '@/services/calling/callingService'
import { formatDate, istToday, istDateOffset } from '@/lib/utils'

const OUTCOME_LABEL: Record<string, string> = {
  interested: 'Interested',
  call_back: 'Call Back',
  not_interested: 'Not Interested',
  no_answer: 'No Answer',
  wrong_number: 'Wrong Number',
  converted: 'Converted',
}

function todayStr() {
  return istToday()
}
function daysAgoStr(days: number) {
  return istDateOffset(-days)
}

/** Organization-wide operational reporting only (brief section 24) -- every
 * number here is a real count. Associates are listed alphabetically by call
 * volume for context, never ranked or labeled "best"/"worst". */
export function AdminCallAnalytics() {
  const [dateFrom, setDateFrom] = useState(daysAgoStr(6))
  const [dateTo, setDateTo] = useState(todayStr())

  const { data, loading } = useAsync(
    () => (isSupabaseConfigured ? getAdminCallAnalytics(dateFrom, dateTo) : Promise.resolve(null)),
    [dateFrom, dateTo],
  )

  return (
    <>
      <Header title="Call Analytics" subtitle="Organization-wide, operational only" />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={PhoneCall} title="Requires Supabase" description="Call analytics need a real backend connection." />
        ) : (
          <>
            <div className="flex flex-wrap gap-3">
              <Input type="date" label="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
              <Input type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </div>

            {loading ? (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-24 rounded-2xl" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                <Metric label="Total Calls" value={String(data?.totalCalls ?? 0)} icon={Phone} tone="primary" />
                <Metric label="Total Attempts" value={String(data?.totalAttempts ?? 0)} icon={PhoneCall} tone="info" />
                <Metric label="Associates Active" value={String(data?.byAssociate.length ?? 0)} icon={Users} tone="success" />
                <Metric label="Days" value={String(data?.byDate.length ?? 0)} icon={Phone} tone="warning" />
              </div>
            )}

            <Card>
              <CardHeader title="Outcome Distribution" />
              <CardContent className="space-y-2">
                {(data?.byOutcome ?? []).length === 0 ? (
                  <p className="py-4 text-center text-sm text-fg-muted">No call attempts in this range.</p>
                ) : (
                  data?.byOutcome.map((o) => (
                    <div key={o.outcome} className="flex items-center justify-between text-sm">
                      <span className="text-fg-muted">{OUTCOME_LABEL[o.outcome] ?? o.outcome}</span>
                      <span className="font-medium text-fg">{o.count}</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader title="By Associate" subtitle="Call volume, alphabetical -- not a performance ranking" />
              <CardContent className="divide-y divide-border">
                {(data?.byAssociate ?? []).length === 0 ? (
                  <p className="py-4 text-center text-sm text-fg-muted">No calls in this range.</p>
                ) : (
                  data?.byAssociate.map((a) => (
                    <div key={a.associateId} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 text-sm">
                      <span className="text-fg">{a.associateName}</span>
                      <span className="font-medium text-fg-muted">{a.count} calls</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader title="By Webinar" />
              <CardContent className="divide-y divide-border">
                {(data?.byWebinar ?? []).length === 0 ? (
                  <p className="py-4 text-center text-sm text-fg-muted">No webinar-linked calls in this range.</p>
                ) : (
                  data?.byWebinar.map((w) => (
                    <div key={w.webinarId} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 text-sm">
                      <span className="text-fg">{w.webinarTitle}</span>
                      <span className="font-medium text-fg-muted">{w.count} calls</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader title="By Date" />
              <CardContent className="divide-y divide-border">
                {(data?.byDate ?? []).length === 0 ? (
                  <p className="py-4 text-center text-sm text-fg-muted">No call attempts in this range.</p>
                ) : (
                  data?.byDate.map((d) => (
                    <div key={d.date} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 text-sm">
                      <span className="text-fg">{formatDate(d.date)}</span>
                      <span className="font-medium text-fg-muted">{d.count} calls</span>
                    </div>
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
