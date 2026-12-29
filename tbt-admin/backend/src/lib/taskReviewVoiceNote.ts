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

export type FeedbackEditCheck = { ok: true } | { ok: false; status: number; error: string };

/**
 * Editing a review comment after it was sent. Only a reviewed submission has a
 * comment to edit (a pending one goes through the review box). A sent-back
 * submission must keep a reason: some text or a voice note.
 */
export function checkFeedbackEdit(status: string, feedback: string | null, hasVoiceNote: boolean): FeedbackEditCheck {
  if (status === 'pending') return { ok: false, status: 409, error: 'This submission has not been reviewed yet. Approve or send it back first.' };
  const sentBack = status === 'rejected' || status === 'resubmission_required';
  if (sentBack && (feedback ?? '').length < 3 && !hasVoiceNote) {
    return { ok: false, status: 400, error: 'A sent-back task needs a reason: write one or record a voice note.' };
  }
  return { ok: true };
}

/** Notification text when a reviewer edits their comment. */
export function editedFeedbackNotificationBody(feedback: string | null, hasVoiceNote: boolean): string {
  const parts = [feedback ? `Your reviewer updated their comment: ${feedback}` : 'Your reviewer updated their comment on your task.'];
  if (hasVoiceNote) parts.push('Your reviewer left you a voice note.');
  return parts.join(' ');
}

/** The page where the member sees this review: the lesson, that batch day, or the batch program. */
export function reviewedTaskUrl(s: { lessonId?: string | null; courseId?: string | null; batch_id?: string | null; day_number?: number | null }): string {
  if (s.lessonId && s.courseId) return `/learning/${s.courseId}?lesson=${s.lessonId}`;
  return s.batch_id && s.day_number != null ? `/batch-program/${s.day_number}` : '/batch-program';
}
