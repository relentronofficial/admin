import { describe, it, expect } from 'vitest';
import {
  canEditMemberCallAllocation,
  effectiveCounts,
  effectiveEntitlement,
  emptyCounts,
  isPlanDuration,
  parseCallCounts,
  readStoredCounts,
  storedCounts,
  countsFromColumns,
} from './memberCallAllocation.js';
import { loadEffectiveEntitlementRows } from './memberCallAllocationData.js';
import { computeSupportQuota } from './supportQuota.js';

const starter = {
  tech_support_days: 2, ad_support_days: 2, group_call_count: 4, call_credit_count: 0,
  one_to_one_enabled: false, sales_call_count: 3, content_call_count: 3,
};

describe('isPlanDuration', () => {
  it('accepts 30, 60, 90 and 365 days only', () => {
    for (const d of [30, 60, 90, 365]) expect(isPlanDuration(d)).toBe(true);
    for (const d of [0, 45, 180, '30', null]) expect(isPlanDuration(d)).toBe(false);
  });
});

describe('parseCallCounts', () => {
  it('keeps whole numbers and treats blanks as not set', () => {
    const r = parseCallCounts({ one_to_one: 2, sales_support: '', tech_support: null, group_call: '5' });
    expect(r.ok && r.counts).toEqual({ ...emptyCounts(), one_to_one: 2, group_call: 5 });
  });
  it('refuses unknown call types, negatives, fractions and huge numbers', () => {
    expect(parseCallCounts({ lifeline: 1 }).ok).toBe(false);
    expect(parseCallCounts({ one_to_one: -1 }).ok).toBe(false);
    expect(parseCallCounts({ one_to_one: 1.5 }).ok).toBe(false);
    expect(parseCallCounts({ one_to_one: 1000 }).ok).toBe(false);
    expect(parseCallCounts([1]).ok).toBe(false);
  });
  it('treats a missing body as nothing set', () => {
    const r = parseCallCounts(undefined);
    expect(r.ok && r.counts).toEqual(emptyCounts());
  });
});

describe('stored member overrides', () => {
  it('stores only the types that are set, and null when none are', () => {
    expect(storedCounts({ ...emptyCounts(), one_to_one: 0 })).toEqual({ one_to_one: 0 });
    expect(storedCounts(emptyCounts())).toBeNull();
  });
  it('reads JSON objects and strings, ignoring bad values', () => {
    expect(readStoredCounts({ one_to_one: 3, sales_support: -2, x: 1 })).toEqual({ ...emptyCounts(), one_to_one: 3 });
    expect(readStoredCounts('{"group_call":1}')).toEqual({ ...emptyCounts(), group_call: 1 });
    expect(readStoredCounts('not json')).toEqual(emptyCounts());
    expect(readStoredCounts(null)).toEqual(emptyCounts());
  });
});

describe('effectiveEntitlement', () => {
  it('uses the plan numbers when nothing else is set', () => {
    expect(effectiveCounts(effectiveEntitlement(starter, null, null))).toEqual({
      sales_support: 3, tech_support: 2, content_support: 3, ad_support: 2, one_to_one: 0, group_call: 4,
    });
  });
  it('lets the plan + duration numbers replace the plan, cell by cell', () => {
    const duration = { ...emptyCounts(), sales_support: 9, one_to_one: 1 };
    const e = effectiveCounts(effectiveEntitlement(starter, duration, null));
    expect(e.sales_support).toBe(9);
    expect(e.one_to_one).toBe(1);
    expect(e.tech_support).toBe(2);
  });
  it("lets the member's own numbers replace both, including 0", () => {
    const duration = { ...emptyCounts(), sales_support: 9 };
    const overrides = { ...emptyCounts(), sales_support: 0, one_to_one: 2 };
    const e = effectiveEntitlement(starter, duration, overrides);
    expect(effectiveCounts(e).sales_support).toBe(0);
    expect(effectiveCounts(e).one_to_one).toBe(2);
    expect(e.one_to_one_enabled).toBe(true);
  });
  it('gives zero for a missing plan row', () => {
    expect(Object.values(effectiveCounts(effectiveEntitlement(null, null, null)))).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it('makes Business Coach Calls bookable for a starter member given calls', () => {
    const quota = computeSupportQuota('starter', [effectiveEntitlement(starter, null, { ...emptyCounts(), one_to_one: 2 })], [], []);
    expect(quota.callCredits.allocated).toBe(2);
    expect(quota.oneToOne).toBe(true);
  });
});

describe('canEditMemberCallAllocation', () => {
  const coach = { id: 'c1', role: 'account_manager' };
  it('lets Admin and Super Admin edit any member', () => {
    expect(canEditMemberCallAllocation({ id: 'a', role: 'admin' }, null)).toBe(true);
    expect(canEditMemberCallAllocation({ id: 'a', role: 'super_admin' }, 'other')).toBe(true);
  });
  it('lets a Business Coach edit only their own members', () => {
    expect(canEditMemberCallAllocation(coach, 'c1')).toBe(true);
    expect(canEditMemberCallAllocation(coach, 'c2')).toBe(false);
    expect(canEditMemberCallAllocation(coach, null)).toBe(false);
  });
  it('makes it read-only for every other role', () => {
    for (const role of ['mentor', 'moderator', 'support', 'content_manager']) {
      expect(canEditMemberCallAllocation({ id: 'c1', role }, 'c1')).toBe(false);
    }
    expect(canEditMemberCallAllocation({ id: 'c1', role: 'mentor', isAccountManager: true }, 'c1')).toBe(false);
    expect(canEditMemberCallAllocation(null, 'c1')).toBe(false);
  });
});

describe('loadEffectiveEntitlementRows', () => {
  function fakeDb(member: { plan_duration_days: number | null; support_call_overrides: unknown } | null, durationRow?: Record<string, unknown>) {
    const queries: string[] = [];
    return {
      queries,
      async $queryRawUnsafe(q: string, ...a: any[]): Promise<any> {
        queries.push(q);
        if (q.includes('FROM plan_entitlements WHERE plan = $1')) return a[0] === 'starter' ? [starter] : [];
        if (q.includes('FROM members WHERE id = $1::uuid')) return member ? [member] : [];
        if (q.includes('FROM plan_duration_entitlements')) return durationRow && a[1] === 90 ? [durationRow] : [];
        throw new Error(`unexpected query: ${q}`);
      },
    };
  }

  it('returns the plan row when the member has no duration or numbers', async () => {
    const db = fakeDb({ plan_duration_days: null, support_call_overrides: null });
    const [row] = await loadEffectiveEntitlementRows(db, 'm1', 'starter');
    expect(effectiveCounts(row).sales_support).toBe(3);
    expect(db.queries.some((q) => q.includes('plan_duration_entitlements'))).toBe(false);
  });

  it('applies the duration row and member numbers', async () => {
    const db = fakeDb(
      { plan_duration_days: 90, support_call_overrides: { group_call: 1 } },
      { sales_call_count: 8, tech_support_days: null, content_call_count: null, ad_support_days: null, call_credit_count: 1, group_call_count: 12 },
    );
    const [row] = await loadEffectiveEntitlementRows(db, 'm1', 'starter');
    expect(effectiveCounts(row)).toEqual({
      sales_support: 8, tech_support: 2, content_support: 3, ad_support: 2, one_to_one: 1, group_call: 1,
    });
  });

  it('ignores a stored duration that is not one of the choices', async () => {
    const db = fakeDb({ plan_duration_days: 45, support_call_overrides: null });
    const [row] = await loadEffectiveEntitlementRows(db, 'm1', 'starter');
    expect(effectiveCounts(row).sales_support).toBe(3);
  });

  it('reads plan-duration cells by column', () => {
    expect(countsFromColumns({ call_credit_count: 4, sales_call_count: null })).toEqual({ ...emptyCounts(), one_to_one: 4 });
  });
});
