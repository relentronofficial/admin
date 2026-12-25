// Plan durations and per-member support-call numbers (admin, Clerk auth).
//   GET  /api/support-entitlements/durations                    — the plan × duration grid
//   PUT  /api/support-entitlements/durations/:plan/:days        — Admin, Super Admin, Business Coach
//   GET  /api/support-entitlements/member/:memberId/allocation  — any admin (read-only unless canEdit)
//   PUT  /api/support-entitlements/member/:memberId/allocation  — Admin, Super Admin, the member's Business Coach
// Rules: lib/memberCallAllocation.ts.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getActingAdmin } from '../../lib/adminRole.js';
import {
  ALLOCATION_CATEGORIES,
  PLAN_DURATIONS,
  CALL_COUNT_COLUMNS,
  canEditMemberCallAllocation,
  countsFromColumns,
  effectiveCounts,
  isPlanDuration,
  parseCallCounts,
  storedCounts,
} from '../../lib/memberCallAllocation.js';
import { loadMemberAllocationLayers, PLAN_DURATION_COUNT_COLUMNS } from '../../lib/memberCallAllocationData.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(reply: FastifyReply, status: number, error: string) {
  return reply.status(status).send({ success: false, data: null, error });
}

export async function listPlanDurationsHandler(req: FastifyRequest, reply: FastifyReply) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT plan, duration_days, ${PLAN_DURATION_COUNT_COLUMNS}, updated_at FROM plan_duration_entitlements`,
  );
  const data = rows.map((r) => ({
    plan: r.plan,
    durationDays: Number(r.duration_days),
    counts: countsFromColumns(r),
    updatedAt: r.updated_at,
  }));
  return reply.send({ success: true, data: { durations: PLAN_DURATIONS, rows: data }, error: null });
}

export async function updatePlanDurationHandler(
  req: FastifyRequest<{ Params: { plan: string; days: string } }>,
  reply: FastifyReply,
) {
  const { plan } = req.params;
  const days = Number(req.params.days);
  if (!isPlanDuration(days)) return fail(reply, 400, `Duration must be one of ${PLAN_DURATIONS.join(', ')} days`);
  const parsed = parseCallCounts((req.body as any)?.counts);
  if (!parsed.ok) return fail(reply, 400, parsed.error);

  const db = req.server.prisma;
  const planRows = await db.$queryRawUnsafe<any[]>(`SELECT 1 FROM plan_entitlements WHERE plan = $1`, plan);
  if (planRows.length === 0) return fail(reply, 404, 'Plan not found');

  const acting = await getActingAdmin(req);
  const c = parsed.counts;
  const cols = ALLOCATION_CATEGORIES.map((k) => CALL_COUNT_COLUMNS[k]);
  await db.$executeRawUnsafe(
    `INSERT INTO plan_duration_entitlements (plan, duration_days, ${cols.join(', ')}, updated_by, updated_at)
     VALUES ($1, $2, ${cols.map((_, i) => `$${i + 3}::int`).join(', ')}, $${cols.length + 3}::uuid, NOW())
     ON CONFLICT (plan, duration_days) DO UPDATE SET
       ${cols.map((col) => `${col} = EXCLUDED.${col}`).join(', ')},
       updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    plan, days, ...ALLOCATION_CATEGORIES.map((k) => c[k]), acting?.id ?? null,
  );
  return reply.send({ success: true, data: { plan, durationDays: days, counts: c }, error: null });
}

async function loadMember(req: FastifyRequest, memberId: string) {
  if (!UUID_RE.test(memberId)) return null;
  return req.server.prisma.member.findUnique({
    where: { id: memberId },
    select: { id: true, membershipPlan: true, accountManagerId: true },
  });
}

async function allocationView(req: FastifyRequest, member: { id: string; membershipPlan: unknown; accountManagerId: string | null }) {
  const plan = (member.membershipPlan as string | null) ?? 'free';
  const [layers, acting] = await Promise.all([
    loadMemberAllocationLayers(req.server.prisma, member.id, plan),
    getActingAdmin(req),
  ]);
  return {
    memberId: member.id,
    plan,
    durationDays: layers.durationDays,
    durations: PLAN_DURATIONS,
    planCounts: countsFromColumns(layers.base as unknown as Record<string, unknown>),
    durationCounts: layers.duration,
    overrides: layers.overrides,
    effective: effectiveCounts(layers.effective),
    canEdit: canEditMemberCallAllocation(acting, member.accountManagerId),
  };
}

export async function getMemberAllocationHandler(
  req: FastifyRequest<{ Params: { memberId: string } }>,
  reply: FastifyReply,
) {
  const member = await loadMember(req, req.params.memberId);
  if (!member) return fail(reply, 404, 'Member not found');
  return reply.send({ success: true, data: await allocationView(req, member), error: null });
}

export async function updateMemberAllocationHandler(
  req: FastifyRequest<{ Params: { memberId: string } }>,
  reply: FastifyReply,
) {
  const member = await loadMember(req, req.params.memberId);
  if (!member) return fail(reply, 404, 'Member not found');

  const acting = await getActingAdmin(req);
  if (!canEditMemberCallAllocation(acting, member.accountManagerId)) {
    return fail(reply, 403, "Only an Admin, a Super Admin or this member's Business Coach can change their support calls.");
  }

  const body = (req.body ?? {}) as { durationDays?: unknown; overrides?: unknown };
  const durationDays = body.durationDays === null || body.durationDays === undefined || body.durationDays === ''
    ? null
    : Number(body.durationDays);
  if (durationDays !== null && !isPlanDuration(durationDays)) {
    return fail(reply, 400, `Duration must be one of ${PLAN_DURATIONS.join(', ')} days`);
  }
  const parsed = parseCallCounts(body.overrides);
  if (!parsed.ok) return fail(reply, 400, parsed.error);
  const stored = storedCounts(parsed.counts);

  await req.server.prisma.$executeRawUnsafe(
    `UPDATE members SET plan_duration_days = $1::int, support_call_overrides = $2::jsonb WHERE id = $3::uuid`,
    durationDays, stored === null ? null : JSON.stringify(stored), member.id,
  );
  req.server.log.info(
    { memberId: member.id, adminId: acting?.id, durationDays, overrides: stored },
    'member support-call allocation updated',
  );
  return reply.send({ success: true, data: await allocationView(req, member), error: null });
}
