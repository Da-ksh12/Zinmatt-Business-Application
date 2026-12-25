import { Link } from 'react-router-dom'
import { Calendar, Clock, Users, Video } from 'lucide-react'
import type { Webinar } from '@/data/types'
import { Badge } from '@/components/ui/Badge'
import { webinarStatusMeta } from '@/lib/status'
import { formatCurrency, formatDate, formatTime12h } from '@/lib/utils'
import { useBasePath } from '@/hooks/useBasePath'

export function WebinarCard({ webinar }: { webinar: Webinar }) {
  const status = webinarStatusMeta[webinar.status]
  const basePath = useBasePath()

  return (
    <Link
      to={`${basePath}/webinars/${webinar.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm transition-shadow hover:shadow-md"
    >
      <div className="relative flex h-20 items-center justify-center bg-primary-tint">
        <Video className="size-7 text-primary/70" strokeWidth={1.5} />
        <span className="absolute bottom-2 left-3 text-[11px] font-medium text-primary">{webinar.platform}</span>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-fg">{webinar.title}</h3>
            <Badge tone={status.tone} className="shrink-0">
              {status.label}
            </Badge>
          </div>
          <p className="mt-0.5 line-clamp-1 text-sm text-fg-muted">{webinar.topic}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-fg-subtle">
          <span className="inline-flex items-center gap-1">
            <Calendar className="size-3.5" /> {formatDate(webinar.date)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5" /> {formatTime12h(webinar.time)}
          </span>
          <span>{webinar.platform}</span>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface-muted p-2.5 text-center">
          <Stat label="Registered" value={webinar.registered} />
          <Stat label="Interested" value={webinar.interested} />
          <Stat label="Converted" value={webinar.converted} />
        </div>

        <div className="flex items-center justify-between text-sm">
          <span className="inline-flex items-center gap-1 font-semibold text-success-strong">
            {webinar.revenue > 0 ? formatCurrency(webinar.revenue, { compact: true }) : '—'}
          </span>
          <span className="inline-flex items-center gap-1 text-fg-muted">
            <Users className="size-3.5" /> {webinar.batch}
          </span>
        </div>
      </div>
    </Link>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="text-sm font-semibold text-fg">{value}</p>
      <p className="text-[10px] text-fg-subtle">{label}</p>
    </div>
  )
}
