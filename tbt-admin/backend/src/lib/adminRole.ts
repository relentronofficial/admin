import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Resolves the acting admin's DB row from the Clerk-verified request — the
 * Clerk `sub` (decorated onto `request.user` by the clerk plugin) is not a
 * UUID, so every "who performed this action" write needs this lookup first.
 * Same pattern as modules/admins/controller.ts's `creatorAdmin` lookup.
 */
export async function getActingAdmin(req: FastifyRequest) {
  return req.server.prisma.admin.findUnique({
    where: { clerkId: req.user },
    select: { id: true, fullName: true, role: true, isAccountManager: true },
  });
}

const ANALYTICS_AND_SETTINGS_ROLES = new Set(['admin', 'super_admin']);

/** Analytics + alarm-settings edits are restricted to admin/super_admin. */
export function canManageHelpdeskSettings(role: string | undefined | null): boolean {
  return !!role && ANALYTICS_AND_SETTINGS_ROLES.has(role);
}

/** Roles allowed to move money, delete members or change site-wide settings. */
export const SENSITIVE_ACTION_ROLES = ['super_admin', 'admin'] as const;

/**
 * Route preHandler: only these admin roles may call the route. Runs after
 * `fastify.authenticate`, which sets `request.adminRole`. A mentor, moderator or
 * account manager calling the API directly gets 403, not just a hidden button.
 */
export function requireAdminRole(roles: readonly string[] = SENSITIVE_ACTION_ROLES) {
  const allowed = new Set(roles);
  return async function adminRoleGuard(request: FastifyRequest, reply: FastifyReply) {
    if (!request.adminRole || !allowed.has(request.adminRole)) {
      return reply.status(403).send({
        success: false, data: null,
        error: 'Forbidden: your admin role cannot do this. Ask an admin or super admin.',
      });
    }
  };
}

/** Whether this admin role may move money, set prices or hand out paid access. */
export function canManageMoney(role: string | undefined | null): boolean {
  return !!role && (SENSITIVE_ACTION_ROLES as readonly string[]).includes(role);
}

/**
 * Course fields that set what a course costs or who gets it without paying.
 * Body key → current DB column (from SELECT ... FROM courses).
 */
const COURSE_MONEY_FIELDS: Array<[string, string, 'number' | 'list' | 'bool' | 'text']> = [
  ['price', 'price', 'number'],
  ['originalPrice', 'original_price', 'number'],
  ['bundlePrice', 'bundle_price', 'number'],
  ['allAccessPrice', 'all_access_price', 'number'],
  ['bundleCourseIds', 'bundle_course_ids', 'list'],
  ['accessDurationDays', 'access_duration_days', 'number'],
  ['paymentLinkUrl', 'payment_link_url', 'text'],
  ['freeForApprovedMembers', 'free_for_approved_members', 'bool'],
];
export const COURSE_MONEY_COLUMNS = COURSE_MONEY_FIELDS.map(([, col]) => col);

function normMoney(v: unknown, kind: 'number' | 'list' | 'bool' | 'text'): string {
  if (kind === 'bool') return String(v === true);
  if (kind === 'list') {
    const arr = Array.isArray(v) ? v : (typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return []; } })() : []);
    return JSON.stringify([...(Array.isArray(arr) ? arr : [])].map(String).sort());
  }
  if (v === null || v === undefined || v === '') return '';
  if (kind === 'number') { const n = Number(v); return Number.isFinite(n) ? String(n) : String(v); }
  return String(v);
}

/**
 * Money fields a course edit would actually change. The admin form re-sends every
 * field on save, so an unchanged price is not a change. Returns the body keys.
 */
export function changedCourseMoneyFields(current: Record<string, unknown> | null | undefined, body: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [key, col, kind] of COURSE_MONEY_FIELDS) {
    if (!(key in body) || body[key] === undefined) continue;
    if (normMoney(body[key], kind) !== normMoney(current?.[col], kind)) out.push(key);
  }
  return out;
}
