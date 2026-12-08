/**
 * Pages behind the Mentorship password prompt (components/guards/MentorshipLockGate).
 * Kept in sync with MENTORSHIP_PATHS in the backend's lib/mentorshipLock.ts.
 */
export const MENTORSHIP_PATHS = ["/mentorship", "/batch-program"];

export function isMentorshipPath(pathname: string): boolean {
  return MENTORSHIP_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const MENTORSHIP_PASSWORD_MIN = 6;
