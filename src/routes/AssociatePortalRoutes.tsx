import { NotFoundPage } from '@/pages/shared/NotFound'
import { ReportsPage } from '@/pages/shared/Reports'
import { RefundApprovalsPage } from '@/pages/shared/RefundApprovals'
import { FinanceRefundMark } from '@/pages/finance/RefundMark'
import { StatementsPage } from '@/pages/shared/Statements'
import { AdminEmiCollection } from '@/pages/admin/EmiCollection'
import { Route, Routes } from 'react-router-dom'
import { AssociateLayout } from '@/layouts/AssociateLayout'
import { AssociateDashboard } from '@/pages/associate/Dashboard'
import { LeadsPage } from '@/pages/associate/Leads'
import { LeadProfile } from '@/pages/associate/LeadProfile'
import { CallsPage } from '@/pages/associate/Calls'
import { WebinarsPage } from '@/pages/associate/Webinars'
import { WebinarProfile } from '@/pages/associate/WebinarProfile'
import { WebinarCalendarPage } from '@/pages/associate/WebinarCalendar'
import { LeaderboardPage } from '@/pages/associate/Leaderboard'
import { StudentsPage } from '@/pages/associate/Students'
import { StudentProfile } from '@/pages/associate/StudentProfile'
import { AssociateKyc } from '@/pages/associate/Kyc'
import { BillGeneration } from '@/pages/associate/BillGeneration'
import { PaymentsPage } from '@/pages/associate/Payments'
import { FollowUpsPage } from '@/pages/associate/FollowUps'
import { CollectionsPage } from '@/pages/associate/Collections'
import { NotificationsPage } from '@/pages/associate/Notifications'
import { MyPaymentLinkPage } from '@/pages/associate/MyPaymentLink'
import { AssociateCommissionPage } from '@/pages/associate/Commission'
import { AnalyticsPage } from '@/pages/associate/Analytics'
import { ProfilePage } from '@/pages/associate/Profile'
import { SettingsPage } from '@/pages/associate/Settings'

export default function AssociatePortalRoutes() {
  return (
    <Routes>
      <Route element={<AssociateLayout />}>
        <Route index element={<AssociateDashboard />} />
        <Route path="leads" element={<LeadsPage />} />
        <Route path="leads/:id" element={<LeadProfile />} />
        <Route path="calls" element={<CallsPage />} />
        <Route path="webinars" element={<WebinarsPage />} />
        <Route path="webinars/calendar" element={<WebinarCalendarPage />} />
        <Route path="webinars/:id" element={<WebinarProfile />} />
        <Route path="leaderboard" element={<LeaderboardPage />} />
        <Route path="statements" element={<StatementsPage />} />
        <Route path="emi" element={<AdminEmiCollection />} />
        <Route path="students" element={<StudentsPage />} />
        <Route path="students/:id" element={<StudentProfile />} />
        <Route path="students/:id/bill" element={<BillGeneration />} />
        <Route path="bill" element={<BillGeneration />} />
        <Route path="kyc" element={<AssociateKyc />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="follow-ups" element={<FollowUpsPage />} />
        <Route path="collections" element={<CollectionsPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="payment-link" element={<MyPaymentLinkPage />} />
        <Route path="commission" element={<AssociateCommissionPage />} />
        <Route path="analytics" element={<AnalyticsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="refunds" element={<RefundApprovalsPage />} />
        <Route path="refunds/new" element={<FinanceRefundMark />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
