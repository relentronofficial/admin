"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { CalendarPlus, Check, ChevronDown, ExternalLink, Gift, ListChecks, Lock, PlayCircle, Users, Video } from "lucide-react";
import type { ZrmBonusVideo, ZrmDay, ZrmView } from "@/lib/api/services/home.service";
import { ZRM_BONUS, ZRM_COMPLETION_BONUS } from "./zrmContent";
import {
  accent, accentWash, BAND, BTN, BTN_GHOST, CARD, dayDate, EYEBROW, FOCUS, H1, H2, HOVER, icsHref, ist, JOIN_EARLY_MS, LINE,
  MUTED, SECTION, SUBTLE, time, until,
} from "./zrmUi";
import {
  nextDay, ZrmBonus, ZrmComingSoonDays, ZrmCountdown, ZrmFaq, ZrmFinished, ZrmJourney, ZrmMentor, ZrmNextUp, ZrmOutcomes,
  ZrmPrep, ZrmSupport, ZrmTestimonials, ZrmVideo, type ZrmTestimonial,
} from "./ZrmSections";

export { ZrmCountdown } from "./ZrmSections";

// The ZRM (Zero Rupee Marketing) 3-day workshop, shown on its course page
// (/courses/:id of the ₹499 ZRM course). The server decides each day's state and
// only sends the links that state allows.
//
// Two layouts:
//  - Before buying (`hasAccess: false`): a sales page — hero with the price,
//    preview video, outcomes, the 3-day agenda, bonus, mentor, testimonials,
//    FAQ — and a pay bar that stays on screen on phones.
//  - After buying: a learner view — what to do now, progress, the days (only
//    the current one open), tasks to tick off, and the rest folded away.

const isCompleted = (d: ZrmDay) => d.state === "done" || d.state === "recording_pending";

const STATUS: Record<ZrmDay["state"], string> = {
  locked: "Locked",
  upcoming: "Coming up",
  live: "Live now",
  ask: "Session ended",
  done: "Completed",
  recording_pending: "Completed",
};

function StatusPill({ day }: { day: ZrmDay }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-bold whitespace-nowrap ${day.state === "live" ? "" : `border ${LINE}`}`}
      style={day.state === "live" ? accent : undefined}
    >
      {day.state === "locked" && <Lock size={12} aria-hidden />}
      {isCompleted(day) && <Check size={12} aria-hidden />}
      {STATUS[day.state]}
    </span>
  );
}

/** One recording player, loaded on tap. */
function Recording({ day }: { day: ZrmDay }) {
  const n = day.dayNumber;
  if (day.recordingEmbedUrl) {
    return (
      <div>
        <p className={`mb-2 text-[15px] ${MUTED}`}>{`Day ${n} recording`}</p>
        <ZrmVideo src={day.recordingEmbedUrl} title={`${day.title} recording`} />
        {day.answer === "no" && day.zoomRecordingUrl && (
          <a href={day.zoomRecordingUrl} target="_blank" rel="noopener noreferrer" className={`mt-2 inline-flex items-center gap-1 text-[14px] underline underline-offset-4 ${MUTED} ${FOCUS}`}>
            Player not working? Open the Zoom recording <ExternalLink size={13} aria-hidden />
          </a>
        )}
      </div>
    );
  }
  if (day.answer === "no" && day.zoomRecordingUrl) {
    return (
      <div>
        <p className={`text-[15px] ${MUTED}`}>No problem. Watch the full session recording on Zoom:</p>
        <a href={day.zoomRecordingUrl} target="_blank" rel="noopener noreferrer" className={`${BTN} mt-3 hover:brightness-110`} style={accent}>
          <PlayCircle size={17} aria-hidden /> Watch the Zoom recording <ExternalLink size={14} aria-hidden />
        </a>
      </div>
    );
  }
  return null;
}

function Tasks({ day, onToggle }: { day: ZrmDay; onToggle?: (title: string, done: boolean) => Promise<void> }) {
  const n = day.dayNumber;
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [local, setLocal] = useState<Record<string, boolean>>({});
  useEffect(() => { setLocal({}); }, [day.tasks]);
  const doneOf = (t: ZrmDay["tasks"][number]) => local[t.title] ?? !!t.done;
  const doneCount = day.tasks.filter(doneOf).length;
  return (
    <section aria-labelledby={`day-${n}-tasks`} className={`rounded-xl border ${LINE} p-4 sm:p-5`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h4 id={`day-${n}-tasks`} className="flex items-center gap-2 text-[17px] font-extrabold">
          <ListChecks size={19} aria-hidden /> {`Your Day ${n} tasks`}
        </h4>
        {onToggle && <p className={`text-[13px] font-bold ${MUTED}`}>{`${doneCount} of ${day.tasks.length} done`}</p>}
      </div>
      {error && <p role="alert" className="mt-2 text-[14px] text-red-500">{error}</p>}
      <ol className="mt-3 grid gap-2">
        {day.tasks.map((t, j) => {
          const done = doneOf(t);
          const body = (
            <div className="min-w-0">
              <p className={`text-[16px] font-bold break-words ${done ? "line-through opacity-70" : ""}`}>{t.title}</p>
              {t.detail && <p className={`mt-0.5 text-[14px] leading-relaxed whitespace-pre-line break-words ${MUTED}`}>{t.detail}</p>}
            </div>
          );
          return (
            <li key={`${j}-${t.title}`}>
              {onToggle ? (
                <label className={`flex gap-3 rounded-lg p-2 -mx-2 cursor-pointer ${HOVER}`}>
                  <input
                    type="checkbox"
                    checked={done}
                    disabled={pending === t.title}
                    onChange={async () => {
                      setPending(t.title);
                      setError("");
                      setLocal((l) => ({ ...l, [t.title]: !done }));
                      try { await onToggle(t.title, !done); } catch (e) {
                        setLocal((l) => ({ ...l, [t.title]: done }));
                        setError(`Not saved. ${(e as Error).message}`);
                      } finally { setPending(null); }
                    }}
                    className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent,#c70000)]"
                  />
                  {body}
                </label>
              ) : (
                <div className="flex gap-3">
                  <span className="h-7 w-7 shrink-0 rounded-full flex items-center justify-center text-[14px] font-bold" style={accent} aria-hidden>{j + 1}</span>
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

interface DayProps {
  runTitle: string;
  day: ZrmDay;
  now: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  error: string;
  onAnswer: (attended: boolean) => void;
  onToggleTask?: (title: string, done: boolean) => Promise<void>;
}

/** A day as a row that opens: title, date and status; the details inside. */
function DayCard({ runTitle, day, now, open, onOpenChange, busy, error, onAnswer, onToggleTask }: DayProps) {
  const [changing, setChanging] = useState(false);
  const n = day.dayNumber;
  const completed = isCompleted(day);
  const asking = day.state === "ask" || (completed && changing && !day.verified);
  const ics = icsHref(runTitle, day);
  const on = day.state === "live" || day.state === "ask";

  useEffect(() => { if (!busy) setChanging(false); }, [day.answer, busy]);

  return (
    <li id={`day-${n}`} className={`scroll-mt-6 ${CARD} ${on ? "ring-2 ring-[var(--color-accent,#c70000)]" : ""} ${day.state === "locked" ? "opacity-75" : ""}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`day-${n}-body`}
        onClick={() => onOpenChange(!open)}
        className={`w-full flex items-center justify-between gap-3 p-4 sm:p-5 text-left rounded-2xl ${HOVER} ${FOCUS}`}
      >
        <span className="min-w-0">
          <span className={`block ${EYEBROW}`}>{`Day ${n}`}</span>
          <span className="mt-0.5 block text-[18px] sm:text-[20px] font-extrabold break-words">{day.title}</span>
          {day.startsAt && day.endsAt && (
            <span className={`mt-0.5 block text-[14px] ${MUTED}`}>{`${dayDate(day.startsAt)}, ${time(day.startsAt)} – ${time(day.endsAt)}`}</span>
          )}
        </span>
        <span className="flex items-center gap-2 shrink-0">
          <StatusPill day={day} />
          <ChevronDown size={18} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>

      {open && (
        <div id={`day-${n}-body`} className="px-4 sm:px-5 pb-5 grid gap-4">
          {day.description && <p className={`max-w-[62ch] text-[15px] leading-relaxed whitespace-pre-line ${MUTED}`}>{day.description}</p>}

          {day.state === "locked" && <p className={`text-[15px] ${MUTED}`}>{`Opens once Day ${n - 1} is over.`}</p>}

          {day.state === "upcoming" && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-[15px] mr-2">
                {day.startsAt
                  ? `Starts in ${until(new Date(day.startsAt).getTime() - now)}. The Zoom link shows here 15 minutes before.`
                  : "The time will be shared here soon."}
              </p>
              {ics && (
                <a href={ics} download={`zrm-day-${n}.ics`} className={BTN_GHOST}>
                  <CalendarPlus size={17} aria-hidden /> Add to calendar
                </a>
              )}
            </div>
          )}

          {day.state === "live" &&
            (day.zoomJoinUrl ? (
              <div className="flex flex-wrap items-center gap-4">
                <a href={day.zoomJoinUrl} target="_blank" rel="noopener noreferrer" className={`${BTN} hover:brightness-110`} style={accent}>
                  <Video size={17} aria-hidden /> Join on Zoom
                </a>
                {day.startsAt && new Date(day.startsAt).getTime() > now && (
                  <p className={`text-[14px] ${MUTED}`}>{`Starts in ${until(new Date(day.startsAt).getTime() - now)}`}</p>
                )}
              </div>
            ) : (
              <p className="text-[15px]">The Zoom link will be shared here in a moment. Please refresh shortly.</p>
            ))}

          {asking && (
            <fieldset disabled={busy}>
              <legend className="text-[17px] font-extrabold">{`Did you attend the Day ${n} workshop?`}</legend>
              <p className={`mt-1 text-[14px] ${MUTED}`}>Either answer opens the recording.</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button type="button" onClick={() => onAnswer(true)} className={`${BTN} min-w-24 hover:brightness-110 disabled:opacity-60`} style={accent}>
                  Yes
                </button>
                <button type="button" onClick={() => onAnswer(false)} className={`${BTN_GHOST} min-w-24 disabled:opacity-60`}>
                  No
                </button>
                {changing && (
                  <button type="button" onClick={() => setChanging(false)} className={`min-h-11 px-3 text-[14px] underline underline-offset-4 ${FOCUS}`}>
                    Cancel
                  </button>
                )}
              </div>
              {busy && <p role="status" className={`mt-2 text-[14px] ${MUTED}`}>Saving…</p>}
            </fieldset>
          )}
          {error && <p role="alert" className="text-[14px] text-red-500">{error}</p>}

          {completed && !asking && (
            <>
              <Recording day={day} />
              {day.state === "recording_pending" && (
                <p className="text-[15px]">The recording will be here soon. Please check back later.</p>
              )}
              {day.tasks?.length > 0 && <Tasks day={day} onToggle={onToggleTask} />}
              {day.bonusVideos.length > 0 && (
                <div className={`rounded-xl border ${LINE} p-4 sm:p-5`}>
                  <p className="flex items-center gap-2 text-[17px] font-extrabold">
                    <Gift size={19} aria-hidden /> Bonus videos for attending
                  </p>
                  <ul className="mt-3 grid gap-4 md:grid-cols-2">
                    {day.bonusVideos.map((b) => (
                      <li key={b.id} className="min-w-0">
                        <ZrmVideo src={b.embedUrl} title={b.title} thumbnailUrl={b.thumbnailUrl} />
                        <p className="mt-1.5 text-[15px] font-bold break-words">{b.title}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {day.answer && !day.verified && (
                <button type="button" onClick={() => setChanging(true)} className={`justify-self-start min-h-10 text-[14px] underline underline-offset-4 ${MUTED} ${FOCUS}`}>
                  {`You said ${day.answer === "yes" ? "Yes" : "No"}. Change answer`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The 3-day completion bonus. The server only sends the videos once all 3 days were
 * attended (Yes, or marked Attended); before that this shows how many are waiting.
 */
function ZrmCompletionBonus({ count, videos, attended }: { count: number; videos: ZrmBonusVideo[]; attended: number }) {
  const unlocked = videos.length > 0;
  return (
    <section className={`border-t ${LINE}`} aria-labelledby="completion-bonus-title">
      <div className={SECTION}>
        <div className={`rounded-2xl border ${LINE} p-4 sm:p-6`}>
          <h2 id="completion-bonus-title" className="flex items-center gap-2 text-[20px] sm:text-[22px] font-extrabold">
            {unlocked ? <Gift size={21} aria-hidden /> : <Lock size={19} aria-hidden />} {ZRM_COMPLETION_BONUS.title}
          </h2>
          <p className={`mt-1.5 text-[15px] ${MUTED}`}>
            {unlocked ? ZRM_COMPLETION_BONUS.unlocked : ZRM_COMPLETION_BONUS.locked(count)}
          </p>
          {unlocked ? (
            <ul className="mt-4 grid gap-4 md:grid-cols-2">
              {videos.map((b) => (
                <li key={b.id} className="min-w-0">
                  <ZrmVideo src={b.embedUrl} title={b.title} thumbnailUrl={b.thumbnailUrl} />
                  <p className="mt-1.5 text-[15px] font-bold break-words">{b.title}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-[14px] font-bold">{ZRM_COMPLETION_BONUS.progress(Math.min(3, attended))}</p>
          )}
        </div>
      </div>
    </section>
  );
}

/** The workshop as the server sends it; `hasAccess: false` is the preview before paying. */
export type ZrmWorkshopView = ZrmView & {
  hasAccess?: boolean;
  /** Members who bought the workshop course. */
  joinedCount?: number;
  /** Shown before paying. */
  previewVideoUrl?: string | null;
  testimonials?: ZrmTestimonial[];
};

export interface ZrmPurchase {
  /** The course price in rupees, e.g. 499. */
  price: number | null;
  buying: boolean;
  onBuy: () => void;
}

interface Props {
  /** For the greeting; none: no greeting. */
  firstName?: string;
  load: () => Promise<ZrmWorkshopView>;
  answer: (dayNumber: number, attended: boolean) => Promise<ZrmWorkshopView>;
  /** Ticks a day's task; returns the new view. None: tasks are a plain list. */
  toggleTask?: (dayNumber: number, title: string, done: boolean) => Promise<ZrmWorkshopView>;
  /** Saves the "get ready" ticks. None: the checklist is not saved. */
  savePrep?: (items: string[]) => Promise<unknown>;
  /** Downloads the certificate once all 3 days are done. */
  downloadCertificate?: () => Promise<void>;
  /** How to buy the workshop, shown while the view is a preview. */
  purchase?: ZrmPurchase;
  /** Change it to load the view again (e.g. right after a payment). */
  reloadKey?: unknown;
}

/** Show the number of members who joined only once it says something. */
const SOCIAL_PROOF_MIN = 25;

function BuyCard({ purchase, days, offset, compact = false }: { purchase: ZrmPurchase; days: ZrmDay[]; offset: number; compact?: boolean }) {
  const price = purchase.price ? `₹${purchase.price.toLocaleString("en-IN")}` : null;
  return (
    <div className={`rounded-2xl border ${LINE} p-5 w-full shadow-sm`} style={accentWash(20)}>
      <p className={`flex items-center gap-2 ${EYEBROW}`}>
        <Lock size={14} aria-hidden /> Join the workshop
      </p>
      {price && (
        <div className="mt-2 flex items-baseline gap-3 flex-wrap">
          <p className="text-[40px] font-black leading-none">{price}</p>
          <p className={`text-[14px] font-bold ${MUTED}`}>{`+ bonus videos worth ${ZRM_BONUS.value}`}</p>
        </div>
      )}
      {!compact && (
        <p className={`mt-3 text-[15px] leading-relaxed ${MUTED}`}>
          All 3 live days on Zoom, the recordings, the day tasks, a certificate, and bonus videos for live attendees.
        </p>
      )}
      <ZrmCountdown days={days} offset={offset} />
      <button
        type="button"
        onClick={purchase.onBuy}
        disabled={purchase.buying}
        className={`${BTN} mt-5 w-full min-h-12 text-[16px] hover:brightness-110 disabled:opacity-60`}
        style={accent}
      >
        {purchase.buying ? "Opening payment…" : price ? `Pay ${price} and join` : "Join the workshop"}
      </button>
    </div>
  );
}

/**
 * On phones: the price and Pay button stay at the bottom once the top card is scrolled past.
 * The platform's floating call (bottom-left) and assistant (bottom-right) buttons are
 * 56 px wide, 16 px from each edge, so the bar's content keeps 84 px clear on both sides.
 */
function StickyPayBar({ purchase, watch }: { purchase: ZrmPurchase; watch: RefObject<HTMLElement | null> }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = watch.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setShow(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [watch]);
  if (!show) return null;
  const price = purchase.price ? `₹${purchase.price.toLocaleString("en-IN")}` : null;
  return (
    <div
      className={`lg:hidden fixed inset-x-0 bottom-0 z-30 border-t ${LINE} bg-[var(--color-bg-surface)] px-[84px] py-3 flex items-center gap-3`}
      style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
      data-testid="zrm-pay-bar"
    >
      <div className="min-w-0 flex-1">
        {price && <p className="text-[20px] font-black leading-none">{price}</p>}
        <p className={`text-[12px] ${MUTED} truncate`}>3 live days · recordings · certificate</p>
      </div>
      <button type="button" onClick={purchase.onBuy} disabled={purchase.buying} className={`${BTN} shrink-0 hover:brightness-110 disabled:opacity-60`} style={accent}>
        {purchase.buying ? "Opening…" : "Join now"}
      </button>
    </div>
  );
}

/** Before paying: the 3 days as a short agenda. */
function Agenda({ days }: { days: ZrmDay[] }) {
  return (
    <section id="your-days" className={`scroll-mt-4 border-t ${LINE} ${BAND}`}>
      <div className={SECTION}>
        <h2 className={H2}>The 3 live days</h2>
        <ol className="mt-6 grid gap-3 md:grid-cols-3">
          {days.map((d) => (
            <li key={d.dayNumber} id={`day-${d.dayNumber}`} className={`${CARD} p-4 sm:p-5`}>
              <p className={EYEBROW}>{`Day ${d.dayNumber}`}</p>
              <p className="mt-1 text-[18px] font-extrabold break-words">{d.title}</p>
              {d.startsAt && d.endsAt && (
                <p className={`mt-1 text-[14px] ${MUTED}`}>{`${dayDate(d.startsAt)}, ${time(d.startsAt)} – ${time(d.endsAt)}`}</p>
              )}
              {d.description && <p className={`mt-2 text-[14px] leading-relaxed line-clamp-4 whitespace-pre-line ${MUTED}`}>{d.description}</p>}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Which day opens first: the one asked for in ?day=N, else the one that needs the person now. */
function initialOpenDay(days: ZrmDay[]): number | null {
  if (typeof window !== "undefined") {
    const q = new URLSearchParams(window.location.search).get("day");
    if (q && /^[1-3]$/.test(q)) return Number(q);
  }
  const now = nextDay(days);
  if (now) return now.dayNumber;
  const lastDone = [...days].reverse().find(isCompleted);
  return lastDone?.dayNumber ?? days[0]?.dayNumber ?? null;
}

/** The workshop page body. */
export function ZrmWorkshop({
  firstName, load: fetchView, answer: sendAnswer, toggleTask, savePrep, downloadCertificate, purchase, reloadKey,
}: Props) {
  const [view, setView] = useState<ZrmWorkshopView | null>(null);
  const [state, setState] = useState<"loading" | "failed" | "ready">("loading");
  const [offset, setOffset] = useState(0); // server clock − this device's clock
  const [now, setNow] = useState(() => Date.now());
  const [busyDay, setBusyDay] = useState<number | null>(null);
  const [answerError, setAnswerError] = useState<{ day: number; text: string } | null>(null);
  const [openDays, setOpenDays] = useState<Set<number>>(new Set());
  const opened = useRef(false);
  const heroBuy = useRef<HTMLDivElement | null>(null);

  const take = useCallback((v: ZrmWorkshopView) => {
    const off = new Date(v.serverNow).getTime() - Date.now();
    setOffset(off);
    setNow(Date.now() + off);
    setView(v);
    // Open the day that matters once, when the paid view first arrives.
    if (!opened.current && v.run && v.hasAccess !== false) {
      opened.current = true;
      const n = initialOpenDay(v.days);
      if (n) setOpenDays(new Set([n]));
    }
  }, []);

  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setState("loading");
      fetchView().then(
        (v) => { take(v); setState("ready"); },
        () => { if (!quiet) setState("failed"); },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [take],
  );
  useEffect(() => load(), [load, reloadKey]);

  // Tick the clock; reload when a day reaches its join window or its end, and when the tab comes back.
  useEffect(() => {
    if (!view?.run) return;
    const bounds = view.days.flatMap((d) =>
      d.startsAt && d.endsAt ? [new Date(d.startsAt).getTime() - JOIN_EARLY_MS, new Date(d.endsAt).getTime()] : [],
    );
    let last = Date.now() + offset;
    const id = setInterval(() => {
      const t = Date.now() + offset;
      setNow(t);
      if (bounds.some((b) => b > last && b <= t)) load(true);
      last = t;
    }, 15_000);
    const onVisible = () => { if (document.visibilityState === "visible") load(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [view, offset, load]);

  // ?day=N (a day link, e.g. from WhatsApp) scrolls to that day once it is open.
  const scrolled = useRef(false);
  useEffect(() => {
    if (state !== "ready" || !view?.run || scrolled.current) return;
    scrolled.current = true;
    const q = new URLSearchParams(window.location.search).get("day");
    if (q && /^[1-3]$/.test(q)) document.getElementById(`day-${q}`)?.scrollIntoView?.({ block: "start" });
  }, [state, view]);

  const setOpen = (n: number, open: boolean) =>
    setOpenDays((s) => { const next = new Set(s); if (open) next.add(n); else next.delete(n); return next; });

  const answer = async (dayNumber: number, attended: boolean) => {
    setBusyDay(dayNumber);
    setAnswerError(null);
    try {
      take(await sendAnswer(dayNumber, attended));
    } catch (e) {
      setAnswerError({ day: dayNumber, text: `Your answer was not saved. ${(e as Error).message}` });
    } finally {
      setBusyDay(null);
    }
  };

  const run = view?.run ?? null;
  const unpaid = view?.hasAccess === false;
  const days = view?.days ?? [];
  const first = days[0]?.startsAt;
  const last = days[days.length - 1]?.endsAt;
  const doneCount = days.filter(isCompleted).length;
  const allDone = !!view?.allCompleted || (days.length > 0 && days.every(isCompleted));
  const joined = view?.joinedCount ?? 0;

  const subtitle = run
    ? run.subtitle ??
      (first && last
        ? `Yes — in 3 live days on Zoom, ${ist(first, { day: "numeric", month: "long" })} to ${ist(last, { day: "numeric", month: "long" })}.`
        : "Yes — in 3 live days on Zoom.")
    : "The next workshop dates will be shared here soon. Please check back.";

  const chips = run
    ? ["3 days LIVE", "On Zoom", first ? `From ${ist(first, { day: "numeric", month: "short" })}, ${time(first)} IST` : null, "Certificate", "Bonus for live attendees"]
        .filter((c): c is string => !!c)
    : [];

  const title = (small = false) => (
    <h1 className={small ? "mt-1 text-[26px] sm:text-[32px] leading-tight font-black text-balance break-words" : `mt-2 ${H1}`}>
      Kaasu <span style={{ color: "var(--color-accent, #c70000)" }}>Selavu Pannama Marketing</span> Panna Mudiyuma?
    </h1>
  );

  if (state !== "ready") {
    return (
      <div className={SECTION}>
        {firstName && <p className={`text-[16px] ${MUTED} break-words`}>{`Vanakkam, ${firstName}`}</p>}
        {title()}
        {state === "loading" && <p role="status" className={`mt-6 text-[15px] ${MUTED}`}>Loading the workshop…</p>}
        {state === "failed" && (
          <>
            <p role="alert" className="mt-6 text-[15px]">The workshop could not load.</p>
            <button type="button" onClick={() => load()} className={`${BTN} mt-4 hover:brightness-110`} style={accent}>
              Try again
            </button>
          </>
        )}
      </div>
    );
  }

  // ── Before paying: the sales page ──────────────────────────────────────────
  if (unpaid) {
    return (
      <div className={purchase ? "pb-20 lg:pb-0" : undefined}>
        <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-6 pb-10 lg:pt-10 lg:pb-14 grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-8 lg:gap-12 items-start">
          <div className="min-w-0">
            {firstName && <p className={`text-[16px] ${MUTED} break-words`}>{`Vanakkam, ${firstName}`}</p>}
            {run && <p className={`mt-3 ${EYEBROW} break-words`}>{run.title}</p>}
            {title()}
            <p className={`mt-4 max-w-[52ch] text-[16px] leading-relaxed ${MUTED}`}>{subtitle}</p>
            {chips.length > 0 && (
              <ul className="mt-5 flex flex-wrap gap-2 text-[13px]" aria-label="Workshop details">
                {chips.map((c) => <li key={c} className={`rounded-full border ${LINE} px-3 py-1`}>{c}</li>)}
              </ul>
            )}
            {joined >= SOCIAL_PROOF_MIN && (
              <p className="mt-5 flex items-center gap-2 text-[15px] font-bold">
                <Users size={18} aria-hidden style={{ color: "var(--color-accent, #c70000)" }} />
                {`${joined.toLocaleString("en-IN")} business owners have joined`}
              </p>
            )}
            {view?.previewVideoUrl && (
              <div className="mt-6 max-w-xl">
                <ZrmVideo src={view.previewVideoUrl} title="Workshop preview" />
                <p className={`mt-1.5 text-[13px] ${SUBTLE}`}>Watch a short preview of the workshop.</p>
              </div>
            )}
          </div>
          {purchase && (
            <div ref={heroBuy} className="min-w-0 w-full lg:max-w-[440px] lg:justify-self-end lg:sticky lg:top-24">
              <BuyCard purchase={purchase} days={days} offset={offset} />
            </div>
          )}
        </section>

        <ZrmOutcomes />
        {run ? <Agenda days={days} /> : <ZrmComingSoonDays />}
        <ZrmBonus unlocked={false} />
        <ZrmMentor />
        <ZrmTestimonials items={view?.testimonials ?? []} />
        {purchase && (
          <section className="mx-auto max-w-xl px-4 sm:px-6 py-10">
            <BuyCard purchase={purchase} days={days} offset={offset} compact />
          </section>
        )}
        <ZrmFaq />
        <ZrmSupport />
        {purchase && <StickyPayBar purchase={purchase} watch={heroBuy} />}
      </div>
    );
  }

  // ── After paying: the learner view ─────────────────────────────────────────
  return (
    <div>
      <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-6 pb-8 lg:pt-8 grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-6 lg:gap-12 items-start">
        <div className="min-w-0">
          {firstName && <p className={`text-[15px] ${MUTED} break-words`}>{`Vanakkam, ${firstName}`}</p>}
          {run && <p className={`mt-2 ${EYEBROW} break-words`}>{run.title}</p>}
          {title(true)}
          {!run && <p className={`mt-3 max-w-[52ch] text-[15px] ${MUTED}`}>{subtitle}</p>}
          {run && (
            <>
              <p className={`mt-3 text-[15px] font-bold`}>{`${doneCount} of 3 days completed`}</p>
              <ZrmJourney days={days} />
            </>
          )}
        </div>
        {run && (
          <div className="min-w-0 w-full lg:max-w-[440px] lg:justify-self-end">
            {allDone
              ? <ZrmFinished onCertificate={downloadCertificate} />
              : <ZrmNextUp runTitle={run.title} days={days} offset={offset} onOpenDay={(n) => setOpen(n, true)} />}
          </div>
        )}
      </section>

      {run ? (
        <section className={`border-t ${LINE} ${BAND}`}>
          <div className={SECTION}>
            <h2 className={H2}>Your 3 days</h2>
            <ol className="mt-5 grid gap-3">
              {days.map((d) => (
                <DayCard
                  key={d.dayNumber}
                  runTitle={run.title}
                  day={d}
                  now={now}
                  open={openDays.has(d.dayNumber)}
                  onOpenChange={(o) => setOpen(d.dayNumber, o)}
                  busy={busyDay === d.dayNumber}
                  error={answerError?.day === d.dayNumber ? answerError.text : ""}
                  onAnswer={(attended) => answer(d.dayNumber, attended)}
                  onToggleTask={toggleTask ? async (title, done) => { take(await toggleTask(d.dayNumber, title, done)); } : undefined}
                />
              ))}
            </ol>
          </div>
        </section>
      ) : (
        <ZrmComingSoonDays />
      )}

      {run && (view?.completionBonusCount ?? 0) > 0 && (
        <ZrmCompletionBonus
          count={view?.completionBonusCount ?? 0}
          videos={view?.completionBonusVideos ?? []}
          attended={days.filter((d) => d.verified || (d.answer === "yes" && isCompleted(d))).length}
        />
      )}

      {run && !days.some(isCompleted) && <ZrmPrep initial={view?.prep ?? []} onSave={savePrep} />}

      <section className={SECTION}>
        <details className={`group ${CARD}`}>
          <summary className={`flex items-center justify-between gap-4 p-4 sm:p-5 cursor-pointer list-none rounded-2xl ${HOVER} ${FOCUS}`}>
            <span>
              <span className="block text-[18px] font-extrabold">About this workshop</span>
              <span className={`block text-[14px] ${MUTED}`}>What you will learn, the bonus, and your mentor</span>
            </span>
            <ChevronDown size={18} aria-hidden className="shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <div className={`border-t ${LINE}`}>
            <ZrmOutcomes band={false} />
            <ZrmBonus unlocked={days.some((d) => d.verified && d.bonusVideos.length > 0)} />
            <ZrmMentor band={false} />
          </div>
        </details>
      </section>

      <ZrmFaq />
      <ZrmSupport />
    </div>
  );
}
