"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarPlus, Check, ExternalLink, Gift, ListChecks, Lock, PlayCircle, Video } from "lucide-react";
import type { ZrmDay, ZrmView } from "@/lib/api/services/home.service";
import { accent, BTN, countdownParts, dayDate, FOCUS, H2, icsHref, ist, JOIN_EARLY_MS, nextSession, time, until } from "./zrmUi";
import { ZrmBonus, ZrmComingSoonDays, ZrmFaq, ZrmJourney, ZrmMentor, ZrmNextUp, ZrmOutcomes, ZrmPrep, ZrmSupport } from "./ZrmSections";

// The ZRM (Zero Rupee Marketing) 3-day workshop, shown on its course page
// (/courses/:id of the ₹499 ZRM course). The server decides each day's state and
// only sends the links that state allows. Before the course is bought the view is
// a preview (`hasAccess: false`): titles and dates only, every day locked, and a
// Pay button (the `purchase` prop) instead of the "up next" card.

function Player({ src, title }: { src: string; title: string }) {
  return (
    <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-white/5 border border-white/10">
      <iframe
        src={src}
        title={title}
        loading="lazy"
        allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        className="absolute inset-0 h-full w-full border-0"
      />
    </div>
  );
}

const STATUS: Record<ZrmDay["state"], string> = {
  locked: "Locked",
  upcoming: "Coming up",
  live: "Live now",
  ask: "Session ended",
  done: "Completed",
  recording_pending: "Completed",
};

interface DayProps {
  runTitle: string;
  /** Not bought yet: every day is locked behind the payment. */
  unpaid: boolean;
  day: ZrmDay;
  now: number;
  busy: boolean;
  error: string;
  onAnswer: (attended: boolean) => void;
}

function DayCard({ runTitle, unpaid, day, now, busy, error, onAnswer }: DayProps) {
  const [changing, setChanging] = useState(false);
  const n = day.dayNumber;
  const completed = day.state === "done" || day.state === "recording_pending";
  const asking = day.state === "ask" || (completed && changing && !day.verified);
  const ics = icsHref(runTitle, day);
  const on = day.state === "live" || day.state === "ask";

  useEffect(() => { if (!busy) setChanging(false); }, [day.answer, busy]);

  return (
    <li
      id={`day-${n}`}
      className={`scroll-mt-6 rounded-2xl border p-5 sm:p-7 ${on ? "border-white/40 bg-white/[0.06]" : "border-white/15"} ${day.state === "locked" ? "opacity-70" : ""}`}
    >
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <p className="text-[14px] font-bold uppercase tracking-widest text-white/60">{`Day ${n}`}</p>
          <h3 className="mt-1 text-[22px] sm:text-[26px] font-extrabold text-balance break-words">{day.title}</h3>
          {day.startsAt && day.endsAt && (
            <p className="mt-1 text-[16px] text-white/80">{`${dayDate(day.startsAt)}, ${time(day.startsAt)} – ${time(day.endsAt)}`}</p>
          )}
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-bold ${day.state === "live" ? "" : "border border-white/25"}`}
          style={day.state === "live" ? accent : undefined}
        >
          {day.state === "locked" && <Lock size={14} aria-hidden />}
          {completed && <Check size={14} aria-hidden />}
          {STATUS[day.state]}
        </span>
      </div>

      {day.description && <p className="mt-3 max-w-[62ch] text-[16px] leading-relaxed text-white/75 whitespace-pre-line">{day.description}</p>}

      <div className="mt-5">
        {day.state === "locked" && (
          <p className="text-[16px] text-white/75">
            {unpaid ? "Opens once you join the workshop." : `Opens after you finish Day ${n - 1}.`}
          </p>
        )}

        {day.state === "upcoming" && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[16px] text-white/85 mr-2">
              {day.startsAt
                ? `Starts in ${until(new Date(day.startsAt).getTime() - now)}. The Zoom link shows here 15 minutes before.`
                : "The time will be shared here soon."}
            </p>
            {ics && (
              <a href={ics} download={`zrm-day-${n}.ics`} className={`${BTN} border border-white/25 hover:bg-white/10`}>
                <CalendarPlus size={18} aria-hidden /> Add to calendar
              </a>
            )}
          </div>
        )}

        {day.state === "live" &&
          (day.zoomJoinUrl ? (
            <div className="flex flex-wrap items-center gap-4">
              <a href={day.zoomJoinUrl} target="_blank" rel="noopener noreferrer" className={`${BTN} hover:brightness-110`} style={accent}>
                <Video size={18} aria-hidden /> Join on Zoom
              </a>
              {day.startsAt && new Date(day.startsAt).getTime() > now && (
                <p className="text-[15px] text-white/75">{`Starts in ${until(new Date(day.startsAt).getTime() - now)}`}</p>
              )}
            </div>
          ) : (
            <p className="text-[16px] text-white/85">The Zoom link will be shared here in a moment. Please refresh shortly.</p>
          ))}

        {asking && (
          <fieldset disabled={busy}>
            <legend className="text-[19px] font-extrabold">{`Did you attend the Day ${n} workshop?`}</legend>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" onClick={() => onAnswer(true)} className={`${BTN} min-w-28 hover:brightness-110 disabled:opacity-60`} style={accent}>
                Yes
              </button>
              <button type="button" onClick={() => onAnswer(false)} className={`${BTN} min-w-28 border border-white/30 hover:bg-white/10 disabled:opacity-60`}>
                No
              </button>
              {changing && (
                <button type="button" onClick={() => setChanging(false)} className={`min-h-12 px-3 text-[15px] underline underline-offset-4 ${FOCUS}`}>
                  Cancel
                </button>
              )}
            </div>
            {busy && <p role="status" className="mt-3 text-[15px] text-white/70">Saving…</p>}
          </fieldset>
        )}
        {error && <p role="alert" className="mt-3 text-[15px] text-red-300">{error}</p>}

        {completed && !asking && (
          <div className="grid gap-4">
            {day.answer === "no" && day.zoomRecordingUrl && (
              <div>
                <p className="text-[16px] text-white/85">No problem. Watch the full session recording on Zoom:</p>
                <a href={day.zoomRecordingUrl} target="_blank" rel="noopener noreferrer" className={`${BTN} mt-3 hover:brightness-110`} style={accent}>
                  <PlayCircle size={18} aria-hidden /> Watch the Zoom recording <ExternalLink size={15} aria-hidden />
                </a>
              </div>
            )}
            {day.recordingEmbedUrl && (
              <div>
                <p className="mb-3 text-[16px] text-white/85">
                  {day.answer === "no" ? "Or watch it here:" : `Watch the Day ${n} recording again any time:`}
                </p>
                <Player src={day.recordingEmbedUrl} title={`${day.title} recording`} />
              </div>
            )}
            {day.tasks?.length > 0 && (
              <section aria-labelledby={`day-${n}-tasks`} className="rounded-xl border border-white/15 p-4 sm:p-5">
                <h4 id={`day-${n}-tasks`} className="flex items-center gap-2 text-[19px] font-extrabold">
                  <ListChecks size={20} aria-hidden /> {`Your Day ${n} tasks`}
                </h4>
                <ol className="mt-4 grid gap-4">
                  {day.tasks.map((t, j) => (
                    <li key={j} className="flex gap-3 min-w-0">
                      <span
                        className="h-8 w-8 shrink-0 rounded-full flex items-center justify-center text-[15px] font-bold"
                        style={accent}
                        aria-hidden
                      >
                        {j + 1}
                      </span>
                      <div className="min-w-0 pt-1">
                        <p className="text-[17px] font-bold break-words">{t.title}</p>
                        {t.detail && (
                          <p className="mt-1 text-[15px] leading-relaxed text-white/75 whitespace-pre-line break-words">{t.detail}</p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {day.state === "recording_pending" && (
              <p className="text-[16px] text-white/85">The recording will be here soon. Please check back later.</p>
            )}
            {day.bonusVideos.length > 0 && (
              <div className="mt-2 rounded-xl border border-white/15 p-4 sm:p-5">
                <p className="flex items-center gap-2 text-[19px] font-extrabold">
                  <Gift size={20} aria-hidden /> Bonus videos for attending
                </p>
                <ul className="mt-4 grid gap-6 md:grid-cols-2">
                  {day.bonusVideos.map((b) => (
                    <li key={b.id} className="min-w-0">
                      <Player src={b.embedUrl} title={b.title} />
                      <p className="mt-2 text-[16px] font-bold break-words">{b.title}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {day.answer && !day.verified && (
              <button type="button" onClick={() => setChanging(true)} className={`justify-self-start min-h-11 text-[15px] text-white/75 underline underline-offset-4 ${FOCUS}`}>
                {`You said ${day.answer === "yes" ? "Yes" : "No"}. Change answer`}
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** The workshop as the server sends it; `hasAccess: false` is the preview before paying. */
export type ZrmWorkshopView = ZrmView & { hasAccess?: boolean };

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
  /** How to buy the workshop, shown while the view is a preview. */
  purchase?: ZrmPurchase;
  /** Change it to load the view again (e.g. right after a payment). */
  reloadKey?: unknown;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * Ticks every second (on server time: `offset` = server clock − device clock) towards
 * the next day's start, or that day's end while it is live. When a session passes it
 * moves on to the next one by itself; after the last day it shows nothing.
 */
export function ZrmCountdown({ days, offset }: { days: ZrmDay[]; offset: number }) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    const id = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(id);
  }, [offset]);

  const next = nextSession(days, now);
  if (!next) return null;
  const left = next.target - now;
  const p = countdownParts(left);
  const label = next.live ? `Day ${next.dayNumber} is live now` : `Day ${next.dayNumber} starts in`;
  const units: [number, string][] = [[p.days, "Days"], [p.hours, "Hrs"], [p.minutes, "Min"], [p.seconds, "Sec"]];
  return (
    <div className="mt-4" role="timer" aria-label={next.live ? `${label}, ends in ${until(left)}` : `${label} ${until(left)}`}>
      <p className="flex items-center gap-2 text-[14px] font-bold uppercase tracking-widest text-white/80" aria-hidden>
        {next.live && <span className="h-2 w-2 rounded-full animate-pulse" style={accent} />}
        {next.live ? `${label} · ends in` : label}
      </p>
      <div className="mt-2 grid grid-cols-4 gap-2" aria-hidden>
        {units.map(([n, u]) => (
          <div key={u} className="rounded-lg border border-white/15 bg-black/40 py-2 text-center">
            <p className="text-[26px] font-black leading-none tabular-nums">{pad2(n)}</p>
            <p className="mt-1 text-[12px] font-bold uppercase tracking-widest text-white/60">{u}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function BuyCard({ purchase, days, offset }: { purchase: ZrmPurchase; days: ZrmDay[]; offset: number }) {
  const price = purchase.price ? `₹${purchase.price.toLocaleString("en-IN")}` : null;
  return (
    <div
      className="rounded-2xl border border-white/15 p-5 sm:p-6 w-full"
      style={{ background: "linear-gradient(135deg, color-mix(in srgb, var(--color-accent, #c70000) 30%, #000) 0%, #0b0b0b 100%)" }}
    >
      <p className="flex items-center gap-2 text-[14px] font-bold uppercase tracking-widest text-white/80">
        <Lock size={16} aria-hidden /> Join the workshop
      </p>
      {price && <p className="mt-3 text-[44px] font-black leading-none">{price}</p>}
      <p className="mt-3 text-[16px] leading-relaxed text-white/80">
        All 3 live days on Zoom, the recordings, the day tasks, and bonus videos for live attendees.
      </p>
      <ZrmCountdown days={days} offset={offset} />
      <button
        type="button"
        onClick={purchase.onBuy}
        disabled={purchase.buying}
        className={`${BTN} mt-5 w-full hover:brightness-110 disabled:opacity-60`}
        style={accent}
      >
        {purchase.buying ? "Opening payment…" : price ? `Pay ${price} and join` : "Join the workshop"}
      </button>
    </div>
  );
}

/** The workshop page body: hero, the 3 days, and the sections around them. */
export function ZrmWorkshop({ firstName, load: fetchView, answer: sendAnswer, purchase, reloadKey }: Props) {
  const [view, setView] = useState<ZrmWorkshopView | null>(null);
  const [state, setState] = useState<"loading" | "failed" | "ready">("loading");
  const [offset, setOffset] = useState(0); // server clock − this device's clock
  const [now, setNow] = useState(() => Date.now());
  const [busyDay, setBusyDay] = useState<number | null>(null);
  const [answerError, setAnswerError] = useState<{ day: number; text: string } | null>(null);
  const scrolled = useRef(false);

  const take = useCallback((v: ZrmWorkshopView) => {
    const off = new Date(v.serverNow).getTime() - Date.now();
    setOffset(off);
    setNow(Date.now() + off);
    setView(v);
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

  // ?day=N opens on that day.
  useEffect(() => {
    if (state !== "ready" || scrolled.current) return;
    scrolled.current = true;
    const n = new URLSearchParams(window.location.search).get("day");
    if (n && /^[1-3]$/.test(n)) document.getElementById(`day-${n}`)?.scrollIntoView?.({ block: "start" });
  }, [state]);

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
  const doneCount = days.filter((d) => d.state === "done" || d.state === "recording_pending").length;

  return (
    <>
      <div>
        <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-6 pb-12 lg:pt-12 lg:pb-16 grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-10 lg:gap-14 items-center">
          <div className="min-w-0">
            {firstName && <p className="text-[18px] text-white/80 break-words">{`Vanakkam, ${firstName}`}</p>}
            {run && <p className="mt-4 text-[14px] font-bold uppercase tracking-widest text-white/70 break-words">{run.title}</p>}
            <h1 className="mt-2 text-[38px] sm:text-[52px] lg:text-[60px] leading-[1.05] font-black text-balance break-words">
              Kaasu <span style={{ color: "var(--color-accent, #c70000)" }}>Selavu Pannama Marketing</span> Panna Mudiyuma?
            </h1>
            {state === "ready" && (
              <p className="mt-6 max-w-[52ch] text-[17px] leading-relaxed text-white/75">
                {run
                  ? run.subtitle ??
                    (first && last
                      ? `Yes — in 3 live days on Zoom, ${ist(first, { day: "numeric", month: "long" })} to ${ist(last, { day: "numeric", month: "long" })}. Finish each day to open the next.`
                      : "Yes — in 3 live days on Zoom. Finish each day to open the next.")
                  : "The next workshop dates will be shared here soon. Please check back."}
              </p>
            )}
            {run && state === "ready" && (
              <ul className="mt-6 flex flex-wrap gap-2 text-[14px]" aria-label="Workshop details">
                {["3 days LIVE", "On Zoom", first ? `From ${ist(first, { day: "numeric", month: "short" })}, ${time(first)} IST` : null, "Bonus for live attendees"]
                  .filter(Boolean)
                  .map((c) => (
                    <li key={c!} className="rounded-full border border-white/25 px-4 py-1.5 text-white">{c}</li>
                  ))}
              </ul>
            )}
          </div>
          {state === "ready" && unpaid && purchase ? (
            <div className="min-w-0 w-full lg:max-w-[460px] lg:justify-self-end">
              <BuyCard purchase={purchase} days={days} offset={offset} />
            </div>
          ) : run && state === "ready" && !unpaid ? (
            <div className="min-w-0 w-full lg:max-w-[460px] lg:justify-self-end">
              <ZrmNextUp runTitle={run.title} days={days} offset={offset} />
            </div>
          ) : null}
        </section>

        {state === "loading" && (
          <p role="status" className="mx-auto max-w-6xl px-4 sm:px-6 pb-20 text-[16px] text-white/70">Loading the workshop…</p>
        )}
        {state === "failed" && (
          <div className="mx-auto max-w-6xl px-4 sm:px-6 pb-20">
            <p role="alert" className="text-[16px]">The workshop could not load.</p>
            <button type="button" onClick={() => load()} className={`${BTN} mt-4 hover:brightness-110`} style={accent}>
              Try again
            </button>
          </div>
        )}

        {state === "ready" && run && (
          <section id="your-days" className="scroll-mt-4 border-t border-white/10 bg-white/[0.04]">
            <div className="mx-auto max-w-6xl px-4 sm:px-6 py-14 lg:py-20">
              <div className="flex items-end justify-between gap-4 flex-wrap">
                <h2 className={H2}>{unpaid ? "The 3 live days" : "Your 3 days"}</h2>
                {!unpaid && <p className="text-[15px] font-bold text-white/80">{`${doneCount} of 3 days completed`}</p>}
              </div>
              {!unpaid && <ZrmJourney days={days} />}
              <ol className="mt-10 grid gap-5">
                {days.map((d) => (
                  <DayCard
                    key={d.dayNumber}
                    runTitle={run.title}
                    unpaid={unpaid}
                    day={d}
                    now={now}
                    busy={busyDay === d.dayNumber}
                    error={answerError?.day === d.dayNumber ? answerError.text : ""}
                    onAnswer={(attended) => answer(d.dayNumber, attended)}
                  />
                ))}
              </ol>
            </div>
          </section>
        )}

        {state === "ready" && !run && <ZrmComingSoonDays />}

        {state === "ready" && (
          <>
            {!unpaid && !days.some((d) => d.state === "done" || d.state === "recording_pending") && <ZrmPrep />}
            <ZrmOutcomes />
            <ZrmBonus unlocked={days.some((d) => d.verified && d.bonusVideos.length > 0)} />
            <ZrmMentor />
            {unpaid && purchase && (
              <section className="mx-auto max-w-xl px-4 sm:px-6 py-14">
                <BuyCard purchase={purchase} days={days} offset={offset} />
              </section>
            )}
            <ZrmFaq />
            <ZrmSupport />
          </>
        )}
      </div>
    </>
  );
}
