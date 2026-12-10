"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square, Trash2 } from "lucide-react";

// Record a short voice note in the browser (MediaRecorder, whatever format the
// browser offers: webm/opus in Chrome and Firefox, mp4/aac in Safari). The
// parent gets the recording as a Blob and uploads it when the comment is sent.

export const VOICE_NOTE_MAX_SECONDS = 180;

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function VoiceNoteRecorder({ value, onChange, disabled = false, compact = false }: {
  value: Blob | null;
  onChange: (blob: Blob | null) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Object URL for playback of the current recording.
  useEffect(() => {
    if (!value) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(value);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  const release = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  // Stop the microphone if the panel closes mid-recording.
  useEffect(() => () => {
    if (recRef.current && recRef.current.state !== "inactive") {
      recRef.current.onstop = null;
      recRef.current.stop();
    }
    release();
  }, []);

  const stop = () => {
    if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
  };

  const start = async () => {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser can't record voice notes.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const name = (e as Error)?.name;
      setError(
        name === "NotAllowedError"
          ? "Microphone access is blocked. Allow it in your browser's site settings and try again."
          : name === "NotFoundError"
            ? "No microphone was found."
            : "The microphone could not be started. Another app may be using it.",
      );
      return;
    }
    streamRef.current = stream;
    const chunks: Blob[] = [];
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream);
    } catch {
      release();
      setError("This browser can't record voice notes.");
      return;
    }
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      release();
      setRecording(false);
      const blob = new Blob(chunks, { type: (rec.mimeType || "audio/webm").split(";")[0] });
      if (blob.size < 1000) { setError("That voice note was too short."); return; }
      onChange(blob);
    };
    recRef.current = rec;
    rec.start();
    setSeconds(0);
    setRecording(true);
    const startedAt = Date.now();
    timerRef.current = setInterval(() => {
      const s = (Date.now() - startedAt) / 1000;
      setSeconds(s);
      if (s >= VOICE_NOTE_MAX_SECONDS) stop();
    }, 250);
  };

  const btn = compact ? "h-7 px-2.5 text-[11px]" : "h-9 px-3 text-xs";

  return (
    <div className="space-y-1.5">
      {value && previewUrl ? (
        <div className="flex items-center gap-2">
          <audio controls src={previewUrl} className="h-9 max-w-full flex-1" aria-label="Your voice note" />
          <button type="button" disabled={disabled} onClick={() => onChange(null)} aria-label="Remove voice note"
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-[#2a2a2a] text-[#a0a0a0] hover:text-white disabled:opacity-50">
            <Trash2 size={14} />
          </button>
        </div>
      ) : recording ? (
        <div className="flex items-center gap-3">
          <button type="button" onClick={stop}
            className={`inline-flex items-center gap-1.5 rounded-lg font-semibold text-white bg-[#dc2626] hover:bg-red-700 ${btn}`}>
            <Square size={12} /> Stop
          </button>
          <span className="inline-flex items-center gap-1.5 text-[12px] text-[#f0f0f0] tabular-nums" aria-live="polite">
            <span className="h-2 w-2 rounded-full bg-[#dc2626] animate-pulse" />
            Recording {fmt(seconds)} / {fmt(VOICE_NOTE_MAX_SECONDS)}
          </span>
        </div>
      ) : (
        <button type="button" disabled={disabled} onClick={start}
          className={`inline-flex items-center gap-1.5 rounded-lg font-semibold text-[#f0f0f0] border border-[#2a2a2a] bg-[#1a1a1a] hover:border-[#444] disabled:opacity-50 ${btn}`}>
          <Mic size={12} /> Record voice note
        </button>
      )}
      {error && <p className="text-[11px] text-red-400">{error}</p>}
    </div>
  );
}

const VOICE_EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav" };

/** Upload a recorded voice note to R2 (presigned PUT) and return its public URL. */
export async function uploadVoiceNote(
  presign: (v: { filename: string; contentType: string; bucket?: string; pathPrefix?: string }) => Promise<any>,
  blob: Blob,
): Promise<string> {
  const type = blob.type || "audio/webm";
  const { uploadUrl, publicUrl } = await presign({
    filename: `voice-note.${VOICE_EXT[type] ?? "webm"}`, contentType: type, bucket: "task-feedback", pathPrefix: "task-feedback/voice",
  });
  const put = await fetch(uploadUrl, { method: "PUT", body: blob, headers: { "Content-Type": type } });
  if (!put.ok) throw new Error("The voice note could not be uploaded. Try again.");
  return publicUrl;
}
