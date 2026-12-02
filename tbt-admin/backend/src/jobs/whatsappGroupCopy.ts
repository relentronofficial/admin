/**
 * WhatsApp copies of a group's scheduled messages.
 *
 * A group with `chat_groups.whatsapp_copy` on also sends each scheduled message
 * to every member on WhatsApp, one by one. WhatsApp only delivers approved
 * templates to people who have not messaged us in the last 24 hours, so each
 * scheduled message becomes its own template (made here through zacx), and
 * only the member's name ({{1}}) changes per send.
 *
 * Every 30 s:
 *  1. syncTemplates: makes a template for each upcoming message of those
 *     groups (a new one when the wording changes) and reads the review status
 *     of the pending ones (zacx has no webhook for it).
 *  2. sendQueued: sends the queued copies whose template is approved. A copy
 *     waits for approval until the end of its IST day, then counts as missed.
 *
 * Copies are queued by jobs/chatScheduledMessages.ts right after the group
 * message is posted, and by the admin's "Send on WhatsApp now". One row per
 * message, day and member (unique), so nobody gets the same day twice.
 * Tables: WHATSAPP_GROUP_COPY_DDL in plugins/prisma.ts. Rules: lib/whatsappGroupCopyLogic.ts.
 */

import type { FastifyInstance } from 'fastify';
import { env } from '../config/env.js';
import { istDateOf } from '../lib/chatScheduleLogic.js';
import {
  SAMPLE_NAME,
  decideQueued,
  nameValue,
  templateBodyFor,
  templateNameFor,
  type TemplateStatus,
} from '../lib/whatsappGroupCopyLogic.js';
import {
  createWhatsappTemplate,
  findWhatsappTemplate,
  getWhatsappMessageStatus,
  sendWhatsappTemplateDetailed,
} from '../lib/whatsapp.js';

interface Db {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

export interface WhatsappApi {
  create: typeof createWhatsappTemplate;
  find: typeof findWhatsappTemplate;
  send: typeof sendWhatsappTemplateDetailed;
  status: typeof getWhatsappMessageStatus;
}
const realApi: WhatsappApi = {
  create: createWhatsappTemplate,
  find: findWhatsappTemplate,
  send: sendWhatsappTemplateDetailed,
  status: getWhatsappMessageStatus,
};

const INTERVAL_MS = 30_000;
const CHECK_EVERY_MS = 2 * 60_000;
const RETRY_ERROR_MS = 5 * 60_000;
const TEMPLATE_CALLS_PER_TICK = 10;
const SENDS_PER_TICK = 40;
/** Approved templates are re-read now and then: WhatsApp may pause one or change its category. */
const RECHECK_APPROVED_MS = 30 * 60_000;
const DELIVERY_CHECK_MS = 3 * 60_000;
const DELIVERY_WATCH_DAYS = 3;
const DELIVERY_CHECKS_PER_TICK = 60;

/**
 * Who gets a group's WhatsApp copies: everyone in the group chat, plus the
 * linked batch's members not added to the group yet. Each member once.
 * (Group members from other batches count too: they get the group message.)
 */
const RECIPIENTS_SQL = `
  SELECT m.id, m.phone, m.first_name
  FROM chat_groups g
  JOIN members m ON m.deleted_at IS NULL AND COALESCE(m.phone, '') <> ''
    AND m.status::text NOT IN ('inactive', 'suspended', 'paused')
    AND (
      (g.schedule_batch_id IS NOT NULL AND m.batch_id = g.schedule_batch_id)
      OR EXISTS (
        SELECT 1 FROM chat_group_members cm
        WHERE cm.group_id = g.id AND cm.member_id = m.id AND cm.left_at IS NULL)
    )
  WHERE g.id = $1::uuid AND g.is_deleted = false`;

export async function countWhatsappRecipients(db: Db, groupId: string): Promise<number> {
  const rows = await db.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT COUNT(*)::int AS n FROM (${RECIPIENTS_SQL}) r`,
    groupId,
  );
  return rows[0]?.n ?? 0;
}

/** Queues one copy per recipient for a message's run on an IST date. Returns how many were added. */
export async function queueWhatsappCopies(db: Db, scheduleId: string, groupId: string, runDate: string): Promise<number> {
  return db.$executeRawUnsafe(
    `INSERT INTO whatsapp_group_sends (schedule_id, group_id, run_date, member_id, phone, first_name)
     SELECT $2::uuid, $1::uuid, $3::date, r.id, r.phone, r.first_name FROM (${RECIPIENTS_SQL}) r
     ON CONFLICT (schedule_id, run_date, member_id) DO NOTHING`,
    groupId,
    scheduleId,
    runDate,
  );
}

/** Queues the WhatsApp copies of a just-posted run, when the group has them on. Never throws. */
export async function queueCopiesIfOn(
  db: Db, scheduleId: string, groupId: string, runDate: string, log?: { warn: (o: unknown, m: string) => void },
): Promise<number> {
  try {
    const on = await db.$queryRawUnsafe<Array<{ copy_on: boolean }>>(
      `SELECT whatsapp_copy AS copy_on FROM chat_groups WHERE id = $1::uuid`, groupId,
    );
    if (!on[0]?.copy_on) return 0;
    return await queueWhatsappCopies(db, scheduleId, groupId, runDate);
  } catch (err) {
    log?.warn({ err }, `[whatsapp-copy] could not queue copies of ${scheduleId}`);
    return 0;
  }
}

async function saveTemplate(
  db: Db, now: Date, scheduleId: string, name: string, status: TemplateStatus, reason: string | null,
) {
  await db.$executeRawUnsafe(
    `INSERT INTO whatsapp_group_templates (schedule_id, template_name, status, reason, created_at, checked_at)
     VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $5::timestamptz)
     ON CONFLICT (schedule_id) DO UPDATE SET template_name = EXCLUDED.template_name, status = EXCLUDED.status,
       reason = EXCLUDED.reason, created_at = CASE WHEN whatsapp_group_templates.template_name = EXCLUDED.template_name
         THEN whatsapp_group_templates.created_at ELSE $5::timestamptz END, checked_at = $5::timestamptz`,
    scheduleId, name, status, reason, now,
  );
}

const KNOWN: TemplateStatus[] = ['PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED'];
const asStatus = (s: string | undefined): TemplateStatus =>
  KNOWN.includes((s ?? '').toUpperCase() as TemplateStatus) ? ((s ?? '').toUpperCase() as TemplateStatus) : 'PENDING';

/** Makes missing or out-of-date templates and reads the status of pending ones. */
export async function syncTemplates(db: Db, now: Date, api: WhatsappApi = realApi): Promise<void> {
  const rows = await db.$queryRawUnsafe<Array<{
    id: string; body: string; template_name: string | null; status: TemplateStatus | null; checked_at: Date | null;
  }>>(
    `SELECT s.id, s.body, t.template_name, t.status, t.checked_at
     FROM chat_group_scheduled_messages s
     JOIN chat_groups g ON g.id = s.group_id AND g.whatsapp_copy AND g.is_deleted = false
     LEFT JOIN whatsapp_group_templates t ON t.schedule_id = s.id
     WHERE s.status IN ('active', 'paused')
        OR EXISTS (SELECT 1 FROM whatsapp_group_sends w WHERE w.schedule_id = s.id AND w.status = 'queued')
     ORDER BY s.next_run_at ASC NULLS LAST
     LIMIT 500`,
  );
  let calls = 0;
  for (const r of rows) {
    if (calls >= TEMPLATE_CALLS_PER_TICK) break;
    const body = templateBodyFor(r.body);
    if (!body.ok) {
      if (r.status !== 'TOO_LONG' || r.template_name !== '') await saveTemplate(db, now, r.id, '', 'TOO_LONG', body.reason);
      continue;
    }
    const name = templateNameFor(r.id, body.text);
    const age = r.checked_at ? now.getTime() - new Date(r.checked_at).getTime() : Infinity;
    const retryError = r.status === 'ERROR' && age >= RETRY_ERROR_MS;
    if (r.template_name !== name || retryError) {
      calls++;
      const made = await api.create(name, body.text, SAMPLE_NAME);
      if (made.ok) await saveTemplate(db, now, r.id, name, asStatus(made.data?.templateStatus), null);
      // Made on an earlier try that timed out: read its status instead.
      else if (/exist/i.test(made.error)) await saveTemplate(db, now, r.id, name, 'PENDING', null);
      else await saveTemplate(db, now, r.id, name, 'ERROR', `WhatsApp template could not be created: ${made.error}`.slice(0, 500));
      continue;
    }
    const recheck = (r.status === 'APPROVED' || r.status === 'PAUSED') && age >= RECHECK_APPROVED_MS;
    if ((r.status === 'PENDING' && age >= CHECK_EVERY_MS) || recheck) {
      calls++;
      const found = await api.find(name);
      if (!found.ok) {
        await db.$executeRawUnsafe(`UPDATE whatsapp_group_templates SET checked_at = $2::timestamptz WHERE schedule_id = $1::uuid`, r.id, now);
      } else {
        const status = found.data ? asStatus(found.data.status) : 'PENDING';
        await saveTemplate(db, now, r.id, name, status, found.data?.reason ?? null);
        if (found.data?.category) {
          await db.$executeRawUnsafe(
            `UPDATE whatsapp_group_templates SET category = $2 WHERE schedule_id = $1::uuid`, r.id, found.data.category,
          );
        }
      }
    }
  }
}

/** Sends queued copies whose template is approved; fails or misses the ones that cannot go. */
export async function sendQueued(db: Db, now: Date, api: WhatsappApi = realApi): Promise<number> {
  const today = istDateOf(now);
  // A send cut off by a restart: it may or may not have gone, so it is not retried.
  await db.$executeRawUnsafe(
    `UPDATE whatsapp_group_sends SET status = 'failed', error = 'Sending was interrupted; it may not have been delivered.'
     WHERE status = 'sending' AND sent_at < NOW() - INTERVAL '10 minutes'`,
  );
  const rows = await db.$queryRawUnsafe<Array<{
    id: string; phone: string; first_name: string | null; run_date: string;
    template_name: string | null; status: TemplateStatus | null; reason: string | null;
  }>>(
    `SELECT w.id, w.phone, w.first_name, to_char(w.run_date, 'YYYY-MM-DD') AS run_date,
            t.template_name, t.status, t.reason
     FROM whatsapp_group_sends w
     LEFT JOIN whatsapp_group_templates t ON t.schedule_id = w.schedule_id
     WHERE w.status = 'queued'
     ORDER BY (t.status = 'APPROVED') DESC NULLS LAST, w.created_at
     LIMIT 300`,
  );
  let sent = 0;
  for (const r of rows) {
    const decision = decideQueued(r.status ? { status: r.status, reason: r.reason } : null, r.run_date, today);
    if (decision.action === 'wait') continue;
    if (decision.action === 'fail' || decision.action === 'miss') {
      await db.$executeRawUnsafe(
        `UPDATE whatsapp_group_sends SET status = $2, error = $3 WHERE id = $1::uuid AND status = 'queued'`,
        r.id, decision.action === 'fail' ? 'failed' : 'missed', decision.reason,
      );
      continue;
    }
    if (sent >= SENDS_PER_TICK) continue;
    // Claim first, so two backend instances never send the same copy.
    const claimed = await db.$executeRawUnsafe(
      `UPDATE whatsapp_group_sends SET status = 'sending', sent_at = NOW(), template_name = $2
       WHERE id = $1::uuid AND status = 'queued'`,
      r.id, r.template_name,
    );
    if (!claimed) continue;
    const res = await api.send(r.phone, [nameValue(r.first_name)], r.template_name!);
    if (res.ok) {
      sent++;
      await db.$executeRawUnsafe(
        `UPDATE whatsapp_group_sends SET status = 'sent', message_id = $2, sent_at = NOW(), error = NULL WHERE id = $1::uuid`,
        r.id, res.data.messageId,
      );
    } else {
      await db.$executeRawUnsafe(
        `UPDATE whatsapp_group_sends SET status = 'failed', error = $2 WHERE id = $1::uuid`,
        r.id, res.error.slice(0, 500),
      );
    }
  }
  return sent;
}

/**
 * Reads what WhatsApp did with sent copies (zacx accepting a send does not
 * mean it reached the phone). Watched for a few days, until read or failed.
 */
export async function checkDelivery(db: Db, now: Date, api: WhatsappApi = realApi): Promise<number> {
  const rows = await db.$queryRawUnsafe<Array<{ id: string; message_id: string }>>(
    `SELECT id, message_id FROM whatsapp_group_sends
     WHERE status = 'sent' AND message_id IS NOT NULL
       AND sent_at > $1::timestamptz - make_interval(days => ${DELIVERY_WATCH_DAYS})
       AND (delivery_status IS NULL OR delivery_status IN ('queued', 'sent', 'delivered'))
       AND (delivery_checked_at IS NULL OR delivery_checked_at < $1::timestamptz - make_interval(secs => ${DELIVERY_CHECK_MS / 1000}))
     ORDER BY delivery_checked_at ASC NULLS FIRST
     LIMIT ${DELIVERY_CHECKS_PER_TICK}`,
    now,
  );
  let checked = 0;
  for (const r of rows) {
    const res = await api.status(r.message_id);
    const status = res.ok && ['queued', 'sent', 'delivered', 'read', 'failed'].includes(res.data.status) ? res.data.status : null;
    await db.$executeRawUnsafe(
      `UPDATE whatsapp_group_sends SET delivery_status = COALESCE($2, delivery_status), delivery_checked_at = $3::timestamptz
       WHERE id = $1::uuid`,
      r.id, status, now,
    );
    if (status) checked++;
  }
  return checked;
}

export function startWhatsappGroupCopyJob(fastify: FastifyInstance): void {
  if (!env.WABA_ACCESS_TOKEN || !env.WABA_FROM_NUMBER) {
    fastify.log.info('[whatsapp-copy] WhatsApp is not configured; group copies are off');
    return;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const now = new Date();
      await syncTemplates(fastify.prisma, now);
      const sent = await sendQueued(fastify.prisma, now);
      await checkDelivery(fastify.prisma, now);
      if (sent > 0) fastify.log.info(`[whatsapp-copy] sent ${sent} WhatsApp message(s)`);
    } catch (err) {
      fastify.log.warn({ err }, '[whatsapp-copy] sweep failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), INTERVAL_MS);
  timer.unref?.();
}
