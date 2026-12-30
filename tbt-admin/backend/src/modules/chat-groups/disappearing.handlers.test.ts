import { beforeEach, describe, expect, it, vi } from 'vitest';

// PATCH /api/chat-groups/:id/disappearing — the member app's route. Messages past the limit
// are deleted for the whole group, so only the group's own admins may set it.
vi.mock('../../config/env.js', () => ({ env: {} }));

const { memberSetDisappearingHandler } = await import('./controller.js');

const GROUP = '60000000-0000-4000-8000-000000000001';
const ME = '60000000-0000-4000-8000-0000000000c1';
let role: string | null;
let writes: unknown[][];
let emitted: unknown[][];

async function patch(body: unknown) {
  const res: { status: number; body?: any } = { status: 200 };
  const reply: any = { status(c: number) { res.status = c; return reply; }, code(c: number) { res.status = c; return reply; }, send(b: any) { res.body = b; return reply; } };
  const server = {
    prisma: {
      $queryRawUnsafe: vi.fn(async (_sql: string, group: string, member: string) =>
        role && group === GROUP && member === ME ? [{ role }] : []),
      $executeRawUnsafe: vi.fn(async (...a: unknown[]) => { writes.push(a.slice(1)); return 1; }),
    },
    io: { to: (room: string) => ({ emit: (...a: unknown[]) => emitted.push([room, ...a]) }) },
  };
  await memberSetDisappearingHandler({ params: { id: GROUP }, body, memberId: ME, server } as any, reply);
  return res;
}

beforeEach(() => { role = 'admin'; writes = []; emitted = []; });

describe('memberSetDisappearingHandler', () => {
  it('a group admin sets the limit and the group is told', async () => {
    const r = await patch({ durationSeconds: 86400 });
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ disappearingDurationSeconds: 86400 });
    expect(writes).toEqual([[GROUP, 86400]]);
    expect(emitted).toEqual([[`group:${GROUP}`, 'group:updated', { groupId: GROUP, disappearingDurationSeconds: 86400 }]]);
  });

  it('a group admin turns it off', async () => {
    expect((await patch({ durationSeconds: null })).status).toBe(200);
    expect(writes).toEqual([[GROUP, null]]);
  });

  it.each([['member'], [null]])('refuses role %s and changes nothing', async (r) => {
    role = r;
    expect((await patch({ durationSeconds: 300 })).status).toBe(403);
    expect(writes).toEqual([]);
  });

  it.each([[{}], [undefined], [{ durationSeconds: 1 }], [{ durationSeconds: 0 }], [{ durationSeconds: '300' }], [{ durationSeconds: 99.5 }], [{ durationSeconds: 1e12 }]])(
    'refuses %j', async (body) => {
      expect((await patch(body)).status).toBe(400);
      expect(writes).toEqual([]);
    });
});
