"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Radio } from "lucide-react";
import { homeService, type ZrmHero } from "@/lib/api/services/home.service";
import { Countdown } from "./ZrmSections";
import { dayDate, time } from "./zrmUi";

// The top of /home, for everyone (signed in or not): the admin's hero image on the
// left and a countdown on the right. The countdown never stops: it counts to the
// next day of the live workshop, then to Day 1 of the next batch (decided by the
// server, zrmCountdown in backend lib/zrmLogic.ts).

const REFRESH_MS = 10 * 60_000;
const MAX_TIMEOUT_MS = 2_000_000_000; // setTimeout's limit is ~24.8 days

interface Props {
  /** Signed in with the workshop days below: "live now" links to that day. */
  signedIn: boolean;
}

export function HomeHero({ signedIn }: Props) {
  const [hero, setHero] = useState<ZrmHero | null>(null);
  const [failed, setFailed] = useState(false);
  const [offset, setOffset] = useState(0); // server clock − this device's clock

  const load = useCallback(() => {
    homeService.hero().then(
      (h) => {
        setOffset(new Date(h.serverNow).getTime() - Date.now());
        setHero(h);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, []);
  useEffect(load, [load]);

  // Move on as soon as the session starts or ends, and check in now and then
  // (an admin may add the next batch while the page is open).
  useEffect(() => {
    const bounds = [hero?.next?.startsAt, hero?.liveNow?.endsAt]
      .filter((x): x is string => !!x)
      .map((iso) => new Date(iso).getTime() - (Date.now() + offset) + 1000)
      .filter((ms) => ms > 0 && ms < MAX_TIMEOUT_MS);
    const timers = bounds.map((ms) => setTimeout(load, ms));
    const every = setInterval(load, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      timers.forEach(clearTimeout);
      clearInterval(every);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hero, offset, load]);

  const next = hero?.next ?? null;
  const live = hero?.liveNow ?? null;

  return (
    <section
      aria-label="Next session"
      className="mx-auto max-w-6xl px-4 sm:px-6 pt-6 pb-10 lg:pt-10 lg:pb-14 grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-10 items-center"
    >
      <div className="min-w-0 relative w-full aspect-[4/3] rounded-2xl overflow-hidden border border-white/10 bg-white/[0.04]">
        {hero?.heroImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={hero.heroImageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div
            className="absolute inset-0 flex items-center justify-center"
            style={{ background: "linear-gradient(150deg, color-mix(in srgb, var(--color-accent, #c70000) 40%, #000) 0%, #0b0b0b 75%)" }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/tbt_logo.png" alt="" className="w-1/2 max-w-[260px] h-auto opacity-90" />
          </div>
        )}
      </div>

      <div
        className="min-w-0 w-full rounded-2xl border border-white/15 p-5 sm:p-7"
        style={{ background: "linear-gradient(150deg, color-mix(in srgb, var(--color-accent, #c70000) 35%, #000) 0%, #0b0b0b 70%)" }}
      >
        {live && (
          <p className="mb-4 inline-flex flex-wrap items-center gap-2 rounded-full px-3 py-1 text-[14px] font-bold" style={{ background: "var(--color-accent, #c70000)" }}>
            <Radio size={15} aria-hidden />
            {`Day ${live.dayNumber} is live now`}
            {signedIn && (
              <a href={`#day-${live.dayNumber}`} className="underline underline-offset-4">
                Join
              </a>
            )}
          </p>
        )}

        {!hero && !failed && (
          <p role="status" className="text-[16px] text-white/70">
            Loading the next session…
          </p>
        )}
        {!hero && failed && (
          <div>
            <p role="alert" className="text-[16px]">The next session could not load.</p>
            <button type="button" onClick={load} className="mt-3 min-h-11 text-[15px] underline underline-offset-4">
              Try again
            </button>
          </div>
        )}

        {hero && next && (
          <>
            <p className="flex items-center gap-2 text-[14px] font-bold uppercase tracking-widest text-white/80">
              <CalendarClock size={16} aria-hidden />
              {next.kind === "session" ? "Next session starts in" : "Next batch starts in"}
            </p>
            <Countdown to={new Date(next.startsAt).getTime()} offset={offset} />
            <p className="mt-5 text-[22px] sm:text-[26px] leading-tight font-extrabold break-words">
              {next.kind === "session" ? `Day ${next.dayNumber}: ${next.title}` : next.runTitle}
            </p>
            <p className="mt-1 text-[16px] text-white/80">{`${dayDate(next.startsAt)} · ${time(next.startsAt)} IST`}</p>
            {next.kind === "session" && <p className="mt-1 text-[15px] text-white/65 break-words">{next.runTitle}</p>}
          </>
        )}

        {hero && !next && (
          <>
            <p className="text-[14px] font-bold uppercase tracking-widest text-white/80">Next batch</p>
            <p className="mt-3 text-[22px] leading-tight font-extrabold">The next batch dates will be announced here soon.</p>
            <p className="mt-2 text-[16px] text-white/75">The countdown starts as soon as they are set.</p>
          </>
        )}
      </div>
    </section>
  );
}
