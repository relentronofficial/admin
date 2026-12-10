"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { CalendarDays, Check, ChevronLeft, Clock, Loader2, Lock, MapPin, X } from "lucide-react";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import { useCancelPlannerRequest, usePlanner, useRequestPlannerEvent } from "@/lib/hooks/usePlanner";
import type { PlannerEvent, PlannerStatus } from "@/lib/api/services/planner.service";
import { cn } from "@/lib/utils/cn";

// Member calendar (header calendar icon). Two parts:
//  • "Your line-up ahead": a swipeable row of the events in the member's plan or requested.
//  • "Upcoming events": every upcoming event on a month-by-month timeline. Tap one to expand
//    it: description, who can attend, the events inside it, and Request Add-on.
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
  calendarRequestAddon: "Request Add-on",
  calendarRequestAgain: "Request again",
  calendarWithdraw: "Withdraw request",
  calendarRequestSent: "Request sent. We'll update you shortly.",
  calendarRequestReceived: "We've received your request. You'll receive an update shortly.",
  calendarConfirmedNote: "You're confirmed. See you there!",
  calendarDeclinedNote: "Your request wasn't approved this time.",
  calendarEmpty: "No upcoming events yet. New gatherings will show up here.",
  calendarLineupEmpty: "Nothing in your line-up yet. Request an add-on below to add it here.",
  calendarError: "Could not load your calendar.",
  calendarRetry: "Try again",
  calendarShowLess: "Show less",
} as const;
type Key = keyof typeof DEFAULTS;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const parts = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m: m - 1, d };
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

const STATUS_STYLE: Record<PlannerStatus, { cls: string; key: Key }> = {
  included: { cls: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30", key: "calendarIncluded" },
  confirmed: { cls: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30", key: "calendarConfirmed" },
  pending: { cls: "bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/30", key: "calendarPending" },
  declined: { cls: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30", key: "calendarDeclined" },
  addon: { cls: "bg-muted text-muted-foreground border-border", key: "calendarAddonAvailable" },
};

export default function CalendarPage() {
  const router = useRouter();
  const { uiStrings } = useSiteConfig();
  const t = (k: Key, vars?: Record<string, string | number>) => {
    let s: string = ((uiStrings as any)?.[k] as string | undefined) ?? DEFAULTS[k];
    for (const [v, val] of Object.entries(vars ?? {})) s = s.replace(`{${v}}`, String(val));
    return s;
  };
  const { data, isLoading, isError, refetch } = usePlanner();
  const [openId, setOpenId] = useState<string | null>(null);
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

  const when = (e: PlannerEvent) =>
    e.ongoing ? t("calendarOngoing") : e.daysUntil === 0 ? t("calendarToday") : e.daysUntil === 1 ? t("calendarTomorrow") : t("calendarInDays", { n: e.daysUntil });

  const jumpTo = (id: string) => {
    setOpenId(id);
    requestAnimationFrame(() => cardRefs.current[id]?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const today = data ? parts(data.today) : null;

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
                  const big = e.startDate === e.endDate ? `${s.d}` : s.m === en.m && s.y === en.y ? `${s.d} - ${en.d}` : `${s.d} - ${en.d}`;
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
                        <p className="text-xs text-muted-foreground">{rangeLabel(e.startDate, e.endDate, todayYear)}</p>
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

          {/* Upcoming events — timeline */}
          <section aria-labelledby="upcoming-h">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="upcoming-h" className="text-lg font-bold text-foreground">{t("calendarUpcomingTitle")}</h2>
              <span className="text-xs text-muted-foreground">{data.events.length} {t("calendarTotal")}</span>
            </div>
            <p className="mb-5 text-sm text-muted-foreground">{t("calendarUpcomingHint")}</p>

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
                  <div className="space-y-4">
                    {g.events.map((e) => (
                      <EventCard key={e.id} e={e} t={t} todayYear={todayYear} when={when(e)}
                        open={openId === e.id} onToggle={() => setOpenId((o) => (o === e.id ? null : e.id))}
                        refCb={(el) => { cardRefs.current[e.id] = el; }} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

type T = (k: Key, vars?: Record<string, string | number>) => string;

function StatusBadge({ status, t }: { status: PlannerStatus; t: T }) {
  const st = STATUS_STYLE[status];
  const Icon = status === "included" || status === "confirmed" ? Check : status === "pending" ? Clock : status === "declined" ? X : Lock;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold", st.cls)}>
      <Icon size={11} /> {t(st.key)}
    </span>
  );
}

function RequestActions({ e, t }: { e: PlannerEvent; t: T }) {
  const request = useRequestPlannerEvent();
  const cancel = useCancelPlannerRequest();
  const busy = request.isPending || cancel.isPending;
  const send = async () => {
    try {
      await request.mutateAsync({ eventId: e.id });
      toast.success(t("calendarRequestSent"));
    } catch (err: any) {
      toast.error(err?.message || "Error");
    }
  };
  const withdraw = async () => {
    try { await cancel.mutateAsync(e.id); } catch (err: any) { toast.error(err?.message || "Error"); }
  };
  return (
    <div className="space-y-2" onClick={(ev) => ev.stopPropagation()}>
      {e.status === "pending" && (
        <p className="flex items-start gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
          <span aria-hidden className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />{t("calendarRequestReceived")}
        </p>
      )}
      {e.status === "confirmed" && (
        <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">{t("calendarConfirmedNote")}</p>
      )}
      {e.status === "declined" && (
        <p className="text-xs font-semibold text-red-600 dark:text-red-400">{t("calendarDeclinedNote")}</p>
      )}
      {e.adminNote && (e.status === "confirmed" || e.status === "declined") && (
        <p className="text-xs text-muted-foreground whitespace-pre-line">{e.adminNote}</p>
      )}
      {e.canRequest && (
        <button type="button" disabled={busy} onClick={send}
          className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background transition hover:opacity-90 disabled:opacity-50">
          {request.isPending && <Loader2 size={14} className="animate-spin" />}
          {e.status === "declined" ? t("calendarRequestAgain") : t("calendarRequestAddon")}
        </button>
      )}
      {e.status === "pending" && (
        <button type="button" disabled={busy} onClick={withdraw} className="text-xs font-semibold text-muted-foreground underline hover:text-foreground disabled:opacity-50">
          {t("calendarWithdraw")}
        </button>
      )}
    </div>
  );
}

function EventCard({ e, t, todayYear, when, open, onToggle, refCb }: {
  e: PlannerEvent; t: T; todayYear: number; when: string; open: boolean; onToggle: () => void; refCb: (el: HTMLDivElement | null) => void;
}) {
  const muted = e.status === "addon" && e.children.length === 0;
  const dot = e.status === "included" || e.status === "confirmed" ? "var(--color-accent)" : e.status === "pending" ? "#f59e0b" : "hsl(var(--muted-foreground))";
  return (
    <div ref={refCb} className="relative scroll-mt-24">
      <span aria-hidden className="absolute -left-6 top-5 h-2.5 w-2.5 translate-x-[2px] rounded-full" style={{ background: dot }} />
      <div
        role="button" tabIndex={0} aria-expanded={open} onClick={onToggle}
        onKeyDown={(ev) => { if ((ev.key === "Enter" || ev.key === " ") && ev.target === ev.currentTarget) { ev.preventDefault(); onToggle(); } }}
        className={cn("overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition hover:shadow-md cursor-pointer",
          open && "ring-1 ring-[color-mix(in_srgb,var(--color-accent)_35%,transparent)]")}
      >
        {e.coverImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={e.coverImageUrl} alt="" className="h-44 w-full object-cover sm:h-56" loading="lazy" />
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
            {e.children.length === 0 && <StatusBadge status={e.status} t={t} />}
          </div>
          <h4 className={cn("text-lg font-bold leading-snug sm:text-xl", muted ? "text-muted-foreground" : "text-foreground")}>{e.title}</h4>
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
            <span className="font-semibold text-foreground">{rangeLabel(e.startDate, e.endDate, todayYear)}</span>
            {e.city && <><span className="text-muted-foreground">·</span><span className="inline-flex items-center gap-1 text-muted-foreground"><MapPin size={12} />{e.city}</span></>}
            <span className="text-muted-foreground">·</span>
            <span className="font-semibold" style={{ color: "var(--color-accent)" }}>{when}</span>
          </p>
          {e.description && (
            <p className={cn("whitespace-pre-line text-sm text-muted-foreground", !open && "line-clamp-2")}>{e.description}</p>
          )}
          {open && e.audienceNote && (
            <p className="whitespace-pre-line text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{t("calendarWhoCanAttend")}: </span>{e.audienceNote}
            </p>
          )}

          {e.children.length > 0 && (open || e.forYouCount > 0) && (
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
                          {[c.tagLabel, (c.startDate !== e.startDate || c.endDate !== e.endDate) ? rangeLabel(c.startDate, c.endDate, todayYear) : null, c.city !== e.city ? c.city : null].filter(Boolean).join(" · ")}
                        </p>
                        {open && c.description && <p className="whitespace-pre-line text-xs text-muted-foreground">{c.description}</p>}
                        {c.status !== "addon" && <StatusBadge status={c.status} t={t} />}
                        {open && <RequestActions e={c} t={t} />}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {e.children.length === 0 && (e.status !== "addon" || open || e.canRequest) && e.status !== "included" && <RequestActions e={e} t={t} />}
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
