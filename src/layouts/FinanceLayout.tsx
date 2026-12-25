import { AppShell } from '@/components/layout/AppShell'
import { financeBottomNav, financeNav, financeSecondaryNav } from '@/config/nav'

export function FinanceLayout() {
  return <AppShell primaryNav={financeNav} secondaryNav={financeSecondaryNav} bottomNav={financeBottomNav} roleLabel="Finance" />
}
