import { describe, expect, it, vi } from 'vitest';

vi.mock('../../config/env.js', () => ({ env: {} }));

import { reviewEpisodeTaskSubmissionHandler } from './controller.js';

const VOICE = 'https://cdn.example.com/task-feedback/voice/a.m4a#d=4000';

function setup(body: unknown) {
  const row: any = { id: 's1', taskId: 't1', memberId: 'm1', status: 'pending', task: { basePoints: 0, bonusPoints: 0, isMilestone: false } };
  const prisma: any = {
    admin: { findFirst: async () => ({ id: 'a1' }) },
    taskSubmission: { findUnique: async () => ({ ...row }), update: async ({ data }: any) => Object.assign(row, data) },
    pointsLedger: { findFirst: async () => null, create: async () => ({}) },
    notification: { create: async () => ({}) },
    member: { findUnique: async () => null },
    $queryRawUnsafe: async () => [],
    $executeRawUnsafe: async (sql: string, ...v: any[]) => { if (sql.includes('feedback_voice_url')) row.voice = v[0]; return 1; },
  };
  const log = { error() {}, warn() {}, info() {} };
  const req: any = { body, user: 'clerk', params: { sid: 's1' }, log, server: { prisma, io: { to: () => ({ emit() {} }) }, redis: null, log } };
  const out: any = { code: 200 };
  const reply: any = { status(c: number) { out.code = c; return reply; }, send(b: any) { out.body = b; return reply; } };
  return { req, reply, out, row };
}

describe('lesson task review with a voice note', () => {
  it.each(['approved', 'rejected'])('saves the voice note when %s', async (status) => {
    const t = setup({ status, feedbackVoiceUrl: VOICE });
    await reviewEpisodeTaskSubmissionHandler(t.req, t.reply);
    expect(t.out.code).toBe(200);
    expect(t.row).toMatchObject({ status, voice: VOICE, feedback: null });
  });
  it('refuses anything that is not a web address', async () => {
    const t = setup({ status: 'approved', feedbackVoiceUrl: 'file:///etc/passwd' });
    await reviewEpisodeTaskSubmissionHandler(t.req, t.reply);
    expect(t.out.code).toBe(400);
    expect(t.row.status).toBe('pending');
  });
});
