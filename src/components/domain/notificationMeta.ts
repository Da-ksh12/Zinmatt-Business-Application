import { CalendarClock, GraduationCap, IndianRupee, Phone, ShieldAlert, UserPlus, Video, type LucideIcon } from 'lucide-react'
import type { NotificationCategory } from '@/data/types'

export const NOTIFICATION_ICON: Record<NotificationCategory, LucideIcon> = {
  leads: UserPlus,
  followups: CalendarClock,
  payments: IndianRupee,
  webinars: Video,
  calls: Phone,
  students: GraduationCap,
  admin: ShieldAlert,
  other: CalendarClock,
}

export const NOTIFICATION_CATEGORY_LABEL: Record<NotificationCategory, string> = {
  leads: 'Leads',
  followups: 'Follow-ups',
  payments: 'Payments',
  webinars: 'Webinars',
  calls: 'Calls',
  students: 'Students',
  admin: 'Admin',
  other: 'Other',
}
