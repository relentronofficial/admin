"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Loader2, Mic, Send, Trash2 } from "lucide-react";
import { useUpdateTaskFeedback } from "@/lib/hooks/useTasks";
import { uploadReviewVoiceNote, type RecordedVoice } from "@/lib/api/voiceNotes";
import { VoiceNoteRecorder } from "@/components/shared/VoiceNoteRecorder";
import { VoicePlayer } from "@/components/shared/VoicePlayer";

// Edit a review comment after it was sent: change the text, keep, replace or
// remove the voice note, then resend. Status and points are not touched; the
// member gets a notification with the new comment.

export function TaskFeedbackEditor({ sub, onDone, onCancel }: {
  sub: { id: string; status: string; feedback?: string | null; feedbackVoiceUrl?: string | null };
  onDone?: () => void;
  onCancel: () => void;
}) {
  const update = useUpdateTaskFeedback();
  const [text, setText] = useState(sub.feedback ?? "");
  const [keepVoice, setKeepVoice] = useState(!!sub.feedbackVoiceUrl);
  const [newVoice, setNewVoice] = useState<RecordedVoice | null>(null);
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const sentBack = sub.status === "rejected" || sub.status === "resubmission_required";
  const needReason = sentBack && text.trim().length < 3 && !newVoice && !keepVoice;

  const save = async () => {
    if (needReason) return;
    setSaving(true);
    try {
      const feedbackVoiceUrl = newVoice
        ? await uploadReviewVoiceNote(newVoice)
        : keepVoice ? sub.feedbackVoiceUrl ?? null : null;
      await update.mutateAsync({ subId: sub.id, feedback: text.trim(), feedbackVoiceUrl });
      toast.success("Comment updated and sent to the member");
      onDone?.();
    } catch (e: any) {
      toast.error(e?.response?.data?.error || e?.message || "Could not update the comment");
    } finally { setSaving(false); }
  };

  const id = `task-feedback-edit-${sub.id}`;
  return (
    <div className="space-y-2 rounded-lg border border-[#2a2a2a] bg-[#141414] p-3" onClick={(e) => e.stopPropagation()}>
      <label htmlFor={id} className="block text-[13px] font-semibold text-[#f0f0f0]">
        Edit your comment
        <span className="font-normal text-[#808080]"> · the member is notified when you resend it</span>
      </label>
      <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1000} autoFocus
        aria-invalid={needReason}
        className={`w-full bg-[#1a1a1a] border rounded-lg px-3 py-2 text-[13px] text-white outline-none focus:border-[#dc2626] ${needReason ? "border-red-500" : "border-[#2a2a2a]"}`} />
      {needReason && <p className="text-[11px] text-red-400">A sent-back task needs a reason: write one or record a voice note.</p>}

      {keepVoice && sub.feedbackVoiceUrl && !newVoice ? (
        <div className="flex items-center gap-2">
          <Mic size={12} className="shrink-0 text-[#a0a0a0]" />
          <VoicePlayer src={sub.feedbackVoiceUrl} label="Current voice note" />
          <button type="button" disabled={saving} onClick={() => setKeepVoice(false)} aria-label="Remove voice note" title="Remove voice note"
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-[#2a2a2a] text-[#a0a0a0] hover:text-white disabled:opacity-50">
            <Trash2 size={14} />
          </button>
        </div>
      ) : (
        <VoiceNoteRecorder value={newVoice} onChange={setNewVoice} onRecordingChange={setRecording} disabled={saving} />
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={saving || needReason || recording} onClick={save}
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold text-white bg-[#dc2626] hover:bg-red-700 disabled:opacity-50">
          {saving ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Save &amp; resend
        </button>
        <button type="button" disabled={saving} onClick={onCancel}
          className="h-9 px-3 rounded-lg text-xs font-semibold text-[#a0a0a0] border border-[#2a2a2a] hover:text-white disabled:opacity-50">
          Cancel
        </button>
      </div>
    </div>
  );
}
