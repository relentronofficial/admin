/**
 * Mentorship password gate.
 *
 * Signing in on /home needs only a WhatsApp code. Mentorship then asks for the
 * member's password once for that sign-in. A /home member session gets a row in
 * mentorship_locks keyed by its loginId (the tbt_access `loginId` claim, kept
 * across token refreshes); entering the password sets unlocked_at. Sessions from
 * /login (mobile + password + code) have no row, so they are never asked: they
 * already gave the password.
 *
 * The password is the member's usual account password (members.password_hash),
 * set in the onboarding form or, when they have none, created at the prompt
 * after a WhatsApp code.
 */

/** Same minimum as /api/user-auth/set-password. */
export const MENTORSHIP_PASSWORD_MIN = 6;
export const MENTORSHIP_PASSWORD_MAX = 128;

/** Paths in user-web that sit behind the prompt (kept in sync with lib/utils/mentorshipLock.ts there). */
export const MENTORSHIP_PATHS = ['/mentorship', '/batch-program'];

/** Why a new password is not accepted, or null when it is. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < MENTORSHIP_PASSWORD_MIN) {
    return `Password must be at least ${MENTORSHIP_PASSWORD_MIN} characters.`;
  }
  if (password.length > MENTORSHIP_PASSWORD_MAX) return `Password must be at most ${MENTORSHIP_PASSWORD_MAX} characters.`;
  return null;
}

/** Whether a lock row (or its absence) means Mentorship must ask for the password. */
export function isLocked(row: { unlocked_at: Date | string | null } | null | undefined): boolean {
  return !!row && !row.unlocked_at;
}

type Db = { $queryRawUnsafe: (...a: any[]) => Promise<any>; $executeRawUnsafe: (...a: any[]) => Promise<any> };

/** Called when /home starts a member session: Mentorship asks for the password for this sign-in. */
export async function lockMentorshipForLogin(db: Db, memberId: string, loginId: string): Promise<void> {
  // One session per member: rows of earlier sign-ins are dead.
  await db.$executeRawUnsafe(`DELETE FROM mentorship_locks WHERE member_id = $1::uuid`, memberId);
  await db.$executeRawUnsafe(
    `INSERT INTO mentorship_locks (login_id, member_id) VALUES ($1, $2::uuid) ON CONFLICT (login_id) DO NOTHING`,
    loginId, memberId,
  );
}

/** True when this sign-in still has to enter the password to open Mentorship. */
export async function isMentorshipLocked(db: Db, memberId: string, loginId: string | undefined): Promise<boolean> {
  if (!loginId) return false;
  const rows = await db.$queryRawUnsafe(
    `SELECT unlocked_at FROM mentorship_locks WHERE login_id = $1 AND member_id = $2::uuid`,
    loginId, memberId,
  );
  return isLocked(rows[0]);
}

/** Opens Mentorship for the rest of this sign-in. */
export async function unlockMentorship(db: Db, memberId: string, loginId: string | undefined): Promise<void> {
  if (!loginId) return;
  await db.$executeRawUnsafe(
    `UPDATE mentorship_locks SET unlocked_at = NOW() WHERE login_id = $1 AND member_id = $2::uuid AND unlocked_at IS NULL`,
    loginId, memberId,
  );
}
