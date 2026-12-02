/**
 * WhatsApp copies of a group's scheduled messages — admin side.
 *   GET  /api/chat-groups/admin/:id/whatsapp                                   on/off, recipients, per-message status
 *   PUT  /api/chat-groups/admin/:id/whatsapp { enabled }                        turn copies on or off
 *   POST /api/chat-groups/admin/:id/scheduled-messages/:scheduleId/whatsapp-now send today's copy of one message
 * The sending itself is jobs/whatsappGroupCopy.ts.
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { istDateOf } from '../../lib/chatScheduleLogic.js';
import { templateBodyFor } from '../../lib/whatsappGroupCopyLogic.js';
import { countWhatsappRecipients, queueWhatsappCopies } from '../../jobs/whatsappGroupCopy.js';

function ok<T>(reply: FastifyReply, data: T) {
  return reply.send({ success: true, data, error: null });
}
function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.status(status).send({ success: false, data: null, error: { code, message } });
}

type Params = { id: string };

export async function adminGetWhatsappCopyHandler(req: FastifyRequest<{ Params: Params }>, reply: FastifyReply) {
  const prisma = req.server.prisma;
  const groupId = req.params.id;
  const g = await prisma.$queryRawUnsafe<Array<{ whatsapp_copy: boolean }>>(
    `SELECT whatsapp_copy FROM chat_groups WHERE id = $1::uuid AND is_deleted = false`,
    groupId,
  );
  if (!g[0]) return fail(reply, 404, 'NOT_FOUND', 'Group not found.');

  const templates = await prisma.$queryRawUnsafe<Array<{
    id: string; body: string; status: string | null; reason: string | null; template_name: string | null; category: string | null;
  }>>(
    `SELECT s.id, s.body, t.status, t.reason, t.template_name, t.category
     FROM chat_group_scheduled_messages s
     LEFT JOIN whatsapp_group_templates t ON t.schedule_id = s.id
     WHERE s.group_id = $1::uuid`,
    groupId,
  );
  // Counts for each message's latest WhatsApp run.
  const runs = await prisma.$queryRawUnsafe<Array<{
    schedule_id: string; run_date: string; status: string; delivery_status: string | null; n: number;
  }>>(
    `SELECT w.schedule_id, to_char(w.run_date, 'YYYY-MM-DD') AS run_date, w.status, w.delivery_status, COUNT(*)::int AS n
     FROM whatsapp_group_sends w
     WHERE w.group_id = $1::uuid
       AND w.run_date = (SELECT MAX(x.run_date) FROM whatsapp_group_sends x WHERE x.schedule_id = w.schedule_id)
     GROUP BY w.schedule_id, w.run_date, w.status, w.delivery_status`,
    groupId,
  );
  const errors = await prisma.$queryRawUnsafe<Array<{ schedule_id: string; error: string }>>(
    `SELECT DISTINCT ON (schedule_id) schedule_id, error FROM whatsapp_group_sends
     WHERE group_id = $1::uuid AND status IN ('failed', 'missed') AND error IS NOT NULL
     ORDER BY schedule_id, created_at DESC`,
    groupId,
  );
  const errorOf = new Map(errors.map((e) => [e.schedule_id, e.error]));

  const messages = templates.map((t) => {
    const mine = runs.filter((r) => r.schedule_id === t.id);
    const counts = { queued: 0, sending: 0, sent: 0, failed: 0, missed: 0 } as Record<string, number>;
    // What WhatsApp did with the ones zacx accepted.
    const delivery = { pending: 0, delivered: 0, read: 0, failed: 0 };
    for (const r of mine) {
      counts[r.status] = (counts[r.status] ?? 0) + r.n;
      if (r.status !== 'sent') continue;
      if (r.delivery_status === 'read') delivery.read += r.n;
      else if (r.delivery_status === 'delivered') delivery.delivered += r.n;
      else if (r.delivery_status === 'failed') delivery.failed += r.n;
      else delivery.pending += r.n;
    }
    const body = templateBodyFor(t.body);
    return {
      scheduleId: t.id,
      /** NONE = not made yet (it is made within a minute once copies are on). */
      templateStatus: t.status ?? (body.ok ? 'NONE' : 'TOO_LONG'),
      templateReason: t.reason ?? (body.ok ? null : body.reason),
      templateName: t.template_name || null,
      /** WhatsApp's category: UTILITY, or MARKETING when WhatsApp moved it (limited delivery). */
      templateCategory: t.category ?? null,
      delivery,
      lastRunDate: mine[0]?.run_date ?? null,
      counts,
      lastError: errorOf.get(t.id) ?? null,
    };
  });

  return ok(reply, {
    enabled: g[0].whatsapp_copy,
    configured: !!(env.WABA_ACCESS_TOKEN && env.WABA_FROM_NUMBER),
    recipients: await countWhatsappRecipients(prisma, groupId),
    messages,
  });
}

export async function adminSetWhatsappCopyHandler(
  req: FastifyRequest<{ Params: Params; Body: { enabled?: unknown } }>,
  reply: FastifyReply,
) {
  if (typeof req.body?.enabled !== 'boolean') return fail(reply, 400, 'VALIDATION_ERROR', 'enabled must be true or false.');
  const n = await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_groups SET whatsapp_copy = $2 WHERE id = $1::uuid AND is_deleted = false`,
    req.params.id,
    req.body.enabled,
  );
  if (!n) return fail(reply, 404, 'NOT_FOUND', 'Group not found.');
  if (!req.body.enabled) {
    // Turning off also stops copies that were still waiting.
    await req.server.prisma.$executeRawUnsafe(
      `UPDATE whatsapp_group_sends SET status = 'missed', error = 'WhatsApp copies were turned off.'
       WHERE group_id = $1::uuid AND status = 'queued'`,
      req.params.id,
    );
  }
  return ok(reply, { enabled: req.body.enabled });
}

export async function adminSendWhatsappNowHandler(
  req: FastifyRequest<{ Params: Params & { scheduleId: string } }>,
  reply: FastifyReply,
) {
  const prisma = req.server.prisma;
  const { id: groupId, scheduleId } = req.params;
  const rows = await prisma.$queryRawUnsafe<Array<{ body: string; whatsapp_copy: boolean }>>(
    `SELECT s.body, g.whatsapp_copy FROM chat_group_scheduled_messages s
     JOIN chat_groups g ON g.id = s.group_id AND g.is_deleted = false
     WHERE s.id = $1::uuid AND s.group_id = $2::uuid`,
    scheduleId,
    groupId,
  );
  if (!rows[0]) return fail(reply, 404, 'NOT_FOUND', 'Scheduled message not found.');
  if (!rows[0].whatsapp_copy) return fail(reply, 409, 'WHATSAPP_OFF', 'Turn on WhatsApp copies for this group first.');
  const body = templateBodyFor(rows[0].body);
  if (!body.ok) return fail(reply, 422, 'TOO_LONG', body.reason);
  const queued = await queueWhatsappCopies(prisma, scheduleId, groupId, istDateOf(new Date()));
  return ok(reply, { queued });
}

/**
 * Who got a message's WhatsApp copy on a day (default: its latest day), worst
 * first, so the admin can see which members it did not reach.
 */
export async function adminListWhatsappSendsHandler(
  req: FastifyRequest<{ Params: Params & { scheduleId: string }; Querystring: { date?: string } }>,
  reply: FastifyReply,
) {
  const { id: groupId, scheduleId } = req.params;
  const date = req.query?.date;
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return fail(reply, 400, 'VALIDATION_ERROR', 'date must be YYYY-MM-DD.');
  }
  const rows = await req.server.prisma.$queryRawUnsafe<Array<{
    member_id: string; name: string | null; phone: string; status: string;
    delivery_status: string | null; error: string | null; sent_at: Date | null; run_date: string;
  }>>(
    `SELECT w.member_id, NULLIF(TRIM(CONCAT_WS(' ', m.first_name, m.last_name)), '') AS name, w.phone, w.status,
            w.delivery_status, w.error, w.sent_at, to_char(w.run_date, 'YYYY-MM-DD') AS run_date
     FROM whatsapp_group_sends w
     LEFT JOIN members m ON m.id = w.member_id
     WHERE w.schedule_id = $1::uuid AND w.group_id = $2::uuid
       AND w.run_date = COALESCE($3::date,
         (SELECT MAX(x.run_date) FROM whatsapp_group_sends x WHERE x.schedule_id = $1::uuid))
     ORDER BY CASE
       WHEN w.status IN ('failed', 'missed') OR w.delivery_status = 'failed' THEN 0
       WHEN w.status IN ('queued', 'sending') OR w.delivery_status IS NULL OR w.delivery_status IN ('queued', 'sent') THEN 1
       WHEN w.delivery_status = 'delivered' THEN 2 ELSE 3 END,
       name NULLS LAST`,
    scheduleId,
    groupId,
    date ?? null,
  );
  return ok(reply, rows.map((r) => {
    // One outcome per member, in plain terms.
    const result =
      r.status === 'failed' || r.status === 'missed' ? r.status
      : r.status !== 'sent' ? 'waiting'
      : r.delivery_status === 'read' ? 'read'
      : r.delivery_status === 'delivered' ? 'delivered'
      : r.delivery_status === 'failed' ? 'not_delivered'
      : 'not_confirmed';
    return {
      memberId: r.member_id,
      name: r.name,
      phone: r.phone,
      runDate: r.run_date,
      result,
      error: r.error,
      sentAt: r.sent_at,
    };
  }));
}
