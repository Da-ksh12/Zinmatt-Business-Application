import { Link } from 'react-router-dom'
import type { Associate } from '@/data/types'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { formatCurrency, formatDate } from '@/lib/utils'

const statusTone = { active: 'success', inactive: 'neutral', warned: 'warning' } as const

export function AssociateRow({ associate }: { associate: Associate }) {
  return (
    <Link to={`/admin/associates/${associate.id}`} className="flex items-center gap-3 border-b border-border px-1 py-3.5 last:border-0 sm:gap-4">
      <Avatar name={associate.name} color={associate.avatarColor} size="sm" className="shrink-0" />

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg">{associate.name}</p>
        <p className="truncate text-xs text-fg-muted">{associate.phone}</p>
      </div>

      <div className="hidden w-24 shrink-0 text-xs text-fg-subtle md:block">Joined {formatDate(associate.joinedDate)}</div>

      <Badge tone={statusTone[associate.status]} className="shrink-0 capitalize max-sm:hidden">
        {associate.status}
      </Badge>

      <div className="hidden w-20 shrink-0 text-right text-xs text-fg-muted lg:block">{associate.stats.leads} leads</div>
      <div className="hidden w-24 shrink-0 text-right text-xs text-fg-muted lg:block">{associate.stats.conversionRate}% conv.</div>

      <span className="w-24 shrink-0 text-right text-sm font-semibold text-success-strong">
        {formatCurrency(associate.stats.revenue, { compact: true })}
      </span>
    </Link>
  )
}
