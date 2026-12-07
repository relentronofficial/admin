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
 * Once it becomes a platform member (submits onboarding or an admin approves
 * it) it is a full member like any other.
 */
export function isCourseOnlyMember(
  m: (HomeMemberFacts & { signupSource?: string | null; batchId?: string | null }) | null | undefined,
): boolean {
  if (!m || m.signupSource !== 'home') return false;
  if (isMentorshipMember(m)) return false;
  return !isPlatformMember(m);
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
