"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Send, Square, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import { VoicePlayer } from "./VoicePlayer";
import { formatDuration, microphoneProblem, startVoiceRecording, type VoiceRecording } from "@/lib/voiceNotes";

const C = { accent: "var(--color-accent)", text: "var(--color-text-normal)", muted: "var(--color-text-secondary)", border: "var(--color-border-subtle)", panel: "var(--color-bg-surface)" };
/** Pressing longer than this means "hold to talk": letting go sends. */
const HOLD_MS = 500;

/**
 * Voice note button for a chat composer. There is no time limit.
 *   Tap: records hands-free until you send, stop (to listen first) or delete.
 *   Hold: records while held; let go to send, slide left to delete.
 * While in use it covers the composer, so its parent must be position: relative.
 * Give it key={chat id}: a recording must never end up in another chat.
 * If sending fails the recording stays here, ready to send again.
 */
export function VoiceRecorder({ disabled, upload, onSend }: {
  disabled?: boolean;
  /** Stores the recording and returns its URL. */
  upload: (blob: Blob, seconds: number, onProgress: (percent: number) => void) => Promise<string>;
  /** Sends the message. */
  onSend: (url: string) => Promise<unknown>;
}) {
  const [state, setState] = useState<"idle" | "starting" | "recording" | "ready" | "sending">("idle");
  const [seconds, setSeconds] = useState(0);
  const [percent, setPercent] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [holding, setHolding] = useState(false);
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState<{ blob: Blob; seconds: number; src: string } | null>(null);

  const rec = useRef<VoiceRecording | null>(null);
  const press = useRef<{ at: number; x: number } | null>(null);
  const sendWhenDone = useRef(false);
  const uploadedUrl = useRef<string | null>(null);
  const mounted = useRef(true);
  const latest = useRef({ upload, onSend });
  latest.current = { upload, onSend };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; rec.current?.cancel(); };
  }, []);
  useEffect(() => () => { if (note) URL.revokeObjectURL(note.src); }, [note]);
  useEffect(() => {
    if (state !== "recording") return;
    const t = setInterval(() => setSeconds((Date.now() - (rec.current?.startedAt ?? Date.now())) / 1000), 250);
    return () => clearInterval(t);
  }, [state]);

  const reset = () => { setNote(null); setState("idle"); setProblem(""); setSeconds(0); setPercent(0); uploadedUrl.current = null; };

  const send = useCallback(async (n: { blob: Blob; seconds: number }) => {
    // The target chat is the one shown now, even if another is opened meanwhile.
    const { upload: up, onSend: deliver } = latest.current;
    setState("sending"); setProblem(""); setPercent(0);
    try {
      uploadedUrl.current ??= await up(n.blob, n.seconds, (p) => { if (mounted.current) setPercent(p); });
      await deliver(uploadedUrl.current);
      if (mounted.current) reset();
    } catch {
      if (!mounted.current) { toast.error("A voice note could not be sent."); return; }
      setProblem("Couldn't send. Check your connection and try again.");
      setState("ready");
    }
  }, []);

  const start = async () => {
    if (state !== "idle" || disabled) return;
    setProblem(""); setState("starting"); setSeconds(0); setCancelling(false);
    sendWhenDone.current = false;
    try {
      const r = await startVoiceRecording((blob, secs) => {
        rec.current = null;
        if (!mounted.current) return;
        setCancelling(false); setHolding(false);
        if (!blob) { setState("idle"); return; }
        const n = { blob, seconds: secs, src: URL.createObjectURL(blob) };
        setNote(n);
        if (sendWhenDone.current) void send(n); else setState("ready");
      });
      if (!mounted.current) { r.cancel(); return; }
      rec.current = r;
      setState("recording");
    } catch (e) {
      if (!mounted.current) return;
      setState("idle"); setHolding(false);
      setProblem(microphoneProblem(e));
    }
  };
  const finish = (andSend: boolean) => { sendWhenDone.current = andSend; rec.current?.stop(); };

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || state !== "idle" || e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press.current = { at: Date.now(), x: e.clientX };
    setHolding(true);
    void start();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!press.current || !rec.current) return;
    // On a phone the button can sit close to the left edge: the distance must fit there.
    const { x } = press.current;
    setCancelling(x - e.clientX > Math.min(80, x * 0.6));
  };
  const onPointerUp = () => {
    const p = press.current;
    press.current = null;
    setHolding(false);
    // A tap, or the microphone question took the press: keep recording hands-free.
    if (!p || !rec.current || Date.now() - p.at < HOLD_MS || Date.now() - rec.current.startedAt < HOLD_MS) return;
    if (cancelling) rec.current.cancel(); else finish(true);
  };
  // The system took the touch away (a scroll, a call): keep what is being said.
  const onPointerCancel = () => { press.current = null; setHolding(false); setCancelling(false); };

  const icon = "w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0";
  const open = state === "recording" || state === "ready" || state === "sending";

  return (
    <>
      <button
        type="button" disabled={disabled} aria-busy={state === "starting"}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
        onClick={(e) => { if (e.detail === 0) void start(); /* keyboard */ }}
        onContextMenu={(e) => e.preventDefault()}
        className={`${icon} touch-none select-none disabled:opacity-40`} style={{ color: C.muted }}
        aria-label="Record voice note" title="Tap to record, or hold and let go to send"
      >
        {state === "starting" ? <Loader2 size={16} className="animate-spin" /> : <Mic size={16} />}
      </button>

      {open && (
        <div className="absolute inset-0 z-20 flex flex-col justify-center gap-1 px-3 py-2" style={{ background: C.panel, minHeight: 60 }}
          role="group" aria-label="Voice note">
          <div className="flex items-center gap-2">
            {state !== "sending" && (
              <button type="button" aria-label="Delete voice note" title="Delete" className={icon} style={{ color: C.muted }}
                onClick={() => (rec.current ? rec.current.cancel() : reset())}>
                <Trash2 size={16} />
              </button>
            )}
            {state === "recording" && (
              <>
                <span className="inline-block w-2.5 h-2.5 rounded-full animate-pulse flex-shrink-0" style={{ background: cancelling ? "#6b7280" : "#ef4444" }} />
                <span className="text-sm font-semibold tabular-nums" style={{ color: C.text }}>{formatDuration(seconds)}</span>
                <span className="flex-1 min-w-0 truncate text-xs" style={{ color: C.muted }}>
                  {cancelling ? "Let go to delete" : holding ? "Let go to send · slide left to delete" : "Recording"}
                </span>
                <button type="button" aria-label="Stop and listen" title="Stop and listen" className={icon} style={{ color: "#ef4444", border: `1px solid ${C.border}` }} onClick={() => finish(false)}>
                  <Square size={14} />
                </button>
              </>
            )}
            {state === "ready" && note && <div className="flex-1 min-w-0"><VoicePlayer src={note.src} seconds={note.seconds} label="Your voice note" /></div>}
            {state === "sending" && (
              <span className="flex-1 min-w-0 flex items-center gap-2 text-sm px-2" style={{ color: C.text }} role="status">
                <Loader2 size={16} className="animate-spin" /> Sending voice note{percent > 0 && percent < 100 ? ` ${percent}%` : "…"}
              </span>
            )}
            {state !== "sending" && (
              <button type="button" aria-label="Send voice note" title="Send" className={`${icon} text-white`} style={{ background: C.accent }}
                onClick={() => (rec.current ? finish(true) : note && void send(note))}>
                <Send size={14} />
              </button>
            )}
          </div>
          {problem && <p className="text-[11px] px-2 text-red-500" role="alert">{problem}</p>}
        </div>
      )}
      {!open && problem && (
        <div className="absolute inset-x-3 bottom-full mb-2 z-20 flex items-start justify-between gap-2 text-xs px-4 py-2 rounded-xl" role="alert"
          style={{ background: C.panel, border: `1px solid ${C.border}`, color: C.text }}>
          {problem}
          <button type="button" className="font-bold underline flex-shrink-0" onClick={() => setProblem("")}>OK</button>
        </div>
      )}
    </>
  );
}
