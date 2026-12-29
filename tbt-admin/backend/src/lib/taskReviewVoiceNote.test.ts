import { describe, it, expect } from 'vitest';
import { checkFeedbackEdit, editedFeedbackNotificationBody, parseVoiceNoteUrl, reviewNotificationBody, reviewedTaskUrl, VOICE_NOTE_URL_MAX } from './taskReviewVoiceNote';

describe('parseVoiceNoteUrl', () => {
  it('treats a missing or empty value as no voice note', () => {
    expect(parseVoiceNoteUrl(undefined)).toEqual({ ok: true, url: null });
    expect(parseVoiceNoteUrl(null)).toEqual({ ok: true, url: null });
    expect(parseVoiceNoteUrl('   ')).toEqual({ ok: true, url: null });
  });

  it('accepts an https URL', () => {
    expect(parseVoiceNoteUrl(' https://cdn.example.com/task-feedback/1-note.webm ')).toEqual({
      ok: true,
      url: 'https://cdn.example.com/task-feedback/1-note.webm',
    });
  });

  it('refuses other schemes, non-strings, junk and over-long values', () => {
    expect(parseVoiceNoteUrl('http://cdn.example.com/a.webm').ok).toBe(false);
    expect(parseVoiceNoteUrl('javascript:alert(1)').ok).toBe(false);
    expect(parseVoiceNoteUrl('not a url').ok).toBe(false);
    expect(parseVoiceNoteUrl(42).ok).toBe(false);
    expect(parseVoiceNoteUrl(`https://a.com/${'x'.repeat(VOICE_NOTE_URL_MAX)}`).ok).toBe(false);
  });
});

describe('reviewNotificationBody', () => {
  it('keeps the existing wording without a voice note', () => {
    expect(reviewNotificationBody('approve', null, false)).toBe('Your task submission has been approved.');
    expect(reviewNotificationBody('approve', 'Nice', false)).toBe('Your task submission has been approved. Feedback: Nice');
    expect(reviewNotificationBody('reject', null, false)).toBe('Your task submission needs revision.');
    expect(reviewNotificationBody('reject', 'Add the screenshot', false)).toBe('Add the screenshot');
  });

  it('mentions the voice note when there is one', () => {
    expect(reviewNotificationBody('approve', null, true)).toBe('Your task submission has been approved. Your reviewer left you a voice note.');
    expect(reviewNotificationBody('reject', null, true)).toBe('Your task submission needs revision. Your reviewer left you a voice note.');
  });
});

describe('checkFeedbackEdit', () => {
  it('refuses a pending submission', () => {
    expect(checkFeedbackEdit('pending', 'hi', false)).toMatchObject({ ok: false, status: 409 });
  });
  it('lets an approved comment be edited or cleared', () => {
    expect(checkFeedbackEdit('approved', 'Great', false)).toEqual({ ok: true });
    expect(checkFeedbackEdit('approved', null, false)).toEqual({ ok: true });
  });
  it('keeps a reason on a sent-back submission', () => {
    expect(checkFeedbackEdit('rejected', null, false)).toMatchObject({ ok: false, status: 400 });
    expect(checkFeedbackEdit('resubmission_required', 'ok', false)).toMatchObject({ ok: false, status: 400 });
    expect(checkFeedbackEdit('rejected', 'Add the screenshot', false)).toEqual({ ok: true });
    expect(checkFeedbackEdit('rejected', null, true)).toEqual({ ok: true });
  });
});

describe('editedFeedbackNotificationBody', () => {
  it('says what changed', () => {
    expect(editedFeedbackNotificationBody('Fix the title', false)).toBe('Your reviewer updated their comment: Fix the title');
    expect(editedFeedbackNotificationBody(null, true)).toBe('Your reviewer updated their comment on your task. Your reviewer left you a voice note.');
  });
});

describe('reviewedTaskUrl', () => {
  it('opens the lesson, the batch day, or the batch program', () => {
    expect(reviewedTaskUrl({ lessonId: 'l', courseId: 'c', batch_id: 'b', day_number: 2 })).toBe('/learning/c?lesson=l');
    expect(reviewedTaskUrl({ batch_id: 'b', day_number: 2 })).toBe('/batch-program/2');
    expect(reviewedTaskUrl({ batch_id: null, day_number: null })).toBe('/batch-program');
  });
});
