import {
  CreditCard,
  FileText,
  GraduationCap,
  IndianRupee,
  Link2,
  MessageCircle,
  Phone,
  PhoneMissed,
  ShieldAlert,
  UserCheck,
  UserPlus,
  UserX,
  Video,
  CalendarClock,
  type LucideIcon,
} from 'lucide-react'
import type { ActivityEvent } from '@/data/types'
import { formatDate } from '@/lib/utils'

const actionMeta: Record<ActivityEvent['action'], { icon: LucideIcon; tone: string }> = {
  lead_created: { icon: UserPlus, tone: 'text-info bg-info-tint' },
  lead_status_changed: { icon: UserCheck, tone: 'text-warning-strong bg-warning-tint' },
  payment_recorded: { icon: CreditCard, tone: 'text-success-strong bg-success-tint' },
  student_converted: { icon: GraduationCap, tone: 'text-primary bg-primary-tint' },
  emi_updated: { icon: CreditCard, tone: 'text-info bg-info-tint' },
  associate_deactivated: { icon: UserX, tone: 'text-danger-strong bg-danger-tint' },
  associate_activated: { icon: UserCheck, tone: 'text-success-strong bg-success-tint' },
  warning_issued: { icon: ShieldAlert, tone: 'text-danger-strong bg-danger-tint' },
  webinar_created: { icon: Video, tone: 'text-info bg-info-tint' },
  follow_up_scheduled: { icon: CalendarClock, tone: 'text-warning-strong bg-warning-tint' },
  enrollment_created: { icon: GraduationCap, tone: 'text-primary bg-primary-tint' },
  payment_reconciled: { icon: CreditCard, tone: 'text-success-strong bg-success-tint' },
  receipt_generated: { icon: FileText, tone: 'text-info bg-info-tint' },
  payment_link_assigned: { icon: Link2, tone: 'text-info bg-info-tint' },
  payment_expectation_created: { icon: IndianRupee, tone: 'text-primary bg-primary-tint' },
  payment_expectation_modified: { icon: IndianRupee, tone: 'text-warning-strong bg-warning-tint' },
  whatsapp_initiated: { icon: MessageCircle, tone: 'text-success-strong bg-success-tint' },
  call_initiated: { icon: Phone, tone: 'text-info bg-info-tint' },
  call_completed: { icon: Phone, tone: 'text-success-strong bg-success-tint' },
  call_skipped: { icon: PhoneMissed, tone: 'text-warning-strong bg-warning-tint' },
  call_removed_from_queue: { icon: PhoneMissed, tone: 'text-fg-muted bg-surface-muted' },
}

const actionLabel: Record<ActivityEvent['action'], string> = {
  lead_created: 'added lead',
  lead_status_changed: 'updated status for',
  payment_recorded: 'recorded a payment for',
  student_converted: 'converted',
  emi_updated: 'updated EMI for',
  associate_deactivated: 'deactivated',
  associate_activated: 'reactivated',
  warning_issued: 'issued a warning to',
  webinar_created: 'created webinar',
  follow_up_scheduled: 'scheduled a follow-up for',
  enrollment_created: 'enrolled',
  payment_reconciled: 'reconciled a payment for',
  receipt_generated: 'generated a receipt for',
  payment_link_assigned: 'assigned a payment link to',
  payment_expectation_created: 'created an expected collection for',
  payment_expectation_modified: 'updated the expected collection for',
  whatsapp_initiated: 'initiated a WhatsApp message to',
  call_initiated: 'called',
  call_completed: 'completed a call with',
  call_skipped: 'skipped a call with',
  call_removed_from_queue: 'removed from the calling queue',
}

export function ActivityItem({ event }: { event: ActivityEvent }) {
  const meta = actionMeta[event.action]
  const Icon = meta.icon

  return (
    <div className="flex gap-3 py-3 first:pt-0 last:pb-0">
      <div className={`flex size-8 shrink-0 items-center justify-center rounded-full ${meta.tone}`}>
        <Icon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-fg">
          <span className="font-medium">{event.actorName}</span>{' '}
          <span className="text-fg-muted">{actionLabel[event.action]}</span>{' '}
          <span className="font-medium">{event.entityName}</span>
        </p>
        {event.detail && <p className="mt-0.5 truncate text-xs text-fg-muted">{event.detail}</p>}
      </div>
      <span className="shrink-0 text-xs text-fg-subtle">{formatDate(event.timestamp, { withTime: true })}</span>
    </div>
  )
}
