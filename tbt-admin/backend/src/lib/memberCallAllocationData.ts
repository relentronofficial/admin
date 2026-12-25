// DB reads for a member's support-call numbers. The rules are in
// memberCallAllocation.ts; every quota read goes through
// loadEffectiveEntitlementRows so admin, member and booking views agree.
import type { PlanEntitlementRow } from './supportQuota.js';
import {
  countsFromColumns,
  effectiveEntitlement,
  readStoredCounts,
  isPlanDuration,
  type CallCounts,
  type PlanDuration,
} from './memberCallAllocation.js';

type Db = { $queryRawUnsafe: <T = any>(query: string, ...values: any[]) => Promise<T> };

export const PLAN_ENTITLEMENT_SQL = `SELECT tech_support_days, ad_support_days, group_call_count, call_credit_count, one_to_one_enabled,
        COALESCE(sales_call_count, 0) AS sales_call_count, COALESCE(content_call_count, 0) AS content_call_count
 FROM plan_entitlements WHERE plan = $1`;

export const PLAN_DURATION_COUNT_COLUMNS =
  'sales_call_count, tech_support_days, content_call_count, ad_support_days, call_credit_count, group_call_count';

export const MEMBER_ALLOCATION_SQL =
  'SELECT plan_duration_days, support_call_overrides FROM members WHERE id = $1::uuid';

export interface MemberAllocationLayers {
  plan: string;
  durationDays: PlanDuration | null;
  base: PlanEntitlementRow | null;
  duration: CallCounts | null;
  overrides: CallCounts;
  effective: PlanEntitlementRow;
}

export async function loadMemberAllocationLayers(db: Db, memberId: string, plan: string): Promise<MemberAllocationLayers> {
  const [baseRows, memberRows] = await Promise.all([
    db.$queryRawUnsafe<any[]>(PLAN_ENTITLEMENT_SQL, plan),
    db.$queryRawUnsafe<any[]>(MEMBER_ALLOCATION_SQL, memberId),
  ]);
  const rawDays = memberRows[0]?.plan_duration_days;
  const durationDays = isPlanDuration(rawDays == null ? null : Number(rawDays)) ? (Number(rawDays) as PlanDuration) : null;
  const durationRows = durationDays
    ? await db.$queryRawUnsafe<any[]>(
        `SELECT ${PLAN_DURATION_COUNT_COLUMNS} FROM plan_duration_entitlements WHERE plan = $1 AND duration_days = $2`,
        plan, durationDays,
      )
    : [];
  const base = (baseRows[0] as PlanEntitlementRow | undefined) ?? null;
  const duration = durationRows[0] ? countsFromColumns(durationRows[0]) : null;
  const overrides = readStoredCounts(memberRows[0]?.support_call_overrides);
  return { plan, durationDays, base, duration, overrides, effective: effectiveEntitlement(base, duration, overrides) };
}

/** Drop-in for the old `SELECT ... FROM plan_entitlements WHERE plan = $1` rows. */
export async function loadEffectiveEntitlementRows(db: Db, memberId: string, plan: string): Promise<PlanEntitlementRow[]> {
  return [(await loadMemberAllocationLayers(db, memberId, plan)).effective];
}
