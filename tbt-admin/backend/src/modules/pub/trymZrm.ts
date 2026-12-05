// POST /api/pub/trym/zrm-payment — Trym's "ZRM payment → unlock course" webhook.
// No session: authenticated by the X-TBT-Secret header (env TRYM_ZRM_SECRET).
// Logic: lib/trymZrm.ts. Table: trym_zrm_payments (TRYM_ZRM_DDL in plugins/prisma.ts).

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { phoneLookupVariants, normalizePhone } from '../../lib/phoneNumber.js';
import {
  attentionReason, checkSecret, claimPendingTrymZrm, needsAttention, parseTrymPayment, processTrymPayment,
  type Logger, type StoredPayment, type TrymZrmStore,
} from '../../lib/trymZrm.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';

type Prisma = any;

const toStored = (r: any): StoredPayment => ({
  id: r.id, transactionId: r.transaction_id ?? null, dedupeKey: r.dedupe_key,
  paidAt: new Date(r.paid_at), contactId: r.contact_id ?? null,
});

export function prismaTrymZrmStore(prisma: Prisma): TrymZrmStore {
  return {
    async insertPayment(p, raw, status) {
      const rows = await prisma.$queryRawUnsafe(
        `INSERT INTO trym_zrm_payments (dedupe_key, transaction_id, order_id, contact_id, first_name, last_name,
           email, phone_raw, phone_e164, product_name, product_ok, amount_raw, amount, currency,
           paid_at_raw, paid_at, needs_review, warnings, raw, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::timestamptz,$17,$18::jsonb,$19::jsonb,$20)
         ON CONFLICT (dedupe_key) DO NOTHING
         RETURNING id::text AS id, dedupe_key, transaction_id, paid_at, contact_id`,
        p.dedupeKey, p.transactionId, p.orderId, p.contactId, p.firstName, p.lastName,
        p.email, p.phoneRaw, p.phoneE164, p.productName, p.productOk, p.amountRaw, p.amount, p.currency,
        p.paidAtRaw, p.paidAt, p.needsReview, JSON.stringify(p.warnings), JSON.stringify(raw ?? {}), status,
      );
      return rows[0] ? toStored(rows[0]) : null;
    },

    async findMember({ email, phoneE164, contactId }) {
      if (email) {
        const r = await prisma.$queryRawUnsafe(
          `SELECT id::text AS id FROM members WHERE LOWER(TRIM(email)) = $1 ORDER BY created_at ASC LIMIT 1`, email,
        );
        if (r[0]) return r[0].id;
      }
      if (phoneE164) {
        const r = await prisma.$queryRawUnsafe(
          `SELECT id::text AS id FROM members WHERE phone = ANY($1::text[]) ORDER BY created_at ASC LIMIT 1`,
          phoneLookupVariants(phoneE164),
        );
        if (r[0]) return r[0].id;
      }
      if (contactId) {
        const r = await prisma.$queryRawUnsafe(
          `SELECT id::text AS id FROM members WHERE trym_contact_id = $1 LIMIT 1`, contactId,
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

    async pendingFor({ email, phoneE164, contactId }) {
      const rows = await prisma.$queryRawUnsafe(
        `SELECT id::text AS id, dedupe_key, transaction_id, paid_at, contact_id FROM trym_zrm_payments
         WHERE status = 'pending' AND member_id IS NULL
           AND (($1::text IS NOT NULL AND email = $1) OR ($2::text IS NOT NULL AND phone_e164 = $2)
                OR ($3::text IS NOT NULL AND contact_id = $3))
         ORDER BY paid_at ASC`,
        email, phoneE164, contactId,
      );
      return rows.map(toStored);
    },
  };
}

const logOf = (l: FastifyInstance['log'] | FastifyRequest['log']): Logger => ({
  info: (o, m) => l.info(o, m), warn: (o, m) => l.warn(o, m), error: (o, m) => l.error(o, m),
});

/** Unlocks any ZRM payment waiting for this member's email/phone. Never throws. */
export async function claimTrymZrmFor(fastify: FastifyInstance, memberId: string): Promise<void> {
  try {
    await claimPendingTrymZrm(prismaTrymZrmStore(fastify.prisma), memberId, logOf(fastify.log));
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
  const parsed = parseTrymPayment(req.body, new Date());
  if (!parsed.ok) {
    await recordRejection(req, 'bad_payload', parsed.error);
    return reply.status(400).send({ ok: false, error: parsed.error });
  }
  try {
    const p = parsed.payment;
    const result = await processTrymPayment(prismaTrymZrmStore(req.server.prisma), p, req.body, logOf(req.log));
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
