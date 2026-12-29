import { describe, expect, it, vi } from 'vitest';
vi.mock('../../config/env.js', () => ({ env: {} }));
const { archiveTasksHandler, listTasksHandler, restoreTasksHandler } = await import('./controller.js');

const id = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;

function setup(body: unknown, query: unknown = {}) {
  const updates: Array<{ sql: string; ids: string[] }> = [];
  const wheres: any[] = [];
  const prisma: any = {
    $queryRawUnsafe: async (sql: string, ids: string[]) => {
      if (sql.startsWith('UPDATE tasks')) { updates.push({ sql, ids }); return ids.slice(0, 1).map((x) => ({ id: x })); }
      if (sql.includes('deleted_at IS NOT NULL')) return [{ id: id(9) }];
      if (sql.includes('submission_count')) return [{ id: id(1), submission_count: 3 }];
      return [];
    },
    task: { findMany: async ({ where }: any) => { wheres.push(where); return [{ id: id(1), title: 'A' }]; }, count: async () => 1 },
  };
  const sent: { status: number; body?: any } = { status: 200 };
  const reply: any = { status(s: number) { sent.status = s; return reply; }, send(b: any) { sent.body = b; return reply; } };
  const req: any = { body, query, user: 'user_1', log: { info() {} }, server: { prisma, io: null } };
  return { req, reply, sent, updates, wheres };
}

describe('archiving tasks', () => {
  it('archives each task once and reports what was skipped', async () => {
    const t = setup({ ids: [id(1), id(1), id(2)] });
    await archiveTasksHandler(t.req, t.reply);
    expect(t.updates[0].ids).toEqual([id(1), id(2)]);
    expect(t.sent.body.data).toEqual({ changed: 1, skipped: 1 });
  });

  it.each([[{ ids: [] }], [{ ids: ['x'] }], [{}], [null]])('refuses a bad request: %j', async (body) => {
    const t = setup(body);
    await archiveTasksHandler(t.req, t.reply);
    await restoreTasksHandler(t.req, t.reply);
    expect(t.sent.status).toBe(400);
    expect(t.updates).toEqual([]);
  });

  it('leaves archived tasks out of the list unless they are asked for', async () => {
    const normal = setup(null);
    await listTasksHandler(normal.req, normal.reply);
    expect(normal.wheres[0].id).toEqual({ notIn: [id(9)] });
    expect(normal.sent.body.data[0].submissionCount).toBe(3);
    const archived = setup(null, { archived: 'true' });
    await listTasksHandler(archived.req, archived.reply);
    expect(archived.wheres[0].id).toEqual({ in: [id(9)] });
  });
});
