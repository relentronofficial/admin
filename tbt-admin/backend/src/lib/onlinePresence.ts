// Who is online right now, for the admin panel.
//
// "Online" = the member did something in the web or app within the last few
// minutes: members.last_active_at, written on every authenticated request and by
// the once-a-minute heartbeat (lib/memberActivity.ts). It lives in the database,
// so it is the same on every backend replica — unlike the socket presence map in
// plugins/socket.ts, which only knows the sockets of its own instance.
// The member Overview's green dot uses the same 3-minute window.

export const ONLINE_WINDOW_MS = 3 * 60_000;

type When = Date | string | null | undefined;

const toMs = (v: When): number | null => {
  if (v == null) return null;
  const ms = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
};

/** Anyone active at or after this instant is online. */
export function onlineCutoff(now: Date): Date {
  return new Date(now.getTime() - ONLINE_WINDOW_MS);
}

export function isOnlineNow(lastActiveAt: When, now: Date): boolean {
  const ms = toMs(lastActiveAt);
  return ms != null && ms >= now.getTime() - ONLINE_WINDOW_MS;
}

/** The latest sign of life: last activity or last socket disconnect, whichever is later (ISO). */
export function lastSeenOf(lastActiveAt: When, lastSeenAt: When): string | null {
  const a = toMs(lastActiveAt);
  const b = toMs(lastSeenAt);
  if (a == null && b == null) return null;
  return new Date(Math.max(a ?? -Infinity, b ?? -Infinity)).toISOString();
}

/** Clamp for the online list's ?limit. */
export function clampOnlineLimit(v: unknown): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 200) : 50;
}
