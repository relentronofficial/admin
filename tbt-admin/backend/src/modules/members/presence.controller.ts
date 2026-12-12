// GET /api/members/online — who is online now (admin, Clerk auth via the members route hook).
// Rule in lib/onlinePresence.ts; Members vs Users split in lib/memberAudience.ts.

import type { FastifyReply, FastifyRequest } from 'fastify';
import { HOME_USER_IDS_SQL, parseAudience } from '../../lib/memberAudience.js';
import { clampOnlineLimit, lastSeenOf, onlineCutoff } from '../../lib/onlinePresence.js';

export async function listOnlineMembersHandler(req: FastifyRequest, reply: FastifyReply) {
  const q = req.query as { audience?: string; limit?: string };
  const audience = parseAudience(q.audience);
  const limit = clampOnlineLimit(q.limit);
  const now = new Date();
  const cutoff = onlineCutoff(now);
  const prisma = req.server.prisma;

  const [online, homeRows] = await Promise.all([
    prisma.member.findMany({
      where: { deletedAt: null, lastActiveAt: { gte: cutoff } } as any,
      orderBy: { lastActiveAt: 'desc' } as any,
      select: {
        id: true, firstName: true, lastName: true, memberId: true, profilePhotoUrl: true,
        status: true, lastActiveAt: true, lastSeenAt: true,
      } as any,
    }) as Promise<any[]>,
    prisma.$queryRawUnsafe<Array<{ id: string }>>(HOME_USER_IDS_SQL),
  ]);

  const homeIds = new Set(homeRows.map((r) => r.id));
  const all = online.map((m) => ({
    id: m.id,
    name: [m.firstName, m.lastName].filter(Boolean).join(' ').trim() || 'Member',
    memberCode: m.memberId ?? null,
    profilePhotoUrl: m.profilePhotoUrl ?? null,
    status: m.status,
    audience: homeIds.has(m.id) ? 'users' : 'members',
    lastActiveAt: m.lastActiveAt ? new Date(m.lastActiveAt).toISOString() : null,
    lastSeenAt: lastSeenOf(m.lastActiveAt, m.lastSeenAt),
  }));
  const users = all.filter((m) => m.audience === 'users').length;
  const shown = audience ? all.filter((m) => m.audience === audience) : all;

  return reply.send({
    success: true,
    data: {
      total: all.length,
      members: all.length - users,
      users,
      windowMinutes: 3,
      list: shown.slice(0, limit),
    },
    error: null,
  });
}
