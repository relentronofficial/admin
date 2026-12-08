/**
 * Admin-only Restrict Access controls for one member (see lib/restrictedAccess.ts).
 *
 *   GET  /api/members/:id/restrict-access                                  status + per-course sets
 *   PUT  /api/members/:id/restrict-access            { enabled }           turn it on / off
 *   POST /api/members/:id/restrict-access/courses/:courseId/unlock-next { fromSet }  release the next set
 *
 * Nothing here is sent to the member: no notification, socket event or message.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getActingAdmin } from '../../lib/adminRole.js';
import { nextSetStatus } from '../../lib/restrictedAccess.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CourseRow = {
  course_id: string; title: string; total_sets: number | null; has_access: boolean;
  unlocked_set: number | null; set_unlocked_at: Date | null; unlocked_by: string | null;
};

async function loadStatus(req: FastifyRequest, memberId: string) {
  const db = req.server.prisma;
  const [restriction] = await db.$queryRawUnsafe<Array<{ enabled: boolean; enabled_at: Date | null; updated_at: Date | null }>>(
    `SELECT enabled, enabled_at, updated_at FROM member_access_restrictions WHERE member_id = $1::uuid`, memberId,
  );
  // Every published mentorship course; the ones the member holds access to first.
  const rows = await db.$queryRawUnsafe<CourseRow[]>(
    `SELECT c.id::text AS course_id, c.title,
            (SELECT MAX(GREATEST(COALESCE(s.access_set, 1), 1)) FROM course_sections s WHERE s.course_id = c.id)::int AS total_sets,
            EXISTS (SELECT 1 FROM course_access ca WHERE ca.member_id = $1::uuid AND ca.course_id = c.id
                     AND ca.is_active = true AND (ca.expires_at IS NULL OR ca.expires_at > NOW())) AS has_access,
            a.unlocked_set, a.set_unlocked_at, a.unlocked_by
       FROM courses c
       LEFT JOIN member_course_access_sets a ON a.member_id = $1::uuid AND a.course_id = c.id
      WHERE COALESCE(c.course_type, 'mentorship') = 'mentorship' AND c.is_published = true
      ORDER BY 4 DESC, c.title`,
    memberId,
  );
  const now = new Date();
  const enabled = !!restriction?.enabled;
  const enabledAt = restriction?.enabled_at ?? null;
  return {
    enabled,
    enabledAt,
    setPeriodDays: 30,
    courses: rows.map((r) => {
      const status = nextSetStatus({
        unlockedSet: r.unlocked_set,
        totalSets: Number(r.total_sets ?? 1),
        since: r.set_unlocked_at ?? enabledAt,
        now,
      });
      return {
        courseId: r.course_id,
        title: r.title,
        hasAccess: !!r.has_access,
        totalSets: status.totalSets,
        unlockedSet: status.unlockedSet,
        nextSet: status.nextSet,
        currentSetSince: status.since,
        readyForNext: enabled && status.readyForNext,
        daysUntilNext: status.daysUntilNext,
        lastUnlockedBy: r.unlocked_by,
      };
    }),
  };
}

export async function getRestrictAccessHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return reply.status(400).send({ success: false, error: 'Invalid member id' });
  return reply.send({ success: true, data: await loadStatus(req, id) });
}

export async function setRestrictAccessHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const { enabled } = (req.body ?? {}) as { enabled?: unknown };
  if (!UUID_RE.test(id)) return reply.status(400).send({ success: false, error: 'Invalid member id' });
  if (typeof enabled !== 'boolean') return reply.status(400).send({ success: false, error: 'enabled must be true or false' });
  const member = await req.server.prisma.member.findUnique({ where: { id }, select: { id: true } });
  if (!member) return reply.status(404).send({ success: false, error: 'Member not found' });
  const admin = await getActingAdmin(req);
  const [prior] = await req.server.prisma.$queryRawUnsafe<Array<{ enabled: boolean }>>(
    `SELECT enabled FROM member_access_restrictions WHERE member_id = $1::uuid`, id,
  );
  const turningOn = enabled && !prior?.enabled;
  // Month 1 starts when the restriction is turned on (enabled_at is kept while it stays on).
  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO member_access_restrictions (member_id, enabled, enabled_at, updated_at, updated_by)
     VALUES ($1::uuid, $2, CASE WHEN $2 THEN NOW() ELSE NULL END, NOW(), $3)
     ON CONFLICT (member_id) DO UPDATE SET
       enabled    = EXCLUDED.enabled,
       enabled_at = CASE WHEN EXCLUDED.enabled AND NOT member_access_restrictions.enabled THEN NOW()
                         WHEN EXCLUDED.enabled THEN member_access_restrictions.enabled_at
                         ELSE member_access_restrictions.enabled_at END,
       updated_at = NOW(),
       updated_by = EXCLUDED.updated_by`,
    id, enabled, admin?.fullName ?? null,
  );
  // Turning it on again starts every course over at its current set, counted from now.
  if (turningOn) {
    await req.server.prisma.$executeRawUnsafe(
      `UPDATE member_course_access_sets SET set_unlocked_at = NULL WHERE member_id = $1::uuid`, id,
    ).catch(() => {});
  }
  return reply.send({ success: true, data: await loadStatus(req, id) });
}

export async function unlockNextSetHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id, courseId } = req.params as { id: string; courseId: string };
  const { fromSet } = (req.body ?? {}) as { fromSet?: unknown };
  if (!UUID_RE.test(id) || !UUID_RE.test(courseId)) return reply.status(400).send({ success: false, error: 'Invalid id' });
  const status = await loadStatus(req, id);
  if (!status.enabled) return reply.status(400).send({ success: false, error: 'Restrict Access is off for this member' });
  const course = status.courses.find((c) => c.courseId === courseId);
  if (!course) return reply.status(404).send({ success: false, error: 'Mentorship course not found' });
  if (!course.nextSet) return reply.status(400).send({ success: false, error: 'Every set of this course is already unlocked' });
  // Guards a double click / two admins at once: only the set the admin was looking at moves on.
  if (fromSet !== undefined && Number(fromSet) !== course.unlockedSet) {
    return reply.status(409).send({ success: false, error: `Set ${course.unlockedSet} is already unlocked — refresh and try again` });
  }
  const admin = await getActingAdmin(req);
  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO member_course_access_sets (member_id, course_id, unlocked_set, set_unlocked_at, unlocked_by)
     VALUES ($1::uuid, $2::uuid, $3, NOW(), $4)
     ON CONFLICT (member_id, course_id) DO UPDATE SET
       unlocked_set = EXCLUDED.unlocked_set, set_unlocked_at = NOW(), unlocked_by = EXCLUDED.unlocked_by
     WHERE member_course_access_sets.unlocked_set = $5`,
    id, courseId, course.nextSet, admin?.fullName ?? null, course.unlockedSet,
  );
  req.log.info({ memberId: id, courseId, set: course.nextSet, early: !course.readyForNext }, 'restrict-access: set unlocked');
  return reply.send({ success: true, data: await loadStatus(req, id) });
}
