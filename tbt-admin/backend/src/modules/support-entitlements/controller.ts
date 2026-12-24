import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  computeSupportQuota,
  SUPPORT_USAGE_COUNTS_SQL,
  APPROVED_CREDIT_PURCHASES_SQL,
  COIN_UNLOCKED_BOOKINGS_SQL,
} from '../../lib/supportQuota.js';
import {
  SUPPORT_CALL_CATEGORIES,
  canManageSupportSession,
  canHostCategory,
  ACCOUNT_MANAGER_CALLS_ONLY_MESSAGE,
  canViewSupportSession,
  canMarkAttendance,
  canChangeSlotTime,
  canDeleteSlot,
  coinRefundFor,
  isDateKey,
  isFullAccessRole,
  isSupportCallCategory,
  istRangeBounds,
  MAX_SLOTS_PER_PUBLISH,
  slotStatus,
  hostJoinState,
  sessionEndsAt,
  validateSlotBatch,
  resolveSlotAssignee,
  hostRoleLabel,
  SUPPORT_CALL_HOST_ROLES,
  type RuleResult,
} from '../../lib/supportCallLogic.js';
import { loadAllCallCoinCosts, mapSession, refundCallCoins, SESSION_COLUMNS } from '../../lib/supportCallData.js';
import { getActingAdmin } from '../../lib/adminRole.js';
import { isAccountManager } from '../../lib/accountManagerRole.js';
import { env } from '../../config/env.js';
import {
  getSupportCallRoomService,
  incomingCalls,
  isSupportCallAudioConfigured,
  mintSupportCallAudioToken,
  supportCallIdentity,
  supportCallRoomName,
  notifyIncomingCallsChanged,
  INCOMING_CALLS_RECHECK_MS,
  type RoomPerson,
} from '../../lib/supportCallAudio.js';
import { sendPushToMember } from '../../lib/pushNotifications.js';
import {
  closeLeg,
  maybeSendUsageAlert,
  monthUsage,
  openLeg,
  recordingObjectKey,
  recordingPlaybackUrl,
  recordingsConfigured,
  saveUsageSettings,
  startAudioEgress,
  stopAudioEgress,
} from '../../lib/supportCallVoice.js';
import { summarizeCall, type CallLeg } from '../../lib/supportCallHistory.js';

const updateEntitlementSchema = z.object({
  techSupportDays:  z.number().int().min(0),
  adSupportDays:    z.number().int().min(0),
  groupCallCount:   z.number().int().min(0),
  callCreditCount:  z.number().int().min(0),
  oneToOneEnabled:  z.boolean(),
  // Optional so older admin clients that don't send them keep working (existing value is kept).
  salesCallCount:   z.number().int().min(0).optional(),
  contentCallCount: z.number().int().min(0).optional(),
});

const recordUsageSchema = z.object({
  memberId: z.string().uuid(),
  type:     z.enum(['tech_support', 'ad_support', 'group_call', 'one_to_one', 'sales_support', 'content_support']),
  batchId:  z.string().uuid().optional(),
  notes:    z.string().optional(),
});

// GET /api/support-entitlements — list all plan rows
export async function listEntitlementsHandler(req: FastifyRequest, reply: FastifyReply) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT plan, tech_support_days, ad_support_days, group_call_count, call_credit_count,
            one_to_one_enabled, sales_call_count, content_call_count, updated_at
     FROM plan_entitlements ORDER BY
       CASE plan WHEN 'free' THEN 1 WHEN 'starter' THEN 2 WHEN 'premium' THEN 3
                 WHEN 'vip' THEN 4 WHEN 'enterprise' THEN 5 ELSE 9 END`
  );
  return reply.send({ success: true, data: rows, error: null });
}

// PUT /api/support-entitlements/:plan — update one plan's entitlements
export async function updateEntitlementHandler(
  req: FastifyRequest<{ Params: { plan: string } }>,
  reply: FastifyReply,
) {
  const { plan } = req.params;
  const parsed = updateEntitlementSchema.safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message });
  }
  const { techSupportDays, adSupportDays, groupCallCount, callCreditCount, oneToOneEnabled, salesCallCount, contentCallCount } = parsed.data;

  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO plan_entitlements (plan, tech_support_days, ad_support_days, group_call_count, call_credit_count, one_to_one_enabled,
                                    sales_call_count, content_call_count, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::int, 0), COALESCE($8::int, 0), NOW())
     ON CONFLICT (plan) DO UPDATE SET
       tech_support_days  = EXCLUDED.tech_support_days,
       ad_support_days    = EXCLUDED.ad_support_days,
       group_call_count   = EXCLUDED.group_call_count,
       call_credit_count  = EXCLUDED.call_credit_count,
       one_to_one_enabled = EXCLUDED.one_to_one_enabled,
       sales_call_count   = COALESCE($7::int, plan_entitlements.sales_call_count),
       content_call_count = COALESCE($8::int, plan_entitlements.content_call_count),
       updated_at         = NOW()`,
    plan, techSupportDays, adSupportDays, groupCallCount, callCreditCount, oneToOneEnabled,
    salesCallCount ?? null, contentCallCount ?? null,
  );

  return reply.send({ success: true, data: { plan }, error: null });
}

// GET /api/support-entitlements/usage — paginated support usage log (admin)
export async function listUsageHandler(
  req: FastifyRequest<{ Querystring: { memberId?: string; type?: string; page?: string; limit?: string } }>,
  reply: FastifyReply,
) {
  try {
    const { memberId, type, page = '1', limit = '50' } = req.query;
    const offset = (parseInt(page, 10) - 1) * parseInt(limit, 10);

    const conditions: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (memberId) { conditions.push(`su.member_id = $${idx++}::uuid`); values.push(memberId); }
    if (type)     { conditions.push(`su.type = $${idx++}`);             values.push(type); }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [rows, total] = await Promise.all([
      req.server.prisma.$queryRawUnsafe<any[]>(
        `SELECT su.id, su.member_id, su.type, su.notes, su.recorded_by, su.used_at, su.batch_id,
                m.first_name, m.last_name, m.phone
         FROM support_usage su
         JOIN members m ON m.id = su.member_id
         ${where}
         ORDER BY su.used_at DESC
         LIMIT ${parseInt(limit, 10)} OFFSET ${offset}`,
        ...values,
      ),
      req.server.prisma.$queryRawUnsafe<any[]>(
        `SELECT COUNT(*)::int AS count FROM support_usage su ${where}`,
        ...values,
      ),
    ]);

    return reply.send({
      success: true,
      data: rows,
      meta: { total: (total[0] as any)?.count ?? 0, page: parseInt(page, 10), limit: parseInt(limit, 10) },
      error: null,
    });
  } catch (err: any) {
    req.server.log.error({ err, memberId: req.query?.memberId }, 'listUsageHandler failed');
    return reply.status(500).send({ success: false, data: null, error: err?.message || 'Failed to load support usage' });
  }
}

// POST /api/support-entitlements/usage — admin records a support session
export async function recordUsageHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = recordUsageSchema.safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message });
  }
  const { memberId, type, batchId, notes } = parsed.data;
  const recordedBy = req.user as string;

  const member = await req.server.prisma.member.findUnique({
    where: { id: memberId },
    select: { id: true, membershipPlan: true },
  });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });

  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO support_usage (member_id, batch_id, type, notes, recorded_by)
     VALUES ($1::uuid, $2, $3, $4, $5)`,
    memberId, batchId ?? null, type, notes ?? null, recordedBy,
  );

  return reply.send({ success: true, data: { memberId, type }, error: null });
}

// DELETE /api/support-entitlements/usage/:id — admin corrects a mistaken record
export async function deleteUsageHandler(
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) {
  await req.server.prisma.$executeRawUnsafe(
    `DELETE FROM support_usage WHERE id = $1::uuid`, req.params.id,
  );
  return reply.send({ success: true, data: null, error: null });
}

// GET /api/support-entitlements/member/:memberId — admin view of a specific member's quota
export async function getMemberSupportQuotaHandler(
  req: FastifyRequest<{ Params: { memberId: string } }>,
  reply: FastifyReply,
) {
  const { memberId } = req.params;
  try {
    const member = await req.server.prisma.member.findUnique({
      where: { id: memberId },
      select: { membershipPlan: true, batchId: true },
    });
    if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });

    const plan = (member.membershipPlan as string | null) ?? 'free';

    const [entRows, usageRows, lifelineRows, purchasedRows, coinRows] = await Promise.all([
      req.server.prisma.$queryRawUnsafe<any[]>(
        `SELECT tech_support_days, ad_support_days, group_call_count, call_credit_count, one_to_one_enabled,
                COALESCE(sales_call_count, 0) AS sales_call_count, COALESCE(content_call_count, 0) AS content_call_count
         FROM plan_entitlements WHERE plan = $1`,
        plan,
      ),
      req.server.prisma.$queryRawUnsafe<any[]>(SUPPORT_USAGE_COUNTS_SQL, memberId),
      member.batchId
        ? req.server.prisma.$queryRawUnsafe<any[]>(
            `SELECT lifelines_total, lifelines_used FROM member_batch_settings WHERE member_id = $1::uuid AND batch_id = $2::uuid LIMIT 1`,
            memberId, member.batchId,
          )
        : Promise.resolve([]),
      req.server.prisma.$queryRawUnsafe<any[]>(APPROVED_CREDIT_PURCHASES_SQL, memberId),
      req.server.prisma.$queryRawUnsafe<any[]>(COIN_UNLOCKED_BOOKINGS_SQL, memberId),
    ]);

    const data = computeSupportQuota(plan, entRows, usageRows, lifelineRows, purchasedRows, coinRows);

    return reply.send({ success: true, data, error: null });
  } catch (err: any) {
    req.server.log.error({ err, memberId }, 'getMemberSupportQuotaHandler failed');
    return reply.status(500).send({ success: false, data: null, error: err?.message || 'Failed to load support quota' });
  }
}

// ── Expert Support Call sessions (SUPPORT_CALLS_SPECKIT.md) ───────────────────
// super_admin/admin manage every session; mentor accounts only sessions they
// host (host_admin_id = their admin id). Other roles get 403.

const SESSION_ADMIN_COLUMNS = `${SESSION_COLUMNS}, s.meeting_url, s.created_by,
  (SELECT COUNT(*)::int FROM support_call_bookings x WHERE x.session_id = s.id AND x.status <> 'cancelled') AS active_count,
  (SELECT COUNT(*)::int FROM support_call_bookings x WHERE x.session_id = s.id AND x.status = 'booked') AS booked_count,
  (SELECT COUNT(*)::int FROM support_call_bookings x WHERE x.session_id = s.id) AS total_count`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

const meetingUrlSchema = z
  .string().trim().max(1000).optional().nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https:\/\/\S+$/i.test(v), { message: 'Meeting link must be an https:// URL' });

const createSessionSchema = z.object({
  category:        z.enum(SUPPORT_CALL_CATEGORIES),
  title:           z.string().trim().min(1, 'Title is required').max(200),
  description:     optionalText(2000),
  hostAdminId:     z.string().uuid().optional().nullable(),
  hostName:        optionalText(120),
  startsAt:        z.string().datetime({ offset: true, message: 'Start time is invalid' }),
  durationMinutes: z.number().int().min(5).max(480),
  capacity:        z.number().int().min(1).max(500),
  meetingUrl:      meetingUrlSchema,
});
const updateSessionSchema = createSessionSchema.partial();

// Publish several admin-chosen slots in one go; they share every field but the start.
const publishSlotsSchema = createSessionSchema.omit({ startsAt: true }).extend({
  startsAt: z
    .array(z.string().datetime({ offset: true, message: 'A slot time is invalid' }))
    .min(1, 'Add at least one time slot')
    .max(MAX_SLOTS_PER_PUBLISH, `Publish at most ${MAX_SLOTS_PER_PUBLISH} slots at a time`),
});

const attendanceSchema = z.object({ status: z.enum(['attended', 'no_show']) });

function sfail(reply: FastifyReply, status: number, error: string) {
  return reply.status(status).send({ success: false, data: null, error });
}

const ruleFail = (reply: FastifyReply, r: Exclude<RuleResult, { ok: true }>) => sfail(reply, r.status, r.message);

function adminSessionDto(r: any, now = new Date(), acting?: ActingAdmin) {
  const s = mapSession(r);
  const active = Number(r.active_count ?? 0);
  const total = Number(r.total_count ?? 0);
  return {
    ...s,
    hostRoleLabel: hostRoleLabel(s.hostRole, s.hostIsAccountManager),
    startsAt: s.startsAt.toISOString(),
    meetingUrl: (r.meeting_url ?? null) as string | null,
    activeBookings: active,
    pendingAttendance: Number(r.booked_count ?? 0),
    seatsLeft: Math.max(0, s.capacity - active),
    totalBookings: total,
    slotStatus: slotStatus(s, active, now),
    canDelete: canDeleteSlot({ totalBookings: total }).ok,
    /** The acting admin is the slot's person (or it is unassigned and they are an Admin). */
    canManage: acting ? canManageSupportSession(acting.role, acting.id, { hostAdminId: s.hostAdminId }) : true,
  };
}

/** Tells open member calendars to refetch a category. Carries no member or meeting data. */
function broadcastSlotsChanged(req: FastifyRequest, category: string) {
  (req.server as any).io?.emit('support_calls:changed', { category });
  // A cancelled or moved slot can stop (or start) a call ringing in admin panels.
  notifyIncomingCallsChanged((req.server as any).io, { reason: 'slot_changed' });
}

type Db = { $queryRawUnsafe: (q: string, ...v: any[]) => Promise<any> };

/**
 * The host's live (scheduled, not yet ended) slots, used to refuse overlapping
 * availability. A slot without a host account is scoped to its category.
 */
async function loadHostSlots(
  db: Db,
  host: { hostAdminId: string | null; category: string },
  excludeId?: string,
): Promise<{ startsAt: Date; durationMinutes: number }[]> {
  const vals: any[] = [host.hostAdminId ?? host.category];
  const scope = host.hostAdminId ? `s.host_admin_id = $1::uuid` : `s.host_admin_id IS NULL AND s.category = $1`;
  let exclude = '';
  if (excludeId) {
    vals.push(excludeId);
    exclude = `AND s.id <> $2::uuid`;
  }
  const rows = (await db.$queryRawUnsafe(
    `SELECT s.starts_at, s.duration_minutes FROM support_call_sessions s
     WHERE ${scope} AND s.status = 'scheduled'
       AND s.starts_at + make_interval(mins => s.duration_minutes) > NOW() ${exclude}`,
    ...vals,
  )) as any[];
  return rows.map((r) => ({ startsAt: new Date(r.starts_at), durationMinutes: Number(r.duration_minutes) }));
}

type ActingAdmin = { id: string; fullName: string; role: string; isAccountManager?: boolean | null };

/** Acting admin + role gate. Replies 403 and returns null when not allowed. */
async function requireSessionManager(req: FastifyRequest, reply: FastifyReply): Promise<ActingAdmin | null> {
  const acting = await getActingAdmin(req);
  if (!acting || !canManageSupportSession(acting.role, acting.id)) {
    sfail(reply, 403, 'Support call sessions are limited to Admin, Super Admin, Account Manager and Mentor accounts.');
    return null;
  }
  return acting as ActingAdmin;
}

// GET /api/support-entitlements/sessions/hosts — people a slot can be assigned
// to (active Admins, Account Managers, Mentors). Admins get everyone; a mentor
// or account manager only themselves, since their slots are always their own.
export async function listSupportCallHostsHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const rows = isFullAccessRole(acting.role)
    ? await req.server.prisma.admin.findMany({
        where: { status: 'active', role: { in: [...SUPPORT_CALL_HOST_ROLES] as any } },
        select: { id: true, fullName: true, role: true, isAccountManager: true },
        orderBy: { fullName: 'asc' },
      })
    : [{ id: acting.id, fullName: acting.fullName, role: acting.role, isAccountManager: acting.isAccountManager }];
  return reply.send({
    success: true,
    data: rows.map((a: any) => ({ id: a.id, fullName: a.fullName, role: String(a.role), roleLabel: hostRoleLabel(String(a.role), a.isAccountManager), isAccountManager: isAccountManager(a) })),
    error: null,
  });
}

// GET /api/support-entitlements/sessions?category=&scope=upcoming|past|all
export async function listSupportSessionsHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const { category, scope = 'upcoming', from, to, host } = req.query as { category?: string; scope?: string; from?: string; to?: string; host?: string };
  const conds: string[] = [];
  const vals: any[] = [];
  if (category) {
    if (!isSupportCallCategory(category)) return sfail(reply, 400, 'Unknown category');
    vals.push(category);
    conds.push(`s.category = $${vals.length}`);
  }
  if (!isFullAccessRole(acting.role)) {
    vals.push(acting.id);
    conds.push(`s.host_admin_id = $${vals.length}::uuid`);
  } else if (host === 'unassigned') {
    conds.push(`s.host_admin_id IS NULL`);
  } else if (host) {
    if (!UUID_RE.test(host)) return sfail(reply, 400, 'Unknown person');
    vals.push(host);
    conds.push(`s.host_admin_id = $${vals.length}::uuid`);
  }
  // Optional IST date range (YYYY-MM-DD, inclusive) for the availability calendar.
  const ranged = from !== undefined || to !== undefined;
  if (ranged) {
    if (!isDateKey(from) || !isDateKey(to) || from > to) return sfail(reply, 400, 'from and to must be dates (YYYY-MM-DD), from <= to');
    const { start, end } = istRangeBounds(from, to);
    if (end.getTime() - start.getTime() > 93 * 86_400_000) return sfail(reply, 400, 'Date range is limited to 93 days');
    vals.push(start, end);
    conds.push(`s.starts_at >= $${vals.length - 1} AND s.starts_at < $${vals.length}`);
  } else {
    if (scope === 'upcoming') conds.push(`s.starts_at + make_interval(mins => s.duration_minutes) > NOW()`);
    if (scope === 'past') conds.push(`s.starts_at + make_interval(mins => s.duration_minutes) <= NOW()`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const order = !ranged && scope === 'past' ? 'DESC' : 'ASC';
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${SESSION_ADMIN_COLUMNS} FROM support_call_sessions s ${where} ORDER BY s.starts_at ${order} LIMIT ${ranged ? 1000 : 200}`,
    ...vals,
  );
  const now = new Date();
  return reply.send({ success: true, data: rows.map((r) => adminSessionDto(r, now, acting)), error: null });
}

/** The person a slot is assigned to: always the person publishing it (see resolveSlotAssignee). */
function resolveHost(acting: ActingAdmin, hostAdminId: string | null | undefined) {
  return resolveSlotAssignee({ acting, requestedHostId: hostAdminId });
}

// POST /api/support-entitlements/sessions — publish one slot.
export async function createSupportSessionHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const parsed = createSessionSchema.safeParse(req.body);
  if (!parsed.success) return sfail(reply, 400, parsed.error.issues[0]?.message ?? 'Invalid session');
  const created = await publishSlots(req, reply, acting, { ...parsed.data, startsAt: [parsed.data.startsAt] });
  if (!created) return reply;
  return reply.status(201).send({ success: true, data: created[0], error: null });
}

// POST /api/support-entitlements/sessions/bulk — publish several admin-chosen slots at once.
// All or nothing: one invalid or overlapping time rejects the batch before anything is written.
export async function publishSupportSlotsHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const parsed = publishSlotsSchema.safeParse(req.body);
  if (!parsed.success) return sfail(reply, 400, parsed.error.issues[0]?.message ?? 'Invalid slots');
  const created = await publishSlots(req, reply, acting, parsed.data);
  if (!created) return reply;
  return reply.status(201).send({ success: true, data: created, error: null });
}

/** Shared by single and bulk publish. Replies with the error and returns null when refused. */
async function publishSlots(
  req: FastifyRequest,
  reply: FastifyReply,
  acting: ActingAdmin,
  d: z.infer<typeof publishSlotsSchema>,
) {
  if (d.category === 'one_to_one' && d.capacity !== 1) {
    sfail(reply, 400, 'Account Manager Calls have exactly 1 seat');
    return null;
  }
  if (!canHostCategory(acting.role, d.category, acting.isAccountManager)) {
    sfail(reply, 403, ACCOUNT_MANAGER_CALLS_ONLY_MESSAGE);
    return null;
  }
  const host = resolveHost(acting, d.hostAdminId);
  if (!host.ok) {
    sfail(reply, host.status, host.message);
    return null;
  }
  const starts = d.startsAt.map((v) => new Date(v)).sort((a, b) => a.getTime() - b.getTime());

  const result = await req.server.prisma.$transaction(async (tx) => {
    // Serialise publishes for this host so two admins can't add overlapping slots at once.
    await tx.$executeRawUnsafe(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      `support_slots:${host.hostAdminId ?? `category:${d.category}`}`,
    );
    const rule = validateSlotBatch({
      startsAt: starts,
      durationMinutes: d.durationMinutes,
      now: new Date(),
      existing: await loadHostSlots(tx, { hostAdminId: host.hostAdminId, category: d.category }),
    });
    if (!rule.ok) return { error: rule };
    const ids: string[] = [];
    for (const startsAt of starts) {
      const rows = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO support_call_sessions
           (category, title, description, host_admin_id, host_name, starts_at, duration_minutes, capacity, meeting_url, created_by)
         VALUES ($1, $2, $3, $4::uuid, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        d.category, d.title, d.description, host.hostAdminId, host.hostName, startsAt, d.durationMinutes, d.capacity, d.meetingUrl, req.user,
      );
      ids.push(rows[0].id);
    }
    const created = await tx.$queryRawUnsafe<any[]>(
      `SELECT ${SESSION_ADMIN_COLUMNS} FROM support_call_sessions s WHERE s.id = ANY($1::uuid[]) ORDER BY s.starts_at ASC`, ids,
    );
    return { created };
  });
  if (result.error) {
    ruleFail(reply, result.error);
    return null;
  }
  broadcastSlotsChanged(req, d.category);
  return (result.created ?? []).map((r) => adminSessionDto(r));
}

/**
 * Loads a session the acting admin may manage (only its assigned person) or,
 * with `view`, see. Replies 404 for a session they may not see, 403 for one
 * they may see but not change.
 */
async function loadManagedSession(
  reply: FastifyReply,
  db: { $queryRawUnsafe: (q: string, ...v: any[]) => Promise<any> },
  id: string,
  acting: ActingAdmin,
  lock = false,
  mode: 'manage' | 'view' = 'manage',
) {
  if (!UUID_RE.test(id)) {
    sfail(reply, 404, 'Session not found');
    return null;
  }
  // Lock first, then read in a separate statement: under READ COMMITTED a
  // FOR UPDATE that waited for a concurrent booking re-checks the row but keeps
  // the old snapshot for the booking-count subqueries, so a single combined
  // statement could still see 0 bookings and delete or move a just-booked slot.
  if (lock) await db.$queryRawUnsafe(`SELECT id FROM support_call_sessions WHERE id = $1::uuid FOR UPDATE`, id);
  const rows = (await db.$queryRawUnsafe(
    `SELECT ${SESSION_ADMIN_COLUMNS} FROM support_call_sessions s WHERE s.id = $1::uuid`, id,
  )) as any[];
  const row = rows[0];
  if (!row || !canViewSupportSession(acting.role, acting.id, { hostAdminId: row.host_admin_id })) {
    sfail(reply, 404, 'Session not found');
    return null;
  }
  if (mode === 'manage' && !canManageSupportSession(acting.role, acting.id, { hostAdminId: row.host_admin_id })) {
    sfail(reply, 403, `This slot is assigned to ${row.host_name || 'someone else'}. Only they can manage it.`);
    return null;
  }
  return row;
}

// PUT /api/support-entitlements/sessions/:id
export async function updateSupportSessionHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const parsed = updateSessionSchema.safeParse(req.body);
  if (!parsed.success) return sfail(reply, 400, parsed.error.issues[0]?.message ?? 'Invalid session');
  const d = parsed.data;

  return req.server.prisma.$transaction(async (tx) => {
    const row = await loadManagedSession(reply, tx, req.params.id, acting, true);
    if (!row) return reply;
    const current = adminSessionDto(row);
    if (current.status !== 'scheduled') return sfail(reply, 409, 'Cancelled sessions cannot be edited');
    if (d.category && d.category !== current.category && current.activeBookings > 0) {
      return sfail(reply, 409, 'Category cannot change once members have booked');
    }
    const category = d.category ?? current.category;
    const capacity = d.capacity ?? current.capacity;
    if (category === 'one_to_one' && capacity !== 1) return sfail(reply, 400, 'Account Manager Calls have exactly 1 seat');
    // Moving a slot into Account Manager Calls, or taking an unassigned one, needs an Account Manager.
    const takesHost = d.hostAdminId !== undefined && d.hostAdminId !== current.hostAdminId;
    if ((category !== current.category || takesHost) && !canHostCategory(acting.role, category, acting.isAccountManager)) {
      return sfail(reply, 403, ACCOUNT_MANAGER_CALLS_ONLY_MESSAGE);
    }
    if (capacity < current.activeBookings) {
      return sfail(reply, 409, `Capacity cannot be below the ${current.activeBookings} existing booking(s)`);
    }
    const startsAt = d.startsAt ? new Date(d.startsAt) : null;
    if (startsAt && startsAt.getTime() <= Date.now()) return sfail(reply, 400, 'Start time must be in the future');
    const currentTime = { startsAt: new Date(current.startsAt), durationMinutes: current.durationMinutes };
    const next = { startsAt: startsAt ?? currentTime.startsAt, durationMinutes: d.durationMinutes ?? current.durationMinutes };
    const timeRule = canChangeSlotTime({ activeBookings: current.activeBookings, current: currentTime, next });
    if (!timeRule.ok) return ruleFail(reply, timeRule);

    let hostAdminId: string | null = current.hostAdminId;
    let hostName: string | null = current.hostName;
    // A slot stays with its person. The only change allowed is an Admin taking
    // an old, unassigned slot for themselves (loadManagedSession already
    // limited unassigned slots to Admin / Super Admin).
    if (d.hostAdminId !== undefined && d.hostAdminId !== current.hostAdminId) {
      if (current.hostAdminId || d.hostAdminId !== acting.id) {
        return sfail(reply, 403, 'A slot stays with the person it is assigned to. Only they can manage it.');
      }
      if (current.activeBookings > 0) {
        return sfail(reply, 409, 'Members already booked this slot. Cancel it and publish a new slot instead.');
      }
      hostAdminId = acting.id;
      hostName = acting.fullName;
    }
    const moved =
      next.startsAt.getTime() !== currentTime.startsAt.getTime() || next.durationMinutes !== currentTime.durationMinutes;
    if (moved || hostAdminId !== current.hostAdminId || category !== current.category) {
      const clash = validateSlotBatch({
        startsAt: [next.startsAt],
        durationMinutes: next.durationMinutes,
        now: new Date(),
        existing: await loadHostSlots(tx, { hostAdminId, category }, current.id),
      });
      if (!clash.ok) return ruleFail(reply, clash);
    }

    await tx.$executeRawUnsafe(
      `UPDATE support_call_sessions SET
         category = $2, title = $3, description = $4, host_admin_id = $5::uuid, host_name = $6,
         starts_at = $7, duration_minutes = $8, capacity = $9, meeting_url = $10, updated_at = NOW()
       WHERE id = $1::uuid`,
      current.id,
      category,
      d.title ?? current.title,
      d.description !== undefined ? d.description : current.description,
      hostAdminId,
      hostName,
      next.startsAt,
      next.durationMinutes,
      capacity,
      d.meetingUrl !== undefined ? d.meetingUrl : current.meetingUrl,
    );
    const updated = await tx.$queryRawUnsafe<any[]>(
      `SELECT ${SESSION_ADMIN_COLUMNS} FROM support_call_sessions s WHERE s.id = $1::uuid`, current.id,
    );
    broadcastSlotsChanged(req, current.category);
    if (category !== current.category) broadcastSlotsChanged(req, category);
    return reply.send({ success: true, data: adminSessionDto(updated[0]), error: null });
  });
}

// POST /api/support-entitlements/sessions/:id/cancel — cancels the session and its open bookings
export async function cancelSupportSessionHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;

  const result = await req.server.prisma.$transaction(async (tx) => {
    const row = await loadManagedSession(reply, tx, req.params.id, acting, true);
    if (!row) return null;
    if (row.status !== 'scheduled') {
      sfail(reply, 409, 'Session is already cancelled');
      return null;
    }
    await tx.$executeRawUnsafe(
      `UPDATE support_call_sessions SET status = 'cancelled', updated_at = NOW() WHERE id = $1::uuid`, row.id,
    );
    const affected = await tx.$queryRawUnsafe<any[]>(
      `UPDATE support_call_bookings SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
       WHERE session_id = $1::uuid AND status = 'booked'
       RETURNING id, member_id, coin_cost`,
      row.id,
    );
    // Coin-paid bookings get their coins back together with the cancellation.
    const refunds: Record<string, number> = {};
    for (const a of affected) {
      const coins = await refundCallCoins(tx, a.member_id, a.id, coinRefundFor(a.coin_cost == null ? null : Number(a.coin_cost)));
      if (coins > 0) refunds[a.member_id] = coins;
    }
    return { row, memberIds: affected.map((a) => a.member_id as string), refunds };
  });
  if (!result) return reply;

  const { row, memberIds, refunds } = result;
  broadcastSlotsChanged(req, row.category);
  if (memberIds.length) {
    const when = new Date(row.starts_at).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    });
    const title = 'Support call cancelled';
    const message = `"${row.title}" on ${when} IST was cancelled. The call has been returned to your quota.`;
    const messageFor = (memberId: string) =>
      refunds[memberId]
        ? `"${row.title}" on ${when} IST was cancelled. Your ${refunds[memberId]} TBT coins have been refunded.`
        : message;
    try {
      const freeIds = memberIds.filter((id) => !refunds[id]);
      if (freeIds.length) {
        await req.server.prisma.appNotification.create({
          data: {
            title, message, type: 'support_call_cancelled', actionUrl: '/courses',
            recipients: { create: freeIds.map((memberId) => ({ memberId })) },
          },
        });
      }
      for (const memberId of Object.keys(refunds)) {
        await req.server.prisma.appNotification.create({
          data: {
            title, message: messageFor(memberId), type: 'support_call_cancelled', actionUrl: '/courses',
            recipients: { create: [{ memberId }] },
          },
        });
      }
      const io = (req.server as any).io;
      for (const memberId of memberIds) {
        const text = messageFor(memberId);
        io?.to(`user:${memberId}`).emit('notification', { type: 'support_call_cancelled', title, message: text, actionUrl: '/courses' });
        await sendPushToMember(req.server.prisma, memberId, title, text, { type: 'support_call_cancelled' }).catch(() => {});
      }
    } catch (err) {
      req.server.log.error({ err, sessionId: row.id }, 'support call cancel notification failed');
    }
  }
  return reply.send({ success: true, data: { id: row.id, status: 'cancelled', cancelledBookings: memberIds.length }, error: null });
}

// DELETE /api/support-entitlements/sessions/:id — removes a slot nobody ever booked.
// A slot with any booking (even cancelled) is kept for history and must be cancelled.
export async function deleteSupportSessionHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const removed = await req.server.prisma.$transaction(async (tx) => {
    const row = await loadManagedSession(reply, tx, req.params.id, acting, true);
    if (!row) return null;
    // Bookings lock this session row first, and the count above was read after we
    // got the lock, so a booking committed while we waited is included.
    const rule = canDeleteSlot({ totalBookings: Number(row.total_count ?? 0) });
    if (!rule.ok) {
      ruleFail(reply, rule);
      return null;
    }
    await tx.$executeRawUnsafe(`DELETE FROM support_call_sessions WHERE id = $1::uuid`, row.id);
    return row;
  });
  if (!removed) return reply;
  broadcastSlotsChanged(req, removed.category);
  return reply.send({ success: true, data: { id: removed.id, deleted: true }, error: null });
}

// GET /api/support-entitlements/sessions/:id/bookings
export async function listSupportSessionBookingsHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const row = await loadManagedSession(reply, req.server.prisma, req.params.id, acting, false, 'view');
  if (!row) return;
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT b.id, b.status, b.booked_at, b.cancelled_at, b.member_id, b.coin_cost,
            m.first_name, m.last_name, m.phone, m.email
     FROM support_call_bookings b JOIN members m ON m.id = b.member_id
     WHERE b.session_id = $1::uuid
     ORDER BY b.booked_at ASC`,
    row.id,
  );
  return reply.send({
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      status: r.status,
      bookedAt: r.booked_at,
      cancelledAt: r.cancelled_at,
      memberId: r.member_id,
      memberName: [r.first_name, r.last_name].filter(Boolean).join(' '),
      phone: r.phone,
      email: r.email,
      coinCost: r.coin_cost == null ? null : Number(r.coin_cost),
    })),
    error: null,
  });
}

// POST /api/support-entitlements/sessions/:id/join — the host's side of the
// in-app audio call (no meeting link). Same scoping as the other session
// handlers: admins any session, a mentor only their own.
export async function joinSupportSessionAudioHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const row = await loadManagedSession(reply, req.server.prisma, req.params.id, acting);
  if (!row) return;
  if (!isSupportCallAudioConfigured(env)) return sfail(reply, 503, 'In-app calls are not available right now.');
  const s = mapSession(row);
  const now = new Date();
  const state = hostJoinState({ session: s, now });
  if (!state.ok) return sfail(reply, 403, state.message);
  const audio = await mintSupportCallAudioToken(env as any, {
    sessionId: s.id,
    identity: supportCallIdentity('host', acting.id),
    name: acting.fullName || s.hostName || 'TBT Team',
    role: 'host',
    ttlSeconds: (sessionEndsAt(s).getTime() - now.getTime()) / 1000 + 30 * 60,
  });
  const members = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT m.id, m.first_name, m.last_name FROM support_call_bookings b JOIN members m ON m.id = b.member_id
     WHERE b.session_id = $1::uuid AND b.status IN ('booked', 'attended') ORDER BY b.booked_at ASC`,
    s.id,
  );
  let legId: string | null = null;
  try {
    legId = await openLeg(req.server.prisma as any, { sessionId: s.id, kind: 'host', personId: acting.id, name: acting.fullName || s.hostName || 'TBT Team' });
  } catch (err) {
    req.log.warn({ err, sessionId: s.id }, 'support call leg open failed');
  }
  // Other admins' ringers stop once this host is in the room.
  notifyIncomingCallsChanged((req.server as any).io, { sessionId: s.id, reason: 'host_joined' }, { recheckAfterMs: INCOMING_CALLS_RECHECK_MS });
  const rec = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id FROM support_call_recordings WHERE session_id = $1::uuid AND status = 'recording' LIMIT 1`, s.id,
  ).catch(() => []);
  return reply.send({
    success: true,
    data: {
      ...audio,
      legId,
      recordingId: rec[0]?.id ?? null,
      canRecord: recordingsConfigured(),
      sessionId: s.id,
      title: s.title,
      startsAt: s.startsAt.toISOString(),
      endsAt: sessionEndsAt(s).toISOString(),
      memberNames: members.map((m) => [m.first_name, m.last_name].filter(Boolean).join(' ')),
      members: members.map((m) => ({ id: m.id, name: [m.first_name, m.last_name].filter(Boolean).join(' ') })),
    },
    error: null,
  });
}

// GET /api/support-entitlements/calls/incoming — in-app voice calls where a
// member is waiting in the room and no host has picked up. Polled by the admin
// panel's global ringer, so a call rings on any admin page (not only when a
// socket event happens to arrive). Admins see every call; mentors their own.
export async function listIncomingSupportCallsHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  if (!isSupportCallAudioConfigured(env)) return reply.send({ success: true, data: [], error: null });
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${SESSION_COLUMNS} FROM support_call_sessions s
     WHERE s.status = 'scheduled'
       AND (s.meeting_url IS NULL OR btrim(s.meeting_url) = '')
       AND s.starts_at <= NOW() + INTERVAL '10 minutes'
       AND s.starts_at + s.duration_minutes * INTERVAL '1 minute' >= NOW()
     ORDER BY s.starts_at ASC
     LIMIT 50`,
  );
  const sessions = rows
    .map((r) => mapSession(r))
    .filter((s) => canManageSupportSession(acting.role, acting.id, { hostAdminId: s.hostAdminId ?? null }))
    .map((s) => ({ id: s.id, title: s.title, category: s.category, startsAt: s.startsAt, endsAt: sessionEndsAt(s), hostAdminId: s.hostAdminId ?? null }));
  if (sessions.length === 0) return reply.send({ success: true, data: [], error: null });

  const svc = await getSupportCallRoomService(env as any);
  const people = new Map<string, RoomPerson[]>();
  await Promise.all(sessions.map(async (s) => {
    // A room that does not exist yet (nobody joined) throws: treat it as empty.
    const list = await svc.listParticipants(supportCallRoomName(s.id)).catch(() => []);
    people.set(s.id, list.map((p: any) => ({ identity: String(p.identity), name: p.name, joinedAt: p.joinedAt })));
  }));
  return reply.send({ success: true, data: incomingCalls(sessions, people), error: null });
}

// POST /api/support-entitlements/calls/legs/:legId/end — the host hung up.
export async function endHostCallLegHandler(req: FastifyRequest<{ Params: { legId: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  if (!UUID_RE.test(req.params.legId)) return sfail(reply, 404, 'Call not found');
  const reason = String((req.body as any)?.reason ?? 'hangup');
  const closed = await closeLeg(req.server.prisma as any, { legId: req.params.legId, kind: 'host', personId: acting.id, reason });
  if (closed) void maybeSendUsageAlert(req.server);
  // A member still waiting rings again once the host has left.
  notifyIncomingCallsChanged((req.server as any).io, { reason: 'host_left' }, { recheckAfterMs: INCOMING_CALLS_RECHECK_MS });
  return reply.send({ success: true, data: { closed }, error: null });
}

// GET /api/support-entitlements/calls/history?from=&to= — in-app voice calls
// (IST dates, at most 93 days): who joined, wait, talk time, missed, recordings.
export async function listCallHistoryHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const { from, to } = req.query as { from?: string; to?: string };
  if (!isDateKey(from) || !isDateKey(to) || from > to) return sfail(reply, 400, 'from and to must be dates (YYYY-MM-DD), from <= to');
  const { start, end } = istRangeBounds(from, to);
  if (end.getTime() - start.getTime() > 93 * 86_400_000) return sfail(reply, 400, 'Pick a range of at most 93 days');
  const db = req.server.prisma;

  const sessionRows = await db.$queryRawUnsafe<any[]>(
    `SELECT ${SESSION_COLUMNS} FROM support_call_sessions s
     WHERE s.starts_at >= $1 AND s.starts_at < $2
       AND (EXISTS (SELECT 1 FROM support_call_legs l WHERE l.session_id = s.id)
            OR EXISTS (SELECT 1 FROM support_call_missed x WHERE x.session_id = s.id))
     ORDER BY s.starts_at DESC
     LIMIT 500`,
    start, end,
  );
  const sessions = sessionRows
    .map((r) => mapSession(r))
    .filter((s) => canViewSupportSession(acting.role, acting.id, { hostAdminId: s.hostAdminId ?? null }));
  if (!sessions.length) return reply.send({ success: true, data: [], error: null });
  const ids = sessions.map((s) => s.id);

  const [legRows, missedRows, recRows] = await Promise.all([
    db.$queryRawUnsafe<any[]>(
      `SELECT id, session_id, kind, person_id, name, joined_at, left_at FROM support_call_legs
       WHERE session_id = ANY($1::uuid[]) ORDER BY joined_at ASC`, ids,
    ),
    db.$queryRawUnsafe<any[]>(
      `SELECT session_id, member_id, waited_seconds, alerted_at FROM support_call_missed WHERE session_id = ANY($1::uuid[])`, ids,
    ),
    db.$queryRawUnsafe<any[]>(
      `SELECT id, session_id, started_at, stopped_at, status FROM support_call_recordings
       WHERE session_id = ANY($1::uuid[]) ORDER BY started_at ASC`, ids,
    ),
  ]);
  const now = new Date();
  const data = sessions.map((s) => {
    const legs: CallLeg[] = legRows.filter((l) => l.session_id === s.id).map((l) => ({
      id: l.id, kind: l.kind, personId: l.person_id, name: l.name,
      joinedAt: new Date(l.joined_at), leftAt: l.left_at ? new Date(l.left_at) : null,
    }));
    const summary = summarizeCall(legs, { startsAt: s.startsAt, durationMinutes: s.durationMinutes }, now);
    const missed = missedRows.filter((m) => m.session_id === s.id);
    return {
      sessionId: s.id,
      title: s.title,
      category: s.category,
      hostName: s.hostName ?? null,
      startsAt: s.startsAt.toISOString(),
      endsAt: sessionEndsAt(s).toISOString(),
      ...summary,
      firstMemberJoinAt: summary.firstMemberJoinAt?.toISOString() ?? null,
      answeredAt: summary.answeredAt?.toISOString() ?? null,
      endedAt: summary.endedAt?.toISOString() ?? null,
      missedAlertSent: missed.length > 0,
      recordings: recRows.filter((r) => r.session_id === s.id).map((r) => ({
        id: r.id, startedAt: r.started_at, stoppedAt: r.stopped_at, status: r.status,
      })),
    };
  });
  return reply.send({ success: true, data, error: null });
}

// GET /api/support-entitlements/calls/usage — this IST month's support-call minutes.
export async function getCallUsageHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const u = await monthUsage(req.server.prisma as any, new Date());
  return reply.send({
    success: true,
    data: {
      month: u.month,
      minutes: u.minutes,
      allowanceMinutes: u.settings.allowanceMinutes,
      alertPercent: u.settings.alertPercent,
      thresholdMinutes: u.thresholdMinutes,
      alertSentThisMonth: u.lastAlertMonth === u.month,
      canEdit: isFullAccessRole(acting.role),
    },
    error: null,
  });
}

const usageSettingsSchema = z.object({
  allowanceMinutes: z.number().int().min(1).max(100_000_000),
  alertPercent: z.number().int().min(1).max(100),
});

// PUT /api/support-entitlements/calls/usage-settings — Admin / Super Admin only.
export async function updateCallUsageSettingsHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  if (!isFullAccessRole(acting.role)) return sfail(reply, 403, 'Only Admin and Super Admin can change the usage alert.');
  const parsed = usageSettingsSchema.safeParse(req.body);
  if (!parsed.success) return sfail(reply, 400, 'Allowance must be a whole number of minutes and the alert 1–100%');
  await saveUsageSettings(req.server.prisma as any, parsed.data);
  void maybeSendUsageAlert(req.server);
  return reply.send({ success: true, data: parsed.data, error: null });
}

// POST /api/support-entitlements/sessions/:id/recording/start — audio recording to private storage.
export async function startCallRecordingHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const row = await loadManagedSession(reply, req.server.prisma, req.params.id, acting);
  if (!row) return;
  if (!isSupportCallAudioConfigured(env) || !recordingsConfigured()) return sfail(reply, 503, 'Call recording is not available right now.');
  const s = mapSession(row);
  const state = hostJoinState({ session: s, now: new Date() });
  if (!state.ok) return sfail(reply, 403, state.message);
  const db = req.server.prisma;
  const live = await db.$queryRawUnsafe<any[]>(
    `SELECT id FROM support_call_recordings WHERE session_id = $1::uuid AND status = 'recording' LIMIT 1`, s.id,
  );
  if (live[0]) return reply.send({ success: true, data: { recordingId: live[0].id, recording: true }, error: null });

  const ins = await db.$queryRawUnsafe<any[]>(
    `INSERT INTO support_call_recordings (session_id, object_key, started_by, status)
     VALUES ($1::uuid, '', $2::uuid, 'starting') RETURNING id`, s.id, acting.id,
  );
  const recId = ins[0].id as string;
  const key = recordingObjectKey(s.id, recId);
  try {
    const egressId = await startAudioEgress(supportCallRoomName(s.id), key);
    await db.$executeRawUnsafe(
      `UPDATE support_call_recordings SET egress_id = $2, object_key = $3, status = 'recording' WHERE id = $1::uuid`,
      recId, egressId, key,
    );
  } catch (err) {
    await db.$executeRawUnsafe(`UPDATE support_call_recordings SET status = 'failed', stopped_at = NOW() WHERE id = $1::uuid`, recId);
    req.log.warn({ err, sessionId: s.id }, 'support call recording start failed');
    return sfail(reply, 502, 'Could not start the recording. Make sure someone is on the call and try again.');
  }
  return reply.send({ success: true, data: { recordingId: recId, recording: true }, error: null });
}

// POST /api/support-entitlements/sessions/:id/recording/stop
export async function stopCallRecordingHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const row = await loadManagedSession(reply, req.server.prisma, req.params.id, acting);
  if (!row) return;
  const db = req.server.prisma;
  const live = await db.$queryRawUnsafe<any[]>(
    `UPDATE support_call_recordings SET status = 'stopped', stopped_at = NOW()
     WHERE session_id = $1::uuid AND status = 'recording' RETURNING id, egress_id`, row.id,
  );
  for (const r of live) {
    // The recording also stops by itself when everyone leaves the room.
    if (r.egress_id) await stopAudioEgress(r.egress_id).catch((err) => req.log.warn({ err }, 'egress stop failed'));
  }
  return reply.send({ success: true, data: { recording: false, stopped: live.length }, error: null });
}

// GET /api/support-entitlements/calls/recordings/:recId/url — 1-hour signed link to play it.
export async function getCallRecordingUrlHandler(req: FastifyRequest<{ Params: { recId: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  if (!UUID_RE.test(req.params.recId)) return sfail(reply, 404, 'Recording not found');
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT r.object_key, r.status, s.host_admin_id FROM support_call_recordings r
     JOIN support_call_sessions s ON s.id = r.session_id WHERE r.id = $1::uuid`, req.params.recId,
  );
  const r = rows[0];
  if (!r || !canViewSupportSession(acting.role, acting.id, { hostAdminId: r.host_admin_id })) return sfail(reply, 404, 'Recording not found');
  if (!r.object_key || r.status === 'failed' || r.status === 'starting') return sfail(reply, 404, 'This recording has no audio file.');
  if (!recordingsConfigured()) return sfail(reply, 503, 'Recording storage is not available right now.');
  const url = await recordingPlaybackUrl(r.object_key);
  return reply.send({ success: true, data: { url, expiresInSeconds: 3600 }, error: null });
}

// PUT /api/support-entitlements/bookings/:id/status — attended | no_show (both consume the call)
export async function markSupportBookingHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const acting = await requireSessionManager(req, reply);
  if (!acting) return;
  const parsed = attendanceSchema.safeParse(req.body);
  if (!parsed.success) return sfail(reply, 400, 'Status must be attended or no_show');
  const { status } = parsed.data;
  if (!UUID_RE.test(req.params.id)) return sfail(reply, 404, 'Booking not found');

  return req.server.prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRawUnsafe<any[]>(
      `SELECT b.id AS booking_id, b.status AS booking_status, b.member_id, m.batch_id AS member_batch_id, ${SESSION_COLUMNS}
       FROM support_call_bookings b
       JOIN support_call_sessions s ON s.id = b.session_id
       JOIN members m ON m.id = b.member_id
       WHERE b.id = $1::uuid
       FOR UPDATE OF b`,
      req.params.id,
    );
    const r = rows[0];
    if (!r || !canViewSupportSession(acting.role, acting.id, { hostAdminId: r.host_admin_id })) {
      return sfail(reply, 404, 'Booking not found');
    }
    if (!canManageSupportSession(acting.role, acting.id, { hostAdminId: r.host_admin_id })) {
      return sfail(reply, 403, 'Only the person this slot is assigned to can mark attendance.');
    }
    const rule = canMarkAttendance({ bookingStatus: r.booking_status, session: mapSession(r), now: new Date() });
    if (!rule.ok) return sfail(reply, rule.status, rule.message);

    // support_usage stays the single source of truth for "completed" calls.
    const usage = await tx.$queryRawUnsafe<any[]>(
      `INSERT INTO support_usage (member_id, batch_id, type, notes, recorded_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5) RETURNING id`,
      r.member_id,
      r.member_batch_id ?? null,
      r.category,
      `Support call ${status === 'attended' ? 'attended' : 'no-show'}: ${r.title}`,
      req.user,
    );
    await tx.$executeRawUnsafe(
      `UPDATE support_call_bookings SET status = $2, usage_id = $3::uuid, updated_at = NOW() WHERE id = $1::uuid`,
      r.booking_id, status, usage[0].id,
    );
    return reply.send({ success: true, data: { id: r.booking_id, status, usageId: usage[0].id }, error: null });
  });
}

// ── Coin price per extra support call ────────────────────────────────────────
// GET  /api/support-entitlements/coin-pricing            — every category, null = coin unlock off
// PUT  /api/support-entitlements/coin-pricing/:category  — { coinCost: positive int | null }; admin/super_admin only

const coinPricingSchema = z.object({ coinCost: z.number().int().positive().max(1_000_000).nullable() });

export async function listCallCoinPricingHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await getActingAdmin(req);
  if (!acting) return sfail(reply, 403, 'Admin account not found');
  const costs = await loadAllCallCoinCosts(req.server.prisma);
  return reply.send({
    success: true,
    data: SUPPORT_CALL_CATEGORIES.map((category) => ({ category, coinCost: costs[category] ?? null })),
    error: null,
  });
}

export async function updateCallCoinPricingHandler(req: FastifyRequest<{ Params: { category: string } }>, reply: FastifyReply) {
  const acting = await getActingAdmin(req);
  if (!acting || !isFullAccessRole(acting.role)) {
    return sfail(reply, 403, 'Only Admin and Super Admin accounts can change call prices.');
  }
  const { category } = req.params;
  if (!isSupportCallCategory(category)) return sfail(reply, 404, 'Unknown support call category');
  const parsed = coinPricingSchema.safeParse(req.body);
  if (!parsed.success) return sfail(reply, 400, 'Coin cost must be a whole number above 0, or empty to turn coin unlock off');
  const { coinCost } = parsed.data;
  // Existing paid bookings keep the price they were paid at (support_call_bookings.coin_cost).
  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO support_call_coin_pricing (category, coin_cost, updated_by, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (category) DO UPDATE SET coin_cost = EXCLUDED.coin_cost, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    category, coinCost, acting.id,
  );
  return reply.send({ success: true, data: { category, coinCost }, error: null });
}
