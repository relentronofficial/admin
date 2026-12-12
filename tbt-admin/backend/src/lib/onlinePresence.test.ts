import { describe, it, expect } from 'vitest';
import { isOnlineNow, lastSeenOf, onlineCutoff, clampOnlineLimit, ONLINE_WINDOW_MS } from './onlinePresence.js';

const now = new Date('2026-12-12T10:00:00.000Z');

describe('isOnlineNow', () => {
  it('is online when active within the window', () => {
    expect(isOnlineNow(new Date(now.getTime() - 30_000), now)).toBe(true);
    expect(isOnlineNow(new Date(now.getTime() - ONLINE_WINDOW_MS), now)).toBe(true);
  });
  it('is offline past the window, or never active', () => {
    expect(isOnlineNow(new Date(now.getTime() - ONLINE_WINDOW_MS - 1), now)).toBe(false);
    expect(isOnlineNow(null, now)).toBe(false);
    expect(isOnlineNow('garbage', now)).toBe(false);
  });
  it('accepts ISO strings', () => {
    expect(isOnlineNow('2026-12-12T09:59:00.000Z', now)).toBe(true);
  });
});

describe('lastSeenOf', () => {
  it('takes the later of activity and socket last-seen', () => {
    expect(lastSeenOf('2026-12-12T09:00:00Z', '2026-12-12T09:30:00Z')).toBe('2026-12-12T09:30:00.000Z');
    expect(lastSeenOf(new Date('2026-12-12T09:45:00Z'), '2026-12-12T09:30:00Z')).toBe('2026-12-12T09:45:00.000Z');
  });
  it('uses whichever exists, or null', () => {
    expect(lastSeenOf(null, '2026-12-12T09:30:00Z')).toBe('2026-12-12T09:30:00.000Z');
    expect(lastSeenOf(undefined, null)).toBeNull();
  });
});

describe('onlineCutoff / clampOnlineLimit', () => {
  it('cutoff is the window before now', () => {
    expect(onlineCutoff(now).getTime()).toBe(now.getTime() - ONLINE_WINDOW_MS);
  });
  it('clamps the limit', () => {
    expect(clampOnlineLimit(undefined)).toBe(50);
    expect(clampOnlineLimit('0')).toBe(50);
    expect(clampOnlineLimit('500')).toBe(200);
    expect(clampOnlineLimit('20')).toBe(20);
  });
});
