import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Megaphone, Trophy } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Progress } from '@/components/ui/Progress'
import { Skeleton } from '@/components/ui/Skeleton'
import { cn, formatCurrency } from '@/lib/utils'
import type { AssociateHome, HomeBanner, LeaderboardRow } from '@/services/home/homeService'

// ---------------------------------------------------------------------------
// Small clickable pills next to the greeting
// ---------------------------------------------------------------------------

export interface WorkPill {
  label: string
  count: number
  to: string
  tone?: 'default' | 'attention'
}

export function WorkPills({ pills }: { pills: WorkPill[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {pills.map((p) => (
        <Link
          key={p.label}
          to={p.to}
          className={cn(
            'inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[13px] font-medium transition-colors',
            p.tone === 'attention'
              ? 'border-primary/40 bg-primary-tint text-primary-700 hover:border-primary'
              : 'border-border bg-surface text-fg hover:border-border-strong hover:bg-surface-muted',
          )}
        >
          {p.label}
          <span
            className={cn(
              'flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none',
              p.count > 0 ? 'bg-primary text-fg-on-primary' : 'bg-surface-muted text-fg-muted',
            )}
          >
            {p.count}
          </span>
        </Link>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Slim promo banner (the text and the button come from Admin → Settings)
// ---------------------------------------------------------------------------

export function PromoBannerStrip({ banner }: { banner: HomeBanner | null | undefined }) {
  if (!banner || !banner.active || !banner.title.trim()) return null
  const url = banner.buttonUrl.trim()
  const label = banner.buttonLabel.trim()
  const internal = url.startsWith('/')
  const button = !url || !label ? null : internal ? (
    <Link
      to={url}
      className="inline-flex h-8 shrink-0 items-center justify-center rounded-[10px] bg-white px-3.5 text-[13px] font-semibold text-primary-700 shadow-sm transition-transform active:scale-[0.97]"
    >
      {label}
    </Link>
  ) : (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-8 shrink-0 items-center justify-center rounded-[10px] bg-white px-3.5 text-[13px] font-semibold text-primary-700 shadow-sm transition-transform active:scale-[0.97]"
    >
      {label}
    </a>
  )
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-primary px-4 py-2.5 text-fg-on-primary shadow-sm">
      <Megaphone className="size-4 shrink-0" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-[13px] font-semibold leading-snug sm:text-sm">{banner.title}</p>
        {banner.text.trim() && <p className="text-xs leading-snug opacity-90">{banner.text}</p>}
      </div>
      {button}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Earnings overview: Lifetime, Monthly, Today's
// ---------------------------------------------------------------------------

function EarningCard({ label, value, note, highlight }: { label: string; value: string; note: ReactNode; highlight?: boolean }) {
  return (
    <div
      className={cn(
        'min-w-0 rounded-2xl border p-3 shadow-sm sm:p-4',
        highlight ? 'border-primary/30 bg-primary-tint' : 'border-border bg-surface',
      )}
    >
      <p className={cn('text-[11px] font-semibold uppercase tracking-wide sm:text-xs', highlight ? 'text-primary-700' : 'text-fg-muted')}>{label}</p>
      <p className="mt-1 break-words text-base font-semibold leading-tight tracking-tight text-fg sm:text-2xl">{value}</p>
      <p className={cn('mt-1 text-[11px] leading-snug sm:text-xs', highlight ? 'text-primary-700' : 'text-fg-muted')}>{note}</p>
    </div>
  )
}

export function EarningsOverview({ home, loading }: { home: AssociateHome | null; loading: boolean }) {
  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 px-1">
        <p className="text-[15px] font-semibold text-fg">Earnings Overview</p>
        <p className="text-xs text-fg-subtle">Commission earned, before TDS</p>
      </div>
      {loading || !home ? (
        <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 min-[380px]:grid-cols-3 sm:gap-4">
          <EarningCard
            label="Lifetime"
            value={formatCurrency(home.lifetime)}
            note={home.month > 0 ? `+${formatCurrency(home.month)} this month` : 'Nothing earned yet this month'}
          />
          <EarningCard
            label="This month"
            value={formatCurrency(home.month)}
            note={
              home.targets.monthlyCommissionTarget
                ? `Target: ${formatCurrency(home.targets.monthlyCommissionTarget)}`
                : `${home.monthEnrollments} enrollment${home.monthEnrollments === 1 ? '' : 's'} this month`
            }
          />
          <EarningCard
            highlight
            label="Today"
            value={formatCurrency(home.today)}
            note={`${home.todayEnrollments} enrollment${home.todayEnrollments === 1 ? '' : 's'} today`}
          />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Leaderboard (Top 5) and My Ranking
// ---------------------------------------------------------------------------

const MEDAL = [
  'bg-amber-400 text-amber-950',
  'bg-slate-300 text-slate-800',
  'bg-orange-300 text-orange-950',
]

export function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold',
        rank >= 1 && rank <= 3 ? MEDAL[rank - 1] : 'bg-surface-muted text-fg-muted',
      )}
    >
      {rank}
    </span>
  )
}

export function LeaderboardRowView({ row }: { row: LeaderboardRow }) {
  return (
    <div className={cn('flex items-center gap-3 py-3', row.isMe && 'rounded-xl bg-primary-tint px-3')}>
      <RankBadge rank={row.rank} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg">
          {row.name}
          {row.isMe && <span className="ml-1.5 rounded-full bg-primary px-1.5 py-0.5 align-middle text-[10px] font-semibold text-fg-on-primary">You</span>}
        </p>
        <p className="text-xs text-fg-muted">
          {row.enrollments} Enrollment{row.enrollments === 1 ? '' : 's'}
        </p>
      </div>
      <p className="shrink-0 text-sm font-semibold text-fg">{formatCurrency(row.earned)}</p>
    </div>
  )
}

export function LeaderboardCard({ home, loading }: { home: AssociateHome | null; loading: boolean }) {
  return (
    <Card className="min-w-0">
      <CardHeader title="Leaderboard" subtitle="Top 5 performing associates this month" />
      <CardContent className="pt-2">
        {loading || !home ? (
          <Skeleton className="h-56 w-full" />
        ) : home.leaderboard.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <Trophy className="size-7 text-fg-subtle" />
            <p className="text-sm font-medium text-fg">No commission yet this month</p>
            <p className="max-w-xs text-xs text-fg-muted">The Top 5 appears here as soon as enrollments start earning commission.</p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {home.leaderboard.map((row) => (
              <LeaderboardRowView key={row.userId} row={row} />
            ))}
          </div>
        )}
        <div className="mt-2 border-t border-border pt-3">
          <Link to="/app/leaderboard" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
            View All Leaderboard <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}

export function MyRankingCard({
  home,
  loading,
  callsToday,
  followUpsToday,
}: {
  home: AssociateHome | null
  loading: boolean
  callsToday: number
  followUpsToday: number
}) {
  const target = home?.targets.dailyCallTarget
  return (
    <Card className="min-w-0">
      <CardHeader title="My Ranking" subtitle="This month" />
      <CardContent className="space-y-4 pt-3">
        {loading || !home ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <>
            {home.myRank === null ? (
              <div>
                <p className="text-2xl font-semibold text-fg">Not ranked yet</p>
                <p className="mt-1 text-sm text-fg-muted">Earn your first commission this month to enter the ranking of {home.totalAssociates} associates.</p>
              </div>
            ) : (
              <div>
                <p className="flex items-baseline gap-2">
                  <span className="text-4xl font-semibold tracking-tight text-fg">#{home.myRank}</span>
                  <span className="text-sm text-fg-muted">out of {home.totalAssociates} associates</span>
                </p>
                <p className="mt-2 text-xs text-fg-muted">Your earnings</p>
                <p className="text-lg font-semibold text-fg">{formatCurrency(home.month)}</p>
              </div>
            )}

            <div className="space-y-1.5">
              {home.milestone.targetRank === null ? (
                <p className="text-sm font-medium text-success-strong">You are #1 this month. Keep it up!</p>
              ) : home.milestone.away ? (
                <p className="text-sm font-medium text-primary-700">
                  {formatCurrency(home.milestone.away)} away from {home.milestone.targetRank === 1 ? '#1' : `Top ${home.milestone.targetRank}`}!
                </p>
              ) : (
                <p className="text-sm font-medium text-primary-700">Keep earning to move up the ranking.</p>
              )}
              <Progress value={Math.round(home.milestone.progress * 100)} />
            </div>

            <Link
              to="/app/leaderboard"
              className="inline-flex h-10 w-full items-center justify-center rounded-[10px] border border-border bg-surface-muted px-4 text-sm font-medium text-fg transition-colors hover:border-border-strong hover:bg-surface-hover"
            >
              View My Full Ranking & Metrics
            </Link>

            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-fg-muted">
              <span>
                Today&apos;s Calls: <span className="font-semibold text-fg">{target ? `${callsToday}/${target}` : callsToday}</span>
              </span>
              <span>
                Follow-ups: <span className="font-semibold text-fg">{followUpsToday}</span>
              </span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
