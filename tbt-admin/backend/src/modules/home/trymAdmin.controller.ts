// Admin: Trym payments tab on /zrm-workshop (Clerk, /api/home/admin/zrm/trym/*).
//
//   GET  /trym/payments                ?status=&review=1&search=&from=&to=&page=&limit=  list + summary
//   GET  /trym/payments/:id            one payment, with exactly what Trym sent
//   POST /trym/payments/:id/grant      { memberId }  unlock the ZRM course for this member
//   POST /trym/payments/:id/rematch    try email → phone → contact id again
//   POST /trym/payments/:id/review     { note? }  mark as reviewed
//   GET  /trym/rejections              refused webhook calls (reason, time, caller)
//
// Payments arrive via POST /api/pub/trym/zrm-payment (modules/pub/trymZrm.ts).

import type { FastifyReply, FastifyRequest } from 'fastify';
import { buildPaymentListWhere, isUuid, parsePaymentListFilters, type StoredPayment } from '../../lib/trymZrm.js';
import { prismaTrymZrmStore } from '../pub/trymZrm.js';
import { invalidateCache } from '../../lib/cache.js';

const ok = (reply: FastifyReply, data: unknown, meta?: unknown) =>
  reply.header('Cache-Control', 'no-store').send({ success: true, data, ...(meta ? { meta } : {}), error: null });
const fail = (reply: FastifyReply, status: number, error: string) =>
  reply.header('Cache-Control', 'no-store').status(status).send({ success: false, data: null, error });

async function actingAdminId(req: FastifyRequest): Promise<string | null> {
  const admin = await req.server.prisma.admin.findFirst({ where: { clerkId: req.user as any }, select: { id: true } });
  return admin?.id ?? null;
}

const SELECT = `p.id::text AS id, p.transaction_id, p.order_id, p.contact_id, p.first_name, p.last_name, p.email,
  p.phone_raw, p.phone_e164, p.product_name, p.product_ok, p.amount_raw, p.amount, p.currency, p.paid_at_raw,
  p.paid_at, p.needs_review, p.warnings, p.status, p.member_id::text AS member_id, p.granted_at, p.received_at,
  p.reviewed_at, p.admin_note,
  NULLIF(TRIM(COALESCE(m.first_name,'') || ' ' || COALESCE(m.last_name,'')), '') AS member_name, m.member_id AS member_code,
  ga.full_name AS granted_by_name,
  ra.full_name AS reviewed_by_name`;
const FROM = `FROM trym_zrm_payments p
  LEFT JOIN members m ON m.id = p.member_id
  LEFT JOIN admins ga ON ga.id = p.granted_by
  LEFT JOIN admins ra ON ra.id = p.reviewed_by`;

const num = (v: unknown) => (v == null ? null : Number(v));
function toApi(r: any, withRaw = false) {
  return {
    id: r.id,
    transactionId: r.transaction_id,
    orderId: r.order_id,
    contactId: r.contact_id,
    firstName: r.first_name,
    lastName: r.last_name,
    email: r.email,
    phoneRaw: r.phone_raw,
    phone: r.phone_e164,
    productName: r.product_name,
    productOk: r.product_ok,
    amount: num(r.amount),
    amountRaw: r.amount_raw,
    currency: r.currency,
    paidAt: r.paid_at,
    paidAtRaw: r.paid_at_raw,
    receivedAt: r.received_at,
    status: r.status as 'granted' | 'pending' | 'held_product',
    needsReview: !!r.needs_review && !r.reviewed_at,
    warnings: (r.warnings as string[] | null) ?? [],
    member: r.member_id ? { id: r.member_id, name: r.member_name, code: r.member_code } : null,
    grantedAt: r.granted_at,
    grantedByName: r.granted_by_name ?? null,
    reviewedAt: r.reviewed_at,
    reviewedByName: r.reviewed_by_name ?? null,
    adminNote: r.admin_note,
    ...(withRaw ? { raw: r.raw ?? null } : {}),
  };
}

// GET /api/home/admin/zrm/trym/payments
export async function trymAdminListHandler(req: FastifyRequest, reply: FastifyReply) {
  const db = req.server.prisma;
  const f = parsePaymentListFilters((req.query ?? {}) as Record<string, unknown>);
  const { where, params } = buildPaymentListWhere(f);
  const offset = (f.page - 1) * f.limit;
  const [rows, countRows, summaryRows] = await Promise.all([
    db.$queryRawUnsafe<any[]>(
      `SELECT ${SELECT} ${FROM} ${where} ORDER BY p.paid_at DESC, p.received_at DESC
       LIMIT ${f.limit} OFFSET ${offset}`, ...params,
    ),
    db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT COUNT(*) AS n FROM trym_zrm_payments p ${where}`, ...params),
    db.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*) AS total,
         COUNT(*) FILTER (WHERE status = 'granted') AS granted,
         COUNT(*) FILTER (WHERE status = 'pending') AS pending,
         COUNT(*) FILTER (WHERE status = 'held_product') AS held_product,
         COUNT(*) FILTER (WHERE needs_review AND reviewed_at IS NULL) AS needs_review,
         COUNT(*) FILTER (WHERE received_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS today,
         COALESCE(SUM(amount) FILTER (WHERE status <> 'held_product'), 0) AS amount_total,
         MAX(received_at) AS last_received_at
       FROM trym_zrm_payments`,
    ),
  ]);
  const total = Number(countRows[0]?.n ?? 0);
  const s = summaryRows[0] ?? {};
  return ok(reply, rows.map((r) => toApi(r)), {
    total, page: f.page, limit: f.limit, totalPages: Math.max(1, Math.ceil(total / f.limit)),
    summary: {
      total: Number(s.total ?? 0), granted: Number(s.granted ?? 0), pending: Number(s.pending ?? 0),
      heldProduct: Number(s.held_product ?? 0), needsReview: Number(s.needs_review ?? 0), today: Number(s.today ?? 0),
      amountTotal: Number(s.amount_total ?? 0), lastReceivedAt: s.last_received_at ?? null,
    },
  });
}

async function loadOne(req: FastifyRequest, id: string) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${SELECT}, p.raw, p.dedupe_key ${FROM} WHERE p.id = $1::uuid`, id,
  );
  return rows[0] ?? null;
}

// GET /api/home/admin/zrm/trym/payments/:id
export async function trymAdminGetHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  if (!isUuid(req.params.id)) return fail(reply, 400, 'Invalid payment id.');
  const row = await loadOne(req, req.params.id);
  if (!row) return fail(reply, 404, 'Payment not found.');
  return ok(reply, toApi(row, true));
}

/** Unlocks the course for a member from one payment and records which admin did it. */
async function grantFromPayment(req: FastifyRequest, row: any, memberId: string, adminId: string | null) {
  const store = prismaTrymZrmStore(req.server.prisma);
  const stored: StoredPayment = {
    id: row.id, dedupeKey: row.dedupe_key, transactionId: row.transaction_id,
    paidAt: new Date(row.paid_at), contactId: row.contact_id,
  };
  if (!(await store.grantZrm(memberId, stored))) return false;
  await store.markGranted(row.id, memberId);
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE trym_zrm_payments SET granted_by = $2::uuid WHERE id = $1::uuid`, row.id, adminId,
  );
  if (row.contact_id) await store.setMemberContactId(memberId, row.contact_id);
  void invalidateCache(req.server.redis ?? null, `me:${memberId}`);
  return true;
}

// POST /api/home/admin/zrm/trym/payments/:id/grant { memberId }
export async function trymAdminGrantHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: { memberId?: unknown } }>, reply: FastifyReply,
) {
  const memberId = (req.body ?? {}).memberId;
  if (!isUuid(req.params.id)) return fail(reply, 400, 'Invalid payment id.');
  if (!isUuid(memberId)) return fail(reply, 400, 'Choose a member.');
  const row = await loadOne(req, req.params.id);
  if (!row) return fail(reply, 404, 'Payment not found.');
  if (row.status === 'granted') return fail(reply, 409, 'This payment has already unlocked the course for a member.');
  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { id: true } });
  if (!member) return fail(reply, 404, 'Member not found.');
  const adminId = await actingAdminId(req);
  if (!(await grantFromPayment(req, row, memberId, adminId))) {
    return fail(reply, 409, 'No ZRM course is set yet. Link the course on this page first.');
  }
  req.log.info({ paymentId: row.id, memberId, adminId }, 'trym zrm payment: unlocked by admin');
  return ok(reply, toApi(await loadOne(req, row.id)));
}

// POST /api/home/admin/zrm/trym/payments/:id/rematch
export async function trymAdminRematchHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  if (!isUuid(req.params.id)) return fail(reply, 400, 'Invalid payment id.');
  const row = await loadOne(req, req.params.id);
  if (!row) return fail(reply, 404, 'Payment not found.');
  if (row.status === 'granted') return ok(reply, { matched: true, payment: toApi(row) });
  const memberId = await prismaTrymZrmStore(req.server.prisma).findMember({
    email: row.email, phoneE164: row.phone_e164, contactId: row.contact_id,
  });
  if (!memberId) return ok(reply, { matched: false, payment: toApi(row) });
  if (!(await grantFromPayment(req, row, memberId, await actingAdminId(req)))) {
    return fail(reply, 409, 'No ZRM course is set yet. Link the course on this page first.');
  }
  return ok(reply, { matched: true, payment: toApi(await loadOne(req, row.id)) });
}

// POST /api/home/admin/zrm/trym/payments/:id/review { note? }
export async function trymAdminReviewHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: { note?: unknown } }>, reply: FastifyReply,
) {
  if (!isUuid(req.params.id)) return fail(reply, 400, 'Invalid payment id.');
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) || null : null;
  const n = await req.server.prisma.$executeRawUnsafe(
    `UPDATE trym_zrm_payments SET reviewed_at = NOW(), reviewed_by = $2::uuid,
       admin_note = COALESCE($3, admin_note)
     WHERE id = $1::uuid`,
    req.params.id, await actingAdminId(req), note,
  );
  if (!n) return fail(reply, 404, 'Payment not found.');
  return ok(reply, toApi(await loadOne(req, req.params.id)));
}

// GET /api/home/admin/zrm/trym/rejections?limit=
export async function trymAdminRejectionsHandler(req: FastifyRequest, reply: FastifyReply) {
  const limit = Math.min(200, Math.max(1, Math.floor(Number((req.query as any)?.limit) || 50)));
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id::text AS id, received_at, reason, detail, ip, user_agent FROM trym_webhook_rejections
     ORDER BY received_at DESC LIMIT ${limit}`,
  );
  const last24 = await req.server.prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
    `SELECT COUNT(*) AS n FROM trym_webhook_rejections WHERE received_at > NOW() - INTERVAL '24 hours'`,
  );
  return ok(reply, rows.map((r) => ({
    id: r.id, receivedAt: r.received_at, reason: r.reason, detail: r.detail, ip: r.ip, userAgent: r.user_agent,
  })), { last24h: Number(last24[0]?.n ?? 0) });
}
