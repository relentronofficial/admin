"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import { useReviewTaskSubmission } from "@/lib/hooks/useTasks";

// Approve or send back one task submission, right where it is shown — no browser
// pop-up. One message box: optional feedback when approving, the reason (required)
// when sending back. The member sees it either way (notification + task page).

export function TaskReviewBox({ subId, onDone, compact = false }: {
  subId: string;
  onDone?: (action: "approve" | "reject") => void;
  /** Smaller text and buttons, for dense lists. */
  compact?: boolean;
}) {
  const review = useReviewTaskSubmission();
  const [text, setText] = useState("");
  const [needReason, setNeedReason] = useState(false);
  const [doing, setDoing] = useState<"approve" | "reject" | null>(null);

  const act = async (action: "approve" | "reject") => {
    const feedback = text.trim();
    if (action === "reject" && feedback.length < 3) { setNeedReason(true); return; }
    setDoing(action);
    try {
      await review.mutateAsync({ subId, action, feedback: feedback || undefined });
      toast.success(action === "approve" ? (feedback ? "Approved, feedback sent" : "Approved") : "Sent back with your reason");
      setText(""); setNeedReason(false);
      onDone?.(action);
    } catch (e: any) {
      toast.error(e?.response?.data?.error || e?.message || "Could not review");
    } finally { setDoing(null); }
  };

  const id = `task-review-${subId}`;
  const btn = compact ? "h-7 px-2.5 text-[11px]" : "h-9 px-3 text-xs";
  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      <label htmlFor={id} className={`block font-semibold text-[#f0f0f0] ${compact ? "text-[11px]" : "text-[13px]"}`}>
        Message to the member
        <span className="font-normal text-[#808080]"> · optional when approving, required when sending back</span>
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
        <p id={`${id}-err`} className="text-[11px] text-red-400">Write why it is sent back, so the member knows what to fix.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!!doing} onClick={() => act("approve")}
          className={`inline-flex items-center gap-1.5 rounded-lg font-semibold text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 ${btn}`}>
          {doing === "approve" ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />} Approve
        </button>
        <button type="button" disabled={!!doing} onClick={() => act("reject")}
          className={`inline-flex items-center gap-1.5 rounded-lg font-semibold text-[#f87171] bg-[rgba(220,38,38,0.12)] border border-red-500/30 hover:bg-[rgba(220,38,38,0.2)] disabled:opacity-50 ${btn}`}>
          {doing === "reject" ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Send back
        </button>
      </div>
    </div>
  );
}
