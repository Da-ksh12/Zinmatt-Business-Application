import type { OrgRole } from '@/services/auth/sessionService'

// franchise/sub_franchise land on the admin shell (no dedicated one exists);
// finance and tools_department each get their own portal -- dedicated
// operational workspaces, never a copy of the admin panel (brief section
// 5/25/43).
export const PORTAL_BY_ROLE: Record<OrgRole, '/app' | '/admin' | '/finance' | '/tools'> = {
  super_admin: '/admin',
  admin: '/admin',
  franchise: '/admin',
  sub_franchise: '/admin',
  associate: '/app',
  finance: '/finance',
  tools_department: '/tools',
}

export function portalForRole(role: OrgRole): '/app' | '/admin' | '/finance' | '/tools' {
  return PORTAL_BY_ROLE[role]
}
