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
  m: (HomeMemberFacts & { signupSource?: string | null }) | null | undefined,
): boolean {
  if (!m || m.signupSource !== 'home') return false;
  return !isPlatformMember(m);
}
