import { describe, it, expect } from 'vitest';
import { parseVoiceNoteUrl, reviewNotificationBody, VOICE_NOTE_URL_MAX } from './taskReviewVoiceNote';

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
