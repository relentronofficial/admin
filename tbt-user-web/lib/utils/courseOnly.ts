import type { NavMenuEntry } from "./navOrder";

// Members whose account the /home sign-in created (`me.courseOnly`, set by the
// backend: lib/homeMember.ts isCourseOnlyMember) get Courses and Community only.
// No Mentorship or the rest of the platform until they become a full member.

/** Where a course-only member lands, and where a page they can't use sends them. */
export const COURSE_ONLY_HOME = "/courses";

const NAV_HREFS = ["/courses", "/community"] as const;
const FALLBACK_LABELS: Record<(typeof NAV_HREFS)[number], string> = { "/courses": "Courses", "/community": "Community" };

/** Pages a course-only member may open: their two menus plus what those link to. */
const ALLOWED = ["/courses", "/learning", "/community", "/profile", "/notifications", "/messages", "/support"];

export function courseOnlyAllows(pathname: string): boolean {
  return ALLOWED.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** The menu for a course-only member: Courses and Community, with the admin's labels when it has them. */
export function courseOnlyMenu(navMenu: NavMenuEntry[]): NavMenuEntry[] {
  return NAV_HREFS.map(
    (href) => navMenu.find((n) => n.href === href) ?? { id: `course-only:${href}`, href, label: FALLBACK_LABELS[href] },
  );
}
