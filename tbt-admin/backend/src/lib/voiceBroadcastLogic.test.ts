import { describe, expect, it } from 'vitest';
import {
  IDLE_CHECK_SECONDS,
  MIN_LEAD_MINUTES,
  RING_SECONDS,
  activeVoiceChannel,
  callTimeLimitSeconds,
  canManageVoiceBroadcasts,
  isFinalCallStatus,
  isWithinCallWindow,
  mapProviderCallStatus,
  nextCheckSeconds,
  planRecipients,
  playAndHangupTwiml,
  summarizeCalls,
  validateBroadcastInput,
} from './voiceBroadcastLogic.js';

/** IST wall clock → instant. */
const ist = (s: string) => new Date(`${s}:00+05:30`);
const NOW = ist('2026-12-28T10:00');
const BATCH = '20000000-0000-4000-8000-000000000001';
const good = {
  title: 'Week 3 reminder', batchId: BATCH, audioUrl: 'https://cdn.example.com/voice/msg.mp3',
  audioName: 'msg.mp3', audioSeconds: 42.4, scheduledAt: ist('2026-12-28T18:30').toISOString(),
};

describe('validateBroadcastInput', () => {
  it('accepts a complete request and rounds the length up', () => {
    const r = validateBroadcastInput(good, NOW);
    expect(r).toEqual({ ok: true, value: { ...good, audioSeconds: 43, scheduledAt: ist('2026-12-28T18:30') } });
  });
  it.each([
    [{ title: ' ' }, /name/],
    [{ title: 'x'.repeat(151) }, /150/],
    [{ batchId: 'nope' }, /batch/],
    [{ audioUrl: 'http://cdn.example.com/a.mp3' }, /Upload/],
    [{ audioUrl: 'https://cdn.example.com/a.ogg' }, /MP3 or WAV/],
    [{ audioSeconds: 0 }, /length/],
    [{ audioSeconds: 301 }, /5 minutes/],
    [{ scheduledAt: 'soon' }, /when/],
    [{ scheduledAt: ist('2026-12-28T10:03').toISOString() }, /5 minutes from now/],
    [{ scheduledAt: ist('2027-03-01T10:00').toISOString() }, /60 days/],
    [{ scheduledAt: ist('2026-12-28T21:00').toISOString() }, /9:00 AM and 9:00 PM/],
    [{ scheduledAt: ist('2026-12-29T08:59').toISOString() }, /9:00 AM and 9:00 PM/],
  ])('refuses %o', (patch, msg) => {
    const r = validateBroadcastInput({ ...good, ...patch }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(msg);
  });
});

describe('calling hours', () => {
  it('are 9:00 AM to just before 9:00 PM IST', () => {
    expect(isWithinCallWindow(ist('2026-12-28T09:00'))).toBe(true);
    expect(isWithinCallWindow(ist('2026-12-28T20:59'))).toBe(true);
    expect(isWithinCallWindow(ist('2026-12-28T21:00'))).toBe(false);
    expect(isWithinCallWindow(ist('2026-12-28T08:59'))).toBe(false);
  });
});

describe('planRecipients', () => {
  it('normalizes numbers, calls a shared number once and lists members without one as skipped', () => {
    const plan = planRecipients([
      { memberId: 'm1', name: 'Asha', phone: '98765 43210' },
      { memberId: 'm2', name: 'Bala', phone: '+91 98765-43210' },
      { memberId: 'm3', name: 'Chitra', phone: null },
      { memberId: 'm4', name: 'Dev', phone: '12' },
      { memberId: 'm5', name: 'Elan', phone: '919123456780' },
    ]);
    expect(plan).toEqual([
      { memberId: 'm1', name: 'Asha', phone: '+919876543210', status: 'queued', error: null },
      { memberId: 'm3', name: 'Chitra', phone: '-', status: 'skipped', error: 'No valid phone number' },
      { memberId: 'm4', name: 'Dev', phone: '12', status: 'skipped', error: 'No valid phone number' },
      { memberId: 'm5', name: 'Elan', phone: '+919123456780', status: 'queued', error: null },
    ]);
  });
});

describe('provider statuses', () => {
  it('maps Twilio statuses and keeps the current one for anything unknown', () => {
    expect(mapProviderCallStatus('initiated', 'calling')).toBe('calling');
    expect(mapProviderCallStatus('ringing', 'calling')).toBe('ringing');
    expect(mapProviderCallStatus('in-progress', 'ringing')).toBe('in_progress');
    expect(mapProviderCallStatus('completed', 'in_progress')).toBe('answered');
    expect(mapProviderCallStatus('no-answer', 'ringing')).toBe('no_answer');
    expect(mapProviderCallStatus('busy', 'ringing')).toBe('busy');
    expect(mapProviderCallStatus('failed', 'calling')).toBe('failed');
    expect(mapProviderCallStatus('weird', 'ringing')).toBe('ringing');
  });
});

describe('call content', () => {
  it('plays the recording once and hangs up, with the URL escaped', () => {
    expect(playAndHangupTwiml('https://cdn.example.com/a.mp3?x=1&y=<2>')).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Play>https://cdn.example.com/a.mp3?x=1&amp;y=&lt;2&gt;</Play><Hangup/></Response>',
    );
  });
  it('caps the call at the recording length plus 30 s', () => {
    expect(callTimeLimitSeconds(42.2)).toBe(73);
  });
});

describe('summaries and roles', () => {
  it('counts outcomes', () => {
    expect(summarizeCalls(['answered', 'answered', 'no_answer', 'busy', 'failed', 'skipped', 'canceled', 'queued', 'ringing'])).toEqual({
      total: 9, answered: 2, declined: 0, notOpen: 0, noAnswer: 1, busy: 1, failed: 1, skipped: 1, canceled: 1, pending: 2,
    });
  });
  it('is for Admin and Super Admin only', () => {
    expect(['super_admin', 'admin', 'mentor', 'moderator', null].map(canManageVoiceBroadcasts)).toEqual([true, true, false, false, false]);
  });
});

describe('in-app calls', () => {
  it('are the active channel', () => expect(activeVoiceChannel()).toBe('in_app'));

  it('open apps always learn of a broadcast before it starts, and ask right after its time', () => {
    expect(IDLE_CHECK_SECONDS).toBeLessThan(MIN_LEAD_MINUTES * 60);
    expect(nextCheckSeconds(null)).toBe(IDLE_CHECK_SECONDS);
    expect(nextCheckSeconds(3600)).toBe(IDLE_CHECK_SECONDS);
    expect(nextCheckSeconds(30)).toBe(32);
    expect(nextCheckSeconds(0)).toBe(10);
    expect(nextCheckSeconds(-179)).toBe(10);
    expect(nextCheckSeconds(-600)).toBe(60);
    expect(nextCheckSeconds(-5)).toBeLessThan(RING_SECONDS);
  });

  it('declined and app-not-open are final and counted apart', () => {
    expect(isFinalCallStatus('declined') && isFinalCallStatus('not_open')).toBe(true);
    expect(summarizeCalls(['declined', 'not_open', 'not_open', 'ringing'])).toMatchObject({ total: 4, declined: 1, notOpen: 2, pending: 1 });
  });
});
