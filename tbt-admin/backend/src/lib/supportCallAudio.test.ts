import { describe, expect, it, vi } from 'vitest';
import { incomingCalls, supportCallRoomName, supportCallSessionIdFromRoom, notifyIncomingCallsChanged, ADMIN_INCOMING_CALLS_EVENT, INCOMING_CALLS_RECHECK_MS } from './supportCallAudio.js';

const T0 = new Date('2026-12-04T12:30:00Z');
const sess = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: `Call ${id}`, category: 'tech_support', startsAt: T0, endsAt: new Date(T0.getTime() + 30 * 60_000), hostAdminId: null, ...over,
});

describe('incomingCalls', () => {
  it('rings while a member waits in the room and no host has picked up', () => {
    const people = new Map([
      ['a', [{ identity: 'member:m1', name: 'Manoj G', joinedAt: BigInt(1796387000) }]],
      ['b', [{ identity: 'member:m2', name: 'Priya' }, { identity: 'host:x', name: 'Dinesh' }]],
      ['c', []],
    ]);
    const out = incomingCalls([sess('a'), sess('b'), sess('c'), sess('d')], people);
    expect(out).toEqual([
      expect.objectContaining({ sessionId: 'a', memberNames: ['Manoj G'], waitingSince: new Date(1796387000 * 1000).toISOString() }),
    ]);
  });

  it('lists everyone waiting in a group call and orders calls by who waited longest', () => {
    const people = new Map([
      ['late', [{ identity: 'member:1', name: 'A', joinedAt: 200 }]],
      ['early', [{ identity: 'member:2', name: 'B', joinedAt: 100 }, { identity: 'member:3', joinedAt: 150 }]],
    ]);
    const out = incomingCalls([sess('late'), sess('early')], people);
    expect(out.map((c) => c.sessionId)).toEqual(['early', 'late']);
    expect(out[0].memberNames).toEqual(['B', 'Member']);
  });

  it('names rooms per session', () => {
    expect(supportCallRoomName('s1')).toBe('support-call-s1');
  });
});

describe('incoming-calls push to admin panels', () => {
  const fakeIo = () => {
    const sent: Array<{ room: string; event: string; payload: any }> = [];
    return { sent, io: { to: (room: string) => ({ emit: (event: string, payload: any) => { sent.push({ room, event, payload }); return true; } }) } };
  };

  it('reads the session id out of a support-call room name only', () => {
    expect(supportCallSessionIdFromRoom(supportCallRoomName('abc-123'))).toBe('abc-123');
    expect(supportCallSessionIdFromRoom('workshop-live-abc')).toBeNull();
    expect(supportCallSessionIdFromRoom('support-call-')).toBeNull();
    expect(supportCallSessionIdFromRoom(undefined as any)).toBeNull();
  });

  it('emits to the admin room only, with no member data', () => {
    const { sent, io } = fakeIo();
    notifyIncomingCallsChanged(io, { sessionId: 's1', reason: 'participant_left' });
    expect(sent).toEqual([{ room: 'admin', event: ADMIN_INCOMING_CALLS_EVENT, payload: { sessionId: 's1', reason: 'participant_left' } }]);
  });

  it('announces again after the recheck delay, when the room itself has changed', () => {
    vi.useFakeTimers();
    try {
      const { sent, io } = fakeIo();
      notifyIncomingCallsChanged(io, { reason: 'host_joined' }, { recheckAfterMs: INCOMING_CALLS_RECHECK_MS });
      expect(sent).toHaveLength(1);
      vi.advanceTimersByTime(INCOMING_CALLS_RECHECK_MS);
      expect(sent).toHaveLength(2);
      expect(sent[1].payload).toEqual({ sessionId: null, reason: 'host_joined' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('never throws, even without a socket server or when emit fails', () => {
    expect(() => notifyIncomingCallsChanged(undefined, { reason: 'x' })).not.toThrow();
    const broken = { to: () => ({ emit: () => { throw new Error('adapter down'); } }) };
    expect(() => notifyIncomingCallsChanged(broken, { reason: 'x' })).not.toThrow();
  });
});
