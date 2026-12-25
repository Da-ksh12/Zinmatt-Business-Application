/** Mirrors the `permissions` table seeded in supabase/migrations/20260101000020_permissions.sql.
 * Kept as a plain string union (not generated) so this compiles with zero
 * backend connection -- cross-check against the migration if the two ever
 * drift, the same way the rest of this repo hand-maintains database.ts. */
export type PermissionKey =
  | 'dashboard.view'
  | 'leads.view' | 'leads.create' | 'leads.update' | 'leads.delete' | 'leads.assign' | 'leads.import' | 'leads.export'
  | 'calls.view' | 'calls.create' | 'calls.update' | 'calls.manage_queue'
  | 'students.view' | 'students.create' | 'students.update'
  | 'payments.view' | 'payments.create' | 'payments.update' | 'payments.refund'
  | 'webinars.view' | 'webinars.create' | 'webinars.update' | 'webinars.delete'
  | 'followups.view' | 'followups.create' | 'followups.update' | 'followups.complete'
  | 'associates.view' | 'associates.create' | 'associates.update' | 'associates.suspend'
  | 'analytics.view'
  | 'admin.view' | 'audit_logs.view' | 'settings.manage'
  | 'org_units.manage'
  | 'finance.view' | 'finance.payments.create' | 'finance.payments.view'
  | 'finance.refunds.create' | 'finance.refunds.view'
  | 'finance.commission.view' | 'finance.commission.transfer'
  | 'finance.tools.view' | 'finance.tools.provide' | 'finance.tools.request'
  | 'tools.view' | 'tools.requests.view' | 'tools.requests.update' | 'tools.provide'

export function hasPermission(permissions: readonly string[], key: PermissionKey): boolean {
  return permissions.includes(key)
}
