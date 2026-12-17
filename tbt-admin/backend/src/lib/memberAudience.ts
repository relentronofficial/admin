/**
 * Members vs Users in the admin panel.
 *
 * "Users" are the general /home sign-ups: accounts the /home sign-in created
 * (members.signup_source = 'home') that have not become mentorship members.
 * One becomes a member — and moves to the Members list — when it submits the
 * onboarding form, an admin approves it (status 'active'), or an admin puts it
 * in a batch. The same rule as isPlatformMember / isMentorshipMember in
 * lib/homeMember.ts. Every other account (/signup, admin-created, older
 * members) is a Member.
 */

export type MemberAudience = 'members' | 'users';

/** Ids of every /home user (see above). Deleted rows are excluded by the list query itself. */
export const HOME_USER_IDS_SQL = `
  SELECT id::text AS id FROM members
   WHERE signup_source = 'home'
     AND batch_id IS NULL
     AND status::text <> 'active'
     AND onboarding_submitted_at IS NULL
     AND COALESCE(verification_status::text, '') NOT IN ('under_review', 'verified', 'changes_requested')`;

/** The audience asked for, or null for "everyone" (other admin pickers keep seeing all accounts). */
export function parseAudience(value: unknown): MemberAudience | null {
  return value === 'members' || value === 'users' ? value : null;
}

/**
 * Narrows a Prisma members `where` to one audience. The id filter is ANDed so
 * it never replaces an id condition the other filters set.
 */
export function applyAudience(where: Record<string, any>, audience: MemberAudience | null, homeUserIds: string[]): Record<string, any> {
  if (!audience) return where;
  const idFilter = audience === 'users' ? { id: { in: homeUserIds } } : { id: { notIn: homeUserIds } };
  return { ...where, AND: [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), idFilter] };
}

type Db = { $queryRawUnsafe: (sql: string, ...args: unknown[]) => Promise<unknown> };

/** Applies the audience to `where`, loading the /home user ids only when one is asked for. */
export async function whereForAudience(db: Db, where: Record<string, any>, audienceParam: unknown): Promise<Record<string, any>> {
  const audience = parseAudience(audienceParam);
  if (!audience) return where;
  const rows = (await db.$queryRawUnsafe(HOME_USER_IDS_SQL)) as Array<{ id: string }>;
  return applyAudience(where, audience, rows.map((r) => r.id));
}

/** The account facts the "/home user" rule reads (same rule as HOME_USER_IDS_SQL). */
export interface AudienceFacts {
  signupSource?: string | null;
  batchId?: string | null;
  status?: string | null;
  onboardingSubmittedAt?: Date | string | null;
  verificationStatus?: string | null;
}

/** Whether this account is still a /home user, not yet a member (mirrors HOME_USER_IDS_SQL). */
export function isHomeUser(m: AudienceFacts | null | undefined): boolean {
  if (!m || m.signupSource !== 'home') return false;
  if (m.batchId || m.status === 'active' || m.onboardingSubmittedAt) return false;
  return !['under_review', 'verified', 'changes_requested'].includes(m.verificationStatus ?? '');
}
