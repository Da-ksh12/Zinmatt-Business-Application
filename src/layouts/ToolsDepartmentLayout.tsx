import { AppShell } from '@/components/layout/AppShell'
import { toolsDeptBottomNav, toolsDeptNav, toolsDeptSecondaryNav } from '@/config/nav'

export function ToolsDepartmentLayout() {
  return <AppShell primaryNav={toolsDeptNav} secondaryNav={toolsDeptSecondaryNav} bottomNav={toolsDeptBottomNav} roleLabel="Tools Department" />
}
