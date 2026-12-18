/**
 * Role-based permissions for business members, ported from Preordy's packages/shared/rbac.ts.
 * The database enforces coarse access (RLS: member / editor / admin); these finer permissions
 * gate dashboard navigation and server actions (requireBusinessAccess).
 */
export const ROLES = ['owner', 'admin', 'member', 'support'] as const
export type Role = (typeof ROLES)[number]

export const PERMISSIONS = [
  'bookings:read',
  'bookings:manage',
  'bookings:cancel',
  'customers:read',
  'customers:write',
  'catalog:write',
  'staff:write',
  'hours:write',
  'settings:write',
  'payments:manage',
  'website:write',
  'domains:manage',
  'team:manage',
  /** Settings → Plan: subscribe, manage the card and invoices. Owners only. */
  'billing:manage',
  'business:delete',
] as const
export type Permission = (typeof PERMISSIONS)[number]

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  admin: PERMISSIONS.filter((p) => p !== 'business:delete' && p !== 'billing:manage'),
  member: ['bookings:read', 'bookings:manage', 'bookings:cancel', 'customers:read', 'customers:write', 'catalog:write', 'hours:write', 'website:write'],
  support: ['bookings:read', 'bookings:manage', 'customers:read'],
}

export function hasPermission(role: Role | null | undefined, permission: Permission): boolean {
  return Boolean(role && ROLE_PERMISSIONS[role].includes(permission))
}

export function hasAllPermissions(role: Role | null | undefined, permissions: Permission[]): boolean {
  return permissions.every((p) => hasPermission(role, p))
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value)
}
