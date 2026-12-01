import { beforeEach, describe, expect, it, vi } from 'vitest';

const notified: string[] = [];
vi.mock('./notifications.js', () => ({
  notifyMembers: async (_: unknown, input: { memberIds: string[] }) => { notified.push(...input.memberIds); },
}));
const {
  previewBatchCourseReports, previewMondayCourseReports, runMondayCourseReports, sendBatchCourseReports,
} = await import('./batchCourseReports.js');
const { batchNumber, getsMondayReport } = await import('./batchCourseReportLogic.js');

const now = new Date('2026-12-01T06:00:00Z');
const joined = new Date('2026-11-16T00:00:00Z');
const course = { title: 'Ecom', isActive: true, courseEpisodes: [{ id: 'e1', title: 'BMC' }, { id: 'e2', title: 'Ads' }] };

function make() {
  const s = { claims: new Set<string>(), convos: [] as any[], messages: [] as any[], failFor: '' };
  const db: any = {
    member: {
      findMany: async () => [
        { id: 'a', firstName: 'Asha', lastName: 'K', createdAt: joined },
        { id: 'b', firstName: 'Bala', lastName: null, createdAt: joined },
        { id: 'c', firstName: 'Chitra', lastName: null, createdAt: joined },
      ],
    },
    courseEnrollment: {
      findMany: async () => [
        { memberId: 'a', enrolledAt: joined, completedAt: null, course },
        { memberId: 'b', enrolledAt: joined, completedAt: null, course },
        // Opened a course only after that week.
        { memberId: 'c', enrolledAt: new Date('2026-11-30T06:00:00Z'), completedAt: null, course },
      ],
    },
    courseEpisodeProgress: {
      findMany: async () => [{ memberId: 'a', episodeId: 'e1', completedAt: new Date('2026-11-25T00:00:00Z') }],
    },
    $queryRawUnsafe: async (sql: string, _job: string, arg: any) => {
      if (sql.startsWith('SELECT')) return arg.filter((k: string) => s.claims.has(k)).map((dedupe_key: string) => ({ dedupe_key }));
      if (s.claims.has(arg)) return [];
      s.claims.add(arg);
      return [{}];
    },
    conversation: {
      findFirst: async ({ where }: any) =>
        s.convos.find((c) => c.memberId === where.memberId && c.subject === where.subject) ?? null,
      create: async ({ data }: any) => {
        const convo = { id: `c${s.convos.length}`, ...data };
        s.convos.push(convo);
        return convo;
      },
      update: async ({ where }: any) => s.convos.find((c) => c.id === where.id),
    },
    directMessage: {
      create: async ({ data }: any) => {
        if (data.memberId === s.failFor) throw new Error('boom');
        const msg = { id: `m${s.messages.length}`, ...data };
        s.messages.push(msg);
        return msg;
      },
    },
    $transaction: async (fn: any) => {
      const before = new Set(s.claims);
      try {
        return await fn(db);
      } catch (err) {
        s.claims = before;
        throw err;
      }
    },
  };
  const fastify: any = { prisma: db, io: null, log: { error: () => {} } };
  const send = (memberIds: string[]) => sendBatchCourseReports(fastify, { batchId: 'x', memberIds, adminId: 'adm', now });
  return { s, db, send, fastify };
}

beforeEach(() => { notified.length = 0; });

describe('Monday course report', () => {
  const monday = new Date('2026-11-30T03:30:00Z'); // 9:00 AM IST
  const never = async () => false;

  function mondayMake(updatedBy: string | null = 'adm') {
    const m = make();
    const members: Record<string, any[]> = {
      b55: [{ id: 'a', firstName: 'Asha', lastName: 'K', createdAt: joined }],
      b56: [{ id: 'b', firstName: 'Bala', lastName: null, createdAt: joined }],
      b54: [{ id: 'old', firstName: 'Old', lastName: null, createdAt: joined }],
    };
    m.db.member.findMany = async ({ where }: any) => members[where.batchId] ?? [];
    m.db.batch = {
      findMany: async () => [
        { id: 'b54', name: 'TBT Batch 54' }, { id: 'b55', name: 'TBT Batch - 55' }, { id: 'b56', name: 'TBT Batch - 56' },
      ],
    };
    const raw = m.db.$queryRawUnsafe;
    m.db.$queryRawUnsafe = async (sql: string, ...v: any[]) =>
      sql.includes('scheduled_job_settings') ? [{ updated_by: updatedBy }] : raw(sql, ...v);
    return m;
  }

  it('covers batch 55 and above', () => {
    expect(['TBT Batch - 55', 'TBT Batch - 56', 'Batch 100', 'TBT Batch 54', 'Batch - 53', 'Alumni 2026'].map(getsMondayReport))
      .toEqual([true, true, true, false, false, false]);
    expect(batchNumber('TBT Batch - 56 (2026)')).toBe(56);
  });

  it('sends the week that has just ended, once, from the admin who switched it on', async () => {
    const { s, fastify, send } = mondayMake();
    const preview = await previewMondayCourseReports(fastify, monday);
    expect(preview.count).toBe(2);
    expect(preview.notes[0]).toBe('TBT Batch - 55: 1 to send, 0 already sent, 0 skipped.');
    expect(s.messages).toEqual([]);
    expect(await runMondayCourseReports(fastify, 'k', monday, never)).toEqual({ sent: 2, skipped: 0, failed: 0 });
    expect(s.messages.map((m) => [m.memberId, m.senderId])).toEqual([['a', 'adm'], ['b', 'adm']]);
    expect(s.messages[0].body).toContain('(23 Nov to 29 Nov)');
    expect(await runMondayCourseReports(fastify, 'k', monday, never)).toEqual({ sent: 0, skipped: 2, failed: 0 });
    // Sending by hand later that week does not repeat it.
    expect((await send(['a', 'b'])).sent).toBe(0);
    expect(s.messages).toHaveLength(2);
  });

  it('stops when switched off', async () => {
    const { s, fastify } = mondayMake();
    expect(await runMondayCourseReports(fastify, 'k', monday, async () => true)).toMatchObject({ sent: 0, stoppedEarly: true });
    expect(s.messages).toEqual([]);
  });

  it('sends nothing without an admin to send from', async () => {
    const { s, fastify } = mondayMake(null);
    await expect(runMondayCourseReports(fastify, 'k', monday, never)).rejects.toThrow('No admin');
    expect(s.messages).toEqual([]);
  });
});

describe('batch course reports', () => {
  it('previews without writing', async () => {
    const { s, db } = make();
    const { rows } = await previewBatchCourseReports(db, 'x', now);
    expect(rows.map((r) => [r.name, r.status])).toEqual([['Asha K', 'due'], ['Bala', 'due'], ['Chitra', 'skipped']]);
    expect(rows[0].message).toContain('• BMC');
    expect(rows[1].message).toContain('No lessons completed last week.');
    expect(s.claims.size + s.messages.length).toBe(0);
  });

  it('gives a member who has not started a course their own text', async () => {
    const { s, db, send } = make();
    db.courseEnrollment.findMany = async () => [];
    db.courseEpisodeProgress.findMany = async () => [];
    db.member.findMany = async () => [
      { id: 'd', firstName: 'Devi', lastName: null, createdAt: joined },
      { id: 'e', firstName: 'Ela', lastName: null, createdAt: new Date('2026-11-30T06:00:00Z') },
    ];
    const { rows } = await previewBatchCourseReports(db, 'x', now);
    expect(rows.map((r) => [r.name, r.status, r.reason])).toEqual([
      ['Devi', 'due', 'Not started'], ['Ela', 'skipped', 'Joined after that week'],
    ]);
    expect(rows[0].message).toContain('You have not started a course yet.');
    expect(await send(['d', 'e'])).toEqual({ sent: 1, skipped: 1, failed: [] });
    expect((await send(['d'])).sent).toBe(0);
    expect(s.messages.map((m) => m.memberId)).toEqual(['d']);
  });

  it('leaves out courses that do not belong to that week', async () => {
    const { db } = make();
    db.courseEnrollment.findMany = async () => [
      { memberId: 'a', enrolledAt: joined, completedAt: new Date('2026-11-20T00:00:00Z'), course },
      { memberId: 'b', enrolledAt: joined, completedAt: null, course: { ...course, isActive: false } },
      { memberId: 'c', enrolledAt: joined, completedAt: new Date('2026-11-25T00:00:00Z'), course },
    ];
    const { rows } = await previewBatchCourseReports(db, 'x', now);
    expect(rows.map((r) => r.status)).toEqual(['skipped', 'skipped', 'due']);
  });

  it('sends one private message each, once', async () => {
    const { s, send } = make();
    expect(await send(['a', 'b', 'c'])).toEqual({ sent: 2, skipped: 1, failed: [] });
    expect(s.messages.map((m) => [m.memberId, m.senderId, m.senderType])).toEqual([['a', 'adm', 'admin'], ['b', 'adm', 'admin']]);
    expect(s.messages[0].conversationId).not.toBe(s.messages[1].conversationId);
    expect(notified).toEqual(['a', 'b']);
    expect(await send(['a', 'b'])).toEqual({ sent: 0, skipped: 2, failed: [] });
    expect(s.messages).toHaveLength(2);
  });

  it('sends only to chosen members of the batch', async () => {
    const { s, send } = make();
    expect(await send(['b', 'stranger'])).toEqual({ sent: 1, skipped: 1, failed: [] });
    expect(s.messages.map((m) => m.memberId)).toEqual(['b']);
  });

  it('leaves a failed member due and carries on', async () => {
    const { s, send } = make();
    s.failFor = 'a';
    expect(await send(['a', 'b'])).toEqual({ sent: 1, skipped: 0, failed: ['Asha K'] });
    s.failFor = '';
    expect((await send(['a', 'b'])).sent).toBe(1);
  });

  it('reuses the report conversation', async () => {
    const { s, send } = make();
    s.convos.push({ id: 'old', memberId: 'a', subject: 'Weekly Course Report' });
    await send(['a']);
    expect(s.messages[0].conversationId).toBe('old');
  });
});
