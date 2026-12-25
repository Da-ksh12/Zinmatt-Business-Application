import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { formatCurrency, formatDate, formatTime12h } from '@/lib/utils'
import type { EmiInstallment, FollowUp, Webinar } from '@/data/types'

interface UpcomingWorkProps {
  followUps: FollowUp[]
  webinars: Webinar[]
  emi: { student: string; studentId: string; installment: EmiInstallment }[]
}

export function UpcomingWork({ followUps, webinars, emi }: UpcomingWorkProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <UpcomingColumn title="Follow-ups" viewAllTo="/app/follow-ups" empty="Nothing upcoming">
        {followUps.map((f) => (
          <UpcomingRow key={f.id} primary={f.personName} secondary={f.reason} meta={formatDate(f.date)} />
        ))}
      </UpcomingColumn>

      <UpcomingColumn title="Webinars" viewAllTo="/app/webinars" empty="None scheduled">
        {webinars.map((w) => (
          <UpcomingRow key={w.id} to={`/app/webinars/${w.id}`} primary={w.title} secondary={w.batch} meta={`${formatDate(w.date)} · ${formatTime12h(w.time)}`} />
        ))}
      </UpcomingColumn>

      <UpcomingColumn title="EMI" viewAllTo="/app/payments" empty="Nothing upcoming">
        {emi.map(({ student, studentId, installment }) => (
          <UpcomingRow
            key={`${studentId}-${installment.id}`}
            to={`/app/students/${studentId}`}
            primary={student}
            secondary={formatCurrency(installment.amount)}
            meta={formatDate(installment.dueDate)}
          />
        ))}
      </UpcomingColumn>
    </div>
  )
}

function UpcomingColumn({
  title,
  viewAllTo,
  empty,
  children,
}: {
  title: string
  viewAllTo: string
  empty: string
  children: ReactNode[]
}) {
  const hasContent = children.length > 0
  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold text-fg">{title}</p>
        <Link to={viewAllTo} className="text-xs font-medium text-primary hover:underline">
          View all
        </Link>
      </div>
      {hasContent ? <div className="space-y-3">{children}</div> : <p className="py-4 text-center text-xs text-fg-subtle">{empty}</p>}
    </div>
  )
}

function UpcomingRow({ primary, secondary, meta, to }: { primary: string; secondary: string; meta: string; to?: string }) {
  const content = (
    <div className="min-w-0">
      <p className="truncate text-sm font-medium text-fg">{primary}</p>
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-xs text-fg-muted">{secondary}</p>
        <p className="shrink-0 text-[11px] text-fg-subtle">{meta}</p>
      </div>
    </div>
  )
  return to ? (
    <Link to={to} className="block hover:opacity-70">
      {content}
    </Link>
  ) : (
    content
  )
}
