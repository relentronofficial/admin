// Who counts as a Business Coach. Pure (no Prisma/config imports) so it is
// unit-tested in accountManagerRole.test.ts.
//
// An admin account has one role (`admins.role`), which sets its access level:
// super_admin / admin see and manage everything, account_manager / mentor only
// their own members and slots. Separately, an Admin or Super Admin can also
// work as a Business Coach (`admins.is_account_manager`). They keep their full
// access and also get the Business Coach duties: hosting Business Coach Calls
// and being shown to members as a Business Coach. Members are linked to an
// Business Coach by `members.account_manager_id`, whatever the admin's role.

/** Roles that may also hold the Business Coach role. */
export const ACCOUNT_MANAGER_ADDON_ROLES = ['super_admin', 'admin'] as const;

export function canAlsoBeAccountManager(role: string | null | undefined): boolean {
  return !!role && (ACCOUNT_MANAGER_ADDON_ROLES as readonly string[]).includes(role);
}

/** True for a Business Coach account, or an Admin / Super Admin who is also one. */
export function isAccountManager(a: { role?: string | null; isAccountManager?: boolean | null } | null | undefined): boolean {
  if (!a) return false;
  if (a.role === 'account_manager') return true;
  return !!a.isAccountManager && canAlsoBeAccountManager(a.role);
}

/**
 * The flag to store for a role. A Business Coach account always is one; an
 * Admin / Super Admin keeps what was asked for (or what it had); any other role
 * cannot hold it, so the flag is cleared.
 */
export function accountManagerFlagFor(role: string | null | undefined, requested: boolean | null | undefined): boolean {
  if (role === 'account_manager') return true;
  if (!canAlsoBeAccountManager(role)) return false;
  return !!requested;
}

/** Display label, e.g. "Super Admin · Business Coach". */
export function adminRoleLabel(a: { role?: string | null; isAccountManager?: boolean | null }): string {
  // The account_manager role is shown to people as "Business Coach".
  const base = a.role === 'account_manager'
    ? 'Business Coach'
    : (a.role ?? '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return a.role !== 'account_manager' && isAccountManager(a) ? `${base} · Business Coach` : base;
}
