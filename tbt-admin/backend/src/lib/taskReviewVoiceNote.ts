// Voice note an admin can attach to a task review comment (My Workspace →
// Member Activity → task panel, member page Tasks tab, Tasks → Submissions).
// The browser uploads the recording to R2 with a presigned URL, then sends the
// public URL with the review. Stored in task_submissions.feedback_voice_url.

export const VOICE_NOTE_URL_MAX = 2048;

export type VoiceNoteUrlResult = { ok: true; url: string | null } | { ok: false; error: string };

/** Absent/empty → null (no voice note). Otherwise it must be one https URL. */
export function parseVoiceNoteUrl(value: unknown): VoiceNoteUrlResult {
  if (value === undefined || value === null) return { ok: true, url: null };
  if (typeof value !== 'string') return { ok: false, error: 'feedbackVoiceUrl must be a string' };
  const v = value.trim();
  if (!v) return { ok: true, url: null };
  if (v.length > VOICE_NOTE_URL_MAX || /\s/.test(v)) return { ok: false, error: 'feedbackVoiceUrl is not a valid URL' };
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return { ok: false, error: 'feedbackVoiceUrl is not a valid URL' };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'feedbackVoiceUrl must be an https URL' };
  return { ok: true, url: u.toString() };
}

/** Notification text for the member: the written comment, plus a line when a voice note is attached. */
export function reviewNotificationBody(action: 'approve' | 'reject', feedback: string | null, hasVoiceNote: boolean): string {
  const voiceLine = hasVoiceNote ? 'Your reviewer left you a voice note.' : '';
  if (action === 'approve') {
    const base = feedback ? `Your task submission has been approved. Feedback: ${feedback}` : 'Your task submission has been approved.';
    return voiceLine ? `${base} ${voiceLine}` : base;
  }
  const base = feedback || 'Your task submission needs revision.';
  return voiceLine ? `${base} ${voiceLine}` : base;
}
