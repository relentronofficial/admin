"use client";

import { useEffect } from "react";
import { notFound, usePathname, useRouter } from "next/navigation";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import { firstEnabledHref, isPathDisabled } from "@/lib/utils/navAccess";
import { useMe } from "@/lib/hooks/useUser";
import { COURSE_ONLY_HOME, courseOnlyAllows } from "@/lib/utils/courseOnly";

/**
 * Blocks direct visits to pages the admin disabled in Admin → Navigation (a hidden
 * nav item, or a hidden Platform Section). The member is sent to the first enabled
 * nav item — the same page the navbar logo links to; if nothing is enabled, the
 * app's not-found page is shown.
 *
 * Rendered in (platform)/layout.tsx around page content. Auth is client-side in
 * this app (middleware can't see the cookies), so this runs client-side too and
 * re-evaluates whenever SiteConfigContext refreshes the nav.
 *
 * A course-only member (account made by the /home sign-in) may open Courses,
 * Community and the pages they link to; anything else (Mentorship, …) sends
 * them to /courses.
 */
export function NavAccessGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { nav, hiddenHrefs, hiddenMenuKeys } = useSiteConfig();

  const { data: me } = useMe();
  const cfg = { nav, hiddenHrefs, hiddenMenuKeys };
  const courseOnlyBlocked = !!(me as any)?.courseOnly && !courseOnlyAllows(pathname);
  const disabled = courseOnlyBlocked || isPathDisabled(pathname, cfg);
  const fallback = courseOnlyBlocked ? COURSE_ONLY_HOME : disabled ? firstEnabledHref(cfg) : null;

  useEffect(() => {
    if (disabled && fallback) router.replace(fallback);
  }, [disabled, fallback, router]);

  if (!disabled) return <>{children}</>;
  if (!fallback) notFound();
  // Render nothing while the redirect happens — the disabled page never paints.
  return null;
}
