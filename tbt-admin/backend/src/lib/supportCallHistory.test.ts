import { describe, it, expect } from 'vitest';
import {
  canRaiseMissedCall,
  istMonth,
  legEnd,
  legMinutes,
  parseUsageSettings,
  shouldSendUsageAlert,
  summarizeCall,
  usageThresholdMinutes,
  type CallLeg,
} from './supportCallHistory.js';

const T = (hhmm: string, sec = 0) => new Date(`2026-12-04T${hhmm}:${String(sec).padStart(2, '0')}.000Z`);
const session = { startsAt: T('10:00'), durationMinutes: 30 };
const leg = (kind: 'member' | 'host', from: Date, to: Date | null, name = kind === 'member' ? 'Asha' : 'Dinesh', personId = kind): CallLeg =>
  ({ id: `${kind}-${from.toISOString()}`, kind, personId, name, joinedAt: from, leftAt: to });

describe('legEnd / legMinutes', () => {
  it('uses leftAt when the person hung up', () => {
    expect(legEnd(leg('member', T('10:00'), T('10:05')), session, T('12:00'))).toEqual(T('10:05'));
  });
  it('caps a never-closed leg at slot end + 30 min', () => {
    expect(legEnd(leg('member', T('10:00'), null), session, T('23:00'))).toEqual(T('11:00'));
  });
  it('a never-closed leg runs to now while the call can still be live', () => {
    expect(legEnd(leg('member', T('10:00'), null), session, T('10:12'))).toEqual(T('10:12'));
  });
  it('rounds each leg up to whole minutes', () => {
    expect(legMinutes(leg('member', T('10:00'), T('10:00', 1)), session, T('12:00'))).toBe(1);
    expect(legMinutes(leg('member', T('10:00'), T('10:02')), session, T('12:00'))).toBe(2);
    expect(legMinutes(leg('member', T('10:00'), T('10:00')), session, T('12:00'))).toBe(0);
  });
});

describe('summarizeCall', () => {
  it('answered call: wait until the host joined, talk while both were on', () => {
    const s = summarizeCall([
      leg('member', T('10:00'), T('10:20')),
      leg('host', T('10:02'), T('10:18')),
    ], session, T('12:00'));
    expect(s.outcome).toBe('answered');
    expect(s.waitSeconds).toBe(120);
    expect(s.talkSeconds).toBe(16 * 60);
    expect(s.answeredAt).toEqual(T('10:02'));
    expect(s.endedAt).toEqual(T('10:20'));
    expect(s.participantMinutes).toBe(20 + 16);
    expect(s.memberNames).toEqual(['Asha']);
    expect(s.hostNames).toEqual(['Dinesh']);
  });
  it('missed call: member rang and left before any host joined', () => {
    const s = summarizeCall([leg('member', T('10:00'), T('10:03'))], session, T('12:00'));
    expect(s.outcome).toBe('missed');
    expect(s.waitSeconds).toBe(180);
    expect(s.talkSeconds).toBe(0);
    expect(s.answeredAt).toBeNull();
  });
  it('host joined after the member left counts as missed', () => {
    const s = summarizeCall([leg('member', T('10:00'), T('10:03')), leg('host', T('10:05'), T('10:06'))], session, T('12:00'));
    expect(s.outcome).toBe('missed');
  });
  it('only the host joined: not_joined', () => {
    const s = summarizeCall([leg('host', T('10:00'), T('10:05'))], session, T('12:00'));
    expect(s.outcome).toBe('not_joined');
    expect(s.waitSeconds).toBeNull();
  });
  it('a member re-joining does not double-count talk time', () => {
    const s = summarizeCall([
      leg('member', T('10:00'), T('10:10')),
      leg('member', T('10:05'), T('10:15')),
      leg('host', T('10:00'), T('10:15')),
    ], session, T('12:00'));
    expect(s.talkSeconds).toBe(15 * 60);
    expect(s.memberNames).toEqual(['Asha']);
  });
});

describe('canRaiseMissedCall', () => {
  it('needs about a minute of ringing with no host', () => {
    expect(canRaiseMissedCall({ memberJoinedAt: T('10:00'), hostOnCall: false, now: T('10:00', 30) })).toBe(false);
    expect(canRaiseMissedCall({ memberJoinedAt: T('10:00'), hostOnCall: false, now: T('10:00', 59) })).toBe(true);
    expect(canRaiseMissedCall({ memberJoinedAt: T('10:00'), hostOnCall: true, now: T('10:05') })).toBe(false);
    expect(canRaiseMissedCall({ memberJoinedAt: null, hostOnCall: false, now: T('10:05') })).toBe(false);
  });
});

describe('usage alert', () => {
  it('falls back to defaults for bad settings', () => {
    expect(parseUsageSettings(null)).toEqual({ allowanceMinutes: 5000, alertPercent: 80 });
    expect(parseUsageSettings({ allowanceMinutes: -1, alertPercent: 500 })).toEqual({ allowanceMinutes: 5000, alertPercent: 80 });
    expect(parseUsageSettings({ allowanceMinutes: 150000, alertPercent: 90 })).toEqual({ allowanceMinutes: 150000, alertPercent: 90 });
  });
  it('alerts once per month at the threshold', () => {
    const settings = { allowanceMinutes: 5000, alertPercent: 80 };
    expect(usageThresholdMinutes(settings)).toBe(4000);
    expect(shouldSendUsageAlert({ minutes: 3999, settings, month: '2026-12', lastAlertMonth: null })).toBe(false);
    expect(shouldSendUsageAlert({ minutes: 4000, settings, month: '2026-12', lastAlertMonth: null })).toBe(true);
    expect(shouldSendUsageAlert({ minutes: 4500, settings, month: '2026-12', lastAlertMonth: '2026-12' })).toBe(false);
    expect(shouldSendUsageAlert({ minutes: 4500, settings, month: '2027-01', lastAlertMonth: '2026-12' })).toBe(true);
  });
  it('istMonth uses the IST calendar month', () => {
    // 2026-11-30 19:00 UTC is 2026-12-01 00:30 IST.
    const m = istMonth(new Date('2026-11-30T19:00:00Z'));
    expect(m.month).toBe('2026-12');
    expect(m.start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(m.end.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
});
