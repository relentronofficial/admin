import { describe, expect, it, vi } from 'vitest';

vi.mock('../../config/env.js', () => ({ env: {} }));

import { approveDayHandler, rejectDayHandler } from './controller.js';
import { withReviewVoice } from '../../lib/dayReviewVoice.js';

const VOICE = 'https://cdn.example.com/task-feedback/voice/a.m4a#d=5400';

function setup(body: unknown, status = 'submitted') {
  const row: any = { id: 'p1', status, submittedAt: new Date(), reviewNote: null, voice: 'old' };
  const update = vi.fn(async ({ data }: any) => Object.assign(row, data));
  const prisma: any = {
    admin: { findFirst: async () => ({ id: 'a1' }) },
    batch: { findUnique: async () => ({ xpPerDay: 50 }) },
    memberDayProgress: { findUnique: async () => ({ ...row }), update },
    pointsLedger: { create: async () => ({}) },
    notification: { create: async () => ({}) },
    member: { findUnique: async () => null },
    $queryRawUnsafe: async () => [],
    $executeRawUnsafe: async (sql: string, ...v: any[]) => {
      if (sql.includes('review_voice_url')) row.voice = v[0];
      return 1;
    },
  };
  const io = { to: () => ({ emit: () => {} }) };
  const req: any = {
    body, user: 'clerk', params: { id: 'b1', memberId: 'm1', dayNumber: '3' },
    server: { prisma, io, redis: null, log: { error() {}, warn() {}, info() {} } }, log: { error() {}, warn() {}, info() {} },
  };
  const out: any = { code: 200 };
  const reply: any = { status(c: number) { out.code = c; return reply; }, send(b: any) { out.body = b; return reply; } };
  return { req, reply, out, row, update };
}

describe('batch day reviews with a voice note', () => {
  it('approves with a note and a voice note', async () => {
    const t = setup({ reviewNote: ' Well done ', reviewVoiceUrl: VOICE });
    await approveDayHandler(t.req, t.reply);
    expect(t.out.code).toBe(200);
    expect(t.row).toMatchObject({ status: 'approved', reviewNote: 'Well done', voice: VOICE });
  });

  it('still approves without any message, clearing an older voice note', async () => {
    const t = setup(undefined);
    await approveDayHandler(t.req, t.reply);
    expect(t.row).toMatchObject({ status: 'approved', reviewNote: null, voice: null });
  });

  it('rejects with only a voice note', async () => {
    const t = setup({ reviewVoiceUrl: VOICE });
    await rejectDayHandler(t.req, t.reply);
    expect(t.out.code).toBe(200);
    expect(t.row).toMatchObject({ status: 'rejected', voice: VOICE });
  });

  it('refuses a rejection with no reason, and a voice note that is not a web address', async () => {
    for (const body of [{}, { reviewNote: '  ' }, { reviewVoiceUrl: 'javascript:alert(1)' }]) {
      const t = setup(body);
      await rejectDayHandler(t.req, t.reply);
      expect(t.out.code).toBe(400);
      expect(t.update).not.toHaveBeenCalled();
    }
  });
});

describe('withReviewVoice', () => {
  const rows = [{ memberId: 'm1', dayNumber: 1 }, { memberId: 'm2', dayNumber: 1 }];
  it('matches each member and day', async () => {
    const db: any = { $queryRawUnsafe: async () => [{ memberId: 'm2', dayNumber: 1, url: VOICE }] };
    expect((await withReviewVoice(db, 'b1', rows)).map((r) => r.reviewVoiceUrl)).toEqual([null, VOICE]);
  });
  it('still returns the days when the lookup fails', async () => {
    const db: any = { $queryRawUnsafe: async () => { throw new Error('down'); } };
    expect(await withReviewVoice(db, 'b1', rows)).toHaveLength(2);
  });
});
