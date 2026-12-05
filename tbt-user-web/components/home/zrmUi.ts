// Shared look and helpers for the ZRM workshop page (the ZRM course's /courses/:id).
// Colours come from the site theme tokens, so the page follows light and dark mode.
import type { ZrmDay } from "@/lib/api/services/home.service";

/** Filled accent (buttons, badges): white text on the brand red. */
export const accent = { background: "var(--color-accent, #c70000)", color: "#ffffff" };
/** A card tinted with the accent, readable in both themes. */
export const accentWash = (pct = 16) => ({
  background: `linear-gradient(150deg, color-mix(in srgb, var(--color-accent, #c70000) ${pct}%, var(--color-bg-surface, #111)) 0%, var(--color-bg-surface, #111) 85%)`,
});
export const TEXT = "text-[var(--color-text-primary)]";
export const MUTED = "text-[var(--color-text-secondary)]";
export const SUBTLE = "text-[var(--color-text-subtle)]";
export const LINE = "border-[var(--color-border-strong)]";
export const BAND = "bg-[var(--color-surface-overlay)]";
export const HOVER = "hover:bg-[var(--color-surface-overlay-md)]";
export const CARD = `rounded-2xl border ${LINE} bg-[var(--color-bg-surface)]`;
export const EYEBROW = `text-[12px] font-bold uppercase tracking-widest ${MUTED}`;
export const H1 = "text-[30px] sm:text-[40px] lg:text-[46px] leading-[1.08] font-black text-balance break-words";
export const H2 = "text-[24px] sm:text-[30px] leading-tight font-extrabold text-balance";
export const SECTION = "mx-auto max-w-6xl px-4 sm:px-6 py-10 lg:py-14";
export const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent,#c70000)]";
export const BTN = `inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-lg text-[15px] font-bold ${FOCUS}`;
/** Secondary button: outlined, theme text. */
export const BTN_GHOST = `${BTN} border ${LINE} ${HOVER}`;

/** Adds autoplay to a Bunny / YouTube embed link, for players that load on tap. */
export function withAutoplay(src: string): string {
  try {
    const u = new URL(src);
    u.searchParams.set("autoplay", u.hostname.includes("youtube") ? "1" : "true");
    return u.toString();
  } catch {
    return src;
  }
}
export const JOIN_EARLY_MS = 15 * 60_000;

export const ist = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...o });
export const dayDate = (iso: string) => ist(iso, { weekday: "long", day: "numeric", month: "long" });
export const time = (iso: string) => ist(iso, { hour: "numeric", minute: "2-digit" });

export function until(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  if (d > 0) return `${d} day${d > 1 ? "s" : ""}${h ? ` ${h} hr` : ""}`;
  if (h > 0) return `${h} hr${min ? ` ${min} min` : ""}`;
  return `${min} min`;
}

/** What the countdown points at: the day running now, else the next day still to start. */
export interface ZrmNextSession {
  dayNumber: number;
  live: boolean;
  /** Epoch ms: the day's end while live, else its start. */
  target: number;
}

/**
 * The session the countdown should show at `now` (server time, epoch ms).
 * A day that is running wins; otherwise the earliest day that has not started.
 * Null once every dated day has ended (or no day has dates yet).
 */
export function nextSession(days: Pick<ZrmDay, "dayNumber" | "startsAt" | "endsAt">[], now: number): ZrmNextSession | null {
  const dated = days
    .filter((d) => d.startsAt && d.endsAt)
    .map((d) => ({ dayNumber: d.dayNumber, start: new Date(d.startsAt!).getTime(), end: new Date(d.endsAt!).getTime() }))
    .filter((d) => Number.isFinite(d.start) && Number.isFinite(d.end))
    .sort((a, b) => a.start - b.start);
  const live = dated.find((d) => d.start <= now && now < d.end);
  if (live) return { dayNumber: live.dayNumber, live: true, target: live.end };
  const next = dated.find((d) => d.start > now);
  return next ? { dayNumber: next.dayNumber, live: false, target: next.start } : null;
}

/** Whole days, hours, minutes and seconds left in `ms` (never negative). */
export function countdownParts(ms: number): { days: number; hours: number; minutes: number; seconds: number } {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { days: Math.floor(s / 86_400), hours: Math.floor((s % 86_400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
}

/** A calendar file for the day, made in the browser. */
export function icsHref(title: string, day: ZrmDay): string | null {
  if (!day.startsAt || !day.endsAt) return null;
  const f = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = (s: string) => s.replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
  const body = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tamil Business Tribe//ZRM//EN", "BEGIN:VEVENT",
    `UID:zrm-day-${day.dayNumber}-${f(day.startsAt)}@tamilbusinesstribe.com`,
    `DTSTAMP:${f(new Date().toISOString())}`, `DTSTART:${f(day.startsAt)}`, `DTEND:${f(day.endsAt)}`,
    `SUMMARY:${esc(`${title} – Day ${day.dayNumber}`)}`,
    `DESCRIPTION:${esc("The Zoom link opens on the workshop page in Tamil Business Tribe 15 minutes before the start.")}`,
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`;
}

