import { NotFoundPage } from '@/pages/shared/NotFound'
import { AssociateMasterPage } from '@/pages/shared/AssociateMaster'
import { ReportsPage } from '@/pages/shared/Reports'
import { StatementsPage } from '@/pages/shared/Statements'
import { AdminEmiCollection } from '@/pages/admin/EmiCollection'
import { Route, Routes } from 'react-router-dom'
import { FinanceLayout } from '@/layouts/FinanceLayout'
import { FinanceDashboard } from '@/pages/finance/Dashboard'
import { FinancePaymentsPage } from '@/pages/finance/Payments'
import { FinanceManualPayments } from '@/pages/finance/ManualPayments'
import { FinanceManualPayment } from '@/pages/finance/ManualPayment'
import { FinanceAssociates } from '@/pages/finance/Associates'
import { FinanceAssociateView } from '@/pages/finance/AssociateView'
import { StudentsPage } from '@/pages/associate/Students'
import { StudentProfile } from '@/pages/associate/StudentProfile'
import { BillGeneration } from '@/pages/associate/BillGeneration'
import { FinanceCommission } from '@/pages/finance/Commission'
import { CommissionAssociateView } from '@/pages/commission/CommissionAssociateView'
import { FinanceRefunds } from '@/pages/finance/Refunds'
import { FinanceRefundMark } from '@/pages/finance/RefundMark'
import { FinanceTools } from '@/pages/finance/Tools'
import { AdminSettings } from '@/pages/admin/Settings'

export default function FinancePortalRoutes() {
  return (
    <Routes>
      <Route element={<FinanceLayout />}>
        <Route index element={<FinanceDashboard />} />
        <Route path="payments" element={<FinancePaymentsPage />} />
        <Route path="manual-payments" element={<FinanceManualPayments />} />
        <Route path="manual-payments/new" element={<FinanceManualPayment />} />
        <Route path="associates" element={<FinanceAssociates />} />
        <Route path="associates/:id" element={<FinanceAssociateView />} />
        <Route path="statements" element={<StatementsPage />} />
        <Route path="emi" element={<AdminEmiCollection />} />
        <Route path="students" element={<StudentsPage />} />
        <Route path="students/:id" element={<StudentProfile />} />
        <Route path="students/:id/bill" element={<BillGeneration />} />
        <Route path="bill" element={<BillGeneration />} />
        <Route path="commission" element={<FinanceCommission />} />
        <Route path="commission/:associateId" element={<CommissionAssociateView base="/finance" />} />
        <Route path="refunds" element={<FinanceRefunds />} />
        <Route path="refunds/new" element={<FinanceRefundMark />} />
        <Route path="tools" element={<FinanceTools />} />
        <Route path="settings" element={<AdminSettings />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="associate-master" element={<AssociateMasterPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
