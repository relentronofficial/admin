/**
 * Who counts as a TBT member when signing in on /home (modules/home).
 *
 * A member is someone who submitted the onboarding form, or a member an admin
 * already approved (older members added before the form existed are `active`
 * without ever submitting it). Everyone else who signs in on /home is a regular
 * /home user: they get only the /home page, never a member session.
 * Blocked accounts (inactive / suspended / paused) are refused before this.
 */
export interface HomeMemberFacts {
  status: string;
  verificationStatus?: string | null;
  onboardingSubmittedAt?: Date | string | null;
}

const SUBMITTED_STATES = ['under_review', 'verified', 'changes_requested'];

export function isPlatformMember(m: HomeMemberFacts | null | undefined): boolean {
  if (!m) return false;
  if (m.status === 'active') return true;
  if (m.status !== 'pending') return false;
  return !!m.onboardingSubmittedAt || SUBMITTED_STATES.includes(m.verificationStatus ?? '');
}

/**
 * A member account the /home sign-in created (members.signup_source = 'home')
 * sees Courses and Community only: no Mentorship or the rest of the platform.
 * Mentorship opens once they attended all 3 days of the Zero Rupee Marketing
 * workshop (zrmAttended), or an admin puts them in a mentorship batch or
 * approves them (status 'active'). Submitting the onboarding form alone does
 * not open it.
 */
export function isCourseOnlyMember(
  m: (HomeMemberFacts & { signupSource?: string | null; batchId?: string | null; zrmAttended?: boolean }) | null | undefined,
): boolean {
  if (!m || m.signupSource !== 'home') return false;
  if (isMentorshipMember(m) || m.status === 'active' || m.zrmAttended) return false;
  return true;
}

/**
 * A /home user who then signed up on /signup (members.signup_source =
 * 'home_signup', set by user-auth completePendingRegistration). They are a
 * member now and go through the onboarding form, but keep the Courses and
 * Community access they had until an admin approves them (status 'active').
 */
export function keepsCourseAccess(m: { signupSource?: string | null; status?: string | null } | null | undefined): boolean {
  return !!m && m.signupSource === 'home_signup' && m.status === 'pending';
}

/** Whether isCourseOnlyMember still needs the ZRM attendance to decide (saves the query otherwise). */
export function needsZrmAttendance(
  m: { signupSource?: string | null; batchId?: string | null; status?: string | null } | null | undefined,
): boolean {
  return !!m && m.signupSource === 'home' && !m.batchId && m.status !== 'active';
}

/**
 * Enrolled in the mentorship program: an admin assigned the member a batch.
 * On /home they skip the questions and go straight to the full app
 * (/mentorship). The usual onboarding gate still applies there: a pending
 * member who has not filled the onboarding form is sent to it, then waits for
 * admin approval as before; approved members go straight in.
 */
export function isMentorshipMember(m: { batchId?: string | null } | null | undefined): boolean {
  return !!m?.batchId;
}

type Db = { $queryRawUnsafe: (...a: any[]) => Promise<any> };

/**
 * Attended every day of one Zero Rupee Marketing run: answered "Yes, I attended"
 * or an admin marked them attended (verified), for all 3 days. `phones` is every
 * stored form of the member's number (phoneLookupVariants); ZRM keys by E.164.
 */
export async function zrmAttendedAllDays(db: Db, phones: string[], dayCount = 3): Promise<boolean> {
  if (!phones.length) return false;
  const rows = await db.$queryRawUnsafe(
    `SELECT 1 FROM zrm_progress p JOIN zrm_days d ON d.id = p.day_id
      WHERE p.phone_e164 = ANY($1::text[]) AND (p.answer = 'yes' OR p.verified)
      GROUP BY d.run_id HAVING COUNT(DISTINCT d.day_number) >= $2 LIMIT 1`,
    phones, dayCount,
  );
  return rows.length > 0;
}
