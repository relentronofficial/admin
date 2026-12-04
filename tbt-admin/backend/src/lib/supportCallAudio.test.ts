import { describe, expect, it } from 'vitest';
import { incomingCalls, supportCallRoomName } from './supportCallAudio.js';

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
