"use client";

import type { QueryClient } from "@tanstack/react-query";
import apiClient, { markSessionRevoked } from "@/lib/api/client";

/** The sign-in page members return to: mobile number + WhatsApp code. */
export const SIGN_IN_PATH = "/home";

/**
 * Ends every sign-in this browser holds: the member session (tbt_access /
 * tbt_refresh) and the /home sign-in (tbt_home). Ending only the first leaves
 * /home able to start a new member session on its own, so the person would be
 * signed straight back in without a code.
 */
export async function endAllSessions(): Promise<void> {
  await Promise.allSettled([
    apiClient.post("/api/user-auth/logout", {}),
    fetch("/api/home/logout", { method: "POST", credentials: "same-origin", keepalive: true }),
  ]);
  markSessionRevoked(); // stops token refresh until the page unloads
}

/** Signs out and opens the /home sign-in form. */
export async function signOut(queryClient?: QueryClient): Promise<void> {
  await endAllSessions();
  queryClient?.clear();
  // A full page load drops all in-memory state (and the socket) with the session.
  window.location.replace(SIGN_IN_PATH);
}
