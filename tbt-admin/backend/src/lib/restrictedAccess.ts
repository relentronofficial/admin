/**
 * Restrict Access — admin-only, per member.
 *
 * When an admin turns it on for a member, that member's mentorship course
 * videos are released in sets instead of all at once. The admin puts every
 * chapter (course_sections.access_set) in Set 1, Set 2, Set 3…; chapter-less
 * episodes and chapters with no set are Set 1. The member starts with Set 1.
 * Each later set opens only when an admin unlocks it — normally once a month
 * has passed since the last set opened ("ready"), but an admin may unlock early.
 *
 * Only mentorship courses are affected, and only while the member's
 * restriction is on. Nothing about it is shown to the member: a set-locked
 * lesson looks like any other locked lesson.
 *
 * Tables (startup DDL in plugins/prisma.ts):
 *   member_access_restrictions (member_id, enabled, enabled_at)
 *   member_course_access_sets  (member_id, course_id, unlocked_set, set_unlocked_at, unlocked_by)
 */

/** How long each set lasts before the next one is "ready" for the admin to unlock. */
export const SET_PERIOD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The set an episode belongs to: its chapter's set, or Set 1. */
export function episodeSet(accessSet: number | null | undefined): number {
  const n = Number(accessSet);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/** Restrict Access only applies to mentorship courses, and only while it is on for the member. */
export function restrictionApplies(enabled: boolean | null | undefined, courseType: string | null | undefined): boolean {
  return !!enabled && (courseType ?? 'mentorship') === 'mentorship';
}

/** A set-locked episode is in a set the member has not been given yet. */
export function isSetLocked(accessSet: number | null | undefined, unlockedSet: number | null | undefined): boolean {
  return episodeSet(accessSet) > Math.max(1, Number(unlockedSet) || 1);
}

export interface NextSetStatus {
  unlockedSet: number;
  totalSets: number;
  hasMore: boolean;
  nextSet: number | null;
  /** When the current set opened (month 1 counts from when the restriction was turned on). */
  since: Date | null;
  /** True once a full period has passed since the current set opened. */
  readyForNext: boolean;
  /** Days left until ready (0 when ready or when there is nothing left to unlock). */
  daysUntilNext: number;
}

export function nextSetStatus(input: {
  unlockedSet: number | null | undefined;
  totalSets: number;
  since: Date | string | null | undefined;
  now: Date;
}): NextSetStatus {
  const unlockedSet = Math.max(1, Number(input.unlockedSet) || 1);
  const totalSets = Math.max(1, Math.floor(input.totalSets || 1));
  const hasMore = unlockedSet < totalSets;
  const since = input.since ? new Date(input.since) : null;
  const validSince = since && !Number.isNaN(since.getTime()) ? since : null;
  const readyAt = validSince ? validSince.getTime() + SET_PERIOD_DAYS * DAY_MS : input.now.getTime();
  const msLeft = readyAt - input.now.getTime();
  return {
    unlockedSet,
    totalSets,
    hasMore,
    nextSet: hasMore ? unlockedSet + 1 : null,
    since: validSince,
    readyForNext: hasMore && msLeft <= 0,
    daysUntilNext: hasMore && msLeft > 0 ? Math.ceil(msLeft / DAY_MS) : 0,
  };
}

type Db = { $queryRawUnsafe: (sql: string, ...args: unknown[]) => Promise<unknown> };

/**
 * Ids of the episodes of `courseId` that are set-locked for `memberId`, or an
 * empty set when the restriction does not apply. One query in the common case
 * (restriction off); fails open on a DB error so a fault here never blocks the
 * course for unrestricted members.
 */
export async function loadSetLockedEpisodeIds(db: Db, memberId: string, courseId: string): Promise<Set<string>> {
  try {
    const rows = (await db.$queryRawUnsafe(
      `SELECT r.enabled, COALESCE(c.course_type, 'mentorship') AS course_type, a.unlocked_set
         FROM courses c
         LEFT JOIN member_access_restrictions r ON r.member_id = $1::uuid
         LEFT JOIN member_course_access_sets a ON a.member_id = $1::uuid AND a.course_id = c.id
        WHERE c.id = $2::uuid`,
      memberId, courseId,
    )) as Array<{ enabled: boolean | null; course_type: string | null; unlocked_set: number | null }>;
    const row = rows[0];
    if (!row || !restrictionApplies(row.enabled, row.course_type)) return new Set();
    const eps = (await db.$queryRawUnsafe(
      `SELECT e.id::text AS id, s.access_set
         FROM course_episodes e
         LEFT JOIN course_sections s ON s.id = e.section_id
        WHERE e.course_id = $1::uuid`,
      courseId,
    )) as Array<{ id: string; access_set: number | null }>;
    return new Set(eps.filter((e) => isSetLocked(e.access_set, row.unlocked_set)).map((e) => e.id));
  } catch {
    return new Set();
  }
}
