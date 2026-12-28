"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Phone, PhoneOff } from "lucide-react";
import { useMe } from "@/lib/hooks/useUser";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import { useSuppressAds } from "@/lib/ads/useRegisterMedia";
import { pausePlayingMedia } from "@/lib/ads/mediaRegistry";
import { getSocket } from "@/lib/socket/client";
import { voiceCallsService, type IncomingVoiceCall as Call } from "@/lib/api/services/voiceCalls.service";

const RINGTONE = "/sounds/voice-call-ringtone.mp3";
/** While ringing, ask this often whether another device answered or the team stopped the call. */
const RINGING_CHECK_SECONDS = 5;
const RETRY_SECONDS = 60;
/** Lets the page's other components open the shared socket first. */
const SOCKET_DELAY_MS = 3_000;

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const isGone = (e: unknown) => {
  const x = e as { status?: number; response?: { status?: number } } | null;
  return (x?.response?.status ?? x?.status) === 409;
};

/**
 * In-app voice call: while the app is open, a call scheduled for the member's
 * batch rings here with a ringtone; answering plays the recording and the call
 * ends with it. The server decides what is ringing. The socket event is only a
 * hint to ask sooner; the timer set from `checkInSeconds` is what guarantees it.
 */
export function IncomingVoiceCall() {
  const { data: me } = useMe();
  const enabled = (me as { status?: string } | undefined)?.status === "active";

  const [call, setCall] = useState<Call | null>(null);
  const [answered, setAnswered] = useState(false);
  const callRef = useRef<Call | null>(null);
  const answeredRef = useRef(false);
  const handled = useRef(new Set<string>());
  const voice = useRef<HTMLAudioElement | null>(null);
  const answerSent = useRef<Promise<unknown>>(Promise.resolve());
  const resumeMedia = useRef<() => void>(() => {});

  const close = useCallback(() => {
    const c = callRef.current;
    if (!c) return;
    handled.current.add(c.id);
    callRef.current = null;
    answeredRef.current = false;
    if (voice.current) {
      voice.current.onended = null;
      voice.current.onerror = null;
      voice.current.pause();
      voice.current = null;
    }
    setCall(null);
    setAnswered(false);
    resumeMedia.current();
    resumeMedia.current = () => {};
  }, []);

  /** Recording finished, or the member hung up. */
  const hangUp = useCallback(() => {
    const c = callRef.current;
    if (!c) return;
    const seconds = Math.round(voice.current?.currentTime ?? 0);
    void answerSent.current.then(() => voiceCallsService.end(c.id, seconds)).catch(() => {});
    close();
  }, [close]);

  const ring = useCallback((c: Call) => {
    callRef.current = c;
    resumeMedia.current = pausePlayingMedia();
    // A fullscreen video would cover the call screen.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    setCall(c);
    voiceCallsService.ringing(c.id).catch(() => {});
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let run = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async () => {
      if (answeredRef.current) return;
      const mine = ++run;
      clearTimeout(timer);
      let wait = RETRY_SECONDS;
      try {
        const res = await voiceCallsService.incoming();
        if (stopped || mine !== run) return;
        const next = res.data?.call ?? null;
        wait = res.data?.checkInSeconds ?? RETRY_SECONDS;
        const current = callRef.current;
        if (!answeredRef.current) {
          if (current && next?.id !== current.id) close();
          if (next && !callRef.current && !handled.current.has(next.id)) ring(next);
        }
      } catch {
        /* offline or signed out: ask again later */
      }
      if (stopped || mine !== run) return;
      timer = setTimeout(check, (callRef.current ? RINGING_CHECK_SECONDS : wait) * 1000);
    };

    void check();
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    const onChanged = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    let off = () => {};
    const socketTimer = setTimeout(() => {
      void getSocket().then((s) => {
        if (stopped) return;
        s.on("voice_call:changed", onChanged);
        off = () => { s.off("voice_call:changed", onChanged); };
      }).catch(() => {});
    }, SOCKET_DELAY_MS);

    const recheck = () => void check();
    recheckRef.current = recheck;
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(socketTimer);
      document.removeEventListener("visibilitychange", onVisible);
      off();
    };
  }, [enabled, close, ring]);

  /** Restarts the checks after a call (they stop while one is answered). */
  const recheckRef = useRef<() => void>(() => {});
  const hadCall = useRef(false);
  useEffect(() => {
    if (call) hadCall.current = true;
    else if (hadCall.current) { hadCall.current = false; recheckRef.current(); }
  }, [call]);

  // Leaving the page mid-call ends it.
  useEffect(() => () => { if (answeredRef.current) hangUp(); else close(); }, [hangUp, close]);

  const answer = () => {
    const c = callRef.current;
    if (!c || answeredRef.current) return;
    answeredRef.current = true;
    setAnswered(true);
    // Started inside the tap: browsers refuse audio that starts later.
    const a = new Audio(c.audioUrl);
    voice.current = a;
    a.onended = hangUp;
    a.onerror = hangUp;
    void a.play().catch(() => { if (voice.current === a) hangUp(); });
    const send = () => voiceCallsService.answer(c.id);
    answerSent.current = send()
      .catch((e) => { if (isGone(e)) throw e; return send(); })
      .catch((e) => {
        // Already answered on another device, or the team stopped the call.
        if (isGone(e) && callRef.current?.id === c.id) close();
      });
  };

  const decline = () => {
    const c = callRef.current;
    if (!c) return;
    voiceCallsService.decline(c.id).catch(() => {});
    close();
  };

  if (!call || typeof document === "undefined") return null;
  return createPortal(
    <CallScreen key={call.id} call={call} answered={answered} voice={voice} onAnswer={answer} onDecline={decline} onHangUp={hangUp} onRangOut={close} />,
    document.body,
  );
}

/** Loops the ringtone (and vibrates). True while the browser is blocking the sound. */
function useRingtone(on: boolean): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const audio = new Audio(RINGTONE);
    audio.loop = true;
    const play = () => {
      audio.play().then(
        () => { if (live) setBlocked(false); else audio.pause(); },
        () => { if (live) setBlocked(true); },
      );
    };
    // Browsers stay silent until the page has been touched once.
    const onTouch = () => { if (audio.paused) play(); };
    play();
    window.addEventListener("pointerdown", onTouch);
    window.addEventListener("keydown", onTouch);
    const buzz = () => { try { navigator.vibrate?.([500, 250, 500]); } catch { /* unsupported */ } };
    buzz();
    const buzzTimer = setInterval(buzz, 3_000);
    return () => {
      live = false;
      audio.pause();
      clearInterval(buzzTimer);
      try { navigator.vibrate?.(0); } catch { /* unsupported */ }
      window.removeEventListener("pointerdown", onTouch);
      window.removeEventListener("keydown", onTouch);
    };
  }, [on]);
  return on && blocked;
}

function CallScreen({ call, answered, voice, onAnswer, onDecline, onHangUp, onRangOut }: {
  call: Call;
  answered: boolean;
  voice: React.RefObject<HTMLAudioElement | null>;
  onAnswer: () => void;
  onDecline: () => void;
  onHangUp: () => void;
  onRangOut: () => void;
}) {
  useSuppressAds("voice-call");
  const blocked = useRingtone(!answered);
  const { uiStrings } = useSiteConfig();
  const u = (uiStrings ?? {}) as unknown as Record<string, string | undefined>;
  const t = {
    caller: u.voiceCallCaller ?? "Tamil Business Tribe",
    incoming: u.voiceCallIncoming ?? "Incoming voice call",
    connected: u.voiceCallConnected ?? "On call",
    answer: u.voiceCallAnswer ?? "Answer",
    decline: u.voiceCallDecline ?? "Decline",
    end: u.voiceCallEnd ?? "End call",
    tapForSound: u.voiceCallTapForSound ?? "Tap anywhere to hear the ringtone",
  };

  const [heard, setHeard] = useState(0);
  useEffect(() => {
    if (!answered) return;
    const id = setInterval(() => setHeard(voice.current?.currentTime ?? 0), 500);
    return () => clearInterval(id);
  }, [answered, voice]);

  useEffect(() => {
    if (answered) return;
    const id = setTimeout(onRangOut, call.secondsLeft * 1000);
    return () => clearTimeout(id);
  }, [answered, call.secondsLeft, onRangOut]);

  // Visible in the tab strip when the member is on another tab.
  useEffect(() => {
    if (answered) return;
    const before = document.title;
    const ringing = `📞 ${t.incoming}`;
    document.title = ringing;
    return () => { if (document.title === ringing) document.title = before; };
  }, [answered, t.incoming]);

  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => { primary.current?.focus(); }, [answered]);

  const round = "w-16 h-16 rounded-full flex items-center justify-center text-white shadow-lg transition-transform hover:scale-105";
  return (
    <div
      className="fixed inset-0 z-[10001] flex flex-col items-center justify-between px-6 py-16"
      style={{ background: "linear-gradient(180deg, #1c1c1e 0%, #0b0b0c 100%)" }}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="voice-call-caller"
      aria-describedby="voice-call-state"
    >
      <div className="flex flex-col items-center text-center mt-8">
        <div className="relative w-28 h-28 mb-6">
          {!answered && (
            <span className="absolute inset-0 rounded-full motion-safe:animate-ping" style={{ background: "color-mix(in srgb, var(--color-accent) 35%, transparent)" }} />
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/tbt_logo.webp" alt="" className="relative w-28 h-28 rounded-full object-contain bg-white p-3" />
        </div>
        <h2 id="voice-call-caller" className="overlay-text text-2xl font-bold">{t.caller}</h2>
        <p className="overlay-meta text-base mt-1 max-w-sm break-words">{call.title}</p>
        <p id="voice-call-state" className="overlay-meta text-sm mt-3 tabular-nums">
          {answered ? `${t.connected} · ${fmt(heard)} / ${fmt(call.audioSeconds)}` : t.incoming}
        </p>
        {blocked && <p className="overlay-meta text-xs mt-3">{t.tapForSound}</p>}
      </div>

      <div className="flex items-start justify-center gap-20 mb-6">
        <div className="flex flex-col items-center gap-2">
          <button
            ref={answered ? primary : undefined}
            onClick={answered ? onHangUp : onDecline}
            aria-label={answered ? t.end : t.decline}
            className={round}
            style={{ background: "#dc2626" }}
          >
            <PhoneOff size={26} />
          </button>
          <span className="overlay-meta text-xs" aria-hidden>{answered ? t.end : t.decline}</span>
        </div>
        {!answered && (
          <div className="flex flex-col items-center gap-2">
            <button ref={primary} onClick={onAnswer} aria-label={t.answer} className={round} style={{ background: "#16a34a" }}>
              <Phone size={26} />
            </button>
            <span className="overlay-meta text-xs" aria-hidden>{t.answer}</span>
          </div>
        )}
      </div>
    </div>
  );
}
