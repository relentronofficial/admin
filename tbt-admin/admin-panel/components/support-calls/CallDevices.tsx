"use client";

// Microphone check, speaker/microphone choice, connection quality and the
// "being recorded" notice for in-app support voice calls.
// User web has the same file (components/features/support-calls/CallDevices.tsx);
// keep the two in step.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  useConnectionQualityIndicator,
  useIsRecording,
  useLocalParticipant,
  useMediaDeviceSelect,
} from "@livekit/components-react";
import { ConnectionQuality } from "livekit-client";
import { Loader2, Mic, MicOff, Settings2, Volume2, X } from "lucide-react";

const PREFS_KEY = "tbt_call_devices";

export interface CallDevicePrefs {
  micId: string;
  speakerId: string;
  /** The mic check passed on this browser before. */
  checked?: boolean;
}

export function loadDevicePrefs(): CallDevicePrefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return { micId: String(v.micId || ""), speakerId: String(v.speakerId || ""), checked: !!v.checked };
  } catch {
    return { micId: "", speakerId: "" };
  }
}

export function saveDevicePrefs(p: Partial<CallDevicePrefs>) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadDevicePrefs(), ...p }));
  } catch { /* private mode */ }
}

/** Browsers that can route audio to a chosen speaker (not Safari / Firefox on iOS). */
export function canPickSpeaker(): boolean {
  return typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
}

/** A short two-tone chime as a WAV data URI, for "Play test sound". */
function chimeUrl(): string {
  const rate = 22050;
  const n = Math.floor(rate * 0.6);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const f = t < 0.3 ? 660 : 880;
    const env = Math.min(1, (0.3 - (t % 0.3)) * 12) * Math.min(1, (t % 0.3) * 60);
    v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * f * t) * env * 0.4 * 32767, true);
  }
  let bin = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return `data:audio/wav;base64,${btoa(bin)}`;
}

async function playTestSound(speakerId: string) {
  const a = new Audio(chimeUrl());
  if (speakerId && "setSinkId" in a) await (a as any).setSinkId(speakerId).catch(() => {});
  await a.play();
}

type MicStatus = "asking" | "ok" | "denied" | "nodevice" | "error";

const SELECT = "w-full h-10 rounded-lg px-3 text-sm bg-white/10 text-white border border-white/15 outline-none focus:border-white/40 [&>option]:text-black";

/**
 * Pre-call screen: asks for the microphone, shows a live level meter and lets
 * the person pick their microphone and speaker before the call connects.
 */
export function PreCallCheck({
  title,
  peerName,
  busy,
  onJoin,
  onCancel,
}: {
  title: string;
  peerName: string | null;
  busy: boolean;
  onJoin: (prefs: CallDevicePrefs, micOn: boolean) => void;
  onCancel: () => void;
}) {
  const [prefs, setPrefs] = useState<CallDevicePrefs>(() => loadDevicePrefs());
  const [status, setStatus] = useState<MicStatus>("asking");
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [attempt, setAttempt] = useState(0);
  const pickSpeaker = canPickSpeaker();

  useEffect(() => {
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;
    let cancelled = false;
    setStatus("asking");
    setLevel(0);

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setStatus("error"); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: prefs.micId ? { deviceId: { exact: prefs.micId } } : true,
        });
      } catch (e: any) {
        if (cancelled) return;
        if (e?.name === "OverconstrainedError" && prefs.micId) {
          // The remembered microphone is gone: fall back to the default one.
          setPrefs((p) => ({ ...p, micId: "" }));
          return;
        }
        setStatus(e?.name === "NotAllowedError" || e?.name === "SecurityError" ? "denied" : e?.name === "NotFoundError" ? "nodevice" : "error");
        return;
      }
      if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
      setStatus("ok");
      const list = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
      if (cancelled) return;
      setMics(list.filter((d) => d.kind === "audioinput"));
      setSpeakers(list.filter((d) => d.kind === "audiooutput"));

      try {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        ctx = new AC();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) { const x = (data[i]! - 128) / 128; sum += x * x; }
          const rms = Math.sqrt(sum / data.length);
          const lvl = Math.min(1, rms * 6);
          setLevel(lvl);
          if (lvl > 0.12) setHeard(true);
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch { /* meter is optional */ }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
    };
  }, [prefs.micId, attempt]);

  const join = (micOn: boolean) => {
    const next = { ...prefs, checked: micOn && status === "ok" ? true : prefs.checked };
    saveDevicePrefs(next);
    onJoin(next, micOn);
  };

  const bars = 12;
  const lit = Math.round(level * bars);

  return (
    <div className="flex flex-col items-center justify-between h-full w-full px-6 pt-[max(3rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] text-white">
      <div className="flex flex-col items-center text-center gap-1">
        <p className="text-[11px] uppercase tracking-widest text-white/60">🔒 TBT voice call</p>
        <p className="text-xs text-white/70 max-w-xs truncate">{title}</p>
        {peerName && <h2 className="mt-2 text-xl font-semibold">{peerName}</h2>}
      </div>

      <div className="w-full max-w-sm rounded-2xl p-5 space-y-4" style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }}>
        <div className="flex items-center gap-2">
          {status === "ok" ? <Mic size={18} /> : <MicOff size={18} />}
          <h3 className="text-sm font-semibold">Check your microphone</h3>
        </div>

        {status === "asking" && (
          <p className="text-sm text-white/75 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Allow microphone access when your browser asks.</p>
        )}
        {status === "denied" && (
          <p className="text-sm text-white/85" role="alert">
            Microphone access is blocked. Click the lock icon in the address bar, allow the microphone, then tap Try again.
          </p>
        )}
        {status === "nodevice" && <p className="text-sm text-white/85" role="alert">No microphone was found. Plug in a headset or microphone and tap Try again.</p>}
        {status === "error" && <p className="text-sm text-white/85" role="alert">The microphone could not be started. Close other apps using it and tap Try again.</p>}

        {status === "ok" && (
          <>
            <div>
              <div className="flex items-end gap-1 h-8" aria-label="Microphone level" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
                {Array.from({ length: bars }, (_, i) => (
                  <span
                    key={i}
                    className="flex-1 rounded-sm transition-colors"
                    style={{ height: `${30 + (i / bars) * 70}%`, background: i < lit ? "#25d366" : "rgba(255,255,255,0.15)" }}
                  />
                ))}
              </div>
              <p className="mt-2 text-xs text-white/70" data-testid="mic-check-hint">
                {heard ? "✓ We can hear you" : "Say something — the bars should move"}
              </p>
            </div>
            {mics.length > 0 && (
              <label className="block space-y-1">
                <span className="text-[11px] uppercase tracking-wider text-white/60">Microphone</span>
                <select className={SELECT} value={prefs.micId} onChange={(e) => { setHeard(false); setPrefs((p) => ({ ...p, micId: e.target.value })); }}>
                  <option value="">System default</option>
                  {mics.filter((d) => d.deviceId && d.deviceId !== "default").map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        {pickSpeaker && speakers.length > 0 && (
          <label className="block space-y-1">
            <span className="text-[11px] uppercase tracking-wider text-white/60">Speaker</span>
            <select className={SELECT} value={prefs.speakerId} onChange={(e) => setPrefs((p) => ({ ...p, speakerId: e.target.value }))}>
              <option value="">System default</option>
              {speakers.filter((d) => d.deviceId && d.deviceId !== "default").map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>{d.label || `Speaker ${i + 1}`}</option>
              ))}
            </select>
          </label>
        )}
        <button type="button" onClick={() => void playTestSound(prefs.speakerId).catch(() => {})} className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/85 hover:text-white">
          <Volume2 size={14} /> Play test sound
        </button>
      </div>

      <div className="w-full max-w-sm flex flex-col gap-2">
        {status === "ok" ? (
          <button type="button" disabled={busy} onClick={() => join(true)} className="h-12 rounded-full font-semibold text-white disabled:opacity-60 inline-flex items-center justify-center gap-2" style={{ background: "#25d366" }}>
            {busy && <Loader2 size={16} className="animate-spin" />} Join call
          </button>
        ) : status !== "asking" ? (
          <>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="h-12 rounded-full font-semibold text-[#062a25] bg-white">Try again</button>
            <button type="button" disabled={busy} onClick={() => join(false)} className="h-11 rounded-full font-semibold text-white disabled:opacity-60" style={{ background: "rgba(255,255,255,0.14)" }}>
              Join without microphone (listen only)
            </button>
          </>
        ) : null}
        <button type="button" onClick={onCancel} className="h-10 text-sm text-white/70 hover:text-white">Cancel</button>
      </div>
    </div>
  );
}

/** In-call microphone / speaker switcher. Must render inside <LiveKitRoom>. */
export function InCallDeviceMenu() {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Audio settings"
        aria-expanded={open}
        className="flex items-center justify-center w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white"
      >
        <Settings2 size={18} />
      </button>
      {open && <DevicePanel onClose={() => setOpen(false)} />}
    </div>
  );
}

function DevicePanel({ onClose }: { onClose: () => void }) {
  const mic = useMediaDeviceSelect({ kind: "audioinput" });
  const out = useMediaDeviceSelect({ kind: "audiooutput" });
  const pickSpeaker = canPickSpeaker();
  const choose = useCallback(async (kind: "mic" | "speaker", id: string) => {
    try {
      if (kind === "mic") { await mic.setActiveMediaDevice(id); saveDevicePrefs({ micId: id }); }
      else { await out.setActiveMediaDevice(id); saveDevicePrefs({ speakerId: id }); }
    } catch { /* device vanished */ }
  }, [mic, out]);

  return (
    <div role="dialog" aria-label="Audio settings" className="absolute right-0 top-12 z-10 w-72 rounded-xl p-4 space-y-3 text-left shadow-2xl" style={{ background: "#0b2f2a", border: "1px solid rgba(255,255,255,0.12)" }}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-white">Audio settings</p>
        <button type="button" onClick={onClose} aria-label="Close audio settings" className="text-white/70 hover:text-white"><X size={16} /></button>
      </div>
      <label className="block space-y-1">
        <span className="text-[11px] uppercase tracking-wider text-white/60">Microphone</span>
        <select className={SELECT} value={mic.activeDeviceId} onChange={(e) => void choose("mic", e.target.value)}>
          {mic.devices.length === 0 && <option value="">No microphone found</option>}
          {mic.devices.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
        </select>
      </label>
      {pickSpeaker ? (
        <label className="block space-y-1">
          <span className="text-[11px] uppercase tracking-wider text-white/60">Speaker</span>
          <select className={SELECT} value={out.activeDeviceId} onChange={(e) => void choose("speaker", e.target.value)}>
            {out.devices.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Speaker ${i + 1}`}</option>)}
          </select>
        </label>
      ) : (
        <p className="text-[11px] text-white/60">This browser plays call audio through the system speaker. Change it in your device's sound settings.</p>
      )}
    </div>
  );
}

/** "Good / Weak connection" for this side of the call. Must render inside <LiveKitRoom>. */
export function ConnectionBadge() {
  const { localParticipant } = useLocalParticipant();
  const { quality } = useConnectionQualityIndicator({ participant: localParticipant });
  if (quality === ConnectionQuality.Unknown) return null;
  const weak = quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost;
  const label = quality === ConnectionQuality.Lost ? "Connection lost" : weak ? "Weak connection" : "Good connection";
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-white/75" data-testid="connection-quality">
      <span className="w-2 h-2 rounded-full" style={{ background: weak ? "#f59e0b" : "#25d366" }} />
      {label}
    </span>
  );
}

/** Red "being recorded" pill while the room is recorded. Must render inside <LiveKitRoom>. */
export function RecordingNotice() {
  const recording = useIsRecording();
  if (!recording) return null;
  return (
    <p role="status" className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1 rounded-full" style={{ background: "rgba(229,57,53,0.9)", color: "#fff" }}>
      <span className="w-2 h-2 rounded-full bg-white animate-pulse" /> This call is being recorded
    </p>
  );
}

/** Calls `fn` once, on the first of: explicit call, tab close, or unmount. */
export function useOnce(fn: (reason: string) => void) {
  const done = useRef(false);
  const ref = useRef(fn);
  ref.current = fn;
  const fire = useCallback((reason: string) => {
    if (done.current) return;
    done.current = true;
    ref.current(reason);
  }, []);
  useEffect(() => {
    const onHide = () => fire("closed");
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      fire("left");
    };
  }, [fire]);
  return fire;
}
