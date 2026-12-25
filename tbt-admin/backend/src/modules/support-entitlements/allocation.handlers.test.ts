// Handler tests for plan durations + per-member support-call numbers, with an
// in-memory fake of the few tables they touch (no DB).
import { describe, it, expect, beforeEach } from 'vitest';
import {
  getMemberAllocationHandler,
  updateMemberAllocationHandler,
  updatePlanDurationHandler,
  listPlanDurationsHandler,
} from './allocation.controller.js';

const MEMBER = '11111111-1111-4111-8111-111111111111';
const OTHER_MEMBER = '22222222-2222-4222-8222-222222222222';

const admins: Record<string, { id: string; fullName: string; role: string; isAccountManager: boolean }> = {
  clerk_super: { id: 'a-super', fullName: 'Super', role: 'super_admin', isAccountManager: false },
  clerk_admin: { id: 'a-admin', fullName: 'Admin', role: 'admin', isAccountManager: false },
  clerk_coach: { id: 'a-coach', fullName: 'Coach', role: 'account_manager', isAccountManager: false },
  clerk_mentor: { id: 'a-mentor', fullName: 'Mentor', role: 'mentor', isAccountManager: false },
};

let members: Record<string, { id: string; membershipPlan: string; accountManagerId: string | null; plan_duration_days: number | null; support_call_overrides: unknown }>;
let durationRows: Record<string, Record<string, unknown>>;

const planRow = {
  tech_support_days: 2, ad_support_days: 2, group_call_count: 4, call_credit_count: 0,
  one_to_one_enabled: false, sales_call_count: 3, content_call_count: 3,
};

beforeEach(() => {
  members = {
    [MEMBER]: { id: MEMBER, membershipPlan: 'starter', accountManagerId: 'a-coach', plan_duration_days: null, support_call_overrides: null },
    [OTHER_MEMBER]: { id: OTHER_MEMBER, membershipPlan: 'starter', accountManagerId: 'someone-else', plan_duration_days: null, support_call_overrides: null },
  };
  durationRows = {};
});

const COLS = ['sales_call_count', 'tech_support_days', 'content_call_count', 'ad_support_days', 'call_credit_count', 'group_call_count'];

const prisma = {
  admin: { findUnique: async ({ where }: any) => admins[where.clerkId] ?? null },
  member: {
    findUnique: async ({ where }: any) => {
      const m = members[where.id];
      return m ? { id: m.id, membershipPlan: m.membershipPlan, accountManagerId: m.accountManagerId } : null;
    },
  },
  async $queryRawUnsafe(text: string, ...a: any[]): Promise<any> {
    const q = text.replace(/\s+/g, ' ').trim();
    if (q.startsWith('SELECT 1 FROM plan_entitlements WHERE plan = $1')) return a[0] === 'starter' ? [{}] : [];
    if (q.includes('FROM plan_entitlements WHERE plan = $1')) return a[0] === 'starter' ? [planRow] : [];
    if (q.includes('FROM members WHERE id = $1::uuid')) {
      const m = members[a[0]];
      return m ? [{ plan_duration_days: m.plan_duration_days, support_call_overrides: m.support_call_overrides }] : [];
    }
    if (q.includes('FROM plan_duration_entitlements WHERE plan = $1 AND duration_days = $2')) {
      const r = durationRows[`${a[0]}:${a[1]}`];
      return r ? [r] : [];
    }
    if (q.includes('FROM plan_duration_entitlements')) {
      return Object.entries(durationRows).map(([k, r]) => ({ plan: k.split(':')[0], duration_days: Number(k.split(':')[1]), ...r }));
    }
    throw new Error(`unexpected query: ${q}`);
  },
  async $executeRawUnsafe(text: string, ...a: any[]): Promise<number> {
    const q = text.replace(/\s+/g, ' ').trim();
    if (q.startsWith('UPDATE members SET plan_duration_days')) {
      const m = members[a[2]];
      m.plan_duration_days = a[0];
      m.support_call_overrides = a[1] === null ? null : JSON.parse(a[1]);
      return 1;
    }
    if (q.startsWith('INSERT INTO plan_duration_entitlements')) {
      const [plan, days, ...rest] = a;
      durationRows[`${plan}:${days}`] = Object.fromEntries(COLS.map((c, i) => [c, rest[i]]));
      return 1;
    }
    throw new Error(`unexpected statement: ${q}`);
  },
};

function req(clerkId: string, params: Record<string, string>, body?: unknown): any {
  return { user: clerkId, params, body, server: { prisma, log: { info() {}, error() {} } } };
}

function reply() {
  const r: any = { statusCode: 200, payload: undefined };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.send = (p: unknown) => { r.payload = p; return r; };
  return r;
}

describe('GET member allocation', () => {
  it('shows the plan numbers and who may edit', async () => {
    const r = reply();
    await getMemberAllocationHandler(req('clerk_coach', { memberId: MEMBER }), r);
    expect(r.payload.data.effective.one_to_one).toBe(0);
    expect(r.payload.data.canEdit).toBe(true);

    const r2 = reply();
    await getMemberAllocationHandler(req('clerk_mentor', { memberId: MEMBER }), r2);
    expect(r2.payload.data.canEdit).toBe(false);
  });

  it('404s an unknown or malformed member id', async () => {
    const r = reply();
    await getMemberAllocationHandler(req('clerk_admin', { memberId: 'nope' }), r);
    expect(r.statusCode).toBe(404);
  });
});

describe('PUT member allocation', () => {
  it("lets the member's Business Coach give Business Coach Calls and set a duration", async () => {
    const r = reply();
    await updateMemberAllocationHandler(req('clerk_coach', { memberId: MEMBER }, { durationDays: 90, overrides: { one_to_one: 2 } }), r);
    expect(r.statusCode).toBe(200);
    expect(members[MEMBER].plan_duration_days).toBe(90);
    expect(r.payload.data.effective.one_to_one).toBe(2);
    expect(r.payload.data.durationDays).toBe(90);
  });

  it("refuses a Business Coach for someone else's member, and other roles", async () => {
    const r = reply();
    await updateMemberAllocationHandler(req('clerk_coach', { memberId: OTHER_MEMBER }, { overrides: { one_to_one: 2 } }), r);
    expect(r.statusCode).toBe(403);
    const r2 = reply();
    await updateMemberAllocationHandler(req('clerk_mentor', { memberId: MEMBER }, { overrides: { one_to_one: 2 } }), r2);
    expect(r2.statusCode).toBe(403);
    expect(members[MEMBER].support_call_overrides).toBeNull();
  });

  it('lets an Admin edit any member and clear the numbers', async () => {
    members[OTHER_MEMBER].support_call_overrides = { one_to_one: 5 };
    const r = reply();
    await updateMemberAllocationHandler(req('clerk_admin', { memberId: OTHER_MEMBER }, { durationDays: null, overrides: {} }), r);
    expect(r.statusCode).toBe(200);
    expect(members[OTHER_MEMBER].support_call_overrides).toBeNull();
  });

  it('refuses a bad duration or bad numbers', async () => {
    const r = reply();
    await updateMemberAllocationHandler(req('clerk_super', { memberId: MEMBER }, { durationDays: 45 }), r);
    expect(r.statusCode).toBe(400);
    const r2 = reply();
    await updateMemberAllocationHandler(req('clerk_super', { memberId: MEMBER }, { overrides: { one_to_one: -1 } }), r2);
    expect(r2.statusCode).toBe(400);
  });
});

describe('plan × duration grid', () => {
  it('saves a cell and the member on that duration gets it', async () => {
    const r = reply();
    await updatePlanDurationHandler(req('clerk_coach', { plan: 'starter', days: '90' }, { counts: { one_to_one: 1, sales_support: 6 } }), r);
    expect(r.statusCode).toBe(200);

    members[MEMBER].plan_duration_days = 90;
    const r2 = reply();
    await getMemberAllocationHandler(req('clerk_admin', { memberId: MEMBER }), r2);
    expect(r2.payload.data.effective).toMatchObject({ one_to_one: 1, sales_support: 6, tech_support: 2 });

    const r3 = reply();
    await listPlanDurationsHandler(req('clerk_mentor', {}), r3);
    expect(r3.payload.data.rows[0]).toMatchObject({ plan: 'starter', durationDays: 90 });
  });

  it('refuses an unknown plan or duration', async () => {
    const r = reply();
    await updatePlanDurationHandler(req('clerk_admin', { plan: 'gold', days: '90' }, { counts: {} }), r);
    expect(r.statusCode).toBe(404);
    const r2 = reply();
    await updatePlanDurationHandler(req('clerk_admin', { plan: 'starter', days: '120' }, { counts: {} }), r2);
    expect(r2.statusCode).toBe(400);
  });
});
