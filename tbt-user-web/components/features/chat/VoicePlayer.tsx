"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Pause, Play } from "lucide-react";
import { durationFromUrl, formatDuration } from "@/lib/voiceNotes";

const C = { accent: "var(--color-accent)", text: "var(--color-text-normal)", muted: "var(--color-text-secondary)", border: "var(--color-border-subtle)", surface: "var(--color-bg-primary)" };
const SPEEDS = [1, 1.5, 2];
/** Starting one voice note pauses the one that was playing. */
let current: HTMLAudioElement | null = null;

/** Plays a voice note of any length: play/pause, drag to a point, speed. */
export function VoicePlayer({ src, seconds, label = "Voice note", className = "" }: {
  src: string;
  /** Length, when the caller knows it (a recording that isn't uploaded yet). */
  seconds?: number;
  label?: string;
  className?: string;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const known = seconds ?? durationFromUrl(src);
  const [duration, setDuration] = useState<number | null>(known);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    setDuration(known); setTime(0); setPlaying(false); setWaiting(false); setFailed(false);
    const a = audio.current;
    return () => { a?.pause(); if (current === a) current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (!a.paused) { a.pause(); return; }
    if (failed) { setFailed(false); a.load(); }
    if (current && current !== a) current.pause();
    current = a;
    a.playbackRate = speed;
    a.play().catch((e) => { if (e?.name !== "AbortError") setFailed(true); });
  };
  const nextSpeed = () => {
    const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(s);
    if (audio.current) audio.current.playbackRate = s;
  };
  const readDuration = (a: HTMLAudioElement) => { if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration); };

  return (
    <div className={`flex items-center gap-2 px-2.5 py-2 rounded-lg w-full min-w-0 max-w-[340px] ${className}`} style={{ background: C.surface, border: `1px solid ${C.border}` }}
      role="group" aria-label={label} onClick={(e) => e.stopPropagation()}>
      <audio
        ref={audio} src={src} preload={known ? "none" : "metadata"}
        onLoadedMetadata={(e) => readDuration(e.currentTarget)}
        onDurationChange={(e) => readDuration(e.currentTarget)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => { setPlaying(false); setWaiting(false); }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onError={() => { setFailed(true); setPlaying(false); setWaiting(false); }}
        onEnded={(e) => { readDuration(e.currentTarget); setPlaying(false); setTime(0); e.currentTarget.currentTime = 0; }}
      />
      <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"}
        className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 text-white" style={{ background: C.accent }}>
        {waiting ? <Loader2 size={14} className="animate-spin" /> : playing ? <Pause size={14} /> : <Play size={14} />}
      </button>
      {failed ? (
        <span className="flex-1 min-w-0 text-[11px]" style={{ color: C.muted }}>
          Couldn&apos;t play this voice note. <a href={src} target="_blank" rel="noreferrer" className="underline">Open it</a>
        </span>
      ) : (
        <>
          <input type="range" min={0} max={Math.max(duration ?? time, 0.1)} step={0.1} value={Math.min(time, duration ?? time)}
            disabled={!duration} aria-label="Position" aria-valuetext={formatDuration(time)}
            onChange={(e) => { const t = Number(e.target.value); setTime(t); if (audio.current) audio.current.currentTime = t; }}
            className="flex-1 min-w-0 h-6 cursor-pointer disabled:cursor-default" style={{ accentColor: C.accent }} />
          <span className="text-[11px] tabular-nums flex-shrink-0" style={{ color: C.muted }}>
            {time > 0 || !duration ? formatDuration(time) : formatDuration(duration)}
          </span>
          <button type="button" onClick={nextSpeed} aria-label={`Speed ${speed}x`} title="Playback speed"
            className="text-[11px] font-bold tabular-nums flex-shrink-0 w-8 h-7 rounded-md" style={{ color: C.text, border: `1px solid ${C.border}` }}>
            {speed}x
          </button>
        </>
      )}
    </div>
  );
}
