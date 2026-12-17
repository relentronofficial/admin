// Admin: Trym payments tab on /zrm-workshop (Clerk, /api/home/admin/zrm/trym/*).
//
//   GET  /trym/payments                ?status=&review=1&search=&from=&to=&page=&limit=  list + summary
//   GET  /trym/payments/:id            one payment, with exactly what Trym sent
//   POST /trym/payments/:id/grant      { memberId }  unlock the ZRM course for this member
//   POST /trym/payments/:id/rematch    try email → phone → contact id again
//   POST /trym/payments/:id/review     { note? }  mark as reviewed
//   GET  /trym/rejections              refused webhook calls (reason, time, caller)
//   GET  /trym/payments/export.csv     the filtered list as CSV (max 5000 rows)
//   GET  /trym/payments/:id/suggestions  members who look like the buyer
//   POST /trym/payments/:id/create-member { firstName, lastName?, email, phone }  new pending member + unlock
//   POST /trym/payments/:id/undo       { reason }  take the unlock back; payment waits again
//   GET  /trym/daily?days=30           payments per IST day
//   POST /trym/check                   ask Trym now for payments the webhook missed
//   PUT  /trym/settings                { expectedAmount?, whatsappEnabled? }
//
// Payments arrive via POST /api/pub/trym/zrm-payment (modules/pub/trymZrm.ts).

import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  OVERDUE_HOURS, ZRM_EXPECTED_AMOUNT, buildPaymentListWhere, istStamp, isUuid, normEmail, normPhone, paidAtHasTime,
  parsePaymentListFilters, rankSuggestions, toCsv, webhookHealth, type StoredPayment,
} from '../../lib/trymZrm.js';
import { insertEvent, logOf, prismaTrymZrmStore } from '../pub/trymZrm.js';
import { invalidateCache } from '../../lib/cache.js';
import { env } from '../../config/env.js';
import { runTrymCheck } from './trymCheck.js';
import { phoneLookupVariants } from '../../lib/phoneNumber.js';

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
  p.reviewed_at, p.admin_note, p.source, p.blocked_member_ids::text[] AS blocked_member_ids,
  (p.status = 'pending' AND p.received_at < NOW() - INTERVAL '${OVERDUE_HOURS} hours') AS overdue,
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
    source: (r.source ?? 'webhook') as 'webhook' | 'trym_check',
    overdue: !!r.overdue,
    blockedMemberIds: (r.blocked_member_ids as string[] | null) ?? [],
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
         MAX(received_at) FILTER (WHERE source = 'webhook') AS last_received_at,
         COUNT(*) FILTER (WHERE warnings ? 'amount_unexpected') AS amount_unexpected,
         COUNT(*) FILTER (WHERE status = 'pending' AND received_at < NOW() - INTERVAL '${OVERDUE_HOURS} hours') AS overdue,
         COUNT(*) FILTER (WHERE source = 'trym_check') AS found_by_check,
         (SELECT COUNT(*) FROM trym_webhook_rejections WHERE received_at > NOW() - INTERVAL '1 hour') AS refused_last_hour
       FROM trym_zrm_payments`,
    ),
  ]);
  const settings = await loadSettings(req);
  const total = Number(countRows[0]?.n ?? 0);
  const s = summaryRows[0] ?? {};
  return ok(reply, rows.map((r) => toApi(r)), {
    total, page: f.page, limit: f.limit, totalPages: Math.max(1, Math.ceil(total / f.limit)),
    summary: {
      total: Number(s.total ?? 0), granted: Number(s.granted ?? 0), pending: Number(s.pending ?? 0),
      heldProduct: Number(s.held_product ?? 0), needsReview: Number(s.needs_review ?? 0), today: Number(s.today ?? 0),
      amountTotal: Number(s.amount_total ?? 0), lastReceivedAt: s.last_received_at ?? null,
      amountUnexpected: Number(s.amount_unexpected ?? 0), overdue: Number(s.overdue ?? 0),
      foundByCheck: Number(s.found_by_check ?? 0),
    },
    health: webhookHealth({
      lastReceivedAt: s.last_received_at ? new Date(s.last_received_at) : null,
      refusedLastHour: Number(s.refused_last_hour ?? 0), now: new Date(),
    }),
    settings,
  });
}

async function loadSettings(req: FastifyRequest) {
  const r = (await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT trym_expected_amount, trym_whatsapp_enabled, trym_check_last_at, trym_check_last_result
       FROM zrm_settings WHERE id = 1`,
  ).catch(() => []))[0] ?? {};
  return {
    expectedAmount: r.trym_expected_amount == null ? ZRM_EXPECTED_AMOUNT : Number(r.trym_expected_amount),
    whatsappEnabled: r.trym_whatsapp_enabled === true,
    apiKeySet: !!env.TRYM_API_KEY,
    lastCheckAt: r.trym_check_last_at ?? null,
    lastCheck: r.trym_check_last_result ?? null,
  };
}

async function loadOne(req: FastifyRequest, id: string) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${SELECT}, p.raw, p.dedupe_key ${FROM} WHERE p.id = $1::uuid`, id,
  );
  return rows[0] ?? null;
}

async function loadEvents(req: FastifyRequest, id: string) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT e.id::text AS id, e.at, e.kind, e.detail, a.full_name AS admin_name,
            NULLIF(TRIM(COALESCE(m.first_name,'') || ' ' || COALESCE(m.last_name,'')), '') AS member_name
       FROM trym_payment_events e
       LEFT JOIN admins a ON a.id = e.admin_id
       LEFT JOIN members m ON m.id::text = e.detail->>'memberId'
      WHERE e.payment_id = $1::uuid ORDER BY e.at ASC, e.id`, id,
  );
  return rows.map((r) => ({
    id: r.id, at: r.at, kind: r.kind, detail: r.detail ?? {}, adminName: r.admin_name ?? null, memberName: r.member_name ?? null,
  }));
}

const storeFor = (req: FastifyRequest, adminId: string | null) =>
  prismaTrymZrmStore(req.server.prisma, { adminId, log: logOf(req.log) });

// GET /api/home/admin/zrm/trym/payments/:id
export async function trymAdminGetHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  if (!isUuid(req.params.id)) return fail(reply, 400, 'Invalid payment id.');
  const row = await loadOne(req, req.params.id);
  if (!row) return fail(reply, 404, 'Payment not found.');
  return ok(reply, { ...toApi(row, true), events: await loadEvents(req, row.id) });
}

/** Unlocks the course for a member from one payment and records which admin did it. */
async function grantFromPayment(
  req: FastifyRequest, row: any, memberId: string, adminId: string | null, via: string,
) {
  const store = storeFor(req, adminId);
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
  await store.recordEvent(row.id, 'admin_unlocked', { memberId, via });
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
  if (!(await grantFromPayment(req, row, memberId, adminId, 'chosen'))) {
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
  const adminId = await actingAdminId(req);
  const memberId = await storeFor(req, adminId).findMember({
    email: row.email, phoneE164: row.phone_e164, contactId: row.contact_id,
  }, row.blocked_member_ids ?? []);
  if (!memberId) {
    await insertEvent(req.server.prisma, row.id, 'rematched', adminId, { matched: false });
    return ok(reply, { matched: false, payment: toApi(row) });
  }
  if (!(await grantFromPayment(req, row, memberId, adminId, 'rematch'))) {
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
  const adminId = await actingAdminId(req);
  const n = await req.server.prisma.$executeRawUnsafe(
    `UPDATE trym_zrm_payments SET reviewed_at = NOW(), reviewed_by = $2::uuid,
       admin_note = COALESCE($3, admin_note)
     WHERE id = $1::uuid`,
    req.params.id, adminId, note,
  );
  if (!n) return fail(reply, 404, 'Payment not found.');
  await insertEvent(req.server.prisma, req.params.id, 'reviewed', adminId, note ? { note } : {});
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

// GET /api/home/admin/zrm/trym/payments/export.csv — same filters as the list.
export async function trymAdminExportHandler(req: FastifyRequest, reply: FastifyReply) {
  const f = parsePaymentListFilters((req.query ?? {}) as Record<string, unknown>);
  const { where, params } = buildPaymentListWhere(f);
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${SELECT} ${FROM} ${where} ORDER BY p.paid_at DESC LIMIT 5000`, ...params,
  );
  const STATUS: Record<string, string> = { granted: 'Unlocked', pending: 'Waiting for member', held_product: 'Wrong product' };
  const csv = toCsv(
    ['Paid at (IST)', 'Received at (IST)', 'Status', 'Buyer', 'Email', 'Phone', 'Amount', 'Currency', 'Product',
      'Transaction ID', 'Order ID', 'Member', 'Member code', 'Unlocked at (IST)', 'Unlocked by', 'Source',
      'Warnings', 'Reviewed at (IST)', 'Reviewed by', 'Admin note'],
    rows.map((r) => [
      paidAtHasTime(r.paid_at_raw) ? istStamp(r.paid_at) : istStamp(r.paid_at).slice(0, 10),
      istStamp(r.received_at), STATUS[r.status] ?? r.status,
      [r.first_name, r.last_name].filter(Boolean).join(' '), r.email, r.phone_e164 ?? r.phone_raw,
      r.amount == null ? '' : Number(r.amount).toFixed(2), r.currency, r.product_name, r.transaction_id, r.order_id,
      r.member_name, r.member_code, istStamp(r.granted_at), r.granted_by_name,
      r.source === 'trym_check' ? 'Daily check' : 'Webhook', ((r.warnings as string[]) ?? []).join(' '),
      istStamp(r.reviewed_at), r.reviewed_by_name, r.admin_note,
    ]),
  );
  return reply
    .header('Cache-Control', 'no-store')
    .header('Content-Type', 'text/csv; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="trym-payments-${istStamp(new Date()).slice(0, 10)}.csv"`)
    .send('﻿' + csv);
}

// GET /api/home/admin/zrm/trym/payments/:id/suggestions
export async function trymAdminSuggestionsHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  if (!isUuid(req.params.id)) return fail(reply, 400, 'Invalid payment id.');
  const row = await loadOne(req, req.params.id);
  if (!row) return fail(reply, 404, 'Payment not found.');
  const digits = String(row.phone_e164 ?? row.phone_raw ?? '').replace(/\D/g, '');
  const local = String(row.email ?? '').split('@')[0].toLowerCase();
  const candidates = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id::text AS id, first_name, last_name, email, phone, member_id AS member_code, status::text AS status
       FROM members
      WHERE deleted_at IS NULL AND NOT (id = ANY($6::uuid[]))
        AND (($1 <> '' AND regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') LIKE '%' || $1)
          OR ($2 <> '' AND LOWER(split_part(COALESCE(email,''), '@', 1)) LIKE '%' || $2 || '%')
          OR ($3 <> '' AND LOWER(COALESCE(email,'')) = $3)
          OR ($4 <> '' AND LOWER(first_name) = $4)
          OR ($5 <> '' AND LOWER(COALESCE(last_name,'')) = $5))
      LIMIT 60`,
    digits.length >= 7 ? digits.slice(-7) : '', local.length >= 4 ? local.replace(/[\\%_]/g, '') : '',
    String(row.email ?? '').toLowerCase(), String(row.first_name ?? '').trim().toLowerCase(),
    String(row.last_name ?? '').trim().toLowerCase(), row.blocked_member_ids ?? [],
  );
  const ranked = rankSuggestions(
    { firstName: row.first_name, lastName: row.last_name, email: row.email, phoneE164: row.phone_e164 },
    candidates.map((c) => ({
      id: c.id, firstName: c.first_name, lastName: c.last_name, email: c.email, phone: c.phone,
      memberCode: c.member_code, status: c.status,
    })),
  );
  return ok(reply, ranked);
}

// POST /api/home/admin/zrm/trym/payments/:id/create-member
export async function trymAdminCreateMemberHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: Record<string, unknown> }>, reply: FastifyReply,
) {
  if (!isUuid(req.params.id)) return fail(reply, 400, 'Invalid payment id.');
  const row = await loadOne(req, req.params.id);
  if (!row) return fail(reply, 404, 'Payment not found.');
  if (row.status === 'granted') return fail(reply, 409, 'This payment has already unlocked the course for a member.');
  const b = req.body ?? {};
  const firstName = String(b.firstName ?? row.first_name ?? '').trim().slice(0, 100);
  const lastName = String(b.lastName ?? row.last_name ?? '').trim().slice(0, 100) || null;
  const email = normEmail(b.email ?? row.email);
  const phone = normPhone(b.phone ?? row.phone_e164 ?? row.phone_raw);
  if (!firstName) return fail(reply, 400, 'Enter a first name.');
  if (!email) return fail(reply, 400, 'Enter a valid email.');
  if (!phone) return fail(reply, 400, 'Enter a valid phone number.');
  const db = req.server.prisma;
  const clash = await db.$queryRawUnsafe<any[]>(
    // Every stored format of the phone, so a legacy "98765 43210" row is found too.
    `SELECT id::text AS id, (LOWER(email) = $1) AS by_email FROM members WHERE LOWER(email) = $1 OR phone = ANY($2::text[]) LIMIT 1`,
    email, phoneLookupVariants(phone),
  );
  if (clash[0]) {
    return fail(reply, 409, clash[0].by_email
      ? 'A member with this email already exists: choose them under "Unlock for a member".'
      : 'A member with this phone already exists: choose them under "Unlock for a member".');
  }
  const adminId = await actingAdminId(req);
  let member: { id: string } | null = null;
  for (let attempt = 0; attempt < 5 && !member; attempt++) {
    try {
      member = await db.member.create({
        data: {
          firstName, lastName, email, phone, status: 'pending' as any,
          memberId: `TBT-${Math.floor(1000 + Math.random() * 9000)}`,
          ...(adminId ? { creator: { connect: { id: adminId } } } : {}),
        } as any,
        select: { id: true },
      });
    } catch (err: any) {
      const target: string[] = err?.meta?.target ?? [];
      if (err?.code === 'P2002' && (target.includes('member_id') || target.includes('memberId'))) continue;
      if (err?.code === 'P2002') return fail(reply, 409, 'A member with this email or phone already exists.');
      throw err;
    }
  }
  if (!member) return fail(reply, 500, 'Could not create the member, try again.');
  await insertEvent(db, row.id, 'member_created', adminId, { memberId: member.id });
  if (row.contact_id) await storeFor(req, adminId).setMemberContactId(member.id, row.contact_id);
  if (!(await grantFromPayment(req, row, member.id, adminId, 'new_member'))) {
    return fail(reply, 409, 'Member created, but no ZRM course is set yet. Link the course on this page, then unlock.');
  }
  req.log.info({ paymentId: row.id, memberId: member.id, adminId }, 'trym zrm payment: member created and unlocked');
  return ok(reply, { memberId: member.id, payment: toApi(await loadOne(req, row.id)) });
}

// POST /api/home/admin/zrm/trym/payments/:id/undo { reason }
export async function trymAdminUndoHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: { reason?: unknown } }>, reply: FastifyReply,
) {
  if (!isUuid(req.params.id)) return fail(reply, 400, 'Invalid payment id.');
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
  if (reason.length < 3) return fail(reply, 400, 'Say why the unlock is being taken back.');
  const db = req.server.prisma;
  const row = await loadOne(req, req.params.id);
  if (!row) return fail(reply, 404, 'Payment not found.');
  if (row.status !== 'granted' || !row.member_id) return fail(reply, 409, 'This payment has not unlocked the course for anyone.');
  const memberId: string = row.member_id;
  const adminId = await actingAdminId(req);

  // Access is removed only when it came from Trym and no other Trym payment still covers it.
  const s = await db.$queryRawUnsafe<{ course_id: string | null }[]>(`SELECT course_id::text AS course_id FROM zrm_settings WHERE id = 1`);
  const courseId = s[0]?.course_id ?? null;
  let accessRemoved = false;
  let accessKeptReason: string | null = null;
  if (courseId) {
    const others = await db.$queryRawUnsafe<{ n: number }[]>(
      `SELECT COUNT(*)::int AS n FROM trym_zrm_payments WHERE member_id = $1::uuid AND status = 'granted' AND id <> $2::uuid`,
      memberId, row.id,
    );
    const access = await db.courseAccess.findUnique({
      where: { memberId_courseId: { memberId, courseId } }, select: { id: true, isActive: true, notes: true },
    });
    if (Number(others[0]?.n ?? 0) > 0) accessKeptReason = 'another Trym payment covers this member';
    else if (access?.isActive && !(access.notes ?? '').startsWith('Paid via Trym')) {
      accessKeptReason = 'the member has this course from another payment or grant';
    } else if (access?.isActive) {
      await db.courseAccess.update({
        where: { id: access.id },
        data: { isActive: false, revokedAt: new Date(), notes: `${access.notes ?? ''} | Unlock undone: ${reason}`.slice(0, 1000) } as any,
      });
      accessRemoved = true;
    }
  }
  await db.$executeRawUnsafe(
    `UPDATE trym_zrm_payments
        SET status = 'pending', member_id = NULL, granted_at = NULL, granted_by = NULL,
            blocked_member_ids = array_append(blocked_member_ids, $2::uuid), unlock_notified_at = NULL
      WHERE id = $1::uuid`,
    row.id, memberId,
  );
  await insertEvent(db, row.id, 'undone', adminId, { memberId, reason, accessRemoved, accessKeptReason });
  void invalidateCache(req.server.redis ?? null, `me:${memberId}`);
  req.log.info({ paymentId: row.id, memberId, adminId, accessRemoved }, 'trym zrm payment: unlock undone');
  return ok(reply, { accessRemoved, accessKeptReason, payment: toApi(await loadOne(req, row.id)) });
}

// GET /api/home/admin/zrm/trym/daily?days=30
export async function trymAdminDailyHandler(req: FastifyRequest, reply: FastifyReply) {
  const days = Math.min(90, Math.max(7, Math.floor(Number((req.query as any)?.days) || 30)));
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `WITH d AS (
       SELECT generate_series((NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($1::int - 1), (NOW() AT TIME ZONE 'Asia/Kolkata')::date, '1 day')::date AS day
     )
     SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
            COUNT(p.id) FILTER (WHERE p.status = 'granted')::int AS granted,
            COUNT(p.id) FILTER (WHERE p.status = 'pending')::int AS pending,
            COUNT(p.id) FILTER (WHERE p.status = 'held_product')::int AS held,
            COALESCE(SUM(p.amount) FILTER (WHERE p.status <> 'held_product'), 0) AS amount
       FROM d LEFT JOIN trym_zrm_payments p ON (p.paid_at AT TIME ZONE 'Asia/Kolkata')::date = d.day
      GROUP BY d.day ORDER BY d.day`,
    days,
  );
  return ok(reply, rows.map((r) => ({
    day: r.day, granted: r.granted, pending: r.pending, held: r.held, amount: Number(r.amount ?? 0),
  })));
}

// POST /api/home/admin/zrm/trym/check
export async function trymAdminCheckHandler(req: FastifyRequest, reply: FastifyReply) {
  if (!env.TRYM_API_KEY) return fail(reply, 409, 'The Trym key (TRYM_API_KEY) is not set up yet.');
  const result = await runTrymCheck(req.server, new Date(), 7);
  if (!result.ok) return fail(reply, 502, result.error ?? 'The check failed.');
  return ok(reply, result);
}

// PUT /api/home/admin/zrm/trym/settings { expectedAmount?, whatsappEnabled? }
export async function trymAdminSettingsHandler(
  req: FastifyRequest<{ Body: { expectedAmount?: unknown; whatsappEnabled?: unknown } }>, reply: FastifyReply,
) {
  const b = req.body ?? {};
  const sets: string[] = [];
  const params: unknown[] = [];
  if (b.expectedAmount !== undefined) {
    const a = Number(b.expectedAmount);
    if (!Number.isFinite(a) || a <= 0 || a > 1_000_000) return fail(reply, 400, 'Enter the price in rupees, e.g. 588.82.');
    params.push(Math.round(a * 100) / 100);
    sets.push(`trym_expected_amount = $${params.length}`);
  }
  if (b.whatsappEnabled !== undefined) {
    if (typeof b.whatsappEnabled !== 'boolean') return fail(reply, 400, 'whatsappEnabled must be true or false.');
    params.push(b.whatsappEnabled);
    sets.push(`trym_whatsapp_enabled = $${params.length}`);
  }
  if (!sets.length) return fail(reply, 400, 'Nothing to change.');
  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO zrm_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,
  );
  await req.server.prisma.$executeRawUnsafe(`UPDATE zrm_settings SET ${sets.join(', ')} WHERE id = 1`, ...params);
  req.log.info({ adminId: await actingAdminId(req), changes: Object.keys(b) }, 'trym settings changed');
  return ok(reply, await loadSettings(req));
}
