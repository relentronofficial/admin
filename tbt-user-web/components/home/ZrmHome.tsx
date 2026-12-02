"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarPlus, Check, ExternalLink, Gift, ListChecks, Lock, PlayCircle, Video } from "lucide-react";
import { homeService, type HomeProfile, type ZrmDay, type ZrmView } from "@/lib/api/services/home.service";

// The ZRM (Zero Rupee Marketing) 3-day workshop: what a signed-in /home person sees.
// The server decides each day's state and only sends the links that state allows.

const accent = { background: "var(--color-accent, #c70000)" };
const H2 = "text-[30px] sm:text-[38px] leading-tight font-extrabold text-balance";
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const BTN = `inline-flex items-center justify-center gap-2 min-h-12 px-6 rounded-lg text-[16px] font-bold ${FOCUS}`;
const JOIN_EARLY_MS = 15 * 60_000;

const ist = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...o });
const dayDate = (iso: string) => ist(iso, { weekday: "long", day: "numeric", month: "long" });
const time = (iso: string) => ist(iso, { hour: "numeric", minute: "2-digit" });

function until(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  if (d > 0) return `${d} day${d > 1 ? "s" : ""}${h ? ` ${h} hr` : ""}`;
  if (h > 0) return `${h} hr${min ? ` ${min} min` : ""}`;
  return `${min} min`;
}

/** A calendar file for the day, made in the browser. */
function icsHref(title: string, day: ZrmDay): string | null {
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
  day: ZrmDay;
  now: number;
  busy: boolean;
  error: string;
  onAnswer: (attended: boolean) => void;
}

function DayCard({ runTitle, day, now, busy, error, onAnswer }: DayProps) {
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
          <p className="text-[16px] text-white/75">{`Opens after you finish Day ${n - 1}.`}</p>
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

interface Props {
  profile: HomeProfile;
  onSignOut: () => void;
}

export function ZrmHome({ profile, onSignOut }: Props) {
  const [view, setView] = useState<ZrmView | null>(null);
  const [state, setState] = useState<"loading" | "failed" | "ready">("loading");
  const [offset, setOffset] = useState(0); // server clock − this device's clock
  const [now, setNow] = useState(() => Date.now());
  const [busyDay, setBusyDay] = useState<number | null>(null);
  const [answerError, setAnswerError] = useState<{ day: number; text: string } | null>(null);
  const scrolled = useRef(false);

  const take = useCallback((v: ZrmView) => {
    const off = new Date(v.serverNow).getTime() - Date.now();
    setOffset(off);
    setNow(Date.now() + off);
    setView(v);
  }, []);

  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setState("loading");
      homeService.zrm().then(
        (v) => { take(v); setState("ready"); },
        () => { if (!quiet) setState("failed"); },
      );
    },
    [take],
  );
  useEffect(() => load(), [load]);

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
      take(await homeService.answerZrm(dayNumber, attended));
    } catch (e) {
      setAnswerError({ day: dayNumber, text: `Your answer was not saved. ${(e as Error).message}` });
    } finally {
      setBusyDay(null);
    }
  };

  const firstName = profile.fullName.split(" ")[0];
  const run = view?.run ?? null;
  const days = view?.days ?? [];
  const first = days[0]?.startsAt;
  const last = days[days.length - 1]?.endsAt;
  const doneCount = days.filter((d) => d.state === "done" || d.state === "recording_pending").length;

  return (
    <>
      <header className="mx-auto max-w-6xl px-4 sm:px-6 h-20 flex items-center justify-between gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/tbt_logo.png" alt="Tamil Business Tribe" className="h-10 w-auto" />
        <button
          type="button"
          onClick={onSignOut}
          className={`min-h-11 px-4 rounded-lg border border-white/25 text-[14px] font-bold hover:bg-white/10 ${FOCUS}`}
        >
          Sign out
        </button>
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-8 pb-14 lg:pt-16 lg:pb-20">
          <p className="text-[18px] text-white/80 break-words">{`Vanakkam, ${firstName}`}</p>
          <h1 className="mt-3 text-[38px] sm:text-[52px] lg:text-[60px] leading-[1.05] font-black text-balance break-words">
            {run?.title ?? "Zero Rupee Marketing"}
          </h1>
          {state === "ready" && (
            <p className="mt-6 max-w-[52ch] text-[17px] leading-relaxed text-white/75">
              {run
                ? run.subtitle ??
                  (first && last
                    ? `A 3-day live workshop on Zoom, ${ist(first, { day: "numeric", month: "long" })} to ${ist(last, { day: "numeric", month: "long" })}. Finish each day to open the next.`
                    : "A 3-day live workshop on Zoom. Finish each day to open the next.")
                : "The next workshop dates will be shared here soon. Please check back."}
            </p>
          )}
          {run && state === "ready" && (
            <p className="mt-5 text-[15px] font-bold text-white/80" aria-label={`${doneCount} of 3 days completed`}>
              <span className="inline-flex gap-1.5 align-middle mr-3" aria-hidden>
                {days.map((d) => (
                  <span
                    key={d.dayNumber}
                    className="h-2 w-10 rounded-full"
                    style={d.state === "done" || d.state === "recording_pending" ? accent : { background: "rgba(255,255,255,0.2)" }}
                  />
                ))}
              </span>
              {`${doneCount} of 3 days completed`}
            </p>
          )}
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
          <section className="border-t border-white/10 bg-white/[0.04]">
            <div className="mx-auto max-w-6xl px-4 sm:px-6 py-14 lg:py-20">
              <h2 className={H2}>Your 3 days</h2>
              <ol className="mt-8 grid gap-5">
                {days.map((d) => (
                  <DayCard
                    key={d.dayNumber}
                    runTitle={run.title}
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
      </main>

      <footer className="mx-auto max-w-6xl px-4 sm:px-6 py-10 text-[14px] text-white/65">
        © {new Date().getFullYear()} Tamil Business Tribe
      </footer>
    </>
  );
}
