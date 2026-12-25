// How many support calls a member gets, per call type. Pure (no Prisma), unit
// tested in memberCallAllocation.test.ts.
//
// Three layers, each one replacing the one before it for a call type:
//   1. the plan's numbers            (plan_entitlements)
//   2. the plan + duration numbers   (plan_duration_entitlements, when the
//      member has a plan duration and that cell has a number)
//   3. the member's own numbers      (members.support_call_overrides), set in
//      the member edit view by an Admin, Super Admin or their Business Coach.
// A blank (null) at any layer means "use the layer below".
import { isAccountManager } from './accountManagerRole.js';
import type { PlanEntitlementRow } from './supportQuota.js';

/** Plan durations an admin can pick for a member, in days (365 = 1 year). */
export const PLAN_DURATIONS = [30, 60, 90, 365] as const;
export type PlanDuration = (typeof PLAN_DURATIONS)[number];

export function isPlanDuration(v: unknown): v is PlanDuration {
  return typeof v === 'number' && (PLAN_DURATIONS as readonly number[]).includes(v);
}

/** Call type → its count column in plan_entitlements / plan_duration_entitlements. */
export const CALL_COUNT_COLUMNS = {
  sales_support: 'sales_call_count',
  tech_support: 'tech_support_days',
  content_support: 'content_call_count',
  ad_support: 'ad_support_days',
  one_to_one: 'call_credit_count',
  group_call: 'group_call_count',
} as const;
export type AllocationCategory = keyof typeof CALL_COUNT_COLUMNS;
export const ALLOCATION_CATEGORIES = Object.keys(CALL_COUNT_COLUMNS) as AllocationCategory[];

/** Calls per type; null = not set at this layer. */
export type CallCounts = Record<AllocationCategory, number | null>;

export const MAX_CALLS_PER_TYPE = 999;

export function emptyCounts(): CallCounts {
  return Object.fromEntries(ALLOCATION_CATEGORIES.map((c) => [c, null])) as CallCounts;
}

function toCount(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= MAX_CALLS_PER_TYPE ? n : null;
}

/** Validates counts sent by the admin panel. Unknown call types and bad numbers are refused. */
export function parseCallCounts(input: unknown): { ok: true; counts: CallCounts } | { ok: false; error: string } {
  if (input === null || input === undefined) return { ok: true, counts: emptyCounts() };
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Call counts must be an object' };
  const counts = emptyCounts();
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (!(ALLOCATION_CATEGORIES as string[]).includes(key)) return { ok: false, error: `Unknown call type: ${key}` };
    if (value === null || value === undefined || value === '') continue;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > MAX_CALLS_PER_TYPE) {
      return { ok: false, error: `Calls must be a whole number from 0 to ${MAX_CALLS_PER_TYPE}` };
    }
    counts[key as AllocationCategory] = n;
  }
  return { ok: true, counts };
}

/** Member overrides as stored (JSONB keyed by call type). Bad values are ignored, never thrown. */
export function readStoredCounts(stored: unknown): CallCounts {
  let obj = stored;
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch { obj = null; }
  }
  const counts = emptyCounts();
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return counts;
  for (const c of ALLOCATION_CATEGORIES) counts[c] = toCount((obj as Record<string, unknown>)[c]);
  return counts;
}

/** Counts from a plan_entitlements / plan_duration_entitlements row (by column). */
export function countsFromColumns(row: Record<string, unknown> | null | undefined): CallCounts {
  const counts = emptyCounts();
  if (!row) return counts;
  for (const c of ALLOCATION_CATEGORIES) counts[c] = toCount(row[CALL_COUNT_COLUMNS[c]]);
  return counts;
}

/** JSON to store for member overrides: null when nothing is set. */
export function storedCounts(counts: CallCounts): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const c of ALLOCATION_CATEGORIES) if (counts[c] !== null) out[c] = counts[c] as number;
  return Object.keys(out).length ? out : null;
}

/** The plan row the quota maths uses, after the duration and member layers. */
export function effectiveEntitlement(
  base: PlanEntitlementRow | null | undefined,
  duration: CallCounts | null | undefined,
  overrides: CallCounts | null | undefined,
): PlanEntitlementRow {
  const baseCounts = countsFromColumns(base as unknown as Record<string, unknown>);
  const row: Record<string, number | boolean> = {};
  for (const c of ALLOCATION_CATEGORIES) {
    row[CALL_COUNT_COLUMNS[c]] = overrides?.[c] ?? duration?.[c] ?? baseCounts[c] ?? 0;
  }
  row.one_to_one_enabled = (row.call_credit_count as number) > 0;
  return row as unknown as PlanEntitlementRow;
}

/** Final calls per type, for display. */
export function effectiveCounts(entitlement: PlanEntitlementRow): Record<AllocationCategory, number> {
  const c = countsFromColumns(entitlement as unknown as Record<string, unknown>);
  return Object.fromEntries(ALLOCATION_CATEGORIES.map((k) => [k, c[k] ?? 0])) as Record<AllocationCategory, number>;
}

/** Roles that may edit the plan × duration call grid. */
export const PLAN_DURATION_EDITOR_ROLES = ['super_admin', 'admin', 'account_manager'] as const;

/**
 * Who may change one member's plan duration and call numbers: Admin and Super
 * Admin for every member; a Business Coach (or an Admin also working as one) for
 * the members assigned to them. Everyone else sees them read-only.
 */
export function canEditMemberCallAllocation(
  actor: { id: string; role?: string | null; isAccountManager?: boolean | null } | null | undefined,
  memberAccountManagerId: string | null | undefined,
): boolean {
  if (!actor) return false;
  if (actor.role === 'super_admin' || actor.role === 'admin') return true;
  return isAccountManager(actor) && !!memberAccountManagerId && memberAccountManagerId === actor.id;
}
