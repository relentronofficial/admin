import { beforeEach, describe, expect, it } from 'vitest';
import { runVoiceBroadcastDispatch, type VoiceBroadcastStore } from './voiceBroadcastDispatch.js';
import { isFinalCallStatus, type CallStatus, type PlannedCall, type RecipientInput } from './voiceBroadcastLogic.js';
import type { VoiceCallProvider } from './voiceCallProvider.js';

// The dispatcher against an in-memory store and a fake provider: no real calls.
const ist = (s: string) => new Date(`${s}:00+05:30`);

interface B { id: string; batchId: string | null; status: string; scheduledAt: Date; audioUrl: string; audioSeconds: number }
interface C { id: string; broadcastId: string; phone: string; status: CallStatus; sid: string | null; placedAt: Date | null; error: string | null; duration: number | null }

let broadcasts: B[];
let calls: C[];
let members: Record<string, RecipientInput[]>;
let clock: Date;
let seq: number;

function store(): VoiceBroadcastStore {
  return {
    async markMissed(now, late) {
      let n = 0;
      for (const b of broadcasts) if (b.status === 'scheduled' && b.scheduledAt.getTime() < now.getTime() - late * 60_000) { b.status = 'missed'; n++; }
      return n;
    },
    async claimDue(now, late) {
      const due = broadcasts.filter((b) => b.status === 'scheduled' && b.scheduledAt <= now && b.scheduledAt.getTime() >= now.getTime() - late * 60_000);
      for (const b of due) b.status = 'in_progress';
      return due.map((b) => ({ id: b.id, batchId: b.batchId }));
    },
    async batchRecipients(batchId) { return members[batchId] ?? []; },
    async insertCalls(broadcastId, planned: PlannedCall[]) {
      for (const p of planned) {
        if (calls.some((c) => c.broadcastId === broadcastId && c.phone === p.phone)) continue;
        calls.push({ id: `c${++seq}`, broadcastId, phone: p.phone, status: p.status, sid: null, placedAt: null, error: p.error, duration: null });
      }
    },
    async inFlightCalls() {
      return calls.filter((c) => ['calling', 'ringing', 'in_progress'].includes(c.status)).map((c) => ({ id: c.id, sid: c.sid, status: c.status, placedAt: c.placedAt }));
    },
    async updateCall(id, p) {
      const c = calls.find((x) => x.id === id)!;
      c.status = p.status;
      if (p.sid) c.sid = p.sid;
      if (p.durationSeconds != null) c.duration = p.durationSeconds;
      if (p.error) c.error = p.error;
    },
    async claimQueuedCall(now) {
      const c = calls.find((x) => x.status === 'queued' && broadcasts.find((b) => b.id === x.broadcastId)?.status === 'in_progress');
      if (!c) return null;
      c.status = 'calling';
      c.placedAt = now;
      const b = broadcasts.find((x) => x.id === c.broadcastId)!;
      return { id: c.id, phone: c.phone, broadcastId: b.id, audioUrl: b.audioUrl, audioSeconds: b.audioSeconds };
    },
    async cancelQueued(reason) {
      let n = 0;
      for (const c of calls) if (c.status === 'queued') { c.status = 'canceled'; c.error = reason; n++; }
      return n;
    },
    async completeFinished() {
      let n = 0;
      for (const b of broadcasts) {
        if (b.status === 'in_progress' && calls.filter((c) => c.broadcastId === b.id).every((c) => isFinalCallStatus(c.status))) { b.status = 'completed'; n++; }
      }
      return n;
    },
  };
}

function fakeProvider() {
  const placed: Array<{ to: string; audioUrl: string; audioSeconds: number }> = [];
  const remote: Record<string, { status: string; durationSeconds: number | null }> = {};
  const failFor = new Set<string>();
  const provider: VoiceCallProvider = {
    name: 'fake',
    async placeCall(p) {
      if (failFor.has(p.to)) throw new Error('Invalid number');
      placed.push(p);
      const sid = `CA${placed.length}`;
      remote[sid] = { status: 'queued', durationSeconds: null };
      return { sid };
    },
    async getCall(sid) { return remote[sid]; },
  };
  return { provider, placed, remote, failFor };
}

const opts = (extra: Partial<Parameters<typeof runVoiceBroadcastDispatch>[2]> = {}) => ({
  now: () => clock, shouldStop: async () => false, sleep: async () => {}, ...extra,
});

beforeEach(() => {
  seq = 0;
  clock = ist('2026-12-28T11:00');
  members = {
    b1: [
      { memberId: 'm1', name: 'Asha', phone: '9876543210' },
      { memberId: 'm2', name: 'Bala', phone: '+919876543211' },
      { memberId: 'm3', name: 'Chitra', phone: null },
    ],
  };
  calls = [];
  broadcasts = [{ id: 'vb1', batchId: 'b1', status: 'scheduled', scheduledAt: ist('2026-12-28T11:00'), audioUrl: 'https://cdn/x.mp3', audioSeconds: 40 }];
});

describe('voice broadcast dispatch', () => {
  it('does nothing before the scheduled time', async () => {
    clock = ist('2026-12-28T10:59');
    const f = fakeProvider();
    const s = await runVoiceBroadcastDispatch(store(), f.provider, opts());
    expect(s.started).toBe(0);
    expect(f.placed).toHaveLength(0);
    expect(broadcasts[0].status).toBe('scheduled');
  });

  it('at the time, calls every active member with a number once, with the recording, and records outcomes until completed', async () => {
    const f = fakeProvider();
    const s1 = await runVoiceBroadcastDispatch(store(), f.provider, opts());
    expect(s1).toMatchObject({ started: 1, queued: 2, skipped: 1, placed: 2 });
    expect(f.placed).toEqual([
      { to: '+919876543210', audioUrl: 'https://cdn/x.mp3', audioSeconds: 40 },
      { to: '+919876543211', audioUrl: 'https://cdn/x.mp3', audioSeconds: 40 },
    ]);
    expect(broadcasts[0].status).toBe('in_progress');

    // Next run: one answered and hung up after the message, one not answered.
    f.remote.CA1 = { status: 'completed', durationSeconds: 41 };
    f.remote.CA2 = { status: 'no-answer', durationSeconds: 0 };
    clock = ist('2026-12-28T11:01');
    const s2 = await runVoiceBroadcastDispatch(store(), f.provider, opts());
    expect(s2.placed).toBe(0);
    expect(f.placed).toHaveLength(2); // nobody is called twice
    expect(calls.map((c) => [c.phone, c.status])).toEqual([
      ['+919876543210', 'answered'], ['+919876543211', 'no_answer'], ['-', 'skipped'],
    ]);
    expect(calls[0].duration).toBe(41);
    expect(broadcasts[0].status).toBe('completed');
  });

  it('a broadcast more than an hour late is marked missed and never calls anyone', async () => {
    clock = ist('2026-12-28T12:01');
    const f = fakeProvider();
    const s = await runVoiceBroadcastDispatch(store(), f.provider, opts());
    expect(s.missed).toBe(1);
    expect(broadcasts[0].status).toBe('missed');
    expect(f.placed).toHaveLength(0);
  });

  it('never places calls outside 9 AM – 9 PM IST: queued calls are cancelled', async () => {
    broadcasts[0].scheduledAt = ist('2026-12-28T20:59');
    clock = ist('2026-12-28T21:00');
    const f = fakeProvider();
    const s = await runVoiceBroadcastDispatch(store(), f.provider, opts());
    expect(s.started).toBe(1);
    expect(s.canceledAfterHours).toBe(2);
    expect(f.placed).toHaveLength(0);
    expect(broadcasts[0].status).toBe('completed');
  });

  it('a cancelled broadcast places no more calls', async () => {
    const f = fakeProvider();
    let n = 0;
    // Cancel right after the first call is placed.
    await runVoiceBroadcastDispatch(store(), f.provider, opts({
      sleep: async () => { if (++n === 1) { broadcasts[0].status = 'cancelled'; } },
    }));
    expect(f.placed).toHaveLength(1);
  });

  it('a provider error fails that call only; the rest still go out', async () => {
    const f = fakeProvider();
    f.failFor.add('+919876543210');
    const s = await runVoiceBroadcastDispatch(store(), f.provider, opts());
    expect(s).toMatchObject({ placed: 1, placeFailed: 1 });
    expect(calls[0]).toMatchObject({ status: 'failed', error: 'Invalid number' });
  });

  it('stops placing calls when the job is switched off, and continues next run', async () => {
    const f = fakeProvider();
    let checks = 0;
    await runVoiceBroadcastDispatch(store(), f.provider, opts({ shouldStop: async () => ++checks > 1 }));
    expect(f.placed).toHaveLength(1);
    await runVoiceBroadcastDispatch(store(), f.provider, opts());
    expect(f.placed.map((p) => p.to)).toEqual(['+919876543210', '+919876543211']);
  });

  it('a call claimed but never confirmed by the provider is failed, not redialled', async () => {
    const f = fakeProvider();
    calls.push({ id: 'cx', broadcastId: 'vb1', phone: '+919000000000', status: 'calling', sid: null, placedAt: ist('2026-12-28T10:40'), error: null, duration: null });
    broadcasts[0].status = 'in_progress';
    await runVoiceBroadcastDispatch(store(), f.provider, opts());
    expect(calls[0]).toMatchObject({ status: 'failed', error: 'Call could not be confirmed' });
    expect(f.placed).toHaveLength(0);
  });
});
