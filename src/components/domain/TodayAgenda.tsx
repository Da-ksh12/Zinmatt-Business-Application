import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowRight, Sparkles } from 'lucide-react'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { cn, formatTime12h } from '@/lib/utils'

export interface AgendaEntry {
  id: string
  time?: string
  title: string
  badgeLabel: string
  badgeTone: BadgeTone
  detail?: string
  actionLabel: string
  to?: string
  href?: string
}

export function TodayAgenda({ entries }: { entries: AgendaEntry[] }) {
  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border-strong px-6 py-10 text-center">
        <Sparkles className="size-6 text-fg-subtle" />
        <p className="text-sm font-medium text-fg">Nothing scheduled for today</p>
        <p className="text-xs text-fg-muted">Enjoy the clear runway — check Follow-ups to plan ahead.</p>
      </div>
    )
  }

  return (
    <div className="divide-y divide-border">
      {entries.map((entry, i) => (
        <motion.div
          key={entry.id}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.04, duration: 0.3 }}
          className="flex items-center gap-4 py-3.5 first:pt-0 last:pb-0"
        >
          <div className="w-16 shrink-0 text-xs font-medium text-fg-subtle">{entry.time ? formatTime12h(entry.time) : 'Anytime'}</div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-semibold text-fg">{entry.title}</p>
              <Badge tone={entry.badgeTone}>{entry.badgeLabel}</Badge>
            </div>
            {entry.detail && <p className="mt-0.5 truncate text-sm text-fg-muted">"{entry.detail}"</p>}
          </div>
          {entry.to ? (
            <Link
              to={entry.to}
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-tint px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary hover:text-fg-on-primary',
              )}
            >
              {entry.actionLabel} <ArrowRight className="size-3" />
            </Link>
          ) : (
            <a
              href={entry.href}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-tint px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary hover:text-fg-on-primary"
            >
              {entry.actionLabel} <ArrowRight className="size-3" />
            </a>
          )}
        </motion.div>
      ))}
    </div>
  )
}
