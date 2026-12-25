import { NotFoundPage } from '@/pages/shared/NotFound'
import { ReportsPage } from '@/pages/shared/Reports'
import { Route, Routes } from 'react-router-dom'
import { ToolsDepartmentLayout } from '@/layouts/ToolsDepartmentLayout'
import { ToolsDepartmentDashboard } from '@/pages/tools/Dashboard'
import { ToolsDepartmentRequests } from '@/pages/tools/Requests'
import { AdminSettings } from '@/pages/admin/Settings'

export default function ToolsDepartmentPortalRoutes() {
  return (
    <Routes>
      <Route element={<ToolsDepartmentLayout />}>
        <Route index element={<ToolsDepartmentDashboard />} />
        <Route path="requests" element={<ToolsDepartmentRequests />} />
        <Route path="settings" element={<AdminSettings />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
