// POST /api/pub/trym/zrm-payment — Trym's "ZRM payment → unlock course" webhook.
// No session: authenticated by the X-TBT-Secret header (env TRYM_ZRM_SECRET).
// Logic: lib/trymZrm.ts. Table: trym_zrm_payments (TRYM_ZRM_DDL in plugins/prisma.ts).

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { phoneLookupVariants, normalizePhone } from '../../lib/phoneNumber.js';
import {
  attentionReason, checkSecret, claimPendingTrymZrm, needsAttention, parseTrymPayment, processTrymPayment,
  signupMessage, unlockMessage,
  type Logger, type PaymentEventKind, type StoredPayment, type TrymZrmStore,
} from '../../lib/trymZrm.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import { sendWhatsappMessage } from '../../lib/whatsapp.js';

type Prisma = any;

const toStored = (r: any): StoredPayment => ({
  id: r.id, transactionId: r.transaction_id ?? null, dedupeKey: r.dedupe_key,
  paidAt: new Date(r.paid_at), contactId: r.contact_id ?? null,
});

export interface TrymStoreOptions {
  /** The admin doing this, for the payment's history. */
  adminId?: string | null;
  log?: Logger;
}

export function prismaTrymZrmStore(prisma: Prisma, opts: TrymStoreOptions = {}): TrymZrmStore {
  return {
    async insertPayment(p, raw, status) {
      // A payment already known by any of its ids (webhook vs daily check) is not stored twice.
      const rows = await prisma.$queryRawUnsafe(
        `INSERT INTO trym_zrm_payments (dedupe_key, transaction_id, order_id, contact_id, first_name, last_name,
           email, phone_raw, phone_e164, product_name, product_ok, amount_raw, amount, currency,
           paid_at_raw, paid_at, needs_review, warnings, raw, status, source, alt_ids)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::timestamptz,$17,$18::jsonb,$19::jsonb,$20,$21,$22::text[]
         WHERE NOT EXISTS (SELECT 1 FROM trym_zrm_payments
                            WHERE cardinality($22::text[]) > 0
                              AND (alt_ids && $22::text[] OR transaction_id = ANY($22::text[])))
         ON CONFLICT (dedupe_key) DO NOTHING
         RETURNING id::text AS id, dedupe_key, transaction_id, paid_at, contact_id`,
        p.dedupeKey, p.transactionId, p.orderId, p.contactId, p.firstName, p.lastName,
        p.email, p.phoneRaw, p.phoneE164, p.productName, p.productOk, p.amountRaw, p.amount, p.currency,
        p.paidAtRaw, p.paidAt, p.needsReview, JSON.stringify(p.warnings), JSON.stringify(raw ?? {}), status,
        p.source, p.altIds,
      );
      return rows[0] ? toStored(rows[0]) : null;
    },

    async findMember({ email, phoneE164, contactId }, exclude = []) {
      const ex = `AND NOT (id = ANY($2::uuid[]))`;
      if (email) {
        const r = await prisma.$queryRawUnsafe(
          `SELECT id::text AS id FROM members WHERE LOWER(TRIM(email)) = $1 ${ex} ORDER BY created_at ASC LIMIT 1`,
          email, exclude,
        );
        if (r[0]) return r[0].id;
      }
      if (phoneE164) {
        const r = await prisma.$queryRawUnsafe(
          `SELECT id::text AS id FROM members WHERE phone = ANY($1::text[]) ${ex} ORDER BY created_at ASC LIMIT 1`,
          phoneLookupVariants(phoneE164), exclude,
        );
        if (r[0]) return r[0].id;
      }
      if (contactId) {
        const r = await prisma.$queryRawUnsafe(
          `SELECT id::text AS id FROM members WHERE trym_contact_id = $1 ${ex} LIMIT 1`, contactId, exclude,
        );
        if (r[0]) return r[0].id;
      }
      return null;
    },

    async grantZrm(memberId, p) {
      const s = await prisma.$queryRawUnsafe(`SELECT course_id::text AS course_id FROM zrm_settings WHERE id = 1`);
      const courseId: string | null = s[0]?.course_id ?? null;
      if (!courseId) return false;
      const notes = `Paid via Trym (${p.transactionId ? `txn ${p.transactionId}` : p.dedupeKey.slice(0, 20)}, ${p.paidAt.toISOString()})`;
      // A purchase: active lifetime access, even over an earlier revoke (same as Razorpay).
      await prisma.courseAccess.upsert({
        where: { memberId_courseId: { memberId, courseId } },
        create: { memberId, courseId, accessType: 'lifetime', expiresAt: null, isActive: true, notes },
        update: { accessType: 'lifetime', expiresAt: null, isActive: true, revokedAt: null, revokedBy: null, notes },
      });
      await prisma.courseEnrollment.upsert({
        where: { memberId_courseId: { memberId, courseId } },
        create: { memberId, courseId, progressPercentage: 0 },
        update: {},
      }).catch(() => {});
      return true;
    },

    async markGranted(paymentId, memberId) {
      await prisma.$executeRawUnsafe(
        `UPDATE trym_zrm_payments SET status = 'granted', member_id = $2::uuid, granted_at = NOW()
         WHERE id = $1::uuid`, paymentId, memberId,
      );
    },

    async setMemberContactId(memberId, contactId) {
      await prisma.$executeRawUnsafe(
        `UPDATE members SET trym_contact_id = $2 WHERE id = $1::uuid AND trym_contact_id IS NULL`, memberId, contactId,
      );
    },

    async memberIdentity(memberId) {
      const r = await prisma.$queryRawUnsafe(
        `SELECT email, phone, trym_contact_id FROM members WHERE id = $1::uuid`, memberId,
      );
      if (!r[0]) return null;
      const n = normalizePhone(r[0].phone ?? '');
      const email = typeof r[0].email === 'string' ? r[0].email.trim().toLowerCase() || null : null;
      return { email, phoneE164: n.ok ? n.e164 : null, contactId: r[0].trym_contact_id ?? null };
    },

    async pendingFor({ memberId, email, phoneE164, contactId }) {
      const rows = await prisma.$queryRawUnsafe(
        `SELECT id::text AS id, dedupe_key, transaction_id, paid_at, contact_id FROM trym_zrm_payments
         WHERE status = 'pending' AND member_id IS NULL AND NOT ($4::uuid = ANY(blocked_member_ids))
           AND NOT (warnings ? 'amount_short')
           AND (($1::text IS NOT NULL AND email = $1) OR ($2::text IS NOT NULL AND phone_e164 = $2)
                OR ($3::text IS NOT NULL AND contact_id = $3))
         ORDER BY paid_at ASC`,
        email, phoneE164, contactId, memberId,
      );
      return rows.map(toStored);
    },

    async recordEvent(paymentId, kind, detail = {}) {
      await insertEvent(prisma, paymentId, kind, opts.adminId ?? null, detail);
      if (kind === 'auto_unlocked' || kind === 'claimed' || kind === 'admin_unlocked') {
        void notifyUnlocked(prisma, paymentId, opts.log);
      } else if (kind === 'waiting') {
        void notifySignup(prisma, paymentId, opts.log);
      }
    },
  };
}

/** One line of a payment's history. Never throws: history must not block an unlock. */
export async function insertEvent(
  prisma: Prisma, paymentId: string, kind: PaymentEventKind, adminId: string | null, detail: Record<string, unknown> = {},
) {
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO trym_payment_events (payment_id, kind, admin_id, detail) VALUES ($1::uuid, $2, $3::uuid, $4::jsonb)`,
      paymentId, kind, adminId, JSON.stringify(detail),
    );
  } catch { /* history is best effort */ }
}

async function whatsappEnabled(prisma: Prisma): Promise<boolean> {
  const r = await prisma.$queryRawUnsafe(`SELECT trym_whatsapp_enabled AS on FROM zrm_settings WHERE id = 1`);
  return r[0]?.on === true;
}

/**
 * Sends one WhatsApp: claims the send on the payment first (so it goes once),
 * gives the claim back if sending fails. Only when switched on in the tab.
 */
async function sendOnce(
  prisma: Prisma, paymentId: string, column: 'unlock_notified_at' | 'signup_notified_at',
  build: (row: any) => { phone: string | null; text: string } | null, log?: Logger,
) {
  try {
    if (!(await whatsappEnabled(prisma))) return;
    const claimed = await prisma.$queryRawUnsafe(
      `UPDATE trym_zrm_payments p SET ${column} = NOW() WHERE p.id = $1::uuid AND p.${column} IS NULL
       RETURNING p.first_name, p.phone_e164,
         (SELECT m.first_name FROM members m WHERE m.id = p.member_id) AS member_first_name,
         (SELECT m.phone FROM members m WHERE m.id = p.member_id) AS member_phone`,
      paymentId,
    );
    if (!claimed[0]) return;
    const msg = build(claimed[0]);
    const ok = msg?.phone ? await sendWhatsappMessage(msg.phone, msg.text).catch(() => false) : false;
    if (!ok) {
      await prisma.$executeRawUnsafe(`UPDATE trym_zrm_payments SET ${column} = NULL WHERE id = $1::uuid`, paymentId);
    }
    await insertEvent(prisma, paymentId, ok ? 'whatsapp_sent' : 'whatsapp_failed', null, {
      message: column === 'unlock_notified_at' ? 'unlocked' : 'create_account',
      ...(msg?.phone ? {} : { reason: 'no_phone' }),
    });
  } catch (err) {
    log?.error({ err, paymentId }, 'trym zrm whatsapp failed');
  }
}

export const notifyUnlocked = (prisma: Prisma, paymentId: string, log?: Logger) =>
  sendOnce(prisma, paymentId, 'unlock_notified_at', (r) => ({
    phone: r.member_phone || r.phone_e164,
    text: unlockMessage(r.member_first_name || r.first_name, env.USER_WEB_URL.replace(/\/$/, '')),
  }), log);

export const notifySignup = (prisma: Prisma, paymentId: string, log?: Logger) =>
  sendOnce(prisma, paymentId, 'signup_notified_at', (r) => ({
    phone: r.phone_e164,
    text: signupMessage(r.first_name, env.USER_WEB_URL.replace(/\/$/, '')),
  }), log);

/** The ZRM price set on the Trym payments tab, or null (then ZRM_EXPECTED_AMOUNT). */
export async function expectedZrmAmount(prisma: Prisma): Promise<number | null> {
  try {
    const r = await prisma.$queryRawUnsafe(`SELECT trym_expected_amount AS a FROM zrm_settings WHERE id = 1`);
    return r[0]?.a == null ? null : Number(r[0].a);
  } catch {
    return null;
  }
}

export const logOf = (l: FastifyInstance['log'] | FastifyRequest['log']): Logger => ({
  info: (o, m) => l.info(o, m), warn: (o, m) => l.warn(o, m), error: (o, m) => l.error(o, m),
});

/** Unlocks any ZRM payment waiting for this member's email/phone. Never throws. */
export async function claimTrymZrmFor(fastify: FastifyInstance, memberId: string): Promise<void> {
  try {
    await claimPendingTrymZrm(prismaTrymZrmStore(fastify.prisma, { log: logOf(fastify.log) }), memberId, logOf(fastify.log));
  } catch (err) {
    fastify.log.error({ err, memberId }, 'trym zrm claim failed');
  }
}

/**
 * Logs a refused webhook call for the admin "Refused requests" list — reason,
 * time, caller IP and user agent; never the secret or the body. At most 30 a
 * minute are kept, so a flood can't fill the table.
 */
async function recordRejection(req: FastifyRequest, reason: string, detail: string | null) {
  try {
    const fwd = req.headers['x-forwarded-for'];
    const ip = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim() || req.ip || null;
    const ua = String(req.headers['user-agent'] ?? '').slice(0, 200) || null;
    await req.server.prisma.$executeRawUnsafe(
      `INSERT INTO trym_webhook_rejections (reason, detail, ip, user_agent)
       SELECT $1, $2, $3, $4
       WHERE (SELECT COUNT(*) FROM trym_webhook_rejections WHERE received_at > NOW() - INTERVAL '1 minute') < 30`,
      reason, detail, ip, ua,
    );
  } catch (err) {
    req.log.warn({ err }, 'trym zrm webhook: could not log rejection');
  }
}

export async function trymZrmPaymentHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'no-store');
  const verdict = checkSecret(req.headers['x-tbt-secret'], env.TRYM_ZRM_SECRET);
  if (verdict !== 'ok') {
    if (verdict === 'not_configured') req.log.warn('trym zrm webhook: TRYM_ZRM_SECRET is not set — rejecting');
    await recordRejection(req, verdict, null);
    return reply.status(401).send({ ok: false, error: 'Unauthorized' });
  }
  const parsed = parseTrymPayment(req.body, new Date(), { expectedAmount: await expectedZrmAmount(req.server.prisma) });
  if (!parsed.ok) {
    await recordRejection(req, 'bad_payload', parsed.error);
    return reply.status(400).send({ ok: false, error: parsed.error });
  }
  try {
    const p = parsed.payment;
    const result = await processTrymPayment(
      prismaTrymZrmStore(req.server.prisma, { log: logOf(req.log) }), p, req.body, logOf(req.log),
    );
    if (result.outcome !== 'duplicate') {
      req.server.io?.to('admin').emit('admin:trym_zrm_payment', { paymentId: result.paymentId, outcome: result.outcome });
      if (needsAttention(result, p)) {
        const who = [p.firstName, p.lastName].filter(Boolean).join(' ') || 'A buyer';
        void createAdminNotification(req.server.prisma, {
          title: 'Trym payment needs attention',
          body: `${who} paid${p.amount != null ? ` ₹${p.amount}` : ''} for ZRM: ${attentionReason(result, p)}.`,
          type: 'trym_zrm_payment',
          metadata: { paymentId: result.paymentId, outcome: result.outcome },
        });
      }
    }
    return reply.send({ ok: true, result: result.outcome });
  } catch (err) {
    req.log.error({ err, dedupeKey: parsed.payment.dedupeKey }, 'trym zrm webhook failed');
    return reply.status(500).send({ ok: false, error: 'Could not record the payment' });
  }
}
