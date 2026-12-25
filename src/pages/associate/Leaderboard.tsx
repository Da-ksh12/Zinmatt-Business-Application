import { useState } from 'react'
import { Trophy } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Tabs } from '@/components/ui/Tabs'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { LeaderboardRowView } from '@/components/domain/home/HomeBlocks'
import { useAsync } from '@/hooks/useAsync'
import { formatCurrency } from '@/lib/utils'
import { getLeaderboard, type LeaderboardPeriod } from '@/services/home/homeService'

const PERIODS = [
  { value: 'month', label: 'This month' },
  { value: 'today', label: 'Today' },
  { value: 'all', label: 'All time' },
]

/** Everyone's ranking by commission earned (before TDS), and where you stand. */
export function LeaderboardPage() {
  const [period, setPeriod] = useState<LeaderboardPeriod>('month')
  const { data, loading, error } = useAsync(() => getLeaderboard(period, 50), [period])

  return (
    <>
      <Header title="Leaderboard" />
      <PageContainer className="max-w-3xl space-y-5">
        <Tabs value={period} onChange={(v) => setPeriod(v as LeaderboardPeriod)} options={PERIODS} />

        {data?.me && (
          <Card className="border-primary/30 bg-primary-tint">
            <CardContent className="grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="text-xs text-fg-muted">Your rank</p>
                <p className="text-xl font-semibold text-fg">{data.me.rank ? `#${data.me.rank}` : '—'}</p>
                <p className="text-[11px] text-fg-muted">of {data.total} associates</p>
              </div>
              <div>
                <p className="text-xs text-fg-muted">Your earnings</p>
                <p className="break-words text-xl font-semibold text-fg">{formatCurrency(data.me.earned)}</p>
              </div>
              <div>
                <p className="text-xs text-fg-muted">Enrollments</p>
                <p className="text-xl font-semibold text-fg">{data.me.enrollments}</p>
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader title="Top associates" subtitle="Commission earned, before TDS" />
          <CardContent className="divide-y divide-border pt-2">
            {loading ? (
              <Skeleton className="h-64 w-full" />
            ) : error ? (
              <p className="py-6 text-sm text-danger-strong">Could not load the leaderboard. Try again.</p>
            ) : data?.hidden ? (
              <EmptyState icon={Trophy} title="The leaderboard is switched off" description="Your admin has turned it off for now." />
            ) : (data?.rows ?? []).length === 0 ? (
              <EmptyState icon={Trophy} title="No commission in this period" description="Rankings appear as soon as enrollments earn commission." />
            ) : (
              (data?.rows ?? []).map((row) => <LeaderboardRowView key={row.userId} row={row} />)
            )}
          </CardContent>
        </Card>
      </PageContainer>
    </>
  )
}
