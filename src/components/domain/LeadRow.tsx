import { type MouseEvent, type ReactNode, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Calendar, MessageCircle, MoreHorizontal, Phone, PhoneCall, UserPlus2 } from 'lucide-react'
import type { Lead } from '@/data/types'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { ActionSheet } from '@/components/ui/ActionSheet'
import { TemperatureIcon } from '@/components/ui/TemperatureIcon'
import { ScheduleFollowUpModal } from '@/components/domain/ScheduleFollowUpModal'
import { leadStatusMeta } from '@/lib/status'
import { cn, formatRelativeTime } from '@/lib/utils'
import { associateById } from '@/data/mock/associates'
import { useBasePath } from '@/hooks/useBasePath'
import { useDialerStore } from '@/store/dialerStore'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { bulkAddToCallQueue } from '@/services/calling/callingService'

export function LeadRow({
  lead,
  checked,
  onCheck,
  showAssociate,
}: {
  lead: Lead
  checked?: boolean
  onCheck?: (id: string, checked: boolean) => void
  showAssociate?: boolean
}) {
  const status = leadStatusMeta[lead.status]
  const basePath = useBasePath()
  const navigate = useNavigate()
  const associate = showAssociate ? (lead.associateName ? { name: lead.associateName } : associateById(lead.associateId)) : undefined
  const addToQueue = useDialerStore((s) => s.addToQueue)
  const addToast = useUiStore((s) => s.addToast)

  const [sheetOpen, setSheetOpen] = useState(false)
  const [followUpOpen, setFollowUpOpen] = useState(false)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressClick = useRef(false)

  function handleTouchStart() {
    longPressTimer.current = setTimeout(() => {
      suppressClick.current = true
      if (navigator.vibrate) navigator.vibrate(8)
      setSheetOpen(true)
    }, 450)
  }
  function clearLongPress() {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }
  function handleNavClick(e: MouseEvent) {
    if (suppressClick.current) {
      e.preventDefault()
      suppressClick.current = false
    }
  }

  async function handleAddToDialer() {
    if (isSupabaseConfigured) {
      const result = await bulkAddToCallQueue([lead.id])
      addToast({
        title: result.successCount > 0 ? 'Added to today’s calling queue' : 'Already in queue',
        description: result.successCount > 0 ? lead.name : undefined,
        variant: result.successCount > 0 ? 'success' : 'default',
      })
      return
    }
    const added = addToQueue(lead.id)
    addToast({
      title: added ? 'Added to today’s calling queue' : 'Already in queue',
      description: added ? lead.name : undefined,
      variant: added ? 'success' : 'default',
    })
  }

  return (
    <div className="group/row flex items-center gap-3 border-b border-border px-1 py-3.5 last:border-0 sm:gap-4">
      {onCheck && (
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onCheck(lead.id, e.target.checked)}
          className="size-4 shrink-0 rounded border-border-strong accent-primary"
        />
      )}
      <Avatar name={lead.name} size="sm" className="shrink-0" />

      <Link
        to={`${basePath}/leads/${lead.id}`}
        className="min-w-0 flex-1"
        onClick={handleNavClick}
        onTouchStart={handleTouchStart}
        onTouchEnd={clearLongPress}
        onTouchMove={clearLongPress}
      >
        <p className="truncate text-sm font-medium text-fg">{lead.name}</p>
        <p className="truncate text-xs text-fg-muted">
          {lead.phone} · {lead.source}
        </p>
      </Link>

      {associate && (
        <div className="hidden w-28 shrink-0 lg:block">
          <p className="truncate text-xs text-fg-muted">{associate.name}</p>
        </div>
      )}

      <div className="hidden w-32 shrink-0 md:block">
        <p className="truncate text-xs text-fg-muted">{lead.webinarId ? lead.batch : '—'}</p>
      </div>

      <TemperatureIcon value={lead.temperature} />

      <Badge tone={status.tone} className="shrink-0 max-sm:hidden">
        {status.label}
      </Badge>

      <span className="hidden w-24 shrink-0 text-right text-xs text-fg-subtle xl:block">
        {lead.lastContact ? formatRelativeTime(lead.lastContact) : 'Never'}
      </span>

      {/* Desktop: quiet by default, actions reveal on row hover */}
      <div className="hidden shrink-0 items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 lg:flex">
        <RowIconButton href={`tel:${lead.phone.replace(/\s+/g, '')}`} label="Call">
          <Phone className="size-[15px]" />
        </RowIconButton>
        <RowIconButton href={`https://wa.me/${lead.phone.replace(/\D/g, '')}`} label="WhatsApp" external>
          <MessageCircle className="size-[15px]" />
        </RowIconButton>
        <RowIconButton onClick={handleAddToDialer} label="Add to dialer">
          <PhoneCall className="size-[15px]" />
        </RowIconButton>
        <RowIconButton onClick={() => setSheetOpen(true)} label="More">
          <MoreHorizontal className="size-[15px]" />
        </RowIconButton>
      </div>

      {/* Compact always-visible affordance for non-hover contexts (touch, keyboard) */}
      <button
        onClick={() => setSheetOpen(true)}
        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-fg-subtle transition-colors hover:bg-surface-muted hover:text-fg lg:hidden"
      >
        <MoreHorizontal className="size-[18px]" />
      </button>

      <ActionSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={lead.name}
        subtitle={lead.phone}
        headerLeft={<Avatar name={lead.name} size="sm" />}
        items={[
          { icon: Phone, label: 'Call', onClick: () => window.open(`tel:${lead.phone.replace(/\s+/g, '')}`) },
          { icon: MessageCircle, label: 'WhatsApp', onClick: () => window.open(`https://wa.me/${lead.phone.replace(/\D/g, '')}`, '_blank') },
          { icon: PhoneCall, label: 'Add to Dialer', onClick: handleAddToDialer },
          { icon: Calendar, label: 'Schedule Follow-up', onClick: () => setFollowUpOpen(true) },
          { icon: UserPlus2, label: 'View Profile', onClick: () => navigate(`${basePath}/leads/${lead.id}`) },
        ]}
      />

      <ScheduleFollowUpModal
        open={followUpOpen}
        onClose={() => setFollowUpOpen(false)}
        onScheduled={() => addToast({ title: 'Follow-up scheduled', description: lead.name, variant: 'success' })}
        prefill={{ personName: lead.name, phone: lead.phone, leadId: lead.id, reason: `Follow-up with ${lead.name}` }}
      />
    </div>
  )
}

function RowIconButton({
  children,
  label,
  onClick,
  href,
  external,
}: {
  children: ReactNode
  label: string
  onClick?: () => void
  href?: string
  external?: boolean
}) {
  const cls = cn(
    'flex size-7 items-center justify-center rounded-lg text-fg-muted transition-all hover:scale-105 hover:bg-surface-muted hover:text-fg',
  )
  if (href) {
    return (
      <a href={href} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined} className={cls} title={label} onClick={(e) => e.stopPropagation()}>
        {children}
      </a>
    )
  }
  return (
    <button onClick={onClick} className={cls} title={label}>
      {children}
    </button>
  )
}
