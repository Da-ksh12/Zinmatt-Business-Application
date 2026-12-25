import { useSessionStore } from '@/store/sessionStore'
import { useOrgScope } from '@/hooks/useOrgScope'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { hasPermission, type PermissionKey } from '@/services/auth/permissions'

/**
 * The ONE place the UI asks "am I allowed to do this" -- every Create/Edit/
 * Deactivate/Move button in the app should be gated through this, never
 * through a role-name string comparison scattered across pages. Mirrors the
 * server-side role_permissions table (supabase/migrations/0020, 0100) --
 * if a capability isn't listed here, don't build a button for it; add the
 * permission key first.
 *
 * "Missing a capability" must always mean "the button doesn't exist", never
 * "the button exists and fails with a permission-error toast" -- the server
 * still enforces every one of these independently (this hook only decides
 * what to *show*, RLS/RPCs decide what actually happens).
 */
export function useCan() {
  const access = useSessionStore((s) => s.access)
  const scope = useOrgScope()
  const perms = access?.permissions ?? []
  const has = (key: PermissionKey) => (isSupabaseConfigured ? hasPermission(perms, key) : true)

  return {
    // Organization hierarchy (admin-only, confirmed decision)
    createMainFranchise: has('org_units.manage'),
    createSubFranchise: has('org_units.manage'),
    manageOrgUnitStatus: has('org_units.manage'),
    manageOrgSettings: has('settings.manage'),
    viewAuditLogs: has('audit_logs.view'),

    // Associates
    createAssociate: has('associates.create'),
    updateAssociate: has('associates.update'),
    suspendAssociate: has('associates.suspend'),
    /** Admin can move any associate anywhere authorized; a Main Franchise can
     * move associates within its own subtree (itself <-> its own
     * sub-franchises). A Sub Franchise has no subordinate unit to move
     * anyone INTO, so it's never offered here even though it holds
     * associates.update. */
    moveAssociate: scope.isAdmin || scope.isMainFranchise,

    // Business data (leads/students/payments/etc.) -- same shape, reused by
    // every list page's "Add"/"Import"/"Record" actions.
    createLead: has('leads.create'),
    importLeads: has('leads.import'),
    exportLeads: has('leads.export'),
    assignLeads: has('leads.assign'),
    createStudent: has('students.create'),
    refundPayment: has('payments.refund'),
    createWebinar: has('webinars.create'),
    manageCallQueue: has('calls.manage_queue'),

    scope,
  }
}
