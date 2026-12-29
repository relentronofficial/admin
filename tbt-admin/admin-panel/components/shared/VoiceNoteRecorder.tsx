"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square, Trash2 } from "lucide-react";
import { VoicePlayer } from "@/components/shared/VoicePlayer";
import type { RecordedVoice } from "@/lib/api/voiceNotes";
import { formatDuration, microphoneProblem, startVoiceRecording, type VoiceRecording } from "@/lib/voiceNotes";

// A voice note that goes with a form (a review message, a skip reason). There
// is no time limit. The parent holds the recording and uploads it on submit.

export function VoiceNoteRecorder({ value, onChange, onRecordingChange, disabled = false, compact = false }: {
  value: RecordedVoice | null;
  onChange: (v: RecordedVoice | null) => void;
  /** True while recording, so the form can wait for it to be stopped. */
  onRecordingChange?: (recording: boolean) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [state, setState] = useState<"idle" | "starting" | "recording">("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const rec = useRef<VoiceRecording | null>(null);
  const mounted = useRef(true);
  const changed = useRef(onChange);
  changed.current = onChange;
  const recordingChanged = useRef(onRecordingChange);
  recordingChanged.current = onRecordingChange;

  useEffect(() => {
    if (!value) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(value.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  // Stop the microphone if the panel closes mid-recording.
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; rec.current?.cancel(); };
  }, []);

  useEffect(() => {
    recordingChanged.current?.(state === "recording");
    if (state !== "recording") return;
    const t = setInterval(() => setSeconds((Date.now() - (rec.current?.startedAt ?? Date.now())) / 1000), 250);
    return () => clearInterval(t);
  }, [state]);

  const start = async () => {
    setError(""); setSeconds(0); setState("starting");
    try {
      const r = await startVoiceRecording((blob, secs) => {
        rec.current = null;
        if (!mounted.current) return;
        setState("idle");
        if (blob) changed.current({ blob, seconds: secs });
        else setError("That voice note was too short.");
      });
      if (!mounted.current) { r.cancel(); return; }
      rec.current = r;
      setState("recording");
    } catch (e) {
      if (!mounted.current) return;
      setState("idle");
      setError(microphoneProblem(e));
    }
  };

  const btn = compact ? "h-7 px-2.5 text-[11px]" : "h-9 px-3 text-xs";

  return (
    <div className="space-y-1.5">
      {value && previewUrl ? (
        <div className="flex items-center gap-2">
          <VoicePlayer src={previewUrl} seconds={value.seconds} label="Your voice note" />
          <button type="button" disabled={disabled} onClick={() => onChange(null)} aria-label="Remove voice note"
            className="inline-flex shrink-0 items-center justify-center h-9 w-9 rounded-lg border border-[#2a2a2a] text-[#a0a0a0] hover:text-white disabled:opacity-50">
            <Trash2 size={14} />
          </button>
        </div>
      ) : state === "recording" ? (
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => rec.current?.stop()}
            className={`inline-flex items-center gap-1.5 rounded-lg font-semibold text-white bg-[#dc2626] hover:bg-red-700 ${btn}`}>
            <Square size={12} /> Stop
          </button>
          <span className="inline-flex items-center gap-1.5 text-[12px] text-[#f0f0f0] tabular-nums">
            <span className="h-2 w-2 rounded-full bg-[#dc2626] animate-pulse" />
            Recording {formatDuration(seconds)}
          </span>
        </div>
      ) : (
        <button type="button" disabled={disabled || state === "starting"} onClick={start}
          className={`inline-flex items-center gap-1.5 rounded-lg font-semibold text-[#f0f0f0] border border-[#2a2a2a] bg-[#1a1a1a] hover:border-[#444] disabled:opacity-50 ${btn}`}>
          {state === "starting" ? <Loader2 size={12} className="animate-spin" /> : <Mic size={12} />} Record voice note
        </button>
      )}
      {error && <p className="text-[11px] text-red-400" role="alert">{error}</p>}
    </div>
  );
}
