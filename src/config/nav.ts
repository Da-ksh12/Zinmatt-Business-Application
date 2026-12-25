import {
  Activity,
  BarChart3,
  BookOpen,
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  FileText,
  GraduationCap,
  History,
  Home,
  IdCard,
  Landmark,
  Link2,
  type LucideIcon,
  MessageSquareText,
  Network,
  Percent,
  Phone,
  ReceiptText,
  Settings,
  Sparkles,
  Undo2,
  UserCircle,
  UserPlus,
  Users,
  Video,
  Wallet,
} from 'lucide-react'
import type { OrgRole } from '@/services/auth/sessionService'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  end?: boolean
  /** Omit for "visible to anyone who reaches this shell" (RLS/RPCs still
   * enforce real access either way). Present only on items that would
   * otherwise dangle for a franchise/sub_franchise account -- org-wide
   * management screens they can't act on anyway. */
  roles?: OrgRole[]
  /** Renders a small section label above this item, but only when it
   * differs from the previous VISIBLE item's sectionLabel (Sidebar.tsx) --
   * so the group still reads correctly once role-based filtering removes
   * some items. */
  sectionLabel?: string
  /** Sub-items shown under this one in the sidebar and the phone menu. */
  children?: NavItem[]
}

export const associateNav: NavItem[] = [
  { label: 'Home', to: '/app', icon: Home, end: true },
  { label: 'Leads', to: '/app/leads', icon: Users },
  { label: 'Calls', to: '/app/calls', icon: Phone },
  {
    label: 'Webinars',
    to: '/app/webinars',
    icon: Video,
    children: [
      { label: 'Webinar Calendar', to: '/app/webinars/calendar', icon: CalendarDays },
    ],
  },
  { label: 'Students', to: '/app/students', icon: GraduationCap },
  { label: 'KYC', to: '/app/kyc', icon: IdCard },
  { label: 'Payments', to: '/app/payments', icon: Wallet },
  { label: 'Refunds', to: '/app/refunds', icon: Undo2 },
  { label: 'Create Bill', to: '/app/bill', icon: ReceiptText },
  { label: 'Statements', to: '/app/statements', icon: FileText },
  { label: 'EMI Collection', to: '/app/emi', icon: CalendarClock },
  { label: 'Collections', to: '/app/collections', icon: Landmark },
  { label: 'Follow-ups', to: '/app/follow-ups', icon: CalendarClock },
  { label: 'Analytics', to: '/app/analytics', icon: BarChart3 },
  { label: 'Reports', to: '/app/reports', icon: FileText },
]

export const associateSecondaryNav: NavItem[] = [
  { label: 'Notifications', to: '/app/notifications', icon: Bell },
  { label: 'My Payment Link', to: '/app/payment-link', icon: Link2 },
  { label: 'Commission', to: '/app/commission', icon: Percent },
  { label: 'My Profile', to: '/app/profile', icon: UserCircle },
  { label: 'Settings', to: '/app/settings', icon: Settings },
]

// Order matches brief section 3's exact desktop sidebar list (Phase 10):
// Dashboard, Associates, Leads, Webinars, Students, Payments, Follow-ups,
// Calls, Analytics, Activity, Notifications, Settings. Pre-existing items
// this list doesn't literally name (Collections/EMI Collection/Call
// Analytics/Reports) are kept, slotted in next to their closest sibling,
// not removed.
export const adminNav: NavItem[] = [
  { label: 'Dashboard', to: '/admin', icon: Home, end: true },
  { label: 'Main Franchises', to: '/admin/main-franchises', icon: Building2, roles: ['super_admin', 'admin'], sectionLabel: 'Business Network' },
  { label: 'Sub-Franchises', to: '/admin/sub-franchises', icon: Network, roles: ['super_admin', 'admin', 'franchise'], sectionLabel: 'Business Network' },
  { label: 'Associates', to: '/admin/associates', icon: Users },
  { label: 'Associate Master', to: '/admin/associate-master', icon: IdCard },
  { label: 'Leads', to: '/admin/leads', icon: UserPlus },
  {
    label: 'Webinars',
    to: '/admin/webinars',
    icon: Video,
    children: [
      { label: 'Webinar Calendar', to: '/admin/webinars/calendar', icon: CalendarDays },
    ],
  },
  { label: 'Students', to: '/admin/students', icon: GraduationCap },
  { label: 'KYC Approvals', to: '/admin/kyc', icon: IdCard, roles: ['super_admin', 'admin'] },
  { label: 'Courses', to: '/admin/courses', icon: BookOpen, roles: ['super_admin', 'admin'] },
  { label: 'Payments', to: '/admin/payments', icon: Wallet },
  { label: 'Create Bill', to: '/admin/bill', icon: ReceiptText },
  { label: 'Statements', to: '/admin/statements', icon: FileText },
  { label: 'Refunds', to: '/admin/refunds', icon: Undo2 },
  { label: 'Follow-ups', to: '/admin/follow-ups', icon: CalendarClock },
  { label: 'Collections', to: '/admin/collections', icon: Landmark },
  { label: 'EMI Collection', to: '/admin/emi', icon: Landmark },
  { label: 'Calls', to: '/admin/calls', icon: Phone },
  { label: 'Call Analytics', to: '/admin/call-analytics', icon: Phone },
  { label: 'Analytics', to: '/admin/analytics', icon: BarChart3 },
  { label: 'Reports', to: '/admin/reports', icon: FileText },
  { label: 'Activity', to: '/admin/activity', icon: Activity },
  { label: 'Change History', to: '/admin/change-history', icon: History, roles: ['super_admin', 'admin'] },
  { label: 'Notifications', to: '/admin/notifications', icon: Bell },
]

// Sidebar.tsx reads secondaryNav[0] as the profile-footer's destination --
// Settings stays first here for that reason (brief's "bottom area: admin
// profile / account menu" already maps onto this existing footer link).
export const adminSecondaryNav: NavItem[] = [
  // Settings is every viewer's own profile/appearance -- never role-gated
  // (a Main/Sub Franchise owner still needs somewhere to edit their own name/photo).
  { label: 'Settings', to: '/admin/settings', icon: Settings },
  { label: 'Commission', to: '/admin/commission', icon: Percent, roles: ['super_admin', 'admin'] },
  { label: 'Payment Links', to: '/admin/payment-links', icon: Link2, roles: ['super_admin', 'admin'] },
  { label: 'Message Templates', to: '/admin/message-templates', icon: MessageSquareText, roles: ['super_admin', 'admin'] },
]

export const associateBottomNav: NavItem[] = [
  { label: 'Home', to: '/app', icon: Home, end: true },
  { label: 'Leads', to: '/app/leads', icon: Users },
  { label: 'Calls', to: '/app/calls', icon: Phone },
  { label: 'Students', to: '/app/students', icon: GraduationCap },
]

export const adminBottomNav: NavItem[] = [
  { label: 'Home', to: '/admin', icon: Home, end: true },
  { label: 'Associates', to: '/admin/associates', icon: Users },
  { label: 'Students', to: '/admin/students', icon: GraduationCap },
  { label: 'Payments', to: '/admin/payments', icon: Wallet },
]

// Finance is a separate operational portal (brief section 25: "a
// professional financial operations workspace, not another copy of the
// Admin Panel") -- its own nav, own layout, own routes.
export const financeNav: NavItem[] = [
  { label: 'Dashboard', to: '/finance', icon: Home, end: true },
  { label: 'Payments', to: '/finance/payments', icon: Wallet },
  { label: 'Manual Payments', to: '/finance/manual-payments', icon: ReceiptText },
  { label: 'Create Bill', to: '/finance/bill', icon: FileText },
  { label: 'Statements', to: '/finance/statements', icon: FileText },
  { label: 'EMI Collection', to: '/finance/emi', icon: CalendarClock },
  { label: 'Associates', to: '/finance/associates', icon: Users },
  { label: 'Associate Master', to: '/finance/associate-master', icon: IdCard },
  { label: 'Students', to: '/finance/students', icon: GraduationCap },
  { label: 'Commission', to: '/finance/commission', icon: Percent },
  { label: 'Refunds', to: '/finance/refunds', icon: Undo2 },
  { label: 'Tools Requests', to: '/finance/tools', icon: Sparkles },
  { label: 'Reports', to: '/finance/reports', icon: BarChart3 },
]

export const financeSecondaryNav: NavItem[] = [
  { label: 'Settings', to: '/finance/settings', icon: Settings },
]

export const financeBottomNav: NavItem[] = [
  { label: 'Home', to: '/finance', icon: Home, end: true },
  { label: 'Payments', to: '/finance/payments', icon: Wallet },
  { label: 'Students', to: '/finance/students', icon: GraduationCap },
  { label: 'Commission', to: '/finance/commission', icon: Percent },
]

// Tools Department: a dedicated operational portal (brief section 5) --
// fulfills tool requests only, never a copy of Finance or Admin.
export const toolsDeptNav: NavItem[] = [
  { label: 'Dashboard', to: '/tools', icon: Home, end: true },
  { label: 'Requests', to: '/tools/requests', icon: Sparkles },
  { label: 'Reports', to: '/tools/reports', icon: BarChart3 },
]

export const toolsDeptSecondaryNav: NavItem[] = [
  { label: 'Settings', to: '/tools/settings', icon: Settings },
]

export const toolsDeptBottomNav: NavItem[] = [
  { label: 'Home', to: '/tools', icon: Home, end: true },
  { label: 'Requests', to: '/tools/requests', icon: Sparkles },
]
