"use client";

import { VoicePlayer } from "@/components/features/chat/VoicePlayer";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";

/** The reviewer's message on a task or batch day, typed, spoken or both. Nothing when there is none. */
export function ReviewerFeedback({ approved, text, voiceUrl, className = "" }: {
  approved: boolean;
  text?: string | null;
  voiceUrl?: string | null;
  className?: string;
}) {
  const { uiStrings } = useSiteConfig();
  const note = text?.trim();
  if (!note && !voiceUrl) return null;
  const color = approved ? "var(--color-success, #22c55e)" : "var(--color-alert, #f59e0b)";
  return (
    <div className={`rounded-lg px-3 py-2 space-y-1.5 ${className}`}
      style={{ background: `color-mix(in srgb, ${color} 10%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 35%, transparent)` }}>
      <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color }}>
        {(uiStrings as unknown as Record<string, string> | null)?.reviewerFeedbackLabel ?? "Message from your reviewer"}
      </p>
      {note && <p className="text-sm whitespace-pre-wrap break-words" style={{ color: "var(--color-text-normal)" }}>{note}</p>}
      {voiceUrl && <VoicePlayer src={voiceUrl} label="Voice note from your reviewer" />}
    </div>
  );
}
