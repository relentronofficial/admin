"use client";

import { useRef, useState } from "react";
import toast from "react-hot-toast";
import { CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import { useReviewTaskSubmission } from "@/lib/hooks/useTasks";
import { uploadReviewVoiceNote, type RecordedVoice } from "@/lib/api/voiceNotes";
import { VoiceNoteRecorder } from "@/components/shared/VoiceNoteRecorder";

// Approve or send back one task submission, right where it is shown — no browser
// pop-up. One message box: optional feedback when approving, the reason (required)
// when sending back. The member sees it either way (notification + task page).
// A voice note of any length can go with the message (or replace it): it is
// uploaded when the review is sent, and its URL is saved with the review.

export interface TaskReview { action: "approve" | "reject"; feedback?: string; feedbackVoiceUrl?: string }

export function TaskReviewBox({ subId, submit, onDone, compact = false, reasonRequired = true, canReject = true }: {
  /** The submission (or, with submit, anything unique on the page). */
  subId: string;
  /** Sends the review somewhere other than the task submission endpoint (lesson tasks, batch days). */
  submit?: (r: TaskReview) => Promise<unknown>;
  reasonRequired?: boolean;
  canReject?: boolean;
  onDone?: (action: "approve" | "reject") => void;
  /** Smaller text and buttons, for dense lists. */
  compact?: boolean;
}) {
  const review = useReviewTaskSubmission();
  const [text, setText] = useState("");
  const [voice, setVoice] = useState<RecordedVoice | null>(null);
  const [recording, setRecording] = useState(false);
  const [percent, setPercent] = useState(0);
  // Kept if sending the review fails, so a long recording isn't uploaded twice.
  const uploaded = useRef<{ voice: RecordedVoice; url: string } | null>(null);
  const [needReason, setNeedReason] = useState(false);
  const [doing, setDoing] = useState<"approve" | "reject" | null>(null);

  const act = async (action: "approve" | "reject") => {
    const feedback = text.trim();
    if (reasonRequired && action === "reject" && feedback.length < 3 && !voice) { setNeedReason(true); return; }
    setDoing(action);
    try {
      if (voice && uploaded.current?.voice !== voice) {
        uploaded.current = { voice, url: await uploadReviewVoiceNote(voice, setPercent) };
      }
      const r: TaskReview = { action, feedback: feedback || undefined, feedbackVoiceUrl: voice ? uploaded.current?.url : undefined };
      await (submit ? submit(r) : review.mutateAsync({ subId, ...r }));
      const sent = feedback || voice;
      toast.success(action === "approve" ? (sent ? "Approved, feedback sent" : "Approved") : (sent ? "Sent back with your reason" : "Sent back"));
      setText(""); setVoice(null); setNeedReason(false);
      onDone?.(action);
    } catch (e: any) {
      toast.error(e?.response?.data?.error || e?.message || "Could not review");
    } finally { setDoing(null); setPercent(0); }
  };

  const id = `task-review-${subId}`;
  const btn = compact ? "h-7 px-2.5 text-[11px]" : "h-9 px-3 text-xs";
  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      <label htmlFor={id} className={`block font-semibold text-[#f0f0f0] ${compact ? "text-[11px]" : "text-[13px]"}`}>
        Message to the member
        <span className="font-normal text-[#808080]"> · type or record a voice note · {reasonRequired ? "optional when approving, required when sending back" : "optional"}</span>
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => { setText(e.target.value); if (needReason && e.target.value.trim().length >= 3) setNeedReason(false); }}
        rows={compact ? 2 : 3}
        maxLength={1000}
        placeholder="e.g. Great work on the poster! / Please add the screenshot of your post."
        aria-invalid={needReason}
        aria-describedby={needReason ? `${id}-err` : undefined}
        className={`w-full bg-[#1a1a1a] border rounded-lg px-3 py-2 text-white outline-none focus:border-[#dc2626] ${compact ? "text-[12px]" : "text-[13px]"} ${needReason ? "border-red-500" : "border-[#2a2a2a]"}`}
      />
      {needReason && (
        <p id={`${id}-err`} className="text-[11px] text-red-400">Write or record why it is sent back, so the member knows what to fix.</p>
      )}
      <VoiceNoteRecorder value={voice} onChange={(b) => { setVoice(b); if (b) setNeedReason(false); }} onRecordingChange={setRecording} disabled={!!doing} compact={compact} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!!doing || recording} onClick={() => act("approve")}
          className={`inline-flex items-center gap-1.5 rounded-lg font-semibold text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 ${btn}`}>
          {doing === "approve" ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />} Approve
        </button>
        {canReject && <button type="button" disabled={!!doing || recording} onClick={() => act("reject")}
          className={`inline-flex items-center gap-1.5 rounded-lg font-semibold text-[#f87171] bg-[rgba(220,38,38,0.12)] border border-red-500/30 hover:bg-[rgba(220,38,38,0.2)] disabled:opacity-50 ${btn}`}>
          {doing === "reject" ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Send back
        </button>}
        {recording && <span className="text-[11px] text-[#a0a0a0]">Stop the recording to send it.</span>}
        {doing && percent > 0 && percent < 100 && <span className="text-[11px] text-[#a0a0a0] tabular-nums" role="status">Uploading voice note {percent}%</span>}
      </div>
    </div>
  );
}
