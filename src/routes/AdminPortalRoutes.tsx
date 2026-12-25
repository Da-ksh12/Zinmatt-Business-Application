import { NotFoundPage } from '@/pages/shared/NotFound'
import { AssociateMasterPage } from '@/pages/shared/AssociateMaster'
import { RefundApprovalsPage } from '@/pages/shared/RefundApprovals'
import { FinanceRefundMark } from '@/pages/finance/RefundMark'
import { ReportsPage } from '@/pages/shared/Reports'
import { StatementsPage } from '@/pages/shared/Statements'
import { Route, Routes } from 'react-router-dom'
import { AdminLayout } from '@/layouts/AdminLayout'
import { LeadsPage } from '@/pages/associate/Leads'
import { LeadProfile } from '@/pages/associate/LeadProfile'
import { WebinarsPage } from '@/pages/associate/Webinars'
import { WebinarProfile } from '@/pages/associate/WebinarProfile'
import { WebinarCalendarPage } from '@/pages/associate/WebinarCalendar'
import { StudentsPage } from '@/pages/associate/Students'
import { StudentProfile } from '@/pages/associate/StudentProfile'
import { BillGeneration } from '@/pages/associate/BillGeneration'
import { AdminPaymentsPage } from '@/pages/admin/Payments'
import { AdminCommissionPage } from '@/pages/admin/Commission'
import { CommissionAssociateView } from '@/pages/commission/CommissionAssociateView'
import { FollowUpsPage } from '@/pages/associate/FollowUps'
import { CollectionsPage } from '@/pages/associate/Collections'
import { AdminOverview } from '@/pages/admin/Overview'
import { AdminAssociates } from '@/pages/admin/Associates'
import { AdminAssociateProfile } from '@/pages/admin/AssociateProfile'
import { AdminAnalytics } from '@/pages/admin/Analytics'
import { AdminActivity } from '@/pages/admin/Activity'
import { AdminEmiCollection } from '@/pages/admin/EmiCollection'
import { AdminSettings } from '@/pages/admin/Settings'
import { AdminCommissionSettings } from '@/pages/admin/CommissionSettings'
import { AdminPaymentLinks } from '@/pages/admin/PaymentLinks'
import { AdminCallAnalytics } from '@/pages/admin/CallAnalytics'
import { AdminCalls } from '@/pages/admin/Calls'
import { AdminCourses } from '@/pages/admin/Courses'
import { NotificationsPage } from '@/pages/associate/Notifications'
import { AdminMessageTemplates } from '@/pages/admin/MessageTemplates'
import { AdminMainFranchises } from '@/pages/admin/MainFranchises'
import { AdminMainFranchiseDetail } from '@/pages/admin/MainFranchiseDetail'
import { AdminSubFranchises } from '@/pages/admin/SubFranchises'
import { AdminSubFranchiseDetail } from '@/pages/admin/SubFranchiseDetail'
import { RequireAdminOnly } from '@/components/auth/RequireAdminOnly'
import { KycApprovalsPage } from '@/pages/shared/KycApprovals'
import { ChangeHistoryPage } from '@/pages/admin/ChangeHistory'

export default function AdminPortalRoutes() {
  return (
    <Routes>
      <Route element={<AdminLayout />}>
        <Route index element={<AdminOverview />} />
        {/* The Main Franchises directory (browsing every franchise) is
            admin-only -- a Main/Sub Franchise still reaches THEIR OWN detail
            page below, that route is left open (RLS scopes it correctly). */}
        <Route path="main-franchises" element={<RequireAdminOnly><AdminMainFranchises /></RequireAdminOnly>} />
        <Route path="main-franchises/:id" element={<AdminMainFranchiseDetail />} />
        <Route path="sub-franchises" element={<AdminSubFranchises />} />
        <Route path="sub-franchises/:id" element={<AdminSubFranchiseDetail />} />
        <Route path="associates" element={<AdminAssociates />} />
        <Route path="associates/:id" element={<AdminAssociateProfile />} />
        <Route path="leads" element={<LeadsPage />} />
        <Route path="leads/:id" element={<LeadProfile />} />
        <Route path="webinars" element={<WebinarsPage />} />
        <Route path="webinars/calendar" element={<WebinarCalendarPage />} />
        <Route path="webinars/:id" element={<WebinarProfile />} />
        <Route path="statements" element={<StatementsPage />} />
        <Route path="students" element={<StudentsPage />} />
        <Route path="students/:id" element={<StudentProfile />} />
        <Route path="students/:id/bill" element={<BillGeneration />} />
        <Route path="bill" element={<BillGeneration />} />
        <Route path="payments" element={<AdminPaymentsPage />} />
        <Route path="follow-ups" element={<FollowUpsPage />} />
        <Route path="collections" element={<CollectionsPage />} />
        <Route path="calls" element={<AdminCalls />} />
        <Route path="courses" element={<RequireAdminOnly><AdminCourses /></RequireAdminOnly>} />
        <Route path="kyc" element={<RequireAdminOnly><KycApprovalsPage /></RequireAdminOnly>} />
        <Route path="change-history" element={<RequireAdminOnly><ChangeHistoryPage /></RequireAdminOnly>} />
        <Route path="call-analytics" element={<AdminCallAnalytics />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="message-templates" element={<RequireAdminOnly><AdminMessageTemplates /></RequireAdminOnly>} />
        <Route path="emi" element={<AdminEmiCollection />} />
        <Route path="payment-links" element={<RequireAdminOnly><AdminPaymentLinks /></RequireAdminOnly>} />
        <Route path="analytics" element={<AdminAnalytics />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="refunds" element={<RefundApprovalsPage />} />
        <Route path="refunds/new" element={<FinanceRefundMark />} />
        <Route path="activity" element={<AdminActivity />} />
        <Route path="settings" element={<AdminSettings />} />
        <Route path="commission" element={<RequireAdminOnly><AdminCommissionPage /></RequireAdminOnly>} />
        <Route path="commission/rate" element={<RequireAdminOnly><AdminCommissionSettings /></RequireAdminOnly>} />
        <Route path="commission/:associateId" element={<RequireAdminOnly><CommissionAssociateView base="/admin" /></RequireAdminOnly>} />
        <Route path="associate-master" element={<AssociateMasterPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
