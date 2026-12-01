import { beforeEach, describe, expect, it, vi } from 'vitest';

const notified: string[] = [];
vi.mock('./notifications.js', () => ({
  notifyMembers: async (_: unknown, input: { memberIds: string[] }) => { notified.push(...input.memberIds); },
}));
const { previewBatchCourseReports, sendBatchCourseReports } = await import('./batchCourseReports.js');

const now = new Date('2026-12-01T06:00:00Z');
const course = { title: 'Ecom', courseEpisodes: [{ id: 'e1', title: 'BMC' }, { id: 'e2', title: 'Ads' }] };

function make() {
  const s = { claims: new Set<string>(), convos: [] as any[], messages: [] as any[], failFor: '' };
  const db: any = {
    member: {
      findMany: async () => [
        { id: 'a', firstName: 'Asha', lastName: 'K' },
        { id: 'b', firstName: 'Bala', lastName: null },
        { id: 'c', firstName: 'Chitra', lastName: null },
      ],
    },
    courseEnrollment: { findMany: async () => [{ memberId: 'a', course }, { memberId: 'b', course }] },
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
  return { s, db, send };
}

beforeEach(() => { notified.length = 0; });

describe('batch course reports', () => {
  it('previews without writing', async () => {
    const { s, db } = make();
    const { rows } = await previewBatchCourseReports(db, 'x', now);
    expect(rows.map((r) => [r.name, r.status])).toEqual([['Asha K', 'due'], ['Bala', 'due'], ['Chitra', 'skipped']]);
    expect(rows[0].message).toContain('• BMC');
    expect(rows[1].message).toContain('No lessons completed last week.');
    expect(s.claims.size + s.messages.length).toBe(0);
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
