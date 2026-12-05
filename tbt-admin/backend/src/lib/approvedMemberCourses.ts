// Courses that are free for approved members.
//
// A course with `courses.free_for_approved_members = true` (raw SQL column,
// startup DDL in plugins/prisma.ts; admin toggle on the course form) is
// unlocked — lifetime CourseAccess, no payment — for every member an admin let in:
//   - filled the onboarding form and was approved (`onboarding_completed = true`
//     AND `verification_status = 'verified'`, both set by approveMemberHandler), or
//   - is active (`status = 'active'`): admin-created members never fill the form,
//     and a self-signed-up member stays 'pending' until an admin approves them.
// Never a rejected member.
//
// Granted:
//   - when an admin approves a member      → grantFreeCoursesToApprovedMembers(prisma, { memberId })
//   - when an admin creates or edits one   → same (e.g. a member made active again)
//   - when an admin switches a course on   → grantFreeCoursesToApprovedMembers(prisma, { courseId })
//   - at every server start (backfill)     → grantFreeCoursesToApprovedMembers(prisma)
//
// Rules for a member who already has a CourseAccess row for the course:
//   - an admin revoke (revoked_at set) is respected: never re-granted;
//   - access the member already holds is never shortened (lifetime stays as-is);
//   - an inactive-but-not-revoked row, or a duration row, becomes active lifetime.
// Switching a course off later does not take access away from anyone.

/** Courses switched on the first time the column is created (2026-12-05 request). */
export const DEFAULT_FREE_FOR_APPROVED_COURSE_IDS: readonly string[] = [
  'fa616594-52b4-4f10-8300-883ecb6064f9', // Canva
  '77b3943e-10a3-4b44-a467-e15d939a0652', // Capcut
  '8fdcafc3-268e-4b0c-852b-c2c8fea6eb22', // Google My Business
];

export const FREE_COURSE_NOTE = 'Free for approved members';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FreeCourseScope {
  memberId?: string;
  courseId?: string;
}

/** The member is eligible: approved after onboarding, or active (admin let them in); never rejected. */
export function isEligibleForFreeCourses(m: {
  status?: string | null;
  onboardingCompleted?: boolean | null;
  verificationStatus?: string | null;
}): boolean {
  if (m.verificationStatus === 'rejected') return false;
  return (m.onboardingCompleted === true && m.verificationStatus === 'verified') || m.status === 'active';
}

/** One INSERT … SELECT that grants every missing (member, course) pair in scope. */
export function buildFreeCourseGrantSql(scope: FreeCourseScope = {}): { sql: string; params: string[] } {
  const params: string[] = [FREE_COURSE_NOTE];
  const where = [
    `c.free_for_approved_members = TRUE`,
    `m.verification_status <> 'rejected'`,
    `((m.onboarding_completed = TRUE AND m.verification_status = 'verified') OR m.status = 'active')`,
  ];
  if (scope.memberId) {
    if (!UUID_RE.test(scope.memberId)) throw new Error('invalid memberId');
    params.push(scope.memberId);
    where.push(`m.id = $${params.length}::uuid`);
  }
  if (scope.courseId) {
    if (!UUID_RE.test(scope.courseId)) throw new Error('invalid courseId');
    params.push(scope.courseId);
    where.push(`c.id = $${params.length}::uuid`);
  }
  const sql = `INSERT INTO course_access (member_id, course_id, access_type, expires_at, is_active, notes)
    SELECT m.id, c.id, 'lifetime'::"CourseAccessDuration", NULL, TRUE, $1
    FROM members m CROSS JOIN courses c
    WHERE ${where.join(' AND ')}
    ON CONFLICT (member_id, course_id) DO UPDATE
      SET is_active = TRUE, access_type = 'lifetime'::"CourseAccessDuration", expires_at = NULL,
          notes = COALESCE(course_access.notes, EXCLUDED.notes)
      WHERE course_access.revoked_at IS NULL
        AND NOT (course_access.is_active = TRUE AND course_access.access_type = 'lifetime'::"CourseAccessDuration")`;
  return { sql, params };
}

type RawPrisma = { $executeRawUnsafe: (sql: string, ...values: any[]) => Promise<number> };

/** Grants the free courses in scope. Returns how many access rows were written. */
export async function grantFreeCoursesToApprovedMembers(prisma: RawPrisma, scope: FreeCourseScope = {}): Promise<number> {
  const { sql, params } = buildFreeCourseGrantSql(scope);
  return prisma.$executeRawUnsafe(sql, ...params);
}

/**
 * Seeds the column once (run at startup after the column's ALTER in plugins/prisma.ts):
 * rows still NULL become true for the default courses and false for the rest.
 * A later admin choice (true/false) is never overwritten.
 */
export function buildFreeForApprovedSeedSql(): string {
  const ids = DEFAULT_FREE_FOR_APPROVED_COURSE_IDS.filter((id) => UUID_RE.test(id)).map((id) => `'${id}'`);
  return `UPDATE courses SET free_for_approved_members = (id::text IN (${ids.join(', ')}))
    WHERE free_for_approved_members IS NULL`;
}
