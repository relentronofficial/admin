"use client";

import { useEffect, useState } from "react";
import {
  ArrowDown, CalendarPlus, Check, CheckCircle2, ChevronDown, Clock, Gift, Lock, MessageCircle, PartyPopper, Radio, Video,
} from "lucide-react";
import type { ZrmDay } from "@/lib/api/services/home.service";
import { ZRM_BONUS, ZRM_FAQ, ZRM_MENTOR, ZRM_OUTCOMES, ZRM_PREP, ZRM_SUPPORT } from "./zrmContent";
import { accent, BTN, dayDate, FOCUS, H2, icsHref, time } from "./zrmUi";

// The parts of the ZRM page around the 3 day cards: what to do next, the journey,
// getting ready, what you get, the bonus, the mentor, questions and support.

const completed = (d: ZrmDay) => d.state === "done" || d.state === "recording_pending";
const SECTION = "mx-auto max-w-6xl px-4 sm:px-6 py-14 lg:py-20";

/** The day that needs the person now: live, waiting for an answer, or the next one coming up. */
export function nextDay(days: ZrmDay[]): ZrmDay | null {
  return (
    days.find((d) => d.state === "live") ??
    days.find((d) => d.state === "ask") ??
    days.find((d) => d.state === "upcoming") ??
    null
  );
}

function split(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}

export function Countdown({ to, offset }: { to: number; offset: number }) {
  // Ticks every second on the server's clock.
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    const id = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(id);
  }, [offset]);
  const t = split(to - now);
  const parts: Array<[number, string]> = [[t.d, "days"], [t.h, "hrs"], [t.m, "min"], [t.s, "sec"]];
  return (
    <div className="mt-4 grid grid-cols-4 gap-2" role="timer" aria-label={`${t.d} days ${t.h} hours ${t.m} minutes to go`}>
      {parts.map(([n, label]) => (
        <div key={label} className="rounded-xl bg-black/40 border border-white/10 py-3 text-center">
          <span className="block text-[28px] sm:text-[34px] font-black tabular-nums leading-none">{String(n).padStart(2, "0")}</span>
          <span className="mt-1 block text-[12px] uppercase tracking-widest text-white/60">{label}</span>
        </div>
      ))}
    </div>
  );
}

/** The one thing to do now, at the top of the page. */
export function ZrmNextUp({
  runTitle, days, offset, countdown = true,
}: {
  runTitle: string;
  days: ZrmDay[];
  offset: number;
  /** False when the page hero already counts down to this session. */
  countdown?: boolean;
}) {
  const day = nextDay(days);
  const allDone = days.length > 0 && days.every(completed);
  const frame = "rounded-2xl border border-white/15 p-5 sm:p-6 w-full";
  const bg = {
    background:
      "linear-gradient(150deg, color-mix(in srgb, var(--color-accent, #c70000) 35%, #000) 0%, #0b0b0b 70%)",
  };

  if (allDone) {
    return (
      <div className={frame} style={bg}>
        <PartyPopper size={28} aria-hidden />
        <p className="mt-3 text-[22px] font-extrabold">You finished all 3 days!</p>
        <p className="mt-2 text-[16px] text-white/80">Your recordings, tasks and any bonus videos stay on the day cards below.</p>
        <a href="#your-days" className={`${BTN} mt-5 w-full sm:w-auto hover:brightness-110`} style={accent}>
          Go to your days <ArrowDown size={18} aria-hidden />
        </a>
      </div>
    );
  }
  if (!day) {
    // The next day is locked behind an earlier one that is done: nothing to act on yet.
    return (
      <div className={frame} style={bg}>
        <p className="text-[14px] font-bold uppercase tracking-widest text-white/70">Up next</p>
        <p className="mt-2 text-[18px] text-white/85">Finish the day before to open the next one.</p>
      </div>
    );
  }
  const n = day.dayNumber;
  const when = day.startsAt && day.endsAt ? `${dayDate(day.startsAt)} · ${time(day.startsAt)} – ${time(day.endsAt)} IST` : null;

  return (
    <div className={frame} style={bg} aria-labelledby="next-up-title">
      <p className="flex items-center gap-2 text-[14px] font-bold uppercase tracking-widest text-white/80">
        {day.state === "live" ? <Radio size={16} aria-hidden /> : null}
        {day.state === "live" ? "Live now" : day.state === "ask" ? "Session ended" : "Up next"}
      </p>
      <p id="next-up-title" className="mt-2 text-[24px] sm:text-[28px] leading-tight font-extrabold break-words">
        {`Day ${n}: ${day.title}`}
      </p>
      {when && <p className="mt-1 text-[15px] text-white/80">{when}</p>}

      {day.state === "upcoming" && day.startsAt && (
        <>
          {countdown && <Countdown to={new Date(day.startsAt).getTime()} offset={offset} />}
          <p className="mt-3 text-[14px] text-white/70">The Join on Zoom button shows here 15 minutes before the start.</p>
          {icsHref(runTitle, day) && (
            <a href={icsHref(runTitle, day)!} download={`zrm-day-${n}.ics`} className={`${BTN} mt-4 w-full sm:w-auto border border-white/30 hover:bg-white/10`}>
              <CalendarPlus size={18} aria-hidden /> Add to calendar
            </a>
          )}
        </>
      )}
      {day.state === "live" &&
        (day.zoomJoinUrl ? (
          <a href={day.zoomJoinUrl} target="_blank" rel="noopener noreferrer" className={`${BTN} mt-5 w-full hover:brightness-110`} style={accent}>
            <Video size={18} aria-hidden /> Join on Zoom
          </a>
        ) : (
          <p className="mt-4 text-[16px] text-white/85">The Zoom link will be shared here in a moment.</p>
        ))}
      {day.state === "ask" && (
        <>
          <p className="mt-4 text-[16px] text-white/85">Tell us if you attended to get the recording and open the next day.</p>
          <a href={`#day-${n}`} className={`${BTN} mt-4 w-full sm:w-auto hover:brightness-110`} style={accent}>
            Answer now <ArrowDown size={18} aria-hidden />
          </a>
        </>
      )}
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
    <ol className="mt-8 grid grid-cols-4 gap-2 sm:gap-4" aria-label="Your progress">
      {steps.map((s, i) => (
        <li key={s.key} className="relative min-w-0 text-center">
          {i > 0 && (
            <span
              aria-hidden
              className="absolute top-5 right-1/2 w-full h-0.5 -z-0"
              style={steps[i - 1].done ? accent : { background: "rgba(255,255,255,0.15)" }}
            />
          )}
          <span
            className={`relative z-10 mx-auto h-10 w-10 rounded-full flex items-center justify-center ${s.done ? "" : "bg-black border border-white/30"}`}
            style={s.done ? accent : undefined}
          >
            {s.done ? <Check size={20} aria-hidden /> : s.key === "bonus" ? <Gift size={18} aria-hidden /> : s.locked ? <Lock size={16} aria-hidden /> : <span className="text-[15px] font-bold">{i + 1}</span>}
          </span>
          <span className="mt-2 block text-[15px] font-bold">{s.label}</span>
          <span className="block text-[13px] text-white/65">{s.sub}</span>
        </li>
      ))}
    </ol>
  );
}

const PREP_KEY = "tbt_zrm_prep";

/** A short "get ready" checklist; ticks stay on this device only. */
export function ZrmPrep() {
  const [ticked, setTicked] = useState<string[]>([]);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PREP_KEY) ?? "[]");
      if (Array.isArray(v)) setTicked(v.filter((x) => typeof x === "string"));
    } catch {
      /* private mode or bad data: start empty */
    }
  }, []);
  const toggle = (id: string) =>
    setTicked((t) => {
      const next = t.includes(id) ? t.filter((x) => x !== id) : [...t, id];
      try { localStorage.setItem(PREP_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  const doneCount = ZRM_PREP.filter((p) => ticked.includes(p.id)).length;
  return (
    <section className={SECTION} aria-labelledby="prep-title">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <h2 id="prep-title" className={H2}>Get ready for Day 1</h2>
        <p className="text-[15px] font-bold text-white/75">{`${doneCount} of ${ZRM_PREP.length} ready`}</p>
      </div>
      <ul className="mt-8 grid sm:grid-cols-2 gap-3">
        {ZRM_PREP.map((p) => {
          const on = ticked.includes(p.id);
          return (
            <li key={p.id}>
              <label className={`flex items-start gap-3 rounded-xl border p-4 cursor-pointer ${on ? "border-white/40 bg-white/[0.06]" : "border-white/15 hover:bg-white/[0.04]"}`}>
                <input type="checkbox" checked={on} onChange={() => toggle(p.id)} className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent,#c70000)]" />
                <span className="min-w-0">
                  <span className={`block text-[17px] font-bold ${on ? "line-through decoration-white/50" : ""}`}>{p.title}</span>
                  <span className="mt-1 block text-[15px] text-white/70">{p.text}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ZrmOutcomes() {
  return (
    <section className="border-t border-white/10 bg-white/[0.04]" aria-labelledby="outcomes-title">
      <div className={SECTION}>
        <h2 id="outcomes-title" className={H2}>What you will walk away with</h2>
        <ul className="mt-9 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {ZRM_OUTCOMES.map((o) => (
            <li key={o.title} className="rounded-xl border border-white/15 p-5">
              <CheckCircle2 size={24} aria-hidden style={{ color: "var(--color-accent, #c70000)" }} />
              <p className="mt-3 text-[19px] font-extrabold">{o.title}</p>
              <p className="mt-1 text-[16px] leading-relaxed text-white/75">{o.text}</p>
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
      <div
        className="rounded-2xl border border-white/15 p-6 sm:p-10 grid md:grid-cols-[auto_1fr] gap-6 items-center"
        style={{ background: "linear-gradient(120deg, color-mix(in srgb, var(--color-accent, #c70000) 30%, #000) 0%, #0b0b0b 80%)" }}
      >
        <span className="h-16 w-16 rounded-2xl flex items-center justify-center" style={accent}>
          <Gift size={32} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="bonus-title" className="text-[26px] sm:text-[32px] leading-tight font-extrabold">{ZRM_BONUS.title}</h2>
          <p className="mt-2 max-w-[60ch] text-[17px] leading-relaxed text-white/80">
            {unlocked ? "Your bonus videos are unlocked. Find them on the day cards above." : ZRM_BONUS.text}
          </p>
        </div>
      </div>
    </section>
  );
}

export function ZrmMentor() {
  const initials = ZRM_MENTOR.name.split(" ").map((w) => w[0]).join("").slice(0, 2);
  return (
    <section className="border-t border-white/10 bg-white/[0.04]" aria-labelledby="mentor-title">
      <div className={`${SECTION} grid lg:grid-cols-[1fr_1.4fr] gap-10 lg:gap-20`}>
        <div>
          <h2 id="mentor-title" className={H2}>Your mentor</h2>
          <div className="mt-8 flex items-center gap-4">
            <span className="h-16 w-16 shrink-0 rounded-full flex items-center justify-center text-[22px] font-black" style={accent} aria-hidden>
              {initials}
            </span>
            <div className="min-w-0">
              <p className="text-[21px] font-extrabold">{ZRM_MENTOR.name}</p>
              <p className="text-[15px] text-white/70">{ZRM_MENTOR.role}</p>
            </div>
          </div>
        </div>
        <div className="grid gap-4 text-[17px] leading-relaxed text-white/80">
          {ZRM_MENTOR.story.map((p) => <p key={p.slice(0, 20)}>{p}</p>)}
        </div>
      </div>
    </section>
  );
}

export function ZrmFaq() {
  return (
    <section className={SECTION} aria-labelledby="faq-title">
      <h2 id="faq-title" className={H2}>Questions</h2>
      <div className="mt-8 divide-y divide-white/15 border-y border-white/15">
        {ZRM_FAQ.map((f) => (
          <details key={f.q} className="group">
            <summary className={`flex items-center justify-between gap-4 py-5 cursor-pointer list-none text-[18px] font-bold ${FOCUS}`}>
              {f.q}
              <ChevronDown size={20} aria-hidden className="shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <p className="pb-5 max-w-[70ch] text-[16px] leading-relaxed text-white/75">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function ZrmSupport() {
  return (
    <section className="border-t border-white/10" aria-labelledby="support-title">
      <div className={`${SECTION} flex flex-col sm:flex-row sm:items-center justify-between gap-6`}>
        <div>
          <h2 id="support-title" className="text-[26px] font-extrabold">Need help?</h2>
          <p className="mt-1 text-[16px] text-white/75">{`Our support team is on WhatsApp at ${ZRM_SUPPORT.phoneDisplay}.`}</p>
        </div>
        <a href={ZRM_SUPPORT.waLink} target="_blank" rel="noopener noreferrer" className={`${BTN} border border-white/30 hover:bg-white/10`}>
          <MessageCircle size={18} aria-hidden /> {ZRM_SUPPORT.label}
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
    <section id="your-days" className="scroll-mt-4 border-t border-white/10 bg-white/[0.04]">
      <div className={SECTION}>
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <h2 className={H2}>Your 3 days</h2>
          <p className="text-[15px] font-bold text-white/80">Dates coming soon</p>
        </div>
        <ol className="mt-10 grid gap-5">
          {[1, 2, 3].map((n) => {
            const isOpen = open === n;
            return (
              <li key={n} id={`day-${n}`} className="scroll-mt-6 rounded-2xl border border-white/15">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`day-${n}-soon`}
                  onClick={() => setOpen(isOpen ? null : n)}
                  className={`w-full flex items-center justify-between gap-4 p-5 sm:p-7 text-left rounded-2xl hover:bg-white/[0.04] ${FOCUS}`}
                >
                  <span className="min-w-0">
                    <span className="block text-[14px] font-bold uppercase tracking-widest text-white/60">{`Day ${n}`}</span>
                    <span className="mt-1 block text-[22px] sm:text-[26px] font-extrabold">{`Day ${n} live session`}</span>
                  </span>
                  <span className="flex items-center gap-3 shrink-0">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 px-3 py-1 text-[13px] font-bold">
                      <Clock size={14} aria-hidden /> Coming soon
                    </span>
                    <ChevronDown size={20} aria-hidden className={`transition-transform ${isOpen ? "rotate-180" : ""}`} />
                  </span>
                </button>
                {isOpen && (
                  <div id={`day-${n}-soon`} role="status" className="px-5 sm:px-7 pb-6 -mt-1">
                    <p className="text-[17px] font-bold">{`Day ${n} is coming soon.`}</p>
                    <p className="mt-1 max-w-[60ch] text-[16px] text-white/75">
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
