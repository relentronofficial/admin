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
    select: { id: true, fullName: true, role: true },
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
