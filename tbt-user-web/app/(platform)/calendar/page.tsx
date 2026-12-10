"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  CalendarDays, CalendarPlus, Check, ChevronLeft, ChevronRight, Clock, Coins, Hourglass, LayoutList, Loader2, Lock,
  MapPin, Navigation, PlayCircle, Share2, Ticket, Users, X,
} from "lucide-react";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import {
  CALENDAR_SEEN_KEY, downloadEventIcs, useCancelPlannerRequest, usePayPlannerEvent, usePlanner, useRequestPlannerEvent, type PayOutcome,
} from "@/lib/hooks/usePlanner";
import type { PlannerEvent, PlannerStatus } from "@/lib/api/services/planner.service";
import { cn } from "@/lib/utils/cn";

// Member calendar (header calendar icon). Parts:
//  • "Your line-up ahead": a swipeable row of the events in the member's plan or requested.
//  • "Upcoming events": a month-by-month timeline, or a month grid. Tap an event to expand it:
//    description, who can attend, the events inside it, seats, price, Request Add-on / Pay /
//    waitlist, directions, add to calendar and share.
//  • "Past events": events the member was part of, with replays and photos.
// Data: GET /api/planner (backend modules/planner, lib/plannerLogic.ts).

const DEFAULTS = {
  calendarTitle: "Calendar",
  calendarUpcomingSuffix: "upcoming",
  calendarForYou: "For you",
  calendarLineupTitle: "Your line-up ahead",
  calendarCurated: "curated",
  calendarUpcomingTitle: "Upcoming events",
  calendarTotal: "total",
  calendarUpcomingHint: "Every gathering on your horizon, in order. Tap any event to expand the details.",
  calendarToday: "Today",
  calendarOngoing: "On now",
  calendarInDays: "in {n}d",
  calendarTomorrow: "Tomorrow",
  calendarEventsInside: "{n} events inside",
  calendarWhatsIncluded: "What's included",
  calendarForYouCount: "{x} of {n} for you",
  calendarWhoCanAttend: "Who can attend",
  calendarAddonAvailable: "Add-on available",
  calendarIncluded: "Included",
  calendarConfirmed: "Confirmed",
  calendarPending: "Pending",
  calendarDeclined: "Not approved",
  calendarWaitlisted: "Waitlisted",
  calendarAwaitingPayment: "Payment due",
  calendarOffered: "Seat offered",
  calendarRequestAddon: "Request Add-on",
  calendarBookFor: "Book · {price}",
  calendarJoinWaitlist: "Join waitlist",
  calendarRequestAgain: "Request again",
  calendarWithdraw: "Withdraw request",
  calendarLeaveWaitlist: "Leave waitlist",
  calendarReleaseSeat: "Release seat",
  calendarPayNow: "Pay {price} to confirm",
  calendarRequestSent: "Request sent. We'll update you shortly.",
  calendarRequestReceived: "We've received your request. You'll receive an update shortly.",
  calendarWaitlistNote: "You're on the waitlist. We'll let you know as soon as a seat opens.",
  calendarHeldNote: "A seat is held for you until {time}. Pay to confirm it.",
  calendarOfferedNote: "A seat opened up for you! Pay by {time} to confirm it.",
  calendarPaidConfirmed: "Payment received. You're confirmed!",
  calendarPaymentCancelled: "Payment cancelled. Your seat is held for a little while if you want to try again.",
  calendarPaymentFailed: "The payment did not go through. You can try again.",
  calendarMovedToWaitlist: "The seats filled up, so you've been added to the waitlist.",
  calendarConfirmedNote: "You're confirmed. See you there!",
  calendarDeclinedNote: "Your request wasn't approved this time.",
  calendarRequestsClosed: "Requests closed",
  calendarRequestBy: "Request by {date}",
  calendarSeatsLeft: "{n} seats left",
  calendarFull: "Full",
  calendarEarnPoints: "Earn {n} coins for attending",
  calendarAttended: "Attended",
  calendarDirections: "Directions",
  calendarAddToCalendar: "Add to calendar",
  calendarGoogleCalendar: "Google Calendar",
  calendarDownloadIcs: "Apple / Outlook (.ics)",
  calendarShare: "Share",
  calendarShareText: "Join me at {title} ({date}) — TBT",
  calendarEmpty: "No upcoming events yet. New gatherings will show up here.",
  calendarLineupEmpty: "Nothing in your line-up yet. Request an add-on below to add it here.",
  calendarError: "Could not load your calendar.",
  calendarRetry: "Try again",
  calendarShowLess: "Show less",
  calendarViewTimeline: "Timeline",
  calendarViewMonth: "Month",
  calendarNoEventsDay: "No events on this day.",
  calendarPastTitle: "Past events",
  calendarPastHint: "Missed something? Catch the replay and photos.",
  calendarWatchReplay: "Watch the replay",
  calendarPhotos: "Photos",
} as const;
type Key = keyof typeof DEFAULTS;
type T = (k: Key, vars?: Record<string, string | number>) => string;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const parts = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m: m - 1, d };
};
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const timeOf = (s: string | null) =>
  s ? new Date(s).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }) : "";
const time12 = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
};

/** "16–19 Dec", "30 Dec – 2 Jan 2027", "20–22 Jan 2027" (year only when not this year). */
function rangeLabel(start: string, end: string, todayYear: number) {
  const a = parts(start), b = parts(end);
  const yr = (y: number) => (y !== todayYear ? ` ${y}` : "");
  if (start === end) return `${a.d} ${MONTHS[a.m]}${yr(a.y)}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[a.m]}${yr(a.y)}`;
  if (a.y === b.y) return `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]}${yr(a.y)}`;
  return `${a.d} ${MONTHS[a.m]}${yr(a.y)} – ${b.d} ${MONTHS[b.m]}${yr(b.y)}`;
}

const GREEN = "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
const AMBER = "bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/30";
const STATUS_STYLE: Record<PlannerStatus, { cls: string; key: Key }> = {
  included: { cls: GREEN, key: "calendarIncluded" },
  confirmed: { cls: GREEN, key: "calendarConfirmed" },
  pending: { cls: AMBER, key: "calendarPending" },
  waitlisted: { cls: AMBER, key: "calendarWaitlisted" },
  awaiting_payment: { cls: AMBER, key: "calendarAwaitingPayment" },
  offered: { cls: AMBER, key: "calendarOffered" },
  declined: { cls: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30", key: "calendarDeclined" },
  addon: { cls: "bg-muted text-muted-foreground border-border", key: "calendarAddonAvailable" },
};
const inPlan = (s: PlannerStatus) => s === "included" || s === "confirmed";
const waiting = (s: PlannerStatus) => s === "pending" || s === "waitlisted" || s === "awaiting_payment" || s === "offered";

export default function CalendarPage() {
  const router = useRouter();
  const { uiStrings } = useSiteConfig();
  const t: T = (k, vars) => {
    let s: string = ((uiStrings as any)?.[k] as string | undefined) ?? DEFAULTS[k];
    for (const [v, val] of Object.entries(vars ?? {})) s = s.replace(`{${v}}`, String(val));
    return s;
  };
  const { data, isLoading, isError, refetch } = usePlanner();
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<"timeline" | "month">("timeline");
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const todayYear = data ? parts(data.today).y : new Date().getFullYear();
  const months = useMemo(() => {
    const groups: { key: string; label: string; events: PlannerEvent[] }[] = [];
    for (const e of data?.events ?? []) {
      // Ongoing events sit under the current month.
      const anchor = e.ongoing && data ? data.today : e.startDate;
      const { y, m } = parts(anchor);
      const key = `${y}-${m}`;
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) {
        g = { key, label: `${MONTHS_LONG[m]}${y !== todayYear ? ` ${y}` : ""}`, events: [] };
        groups.push(g);
      }
      g.events.push(e);
    }
    return groups;
  }, [data, todayYear]);

  // Opening the calendar clears the header's "new" dot.
  useEffect(() => {
    try { localStorage.setItem(CALENDAR_SEEN_KEY, new Date().toISOString()); } catch { /* private mode */ }
  }, []);

  // Deep link: /calendar?event=<id> (reminders, shares) opens that event.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (!data || deepLinked.current) return;
    deepLinked.current = true;
    const id = new URLSearchParams(window.location.search).get("event");
    if (!id) return;
    const top = [...data.events, ...data.past].find((e) => e.id === id || e.children.some((c) => c.id === id));
    if (top) jumpTo(top.id);
  }, [data]);

  const when = (e: PlannerEvent) =>
    e.ongoing ? t("calendarOngoing") : e.daysUntil === 0 ? t("calendarToday") : e.daysUntil === 1 ? t("calendarTomorrow") : t("calendarInDays", { n: e.daysUntil });

  function jumpTo(id: string) {
    setView("timeline");
    setOpenId(id);
    requestAnimationFrame(() => requestAnimationFrame(() => cardRefs.current[id]?.scrollIntoView({ behavior: "smooth", block: "start" })));
  }

  const today = data ? parts(data.today) : null;
  const card = (e: PlannerEvent, past = false) => (
    <EventCard key={e.id} e={e} t={t} todayYear={todayYear} when={past ? "" : when(e)} past={past}
      open={openId === e.id} onToggle={() => setOpenId((o) => (o === e.id ? null : e.id))}
      refCb={(el) => { cardRefs.current[e.id] = el; }} />
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16 pt-4 sm:pt-6">
      {/* Header */}
      <div className="mb-6 flex items-start gap-3">
        <button type="button" onClick={() => router.back()} aria-label="Back"
          className="mt-1 rounded-full p-1.5 text-foreground hover:bg-muted">
          <ChevronLeft size={22} />
        </button>
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">{t("calendarTitle")}</h1>
          {data && <p className="text-sm text-muted-foreground">{data.events.length} {t("calendarUpcomingSuffix")}</p>}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2].map((i) => <div key={i} className="h-60 w-64 shrink-0 animate-pulse rounded-2xl bg-muted" />)}
          </div>
          {[0, 1].map((i) => <div key={i} className="h-72 animate-pulse rounded-2xl bg-muted" />)}
        </div>
      ) : isError || !data ? (
        <div className="py-16 text-center">
          <p className="text-sm text-muted-foreground">{t("calendarError")}</p>
          <button type="button" onClick={() => refetch()} className="mt-3 text-sm font-semibold underline" style={{ color: "var(--color-accent)" }}>
            {t("calendarRetry")}
          </button>
        </div>
      ) : (
        <>
          {/* For you — line-up */}
          <section aria-labelledby="lineup-h" className="mb-8">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{t("calendarForYou")}</p>
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 id="lineup-h" className="text-lg font-bold text-foreground">{t("calendarLineupTitle")}</h2>
              <span className="text-xs text-muted-foreground">{data.lineup.length} {t("calendarCurated")}</span>
            </div>
            {data.lineup.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("calendarLineupEmpty")}</p>
            ) : (
              <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
                {data.lineup.map((e) => {
                  const s = parts(e.startDate), en = parts(e.endDate);
                  const big = e.startDate === e.endDate ? `${s.d}` : `${s.d} - ${en.d}`;
                  const mon = s.m === en.m ? MONTHS[s.m] : `${MONTHS[s.m]} – ${MONTHS[en.m]}`;
                  const st = STATUS_STYLE[e.status];
                  return (
                    <button key={e.id} type="button" onClick={() => jumpTo(e.id)}
                      className="group w-64 shrink-0 snap-start overflow-hidden rounded-2xl border border-border bg-card text-left shadow-sm transition hover:shadow-md">
                      <div className="relative h-32 bg-neutral-700">
                        {e.coverImageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={e.coverImageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/30 to-black/65" />
                        <div className="relative flex h-full flex-col justify-between p-3">
                          <div className="flex items-start justify-between gap-2">
                            <span className="overlay-meta truncate text-[10px] font-semibold tracking-wide">{e.tagLabel ?? ""}</span>
                            <span className="shrink-0 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur">{when(e)}</span>
                          </div>
                          <div>
                            <p className="overlay-text text-4xl font-extrabold leading-none">{big}</p>
                            <p className="overlay-meta mt-1 text-[11px] font-bold uppercase tracking-[0.2em]">{mon}</p>
                          </div>
                        </div>
                      </div>
                      <div className="space-y-1 p-3">
                        <p className="line-clamp-2 text-sm font-bold leading-snug text-foreground">{e.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {rangeLabel(e.startDate, e.endDate, todayYear)}{e.startTime ? ` · ${time12(e.startTime)}` : ""}
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="truncate text-xs text-muted-foreground">{e.city ?? ""}</span>
                          <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold", st.cls)}>
                            {e.children.length && e.status === "addon" ? t("calendarForYouCount", { x: e.forYouCount, n: e.children.length }) : t(st.key)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Upcoming events — timeline or month grid */}
          <section aria-labelledby="upcoming-h">
            <div className="flex items-center justify-between gap-3">
              <h2 id="upcoming-h" className="text-lg font-bold text-foreground">{t("calendarUpcomingTitle")}</h2>
              <div className="flex items-center gap-2">
                <span className="hidden text-xs text-muted-foreground sm:inline">{data.events.length} {t("calendarTotal")}</span>
                <div role="group" aria-label={t("calendarUpcomingTitle")} className="flex rounded-lg border border-border p-0.5">
                  {([["timeline", LayoutList, "calendarViewTimeline"], ["month", CalendarDays, "calendarViewMonth"]] as const).map(([v, Icon, k]) => (
                    <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
                      className={cn("inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition",
                        view === v ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
                      <Icon size={13} /> {t(k)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <p className="mb-5 mt-1 text-sm text-muted-foreground">{t("calendarUpcomingHint")}</p>

            {view === "month" ? (
              <MonthGrid events={data.events} today={data.today} t={t} todayYear={todayYear} onPick={jumpTo} />
            ) : (
              <div className="relative pl-6">
                <span aria-hidden className="absolute bottom-2 left-[7px] top-2 w-px bg-border" />
                {today && (
                  <div className="relative mb-4 flex items-center gap-2">
                    <span aria-hidden className="absolute -left-6 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border-2 border-background ring-2"
                      style={{ background: "var(--color-accent)", ["--tw-ring-color" as any]: "color-mix(in srgb, var(--color-accent) 35%, transparent)" }} />
                    <span className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--color-accent)" }}>
                      {t("calendarToday")} · {today.d} {MONTHS[today.m]}
                    </span>
                  </div>
                )}

                {months.length === 0 && <p className="py-8 text-sm text-muted-foreground">{t("calendarEmpty")}</p>}

                {months.map((g) => (
                  <div key={g.key} className="mb-2">
                    <div className="relative mb-3 flex items-center">
                      <span aria-hidden className="absolute -left-6 top-1/2 h-2.5 w-2.5 -translate-y-1/2 translate-x-[2px] rounded-[3px] bg-foreground" />
                      <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-foreground">{g.label}</h3>
                    </div>
                    <div className="space-y-4">{g.events.map((e) => card(e))}</div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Past events — replays and photos */}
          {data.past.length > 0 && (
            <section aria-labelledby="past-h" className="mt-10">
              <h2 id="past-h" className="text-lg font-bold text-foreground">{t("calendarPastTitle")}</h2>
              <p className="mb-4 text-sm text-muted-foreground">{t("calendarPastHint")}</p>
              <div className="space-y-4">{data.past.map((e) => card(e, true))}</div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** Classic month grid: dots on event days, tap a day to see its events. */
function MonthGrid({ events, today, t, todayYear, onPick }: {
  events: PlannerEvent[]; today: string; t: T; todayYear: number; onPick: (id: string) => void;
}) {
  const td = parts(today);
  const [cursor, setCursor] = useState({ y: td.y, m: td.m });
  const [day, setDay] = useState<string>(today);
  const first = new Date(Date.UTC(cursor.y, cursor.m, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const daysIn = new Date(Date.UTC(cursor.y, cursor.m + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => iso(cursor.y, cursor.m, i + 1))];
  while (cells.length % 7) cells.push(null);
  const on = (d: string) => events.filter((e) => e.startDate <= d && d <= e.endDate);
  const move = (n: number) => setCursor((c) => {
    const m = c.m + n;
    return { y: c.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 };
  });
  const dayEvents = on(day);
  return (
    <div className="rounded-2xl border border-border bg-card p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between">
        <button type="button" onClick={() => move(-1)} aria-label="Previous month" className="rounded-full p-1.5 hover:bg-muted"><ChevronLeft size={18} /></button>
        <p className="text-sm font-bold text-foreground">{MONTHS_LONG[cursor.m]} {cursor.y}</p>
        <button type="button" onClick={() => move(1)} aria-label="Next month" className="rounded-full p-1.5 hover:bg-muted"><ChevronRight size={18} /></button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((w, i) => <span key={i} className="pb-1 text-[10px] font-bold uppercase text-muted-foreground">{w}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const list = on(d);
          const mine = list.some((e) => inPlan(e.status) || e.children.some((c) => inPlan(c.status)));
          const sel = d === day;
          return (
            <button key={i} type="button" onClick={() => setDay(d)} aria-pressed={sel}
              aria-label={`${parts(d).d} ${MONTHS_LONG[parts(d).m]}${list.length ? `, ${list.length}` : ""}`}
              className={cn("relative flex h-10 flex-col items-center justify-center rounded-lg text-sm transition",
                sel ? "bg-foreground text-background" : "hover:bg-muted", d < today && !sel && "text-muted-foreground/60")}>
              <span className={cn(d === today && !sel && "font-extrabold")} style={d === today && !sel ? { color: "var(--color-accent)" } : undefined}>{parts(d).d}</span>
              {list.length > 0 && (
                <span aria-hidden className="absolute bottom-1 h-1.5 w-1.5 rounded-full"
                  style={{ background: mine ? "var(--color-accent)" : sel ? "currentColor" : "hsl(var(--muted-foreground))" }} />
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-4 space-y-2 border-t border-border pt-3">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{rangeLabel(day, day, todayYear)}</p>
        {dayEvents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("calendarNoEventsDay")}</p>
        ) : dayEvents.map((e) => (
          <button key={e.id} type="button" onClick={() => onPick(e.id)}
            className="flex w-full items-center gap-3 rounded-xl border border-border p-2 text-left hover:bg-muted">
            {e.coverImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={e.coverImageUrl} alt="" className="h-12 w-16 shrink-0 rounded-lg object-cover" />
            ) : <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded-lg bg-muted"><CalendarDays size={16} /></span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-foreground">{e.title}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {rangeLabel(e.startDate, e.endDate, todayYear)}{e.startTime ? ` · ${time12(e.startTime)}` : ""}{e.city ? ` · ${e.city}` : ""}
              </span>
            </span>
            <StatusBadge status={e.status} t={t} />
          </button>
        ))}
      </div>
    </div>
  );
}

function StatusBadge({ status, t }: { status: PlannerStatus; t: T }) {
  const st = STATUS_STYLE[status];
  const Icon = inPlan(status) ? Check : status === "pending" ? Clock : status === "declined" ? X
    : status === "waitlisted" ? Hourglass : status === "awaiting_payment" || status === "offered" ? Ticket : Lock;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold", st.cls)}>
      <Icon size={11} /> {t(st.key)}
    </span>
  );
}

function RequestActions({ e, t }: { e: PlannerEvent; t: T }) {
  const request = useRequestPlannerEvent();
  const pay = usePayPlannerEvent();
  const cancel = useCancelPlannerRequest();
  const busy = request.isPending || cancel.isPending || pay.isPending;
  const price = e.priceInr && e.priceInr > 0 ? inr(e.priceInr) : null;

  const afterPay = (out: PayOutcome | null) => {
    if (out === "confirmed") toast.success(t("calendarPaidConfirmed"));
    else if (out === "dismissed") toast(t("calendarPaymentCancelled"));
    else if (out === "failed") toast.error(t("calendarPaymentFailed"));
    else if (out === "waitlisted") toast(t("calendarMovedToWaitlist"));
  };
  const send = async () => {
    try {
      const res = await request.mutateAsync({ eventId: e.id });
      if (res.pay) afterPay(res.pay);
      else if (res.status === "waitlisted") toast.success(t("calendarWaitlistNote"));
      else toast.success(t("calendarRequestSent"));
    } catch (err: any) {
      toast.error(err?.message || "Error");
    }
  };
  const payNow = async () => {
    try { afterPay(await pay.mutateAsync(e.id)); } catch (err: any) { toast.error(err?.message || "Error"); }
  };
  const withdraw = async () => {
    try { await cancel.mutateAsync(e.id); } catch (err: any) { toast.error(err?.message || "Error"); }
  };

  const note = (cls: string, text: string) => (
    <p className={cn("flex items-start gap-2 text-xs font-semibold", cls)}>
      <span aria-hidden className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-current" />{text}
    </p>
  );
  const amber = "text-amber-700 dark:text-amber-400";
  return (
    <div className="space-y-2" onClick={(ev) => ev.stopPropagation()}>
      {e.status === "pending" && note(amber, t("calendarRequestReceived"))}
      {e.status === "waitlisted" && note(amber, t("calendarWaitlistNote"))}
      {e.status === "awaiting_payment" && e.canPay && note(amber, t("calendarHeldNote", { time: timeOf(e.holdUntil) }))}
      {e.status === "offered" && e.canPay && note(amber, t("calendarOfferedNote", { time: timeOf(e.holdUntil) }))}
      {e.status === "confirmed" && note("text-emerald-600 dark:text-emerald-400", t("calendarConfirmedNote"))}
      {e.status === "declined" && note("text-red-600 dark:text-red-400", t("calendarDeclinedNote"))}
      {e.adminNote && (e.status === "confirmed" || e.status === "declined") && (
        <p className="whitespace-pre-line text-xs text-muted-foreground">{e.adminNote}</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {e.canPay && price && (
          <button type="button" disabled={busy} onClick={payNow}
            className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            style={{ background: "var(--color-accent)" }}>
            {pay.isPending && <Loader2 size={14} className="animate-spin" />}{t("calendarPayNow", { price })}
          </button>
        )}
        {e.canRequest && (
          <button type="button" disabled={busy} onClick={send}
            className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background transition hover:opacity-90 disabled:opacity-50">
            {request.isPending && <Loader2 size={14} className="animate-spin" />}
            {e.full ? t("calendarJoinWaitlist") : e.status === "declined" ? t("calendarRequestAgain") : price ? t("calendarBookFor", { price }) : t("calendarRequestAddon")}
          </button>
        )}
        {!e.canRequest && e.requestsClosed && (e.status === "addon" || e.status === "declined") && (
          <span className="text-xs font-semibold text-muted-foreground">{t("calendarRequestsClosed")}</span>
        )}
        {e.canWithdraw && (
          <button type="button" disabled={busy} onClick={withdraw} className="text-xs font-semibold text-muted-foreground underline hover:text-foreground disabled:opacity-50">
            {e.status === "waitlisted" ? t("calendarLeaveWaitlist") : e.status === "pending" ? t("calendarWithdraw") : t("calendarReleaseSeat")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Seats, price, deadline and coins chips for an event. */
function Facts({ e, t, todayYear }: { e: PlannerEvent; t: T; todayYear: number }) {
  const chip = "inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground";
  const showSeats = e.seatsLeft !== null && !inPlan(e.status);
  const showDeadline = e.requestDeadline && !e.requestsClosed && (e.status === "addon" || e.status === "declined");
  if (!showSeats && !(e.priceInr && e.priceInr > 0) && !showDeadline && !(e.points > 0)) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {e.priceInr && e.priceInr > 0 && !inPlan(e.status) ? <span className={chip}><Ticket size={11} />{inr(e.priceInr)}</span> : null}
      {showSeats && (
        <span className={cn(chip, e.full && "text-red-600 dark:text-red-400")}><Users size={11} />
          {e.full ? t("calendarFull") : t("calendarSeatsLeft", { n: e.seatsLeft as number })}
        </span>
      )}
      {showDeadline && <span className={chip}><Clock size={11} />{t("calendarRequestBy", { date: rangeLabel(e.requestDeadline!, e.requestDeadline!, todayYear) })}</span>}
      {e.points > 0 && <span className={chip}><Coins size={11} />{t("calendarEarnPoints", { n: e.points })}</span>}
    </div>
  );
}

/** Directions, add to calendar, share. */
function EventLinks({ e, t, todayYear }: { e: PlannerEvent; t: T; todayYear: number }) {
  const [calOpen, setCalOpen] = useState(false);
  const place = [e.venueAddress, e.city].filter(Boolean).join(", ");
  const mapHref = e.mapUrl || (place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}` : null);
  const ymd = (d: string) => d.replace(/-/g, "");
  const endPlus = new Date(Date.parse(`${e.endDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const gcal = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(e.title)}&dates=${ymd(e.startDate)}/${ymd(endPlus)}${place ? `&location=${encodeURIComponent(place)}` : ""}&details=${encodeURIComponent(`${typeof window !== "undefined" ? window.location.origin : ""}/calendar?event=${e.id}`)}`;
  const share = async () => {
    const url = `${window.location.origin}/calendar?event=${e.id}`;
    const text = t("calendarShareText", { title: e.title, date: rangeLabel(e.startDate, e.endDate, todayYear) });
    if (navigator.share) {
      try { await navigator.share({ title: e.title, text, url }); return; } catch { /* closed */ }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, "_blank", "noopener,noreferrer");
  };
  const btn = "inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted";
  return (
    <div className="flex flex-wrap gap-2" onClick={(ev) => ev.stopPropagation()}>
      {mapHref && <a href={mapHref} target="_blank" rel="noopener noreferrer" className={btn}><Navigation size={13} />{t("calendarDirections")}</a>}
      <div className="relative">
        <button type="button" className={btn} aria-expanded={calOpen} onClick={() => setCalOpen((o) => !o)}><CalendarPlus size={13} />{t("calendarAddToCalendar")}</button>
        {calOpen && (
          <div className="absolute left-0 top-full z-10 mt-1 w-56 overflow-hidden rounded-xl border border-border bg-card shadow-lg">
            <a href={gcal} target="_blank" rel="noopener noreferrer" onClick={() => setCalOpen(false)} className="block px-3 py-2 text-sm hover:bg-muted">{t("calendarGoogleCalendar")}</a>
            <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={() => { setCalOpen(false); void downloadEventIcs(e.id).catch((err) => toast.error(err?.message || "Error")); }}>
              {t("calendarDownloadIcs")}
            </button>
          </div>
        )}
      </div>
      <button type="button" className={btn} onClick={share}><Share2 size={13} />{t("calendarShare")}</button>
    </div>
  );
}

function EventCard({ e, t, todayYear, when, open, onToggle, refCb, past }: {
  e: PlannerEvent; t: T; todayYear: number; when: string; open: boolean; onToggle: () => void;
  refCb: (el: HTMLDivElement | null) => void; past: boolean;
}) {
  const muted = e.status === "addon" && e.children.length === 0;
  const dot = inPlan(e.status) ? "var(--color-accent)" : waiting(e.status) ? "#f59e0b" : "hsl(var(--muted-foreground))";
  const photos = e.photoUrls ?? [];
  return (
    <div ref={refCb} className="relative scroll-mt-24">
      {!past && <span aria-hidden className="absolute -left-6 top-5 h-2.5 w-2.5 translate-x-[2px] rounded-full" style={{ background: dot }} />}
      <div
        role="button" tabIndex={0} aria-expanded={open} onClick={onToggle}
        onKeyDown={(ev) => { if ((ev.key === "Enter" || ev.key === " ") && ev.target === ev.currentTarget) { ev.preventDefault(); onToggle(); } }}
        className={cn("overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition hover:shadow-md cursor-pointer",
          open && "ring-1 ring-[color-mix(in_srgb,var(--color-accent)_35%,transparent)]")}
      >
        {e.coverImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={e.coverImageUrl} alt="" className={cn("w-full object-cover", past ? "h-32 sm:h-40" : "h-44 sm:h-56")} loading="lazy" />
        ) : (
          <div className="flex h-24 items-center justify-center" style={{ background: "color-mix(in srgb, var(--color-accent) 12%, transparent)" }}>
            <CalendarDays size={28} style={{ color: "var(--color-accent)" }} />
          </div>
        )}
        <div className="space-y-2.5 p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {e.children.length > 0 && (
              <span className="rounded-full px-2 py-0.5 text-[11px] font-bold"
                style={{ background: "color-mix(in srgb, var(--color-accent) 14%, transparent)", color: "var(--color-accent)" }}>
                {t("calendarEventsInside", { n: e.children.length })}
              </span>
            )}
            {e.tagLabel && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{e.tagLabel}</span>}
            {e.attended && <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold", GREEN)}><Check size={11} />{t("calendarAttended")}</span>}
            {e.children.length === 0 && !past && <StatusBadge status={e.status} t={t} />}
          </div>
          <h4 className={cn("text-lg font-bold leading-snug sm:text-xl", muted ? "text-muted-foreground" : "text-foreground")}>{e.title}</h4>
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
            <span className="font-semibold text-foreground">{rangeLabel(e.startDate, e.endDate, todayYear)}</span>
            {e.startTime && <><span className="text-muted-foreground">·</span><span className="text-muted-foreground">{time12(e.startTime)}</span></>}
            {e.city && <><span className="text-muted-foreground">·</span><span className="inline-flex items-center gap-1 text-muted-foreground"><MapPin size={12} />{e.city}</span></>}
            {when && <><span className="text-muted-foreground">·</span><span className="font-semibold" style={{ color: "var(--color-accent)" }}>{when}</span></>}
          </p>
          {!past && <Facts e={e} t={t} todayYear={todayYear} />}
          {e.description && (
            <p className={cn("whitespace-pre-line text-sm text-muted-foreground", !open && "line-clamp-2")}>{e.description}</p>
          )}
          {open && e.audienceNote && (
            <p className="whitespace-pre-line text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{t("calendarWhoCanAttend")}: </span>{e.audienceNote}
            </p>
          )}
          {open && e.venueAddress && (
            <p className="flex items-start gap-1.5 whitespace-pre-line text-sm text-muted-foreground"><MapPin size={14} className="mt-0.5 shrink-0" />{e.venueAddress}</p>
          )}

          {past && (e.recordingUrl || photos.length > 0) && (
            <div className="space-y-2" onClick={(ev) => ev.stopPropagation()}>
              {e.recordingUrl && (
                <a href={e.recordingUrl} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-white" style={{ background: "var(--color-accent)" }}>
                  <PlayCircle size={15} />{t("calendarWatchReplay")}
                </a>
              )}
              {photos.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{t("calendarPhotos")}</p>
                  <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                    {(open ? photos : photos.slice(0, 4)).map((p) => (
                      <a key={p} href={p} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p} alt="" loading="lazy" className="aspect-square w-full object-cover transition hover:scale-105" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {e.children.length > 0 && (open || e.forYouCount > 0) && !past && (
            <div className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{t("calendarWhatsIncluded")}</p>
                <p className="text-[11px] text-muted-foreground">{t("calendarForYouCount", { x: e.forYouCount, n: e.children.length })}</p>
              </div>
              <ol className="space-y-2">
                {e.children.map((c, i) => (
                  <li key={c.id} className="rounded-xl border border-border bg-background/60 p-3">
                    <div className="flex gap-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold"
                        style={{ background: "color-mix(in srgb, var(--color-accent) 14%, transparent)", color: "var(--color-accent)" }}>{i + 1}</span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {c.status === "addon" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                            <Lock size={10} />{t("calendarAddonAvailable")}
                          </span>
                        )}
                        <p className={cn("text-sm font-bold", c.status === "addon" ? "text-muted-foreground" : "text-foreground")}>{c.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {[c.tagLabel, (c.startDate !== e.startDate || c.endDate !== e.endDate) ? rangeLabel(c.startDate, c.endDate, todayYear) : null,
                            c.startTime ? time12(c.startTime) : null, c.city !== e.city ? c.city : null].filter(Boolean).join(" · ")}
                        </p>
                        {open && c.description && <p className="whitespace-pre-line text-xs text-muted-foreground">{c.description}</p>}
                        {open && <Facts e={c} t={t} todayYear={todayYear} />}
                        {c.status !== "addon" && <StatusBadge status={c.status} t={t} />}
                        {open && <RequestActions e={c} t={t} />}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {!past && e.children.length === 0 && (e.status !== "addon" || open || e.canRequest) && e.status !== "included" && <RequestActions e={e} t={t} />}
          {open && !past && <EventLinks e={e} t={t} todayYear={todayYear} />}
          {open && (
            <button type="button" onClick={(ev) => { ev.stopPropagation(); onToggle(); }} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
              {t("calendarShowLess")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
