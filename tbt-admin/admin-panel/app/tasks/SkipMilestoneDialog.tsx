"use client";

import { useEffect, useState } from "react";
import { Loader2, SkipForward, X } from "lucide-react";
import type { MilestoneMapCell, MilestoneMapStatus } from "@/lib/hooks/useTbt";

const MAX_REASON = 500;

/**
 * Milestone Map → Skipped. For a new skip it asks for the reason (required);
 * for a skipped milestone it shows the reason, and lets the admin edit it or
 * choose another status.
 */
export function SkipMilestoneDialog({ label, memberName, skip, statuses, saving, onClose, onSkip, onChangeStatus }: {
  label: string;
  memberName: string;
  /** null = not skipped yet. */
  skip: NonNullable<MilestoneMapCell["skip"]> | null;
  statuses: Array<{ value: MilestoneMapStatus; label: string }>;
  saving: boolean;
  onClose: () => void;
  onSkip: (reason: string) => void;
  onChangeStatus: (status: MilestoneMapStatus) => void;
}) {
  const [editing, setEditing] = useState(!skip);
  const [reason, setReason] = useState(skip?.reason ?? "");
  const text = reason.trim();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const secondary = "flex-1 py-2.5 rounded-lg border border-[#333] text-[#a0a0a0] hover:text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider transition-all disabled:opacity-50";

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
      <form
        role="dialog" aria-modal="true" aria-labelledby="skip-title"
        onSubmit={(e) => { e.preventDefault(); if (editing && text && !saving) onSkip(text); }}
        className="bg-[#141414] border border-[#2a2a2a] rounded-2xl p-5 sm:p-6 max-w-md w-full max-h-[90vh] overflow-y-auto space-y-4 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <SkipForward size={18} className="text-[#c084fc] mt-1 shrink-0" />
          <div className="min-w-0 flex-1">
            <h3 id="skip-title" className="font-rajdhani text-lg font-bold uppercase tracking-widest break-words">
              {skip ? "Skipped" : "Skip"}: {label}
            </h3>
            <p className="text-[12px] text-[#888] break-words">{memberName}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="p-1 text-[#666] hover:text-white"><X size={16} /></button>
        </div>

        {editing ? (
          <div>
            <label htmlFor="skip-reason" className="block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">
              Reason <span className="text-[#dc2626]">*</span>
            </label>
            <textarea
              id="skip-reason" autoFocus required rows={4} maxLength={MAX_REASON}
              value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="Why is this milestone being skipped?"
              className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-3 text-sm text-white outline-none focus:border-[#dc2626] resize-y"
            />
            <p className="text-[11px] text-[#666] text-right">{reason.length}/{MAX_REASON}</p>
          </div>
        ) : (
          <div>
            <div className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Reason</div>
            <p className="text-[14px] text-[#f0f0f0] whitespace-pre-wrap break-words">{skip?.reason || "No reason recorded."}</p>
            {(skip?.by || skip?.at) && (
              <p className="text-[11px] text-[#666] mt-2">
                {[skip.by && `By ${skip.by}`, skip.at && new Date(skip.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })].filter(Boolean).join(" · ")}
              </p>
            )}
            <label className="block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mt-4 mb-1" htmlFor="skip-status">Change status</label>
            <select
              id="skip-status" value="" disabled={saving} onChange={(e) => onChangeStatus(e.target.value as MilestoneMapStatus)}
              className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-3 text-sm text-white outline-none focus:border-[#dc2626] disabled:opacity-50"
            >
              <option value="" disabled>Skipped</option>
              {statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
        )}

        <div className="flex gap-3">
          {editing ? (
            <>
              <button type="button" onClick={skip ? () => { setReason(skip.reason ?? ""); setEditing(false); } : onClose} disabled={saving} className={secondary}>Cancel</button>
              <button type="submit" disabled={!text || saving}
                className="flex-1 py-2.5 rounded-lg bg-[#dc2626] text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider hover:bg-red-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
                {saving && <Loader2 size={13} className="animate-spin" />} {skip ? "Save reason" : "Skip milestone"}
              </button>
            </>
          ) : (
            <>
              {/* Keys stop React reusing this button as the submit button of the edit form. */}
              <button key="edit" type="button" onClick={() => setEditing(true)} disabled={saving} className={secondary}>Edit reason</button>
              <button key="close" type="button" onClick={onClose} disabled={saving} className={secondary}>Close</button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
