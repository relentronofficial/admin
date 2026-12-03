// Shared look and helpers for the ZRM page on /home.
import type { ZrmDay } from "@/lib/api/services/home.service";

export const accent = { background: "var(--color-accent, #c70000)" };
export const H2 = "text-[30px] sm:text-[38px] leading-tight font-extrabold text-balance";
export const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
export const BTN = `inline-flex items-center justify-center gap-2 min-h-12 px-6 rounded-lg text-[16px] font-bold ${FOCUS}`;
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
    `DESCRIPTION:${esc("The Zoom link opens on your Tamil Business Tribe home page 15 minutes before the start.")}`,
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`;
}

