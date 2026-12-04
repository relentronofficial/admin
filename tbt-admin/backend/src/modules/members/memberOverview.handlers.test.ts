import { describe, expect, it, vi } from 'vitest';

// Member 360 (MEMBER_CALL_PROFILE_SPECKIT.md): who may open a member's overview,
// and that one failing section does not take the whole panel down.

vi.mock('../../config/env.js', () => ({ env: { PROGRAM_TIMEZONE: 'Asia/Kolkata', OPENROUTER_API_KEY: '' } }));
const acting = vi.hoisted(() => ({ value: null as null | { id: string; fullName: string; role: string } }));
vi.mock('../../lib/adminRole.js', () => ({ getActingAdmin: async () => acting.value }));
vi.mock('../../lib/tbtStats.js', () => ({ computeMemberStats: async () => ({ totalPoints: 10, currentStreak: 2 }) }));
vi.mock('../../lib/memberActivity.js', () => ({ getActivityToday: async () => '2026-12-05', getMemberDailyRows: async () => [] }));

const ov = await import('./overview.controller.js');

const MEMBER = '50000000-0000-4000-8000-0000000000a1';
const AM = '60000000-0000-4000-8000-0000000000b1';

function fakeDb(opts: { accountManagerId?: string | null; booked?: boolean; sectionsFail?: boolean; exists?: boolean } = {}) {
  const logged: string[] = [];
  return {
    logged,
    $executeRawUnsafe: vi.fn(async (q: string) => { if (q.includes('member_profile_views')) logged.push(q); return 1; }),
    $queryRawUnsafe: vi.fn(async (q: string) => {
      if (q.includes('SELECT id, account_manager_id FROM members')) return opts.exists === false ? [] : [{ id: MEMBER, account_manager_id: opts.accountManagerId ?? null }];
      if (q.includes('AS booked')) return [{ booked: !!opts.booked, meeting: false }];
      if (q.includes('FROM members m\n         LEFT JOIN batches')) {
        return [{ id: MEMBER, firstName: 'Priya', lastName: 'S', email: 'priya@example.com', phone: '+919876543210', alternatePhone: null, batchId: null, lastActiveAt: new Date(), joinedAt: new Date() }];
      }
      if (opts.sectionsFail) throw new Error('db down');
      return [];
    }),
  };
}

async function call(db: any, role: string, query: Record<string, string> = {}) {
  acting.value = { id: AM, fullName: 'Asha', role };
  const sent: { status: number; body?: any } = { status: 200 };
  const reply: any = { code(c: number) { sent.status = c; return reply; }, status(c: number) { sent.status = c; return reply; }, send(b: any) { sent.body = b; return reply; } };
  const req: any = { params: { id: MEMBER }, query, server: { prisma: db, redis: null }, log: { warn() {}, error() {} } };
  await ov.getMemberOverviewHandler(req, reply);
  return sent;
}

describe('GET /api/members/:id/overview', () => {
  it('an admin sees any member, with full contact details, and the view is logged', async () => {
    const db = fakeDb();
    const r = await call(db, 'admin', { fresh: '1' });
    expect(r.status).toBe(200);
    expect(r.body.data.header).toMatchObject({ firstName: 'Priya', phone: '+919876543210', masked: false });
    expect(db.logged).toHaveLength(1);
  });

  it('an Account Manager is refused a member who is not theirs', async () => {
    const r = await call(fakeDb({ accountManagerId: null }), 'account_manager');
    expect(r.status).toBe(403);
  });

  it('an Account Manager sees their own member, contact details masked', async () => {
    const r = await call(fakeDb({ accountManagerId: AM }), 'account_manager', { fresh: '1' });
    expect(r.status).toBe(200);
    expect(r.body.data.header).toMatchObject({ phone: '+91••••210', email: 'p•••@example.com', masked: true });
  });

  it('a host sees a member booked on their call', async () => {
    expect((await call(fakeDb({ booked: true }), 'mentor', { fresh: '1' })).status).toBe(200);
  });

  it('a failing section shows as unavailable; the rest still loads', async () => {
    const r = await call(fakeDb({ sectionsFail: true }), 'admin', { fresh: '1' });
    expect(r.status).toBe(200);
    expect(r.body.data.tasks).toEqual({ error: 'unavailable' });
    expect(r.body.data.header.firstName).toBe('Priya');
    expect(r.body.data.health.level).toBeDefined();
  });

  it('404 for an unknown member, 400 for a bad id', async () => {
    expect((await call(fakeDb({ exists: false }), 'admin')).status).toBe(404);
    acting.value = { id: AM, fullName: 'Asha', role: 'admin' };
    const sent: any = {};
    const reply: any = { code(c: number) { sent.status = c; return reply; }, send() { return reply; } };
    await ov.getMemberOverviewHandler({ params: { id: 'nope' }, query: {}, server: { prisma: fakeDb(), redis: null }, log: {} } as any, reply);
    expect(sent.status).toBe(400);
  });
});

describe('briefFacts', () => {
  it('never includes contact details', () => {
    const text = ov.briefFacts({ header: { firstName: 'Priya', email: 'priya@example.com', phone: '+919876543210' }, health: { level: 'on_track', score: 90, reasons: [] } });
    expect(text).toContain('Priya');
    expect(text).not.toContain('example.com');
    expect(text).not.toContain('9876543210');
  });
});
