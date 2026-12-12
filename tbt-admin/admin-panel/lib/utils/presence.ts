// "Last seen" wording for the admin's online indicators (rule: backend lib/onlinePresence.ts).

export function lastSeenLabel(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "Never seen";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Never seen";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "Last seen just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `Last seen ${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `Last seen ${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `Last seen ${d}d ago`;
  return `Last seen ${new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`;
}

/** Full timestamp for a tooltip, in IST. */
export function lastSeenExact(iso: string | null | undefined): string {
  if (!iso) return "No activity recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "No activity recorded";
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) + " IST";
}
