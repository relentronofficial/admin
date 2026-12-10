// Member calendar: database work shared by the planner routes, the Razorpay
// webhook and the scheduled jobs (reminders, waitlist). Rules live in
// plannerLogic.ts; this file only reads and writes.
import type { FastifyInstance } from 'fastify';
import { notifyMembers } from './notifications.js';
import { createAdminNotification } from './adminNotifications.js';
import { sendWhatsappMessage } from './whatsapp.js';
import {
  OFFER_HOLD_HOURS, istToday, reminderText, remindersDue, waitlistPromotion, type ReminderKind,
} from './plannerLogic.js';

type Db = any; // PrismaClient or a transaction client

/** Seats that count against an event's capacity: confirmed, plus live payment holds. */
export const SEAT_FILTER = `(r.status = 'confirmed' OR (r.status IN ('awaiting_payment', 'offered') AND r.hold_until > NOW()))`;

export async function loadSeatsTaken(db: Db, eventIds?: string[]): Promise<Map<string, number>> {
  const rows = await db.$queryRawUnsafe(
    `SELECT r.event_id::text AS id, COUNT(*)::int AS n FROM planner_event_requests r
      WHERE ${SEAT_FILTER} ${eventIds ? `AND r.event_id = ANY($1::uuid[])` : ''}
      GROUP BY r.event_id`,
    ...(eventIds ? [eventIds] : []),
  ) as { id: string; n: number }[];
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

/** Seats taken on one event, optionally not counting one request (the one being decided). */
export async function seatsTakenFor(db: Db, eventId: string, exceptRequestId?: string): Promise<number> {
  const rows = await db.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS n FROM planner_event_requests r
      WHERE r.event_id = $1::uuid AND ${SEAT_FILTER} AND ($2::uuid IS NULL OR r.id <> $2::uuid)`,
    eventId, exceptRequestId ?? null,
  ) as { n: number }[];
  return Number(rows[0]?.n ?? 0);
}

/** Lock an event row for a seat decision. */
export async function lockEvent(db: Db, eventId: string) {
  const rows = await db.$queryRawUnsafe(
    `SELECT id::text, title, capacity, price_inr::float8 AS "priceInr", to_char(end_date, 'YYYY-MM-DD') AS "endDate"
       FROM planner_events WHERE id = $1::uuid FOR UPDATE`,
    eventId,
  ) as { id: string; title: string; capacity: number | null; priceInr: number | null; endDate: string }[];
  return rows[0] ?? null;
}

/**
 * Move waitlisted members up while seats are free. Free events: back to admin review.
 * Paid events: a seat is offered for 24 h to pay for. Notifies the members moved up.
 */
export async function promoteWaitlist(fastify: FastifyInstance, eventId: string): Promise<number> {
  const result = await fastify.prisma.$transaction(async (tx: Db) => {
    const ev = await lockEvent(tx, eventId);
    if (!ev || ev.endDate < istToday(new Date())) return null;
    const waiting = await tx.$queryRawUnsafe(
      `SELECT id::text, member_id::text AS "memberId" FROM planner_event_requests
        WHERE event_id = $1::uuid AND status = 'waitlisted' ORDER BY updated_at, created_at`,
      eventId,
    ) as { id: string; memberId: string }[];
    if (!waiting.length) return null;
    const taken = await seatsTakenFor(tx, eventId);
    const { count, to } = waitlistPromotion(ev, taken, waiting.length);
    const moved = waiting.slice(0, count);
    if (!moved.length) return null;
    await tx.$executeRawUnsafe(
      `UPDATE planner_event_requests
          SET status = $1, hold_until = CASE WHEN $1 = 'offered' THEN NOW() + ($2 || ' hours')::interval ELSE NULL END, updated_at = NOW()
        WHERE id = ANY($3::uuid[])`,
      to, String(OFFER_HOLD_HOURS), moved.map((m) => m.id),
    );
    return { title: ev.title, to, memberIds: moved.map((m) => m.memberId) };
  });
  if (!result) return 0;
  void notifyMembers(fastify, {
    memberIds: result.memberIds,
    title: 'A seat opened up',
    body: result.to === 'offered'
      ? `A seat opened for ${result.title}. Pay within ${OFFER_HOLD_HOURS} hours to confirm it.`
      : `A seat opened for ${result.title}. Your request is back with the team for confirmation.`,
    type: 'planner_request',
    actionUrl: '/calendar',
  });
  return result.memberIds.length;
}

/** Mark a paid request confirmed. Idempotent; `amountPaise` is checked when given (webhook). */
export async function confirmPaidRequest(
  fastify: FastifyInstance,
  orderId: string,
  paymentId: string,
  amountPaise?: number,
): Promise<'confirmed' | 'already' | 'not_found' | 'mismatch'> {
  const db = fastify.prisma as Db;
  const row = (await db.$queryRawUnsafe(
    `SELECT r.id::text, r.status, r.amount_paise AS "amountPaise", r.member_id::text AS "memberId", e.title, e.id::text AS "eventId"
       FROM planner_event_requests r JOIN planner_events e ON e.id = r.event_id
      WHERE r.razorpay_order_id = $1`,
    orderId,
  ) as any[])[0];
  if (!row) return 'not_found';
  if (row.status === 'confirmed') return 'already';
  if (amountPaise !== undefined && Number(row.amountPaise) !== amountPaise) return 'mismatch';
  const n = await db.$executeRawUnsafe(
    `UPDATE planner_event_requests
        SET status = 'confirmed', payment_id = $2, paid_at = NOW(), decided_at = NOW(), hold_until = NULL, updated_at = NOW()
      WHERE id = $1::uuid AND status <> 'confirmed'`,
    row.id, paymentId,
  );
  if (!n) return 'already';
  const m = (await db.$queryRawUnsafe(
    `SELECT TRIM(first_name || ' ' || COALESCE(last_name, '')) AS name FROM members WHERE id = $1::uuid`, row.memberId,
  ) as { name: string }[])[0];
  void notifyMembers(fastify, {
    memberIds: [row.memberId],
    title: 'Your spot is confirmed',
    body: `Payment received. You're confirmed for ${row.title}.`,
    type: 'planner_request',
    actionUrl: '/calendar',
  });
  void createAdminNotification(fastify.prisma as any, {
    title: 'Paid event booking',
    body: `${m?.name || 'A member'} paid ₹${(Number(row.amountPaise) / 100).toLocaleString('en-IN')} for ${row.title}`,
    type: 'planner_request',
    metadata: { eventId: row.eventId, memberId: row.memberId },
  });
  return 'confirmed';
}

const PAID_EVENTS = new Set(['payment.captured', 'order.paid']);

/** Razorpay webhook for calendar add-on orders; null when the order is not one of ours. */
export async function handlePlannerWebhookEvent(
  fastify: FastifyInstance,
  body: any,
): Promise<{ status: number; payload: { ok: boolean } } | null> {
  const payment = body?.payload?.payment?.entity;
  const orderId: unknown = payment?.order_id ?? body?.payload?.order?.entity?.id;
  if (typeof orderId !== 'string' || !orderId) return null;
  let known: unknown[];
  try {
    known = await (fastify.prisma as Db).$queryRawUnsafe(`SELECT 1 FROM planner_event_requests WHERE razorpay_order_id = $1`, orderId);
  } catch {
    return null; // table missing → not ours
  }
  if (!known.length) return null;
  if (!PAID_EVENTS.has(body?.event)) return { status: 200, payload: { ok: true } };
  const paymentId: unknown = payment?.id;
  const amount = Number(payment?.amount ?? body?.payload?.order?.entity?.amount_paid);
  if (typeof paymentId !== 'string' || !paymentId || !Number.isFinite(amount)) return { status: 200, payload: { ok: true } };
  try {
    const out = await confirmPaidRequest(fastify, orderId, paymentId, amount);
    if (out === 'mismatch') fastify.log.warn({ orderId }, '[planner-webhook] paid amount does not match the order');
    return { status: 200, payload: { ok: true } };
  } catch (err) {
    fastify.log.error({ err }, '[planner-webhook] confirm failed');
    return { status: 503, payload: { ok: false } };
  }
}

/** Award attendance (and its coins, once). Returns false when already checked in. */
export async function recordAttendance(
  db: Db,
  eventId: string,
  memberId: string,
  points: number,
  method: 'qr' | 'admin',
  markedBy: string | null,
): Promise<boolean> {
  const ins = await db.$queryRawUnsafe(
    `INSERT INTO planner_attendance (event_id, member_id, method, marked_by, points)
     VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5)
     ON CONFLICT (event_id, member_id) DO NOTHING RETURNING 1`,
    eventId, memberId, method, markedBy, points,
  ) as unknown[];
  if (!ins.length) return false;
  if (points > 0) {
    await db.$executeRawUnsafe(
      `INSERT INTO tbt_activity_log (member_id, points, source, reference_id, activity_date)
       VALUES ($1::uuid, $2, 'planner_attendance', $3::uuid, NOW()::DATE)
       ON CONFLICT (member_id, source, reference_id) WHERE reference_id IS NOT NULL DO NOTHING`,
      memberId, points, eventId,
    );
  }
  return true;
}

export async function removeAttendance(db: Db, eventId: string, memberId: string): Promise<boolean> {
  const n = await db.$executeRawUnsafe(
    `DELETE FROM planner_attendance WHERE event_id = $1::uuid AND member_id = $2::uuid`, eventId, memberId,
  );
  await db.$executeRawUnsafe(
    `DELETE FROM tbt_activity_log WHERE member_id = $1::uuid AND source = 'planner_attendance' AND reference_id = $2::uuid`,
    memberId, eventId,
  );
  return n > 0;
}

// ── Scheduled jobs ─────────────────────────────────────────────────────

/** Members a top-level event concerns: included (by batch) or confirmed, for it or an event inside it. */
const RECIPIENTS_SQL = `
  SELECT m.id::text AS id, m.phone, m.first_name AS "firstName" FROM members m
   WHERE m.status = 'active' AND m.deleted_at IS NULL
     AND (
       EXISTS (SELECT 1 FROM planner_events e
                WHERE (e.id = $1::uuid OR e.parent_id = $1::uuid) AND e.is_published
                  AND (e.included_batch_ids IS NULL OR (m.batch_id IS NOT NULL AND jsonb_exists(e.included_batch_ids, m.batch_id::text))))
       OR EXISTS (SELECT 1 FROM planner_event_requests r JOIN planner_events e ON e.id = r.event_id
                   WHERE (e.id = $1::uuid OR e.parent_id = $1::uuid) AND r.member_id = m.id AND r.status = 'confirmed')
     )
     AND NOT EXISTS (SELECT 1 FROM planner_reminders pr WHERE pr.event_id = $1::uuid AND pr.member_id = m.id AND pr.kind = $2)`;

type DueEvent = { id: string; title: string; startDate: string; startTime: string | null; city: string | null; kind: ReminderKind };

async function dueReminderEvents(db: Db, now: Date): Promise<DueEvent[]> {
  const today = istToday(now);
  const rows = await db.$queryRawUnsafe(
    `SELECT id::text, title, to_char(start_date, 'YYYY-MM-DD') AS "startDate", start_time AS "startTime", city
       FROM planner_events
      WHERE parent_id IS NULL AND is_published AND start_date BETWEEN $1::date AND ($1::date + 2)`,
    today,
  ) as Omit<DueEvent, 'kind'>[];
  return rows.flatMap((r) => remindersDue(r.startDate, r.startTime, now).map((kind) => ({ ...r, kind })));
}

export async function previewPlannerReminders(fastify: FastifyInstance, now: Date) {
  const db = fastify.prisma as Db;
  let count = 0;
  for (const ev of await dueReminderEvents(db, now)) {
    count += ((await db.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM (${RECIPIENTS_SQL}) x`, ev.id, ev.kind)) as { n: number }[])[0]?.n ?? 0;
  }
  return {
    count,
    unit: 'reminders due now',
    notes: [
      'A day before each event, and an hour before when it has a start time. Each member gets each reminder once.',
      'Goes as an in-app notification, a push and a plain WhatsApp text: members who have not messaged you in 24 hours may not get the WhatsApp.',
    ],
  };
}

export async function runPlannerReminders(fastify: FastifyInstance, now: Date, shouldStop: () => Promise<boolean>) {
  const db = fastify.prisma as Db;
  let sent = 0, whatsapp = 0;
  for (const ev of await dueReminderEvents(db, now)) {
    const members = await db.$queryRawUnsafe(RECIPIENTS_SQL, ev.id, ev.kind) as { id: string; phone: string | null }[];
    const text = reminderText(ev.kind, ev.title, ev.startDate, ev.startTime, ev.city);
    for (let i = 0; i < members.length; i += 200) {
      if (await shouldStop()) return { sent, whatsapp, stopped: true };
      const chunk = members.slice(i, i + 200);
      // Claim first, so a rerun never sends the same reminder twice.
      const claimed = await db.$queryRawUnsafe(
        `INSERT INTO planner_reminders (event_id, member_id, kind)
         SELECT $1::uuid, x, $2 FROM unnest($3::uuid[]) AS x
         ON CONFLICT DO NOTHING RETURNING member_id::text AS id`,
        ev.id, ev.kind, chunk.map((m) => m.id),
      ) as { id: string }[];
      const ids = new Set(claimed.map((c) => c.id));
      if (!ids.size) continue;
      await notifyMembers(fastify, {
        memberIds: [...ids], title: ev.kind === '1h' ? 'Starting soon' : 'Tomorrow', body: text,
        type: 'planner_reminder', actionUrl: `/calendar?event=${ev.id}`,
      });
      sent += ids.size;
      for (const m of chunk) {
        if (!ids.has(m.id) || !m.phone) continue;
        if (await sendWhatsappMessage(m.phone, text)) whatsapp++;
      }
    }
  }
  return { sent, whatsapp };
}

export async function previewPlannerWaitlist(fastify: FastifyInstance) {
  const db = fastify.prisma as Db;
  const [expired, waiting] = await Promise.all([
    db.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM planner_event_requests WHERE status IN ('awaiting_payment', 'offered') AND hold_until < NOW()`),
    db.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM planner_event_requests WHERE status = 'waitlisted'`),
  ]) as { n: number }[][];
  return {
    count: Number(expired[0]?.n ?? 0),
    unit: 'unpaid seat holds that ran out',
    notes: [`${waiting[0]?.n ?? 0} members are on waitlists; they move up as seats free and are notified.`],
  };
}

/** Release unpaid seat holds that ran out, then move waitlists up. */
export async function runPlannerWaitlist(fastify: FastifyInstance, shouldStop: () => Promise<boolean>) {
  const db = fastify.prisma as Db;
  const expired = await db.$queryRawUnsafe(
    `UPDATE planner_event_requests r
        SET status = 'cancelled', admin_note = 'The time to pay ran out.', updated_at = NOW()
       FROM planner_events e
      WHERE e.id = r.event_id AND r.status IN ('awaiting_payment', 'offered') AND r.hold_until < NOW()
      RETURNING r.event_id::text AS "eventId", r.member_id::text AS "memberId", e.title`,
  ) as { eventId: string; memberId: string; title: string }[];
  for (const x of expired) {
    void notifyMembers(fastify, {
      memberIds: [x.memberId], title: 'Seat released',
      body: `The time to pay for ${x.title} ran out, so the seat was released. You can request it again if seats are left.`,
      type: 'planner_request', actionUrl: '/calendar',
    });
  }
  const events = await db.$queryRawUnsafe(
    `SELECT DISTINCT event_id::text AS id FROM planner_event_requests WHERE status = 'waitlisted'`,
  ) as { id: string }[];
  let promoted = 0;
  for (const e of events) {
    if (await shouldStop()) break;
    promoted += await promoteWaitlist(fastify, e.id);
  }
  return { released: expired.length, promoted };
}
