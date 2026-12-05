"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown, Award, CalendarPlus, CheckCircle2, ChevronDown, Clock, Gift, Loader2, Lock, MessageCircle, Play, Quote, Radio,
  Users, Video,
} from "lucide-react";
import type { ZrmDay } from "@/lib/api/services/home.service";
import { ZRM_BONUS, ZRM_FAQ, ZRM_MENTOR, ZRM_NEXT_STEP, ZRM_OUTCOMES, ZRM_PREP, ZRM_SUPPORT } from "./zrmContent";
import {
  accent, accentWash, BAND, BTN, BTN_GHOST, CARD, countdownParts, dayDate, EYEBROW, FOCUS, H2, HOVER, icsHref, LINE, MUTED,
  nextSession, SECTION, SUBTLE, time, until, withAutoplay,
} from "./zrmUi";

// The parts of the ZRM page around the day cards: the countdown, what to do
// next, the journey, getting ready, what you get, the bonus, the mentor,
// testimonials, questions, support, and the finish line after Day 3.

const completed = (d: ZrmDay) => d.state === "done" || d.state === "recording_pending";
const pad2 = (n: number) => String(n).padStart(2, "0");

/** The day that needs the person now: live, waiting for an answer, or the next one coming up. */
export function nextDay(days: ZrmDay[]): ZrmDay | null {
  return (
    days.find((d) => d.state === "live") ??
    days.find((d) => d.state === "ask") ??
    days.find((d) => d.state === "upcoming") ??
    null
  );
}

/** Ticks every second on server time (`offset` = server clock − device clock). */
function useServerNow(offset: number) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    const id = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(id);
  }, [offset]);
  return now;
}

/** The one countdown look used across the page: label, then four boxes. */
function CountdownBoxes({ label, live, left, aria }: { label: string; live: boolean; left: number; aria: string }) {
  const p = countdownParts(left);
  const units: [number, string][] = [[p.days, "Days"], [p.hours, "Hrs"], [p.minutes, "Min"], [p.seconds, "Sec"]];
  return (
    <div className="mt-4" role="timer" aria-label={aria}>
      <p className={`flex items-center gap-2 ${EYEBROW}`} aria-hidden>
        {live && <span className="h-2 w-2 rounded-full animate-pulse" style={accent} />}
        {label}
      </p>
      <div className="mt-2 grid grid-cols-4 gap-2" aria-hidden>
        {units.map(([n, u]) => (
          <div key={u} className={`rounded-lg border ${LINE} bg-[var(--color-surface-overlay)] py-2 text-center`}>
            <p className="text-[24px] font-black leading-none tabular-nums">{pad2(n)}</p>
            <p className={`mt-1 text-[11px] font-bold uppercase tracking-widest ${SUBTLE}`}>{u}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Counts down to the next day's start, or that day's end while it is live, and
 * moves on to the next day by itself. After the last day it shows nothing.
 */
export function ZrmCountdown({ days, offset }: { days: Pick<ZrmDay, "dayNumber" | "startsAt" | "endsAt">[]; offset: number }) {
  const now = useServerNow(offset);
  const next = nextSession(days, now);
  if (!next) return null;
  const left = next.target - now;
  const label = next.live ? `Day ${next.dayNumber} is live now` : `Day ${next.dayNumber} starts in`;
  return (
    <CountdownBoxes
      label={next.live ? `${label} · ends in` : label}
      live={next.live}
      left={left}
      aria={next.live ? `${label}, ends in ${until(left)}` : `${label} ${until(left)}`}
    />
  );
}

/** The one thing to do now, beside the page title. */
export function ZrmNextUp({ runTitle, days, offset, onOpenDay }: {
  runTitle: string; days: ZrmDay[]; offset: number; onOpenDay: (n: number) => void;
}) {
  const day = nextDay(days);
  const frame = `rounded-2xl border ${LINE} p-5 w-full`;
  if (!day) {
    // The next day waits for the one before: nothing to act on yet.
    return (
      <div className={frame} style={accentWash()}>
        <p className={EYEBROW}>Up next</p>
        <p className={`mt-2 text-[16px] ${MUTED}`}>The next day opens once the session before it is over.</p>
      </div>
    );
  }
  const n = day.dayNumber;
  const when = day.startsAt && day.endsAt ? `${dayDate(day.startsAt)} · ${time(day.startsAt)} – ${time(day.endsAt)} IST` : null;
  const ics = icsHref(runTitle, day);
  return (
    <div className={frame} style={accentWash()} aria-labelledby="next-up-title">
      <p className={`flex items-center gap-2 ${EYEBROW}`}>
        {day.state === "live" ? <Radio size={14} aria-hidden /> : null}
        {day.state === "live" ? "Live now" : day.state === "ask" ? "Session ended" : "Up next"}
      </p>
      <p id="next-up-title" className="mt-1.5 text-[21px] sm:text-[24px] leading-tight font-extrabold break-words">
        {`Day ${n}: ${day.title}`}
      </p>
      {when && <p className={`mt-1 text-[14px] ${MUTED}`}>{when}</p>}

      {day.state === "upcoming" && day.startsAt && (
        <>
          <ZrmCountdown days={[day]} offset={offset} />
          <p className={`mt-3 text-[13px] ${MUTED}`}>The Join on Zoom button shows here 15 minutes before the start.</p>
          {ics && (
            <a href={ics} download={`zrm-day-${n}.ics`} className={`${BTN_GHOST} mt-4 w-full sm:w-auto`}>
              <CalendarPlus size={17} aria-hidden /> Add to calendar
            </a>
          )}
        </>
      )}
      {day.state === "live" &&
        (day.zoomJoinUrl ? (
          <a href={day.zoomJoinUrl} target="_blank" rel="noopener noreferrer" className={`${BTN} mt-4 w-full hover:brightness-110`} style={accent}>
            <Video size={17} aria-hidden /> Join on Zoom
          </a>
        ) : (
          <p className={`mt-4 text-[15px] ${MUTED}`}>The Zoom link will be shared here in a moment.</p>
        ))}
      {day.state === "ask" && (
        <>
          <p className={`mt-3 text-[15px] ${MUTED}`}>Tell us if you attended to open the recording.</p>
          <a
            href={`#day-${n}`}
            onClick={() => onOpenDay(n)}
            className={`${BTN} mt-4 w-full sm:w-auto hover:brightness-110`}
            style={accent}
          >
            Answer now <ArrowDown size={17} aria-hidden />
          </a>
        </>
      )}
    </div>
  );
}

/** After all 3 days: the certificate, and what to do next. */
export function ZrmFinished({ onCertificate }: { onCertificate?: () => Promise<void> }) {
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [error, setError] = useState("");
  const wa = `${ZRM_SUPPORT.waLink}?text=${encodeURIComponent(ZRM_NEXT_STEP.waText)}`;
  return (
    <div className={`rounded-2xl border ${LINE} p-5 w-full`} style={accentWash(22)}>
      <Award size={28} aria-hidden style={{ color: "var(--color-accent, #c70000)" }} />
      <p className="mt-2 text-[21px] font-extrabold">You finished all 3 days!</p>
      <p className={`mt-1 text-[15px] ${MUTED}`}>Your recordings, tasks and bonus videos stay on the day cards below.</p>
      {onCertificate && (
        <>
          <button
            type="button"
            disabled={state === "busy"}
            onClick={async () => {
              setState("busy");
              setError("");
              try { await onCertificate(); setState("idle"); } catch (e) { setError((e as Error).message); setState("error"); }
            }}
            className={`${BTN} mt-4 w-full hover:brightness-110 disabled:opacity-60`}
            style={accent}
          >
            {state === "busy" ? <Loader2 size={17} className="animate-spin" aria-hidden /> : <Award size={17} aria-hidden />}
            {state === "busy" ? "Preparing your certificate…" : "Download your certificate"}
          </button>
          {error && <p role="alert" className="mt-2 text-[14px] text-red-500">{error}</p>}
        </>
      )}
      <div className={`mt-5 border-t ${LINE} pt-4`}>
        <p className="text-[16px] font-extrabold">{ZRM_NEXT_STEP.title}</p>
        <p className={`mt-1 text-[14px] ${MUTED}`}>{ZRM_NEXT_STEP.text}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={wa} target="_blank" rel="noopener noreferrer" className={BTN_GHOST}>
            <MessageCircle size={17} aria-hidden /> {ZRM_NEXT_STEP.cta}
          </a>
          <a href="/community" className={BTN_GHOST}>
            <Users size={17} aria-hidden /> Join the community
          </a>
        </div>
      </div>
    </div>
  );
}

/** Day 1 → Day 2 → Day 3 → Bonus. */
export function ZrmJourney({ days }: { days: ZrmDay[] }) {
  const bonusOpen = days.some((d) => d.verified);
  const steps = [
    ...days.map((d) => ({
      key: `d${d.dayNumber}`,
      label: `Day ${d.dayNumber}`,
      sub: completed(d) ? "Done" : d.state === "locked" ? "Locked" : d.state === "live" ? "Live now" : d.state === "ask" ? "Answer" : "Open",
      done: completed(d),
      locked: d.state === "locked",
    })),
    { key: "bonus", label: "Bonus", sub: bonusOpen ? "Unlocked" : "Attend live", done: bonusOpen, locked: !bonusOpen },
  ];
  return (
    <ol className="mt-6 grid grid-cols-4 gap-2 sm:gap-4 max-w-xl" aria-label="Your progress">
      {steps.map((s, i) => (
        <li key={s.key} className="relative min-w-0 text-center">
          {i > 0 && (
            <span
              aria-hidden
              className="absolute top-[18px] right-1/2 w-full h-0.5"
              style={steps[i - 1].done ? accent : { background: "var(--color-border-strong)" }}
            />
          )}
          <span
            className={`relative z-10 mx-auto h-9 w-9 rounded-full flex items-center justify-center ${s.done ? "" : `bg-[var(--color-bg-surface)] border ${LINE}`}`}
            style={s.done ? accent : undefined}
          >
            {s.done ? <CheckCircle2 size={18} aria-hidden /> : s.key === "bonus" ? <Gift size={16} aria-hidden /> : s.locked ? <Lock size={14} aria-hidden /> : <span className="text-[14px] font-bold">{i + 1}</span>}
          </span>
          <span className="mt-1.5 block text-[14px] font-bold">{s.label}</span>
          <span className={`block text-[12px] ${SUBTLE}`}>{s.sub}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * A video that loads only when tapped: a poster (the thumbnail, or a tinted
 * panel) with a play button, then the player. Keeps the page light when a day
 * has several videos.
 */
export function ZrmVideo({ src, title, thumbnailUrl }: { src: string; title: string; thumbnailUrl?: string | null }) {
  const [on, setOn] = useState(false);
  return (
    <div className={`relative w-full aspect-video rounded-xl overflow-hidden border ${LINE} bg-black`}>
      {on ? (
        <iframe
          src={withAutoplay(src)}
          title={title}
          allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          className="absolute inset-0 h-full w-full border-0"
        />
      ) : (
        <button
          type="button"
          onClick={() => setOn(true)}
          aria-label={`Play ${title}`}
          className={`group absolute inset-0 flex items-center justify-center ${FOCUS}`}
          style={thumbnailUrl ? { backgroundImage: `url(${thumbnailUrl})`, backgroundSize: "cover", backgroundPosition: "center" } : accentWash(40)}
        >
          <span className="absolute inset-0 bg-black/35 group-hover:bg-black/25 transition-colors" aria-hidden />
          <span className="relative h-14 w-14 rounded-full flex items-center justify-center shadow-lg" style={accent}>
            <Play size={24} className="ml-0.5" aria-hidden />
          </span>
        </button>
      )}
    </div>
  );
}

const OLD_PREP_KEY = "tbt_zrm_prep";

/** A short "get ready" checklist, saved to the person's account. */
export function ZrmPrep({ initial, onSave }: { initial: string[]; onSave?: (items: string[]) => Promise<unknown> }) {
  const [ticked, setTicked] = useState<string[]>(initial);
  const [error, setError] = useState("");
  const migrated = useRef(false);
  const initialKey = initial.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setTicked(initial); }, [initialKey]);

  // Ticks used to live in this browser only: carry them over to the account once.
  useEffect(() => {
    if (migrated.current || !onSave) return;
    migrated.current = true;
    try {
      const old = JSON.parse(localStorage.getItem(OLD_PREP_KEY) ?? "[]");
      if (Array.isArray(old) && old.length && initial.length === 0) {
        const items = old.filter((x): x is string => typeof x === "string" && ZRM_PREP.some((p) => p.id === x));
        if (items.length) { setTicked(items); void onSave(items).catch(() => {}); }
      }
      localStorage.removeItem(OLD_PREP_KEY);
    } catch { /* private mode: nothing to carry over */ }
  }, [initial, onSave]);

  const toggle = (id: string) => {
    const before = ticked;
    const next = ticked.includes(id) ? ticked.filter((x) => x !== id) : [...ticked, id];
    setTicked(next);
    setError("");
    onSave?.(next).catch(() => { setTicked(before); setError("Your tick was not saved. Please try again."); });
  };
  const doneCount = ZRM_PREP.filter((p) => ticked.includes(p.id)).length;
  return (
    <section className={SECTION} aria-labelledby="prep-title">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <h2 id="prep-title" className={H2}>Get ready for Day 1</h2>
        <p className={`text-[14px] font-bold ${MUTED}`}>{`${doneCount} of ${ZRM_PREP.length} ready`}</p>
      </div>
      {error && <p role="alert" className="mt-3 text-[14px] text-red-500">{error}</p>}
      <ul className="mt-6 grid sm:grid-cols-2 gap-3">
        {ZRM_PREP.map((p) => {
          const on = ticked.includes(p.id);
          return (
            <li key={p.id}>
              <label className={`flex items-start gap-3 rounded-xl border ${LINE} p-4 cursor-pointer ${on ? BAND : HOVER}`}>
                <input type="checkbox" checked={on} onChange={() => toggle(p.id)} className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent,#c70000)]" />
                <span className="min-w-0">
                  <span className={`block text-[16px] font-bold ${on ? "line-through opacity-70" : ""}`}>{p.title}</span>
                  <span className={`mt-0.5 block text-[14px] ${MUTED}`}>{p.text}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ZrmOutcomes({ band = true }: { band?: boolean }) {
  return (
    <section className={band ? `border-t ${LINE} ${BAND}` : ""} aria-labelledby="outcomes-title">
      <div className={SECTION}>
        <h2 id="outcomes-title" className={H2}>What you will walk away with</h2>
        <ul className="mt-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {ZRM_OUTCOMES.map((o) => (
            <li key={o.title} className={`${CARD} p-4`}>
              <CheckCircle2 size={22} aria-hidden style={{ color: "var(--color-accent, #c70000)" }} />
              <p className="mt-2 text-[17px] font-extrabold">{o.title}</p>
              <p className={`mt-1 text-[15px] leading-relaxed ${MUTED}`}>{o.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function ZrmBonus({ unlocked }: { unlocked: boolean }) {
  return (
    <section className={SECTION} aria-labelledby="bonus-title">
      <div className={`rounded-2xl border ${LINE} p-5 sm:p-8 grid md:grid-cols-[auto_1fr] gap-5 items-center`} style={accentWash(22)}>
        <span className="h-14 w-14 rounded-2xl flex items-center justify-center" style={accent}>
          <Gift size={28} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="bonus-title" className="text-[22px] sm:text-[26px] leading-tight font-extrabold">{ZRM_BONUS.title}</h2>
          <p className={`mt-1.5 max-w-[60ch] text-[16px] leading-relaxed ${MUTED}`}>
            {unlocked ? "Your bonus videos are unlocked. Find them on the day cards above." : ZRM_BONUS.text}
          </p>
        </div>
      </div>
    </section>
  );
}

export function ZrmMentor({ band = true }: { band?: boolean }) {
  const initials = ZRM_MENTOR.name.split(" ").map((w) => w[0]).join("").slice(0, 2);
  return (
    <section className={band ? `border-t ${LINE} ${BAND}` : ""} aria-labelledby="mentor-title">
      <div className={`${SECTION} grid lg:grid-cols-[1fr_1.4fr] gap-6 lg:gap-16`}>
        <div>
          <h2 id="mentor-title" className={H2}>Your mentor</h2>
          <div className="mt-5 flex items-center gap-4">
            <span className="h-14 w-14 shrink-0 rounded-full flex items-center justify-center text-[20px] font-black" style={accent} aria-hidden>
              {initials}
            </span>
            <div className="min-w-0">
              <p className="text-[19px] font-extrabold">{ZRM_MENTOR.name}</p>
              <p className={`text-[14px] ${MUTED}`}>{ZRM_MENTOR.role}</p>
            </div>
          </div>
        </div>
        <div className={`grid gap-3 text-[16px] leading-relaxed ${MUTED}`}>
          {ZRM_MENTOR.story.map((p) => <p key={p.slice(0, 20)}>{p}</p>)}
        </div>
      </div>
    </section>
  );
}

export interface ZrmTestimonial { name: string; business: string | null; quote: string }

/** Real quotes from past attendees (entered by the admin); hidden when there are none. */
export function ZrmTestimonials({ items }: { items: ZrmTestimonial[] }) {
  if (!items.length) return null;
  return (
    <section className={SECTION} aria-labelledby="testimonials-title">
      <h2 id="testimonials-title" className={H2}>What attendees say</h2>
      <ul className="mt-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {items.map((t, i) => (
          <li key={i} className={`${CARD} p-5 flex flex-col`}>
            <Quote size={20} aria-hidden style={{ color: "var(--color-accent, #c70000)" }} />
            <blockquote className="mt-2 flex-1 text-[15px] leading-relaxed whitespace-pre-line break-words">{t.quote}</blockquote>
            <p className="mt-3 text-[15px] font-bold break-words">{t.name}</p>
            {t.business && <p className={`text-[13px] ${MUTED} break-words`}>{t.business}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ZrmFaq() {
  return (
    <section className={SECTION} aria-labelledby="faq-title">
      <h2 id="faq-title" className={H2}>Questions</h2>
      <div className={`mt-5 border-y ${LINE}`}>
        {ZRM_FAQ.map((f, i) => (
          <details key={f.q} className={`group ${i > 0 ? `border-t ${LINE}` : ""}`}>
            <summary className={`flex items-center justify-between gap-4 py-4 cursor-pointer list-none text-[16px] font-bold ${FOCUS}`}>
              {f.q}
              <ChevronDown size={18} aria-hidden className="shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <p className={`pb-4 max-w-[70ch] text-[15px] leading-relaxed ${MUTED}`}>{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function ZrmSupport() {
  return (
    <section className={`border-t ${LINE}`} aria-labelledby="support-title">
      <div className={`${SECTION} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
        <div>
          <h2 id="support-title" className="text-[22px] font-extrabold">Need help?</h2>
          <p className={`mt-1 text-[15px] ${MUTED}`}>{`Our support team is on WhatsApp at ${ZRM_SUPPORT.phoneDisplay}.`}</p>
        </div>
        <a href={ZRM_SUPPORT.waLink} target="_blank" rel="noopener noreferrer" className={BTN_GHOST}>
          <MessageCircle size={17} aria-hidden /> {ZRM_SUPPORT.label}
        </a>
      </div>
    </section>
  );
}

/**
 * Shown when no workshop is scheduled, so the page never looks empty: the 3 day
 * slots, each of which says the session is coming soon when opened.
 */
export function ZrmComingSoonDays() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section id="your-days" className={`scroll-mt-4 border-t ${LINE} ${BAND}`}>
      <div className={SECTION}>
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <h2 className={H2}>Your 3 days</h2>
          <p className={`text-[14px] font-bold ${MUTED}`}>Dates coming soon</p>
        </div>
        <ol className="mt-6 grid gap-3">
          {[1, 2, 3].map((n) => {
            const isOpen = open === n;
            return (
              <li key={n} id={`day-${n}`} className={`scroll-mt-6 ${CARD}`}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`day-${n}-soon`}
                  onClick={() => setOpen(isOpen ? null : n)}
                  className={`w-full flex items-center justify-between gap-4 p-4 sm:p-5 text-left rounded-2xl ${HOVER} ${FOCUS}`}
                >
                  <span className="min-w-0">
                    <span className={`block ${EYEBROW}`}>{`Day ${n}`}</span>
                    <span className="mt-0.5 block text-[18px] sm:text-[20px] font-extrabold">{`Day ${n} live session`}</span>
                  </span>
                  <span className="flex items-center gap-3 shrink-0">
                    <span className={`inline-flex items-center gap-1.5 rounded-full border ${LINE} px-3 py-1 text-[12px] font-bold`}>
                      <Clock size={13} aria-hidden /> Coming soon
                    </span>
                    <ChevronDown size={18} aria-hidden className={`transition-transform ${isOpen ? "rotate-180" : ""}`} />
                  </span>
                </button>
                {isOpen && (
                  <div id={`day-${n}-soon`} role="status" className="px-4 sm:px-5 pb-5 -mt-1">
                    <p className="text-[16px] font-bold">{`Day ${n} is coming soon.`}</p>
                    <p className={`mt-1 max-w-[60ch] text-[15px] ${MUTED}`}>
                      There is no live session scheduled right now. The date, time and Zoom link will show here as soon as the next workshop is announced.
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
