import crypto from 'crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { notifyMembers } from '../../lib/notifications.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import { getRazorpay, verifyPaymentSignature } from '../../lib/razorpay.js';
import {
  buildMemberPlanner, canCheckIn, checkInCodeFrom, eventIcs, isPaid, istToday, newRequestStatus,
  parsePlannerEventInput, PAY_HOLD_MINUTES, REQUEST_STATUSES,
  type MemberPlannerEvent, type PlannerEventRow, type RequestStatus,
} from '../../lib/plannerLogic.js';
import {
  confirmPaidRequest, loadSeatsTaken, lockEvent, promoteWaitlist, recordAttendance, removeAttendance, seatsTakenFor,
} from '../../lib/plannerData.js';

// Member calendar / planner. Admin (Clerk) manages events at /api/planner/admin/*;
// members (JWT cookie) read their calendar, request add-ons, pay for paid ones and
// check in at /api/planner/*. Tables: lib/plannerLogic.ts PLANNER_DDL.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (reply: FastifyReply, error: string, code = 400) => reply.status(code).send({ success: false, data: null, error });
const ok = (reply: FastifyReply, data: unknown) => reply.send({ success: true, data, error: null });
const userWebUrl = () => ((env as any).USER_WEB_URL ?? 'https://app.tamilbusinesstribe.com').replace(/\/$/, '');

// Columns members may see (no check-in code).
const MEMBER_COLS = `e.id::text AS id, e.parent_id::text AS "parentId", e.title, e.description,
  e.audience_note AS "audienceNote", e.tag_label AS "tagLabel", e.city, e.cover_image_url AS "coverImageUrl",
  to_char(e.start_date, 'YYYY-MM-DD') AS "startDate", to_char(e.end_date, 'YYYY-MM-DD') AS "endDate",
  e.included_batch_ids AS "includedBatchIds", e.allow_addon AS "allowAddon", e.is_published AS "isPublished",
  e.sort_order AS "sortOrder", e.start_time AS "startTime", e.capacity,
  to_char(e.request_deadline, 'YYYY-MM-DD') AS "requestDeadline", e.price_inr::float8 AS "priceInr", e.points,
  e.venue_address AS "venueAddress", e.map_url AS "mapUrl", e.recording_url AS "recordingUrl", e.photo_urls AS "photoUrls",
  e.created_at AS "createdAt", e.updated_at AS "updatedAt"`;
const ADMIN_COLS = `${MEMBER_COLS}, e.check_in_code AS "checkInCode"`;

// camelCase field → column, for create/update.
const COLUMN: Record<string, string> = {
  parentId: 'parent_id', title: 'title', description: 'description', audienceNote: 'audience_note',
  tagLabel: 'tag_label', city: 'city', coverImageUrl: 'cover_image_url', startDate: 'start_date',
  endDate: 'end_date', includedBatchIds: 'included_batch_ids', allowAddon: 'allow_addon',
  isPublished: 'is_published', sortOrder: 'sort_order', startTime: 'start_time', capacity: 'capacity',
  requestDeadline: 'request_deadline', priceInr: 'price_inr', points: 'points', venueAddress: 'venue_address',
  mapUrl: 'map_url', recordingUrl: 'recording_url', photoUrls: 'photo_urls',
};
const CAST: Record<string, string> = {
  parent_id: '::uuid', start_date: '::date', end_date: '::date', included_batch_ids: '::jsonb',
  request_deadline: '::date', price_inr: '::numeric', photo_urls: '::jsonb', capacity: '::int', points: '::int', sort_order: '::int',
};
const toParam = (k: string, v: unknown) => ((k === 'includedBatchIds' || k === 'photoUrls') && v !== null ? JSON.stringify(v) : v);
const newCheckInCode = () => checkInCodeFrom(crypto.randomBytes(8));

/** A child event's parent must exist, be top level and not be the event itself. */
async function checkParent(req: FastifyRequest, parentId: unknown, selfId?: string): Promise<string | null> {
  if (parentId === null || parentId === undefined) return null;
  if (parentId === selfId) return 'An event cannot be inside itself';
  const rows = await req.server.prisma.$queryRawUnsafe<{ parent_id: string | null }[]>(
    `SELECT parent_id::text FROM planner_events WHERE id = $1::uuid`, parentId,
  );
  if (!rows[0]) return 'The parent event does not exist';
  if (rows[0].parent_id) return 'Events can only be one level deep';
  if (selfId) {
    const kids = await req.server.prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT COUNT(*) AS n FROM planner_events WHERE parent_id = $1::uuid`, selfId,
    );
    if (Number(kids[0]?.n ?? 0) > 0) return 'This event has events inside it, so it cannot go inside another one';
  }
  return null;
}

async function actingAdminId(req: FastifyRequest): Promise<string | null> {
  const admin = await req.server.prisma.admin.findFirst({ where: { clerkId: req.user as any }, select: { id: true } });
  return admin?.id ?? null;
}

// ── Admin ──────────────────────────────────────────────────────────────

// Active members an event is included for (null = everyone, [] = nobody).
const INCLUDED_COUNT = `CASE
  WHEN e.included_batch_ids IS NULL THEN (SELECT COUNT(*)::int FROM members m WHERE m.status = 'active' AND m.deleted_at IS NULL)
  ELSE (SELECT COUNT(*)::int FROM members m WHERE m.status = 'active' AND m.deleted_at IS NULL
          AND m.batch_id IS NOT NULL AND jsonb_exists(e.included_batch_ids, m.batch_id::text)) END`;
const reqCount = (filter: string) => `(SELECT COUNT(*)::int FROM planner_event_requests r WHERE r.event_id = e.id AND ${filter})`;

// GET /api/planner/admin/events?scope=upcoming|past|all — with insights per event.
export async function adminListEventsHandler(req: FastifyRequest, reply: FastifyReply) {
  const scope = (req.query as { scope?: string }).scope ?? 'upcoming';
  const today = istToday(new Date());
  // An event inside another one counts as upcoming/past by its parent's dates.
  const effEnd = `COALESCE(p.end_date, e.end_date)`;
  const where = scope === 'past' ? `WHERE ${effEnd} < $1::date` : scope === 'all' ? `WHERE $1::text IS NOT NULL` : `WHERE ${effEnd} >= $1::date`;
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${ADMIN_COLS},
            ${reqCount(`r.status = 'pending'`)} AS "pendingRequests",
            ${reqCount(`r.status = 'confirmed'`)} AS "confirmedRequests",
            ${reqCount(`r.status = 'waitlisted'`)} AS "waitlisted",
            ${reqCount(`r.status IN ('awaiting_payment', 'offered') AND r.hold_until > NOW()`)} AS "awaitingPayment",
            ${reqCount(`r.status <> 'cancelled'`)} AS "totalRequests",
            (SELECT COALESCE(SUM(r.amount_paise), 0)::int FROM planner_event_requests r
              WHERE r.event_id = e.id AND r.status = 'confirmed' AND r.paid_at IS NOT NULL) AS "revenuePaise",
            (SELECT COUNT(*)::int FROM planner_attendance a WHERE a.event_id = e.id) AS "attended",
            ${INCLUDED_COUNT} AS "includedCount"
       FROM planner_events e
       LEFT JOIN planner_events p ON p.id = e.parent_id
       ${where}
      ORDER BY e.start_date ${scope === 'past' ? 'DESC' : 'ASC'}, e.sort_order, e.title`,
    today,
  );
  return ok(reply, rows);
}

// POST /api/planner/admin/events
export async function adminCreateEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = parsePlannerEventInput(req.body, false);
  if (!parsed.ok) return bad(reply, parsed.error);
  const v = parsed.value;
  const parentErr = await checkParent(req, v.parentId);
  if (parentErr) return bad(reply, parentErr);
  const keys = Object.keys(v).filter((k) => COLUMN[k]);
  const cols = [...keys.map((k) => COLUMN[k]), 'check_in_code'];
  const vals = [...keys.map((k, i) => `$${i + 1}${CAST[COLUMN[k]] ?? ''}`), `$${keys.length + 1}`];
  const rows = await req.server.prisma.$queryRawUnsafe<{ id: string }[]>(
    `INSERT INTO planner_events (${cols.join(', ')}) VALUES (${vals.join(', ')}) RETURNING id::text`,
    ...keys.map((k) => toParam(k, v[k])), newCheckInCode(),
  );
  return reply.status(201).send({ success: true, data: { id: rows[0].id }, error: null });
}

// PUT /api/planner/admin/events/:id — send only the fields to change.
export async function adminUpdateEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const current = await req.server.prisma.$queryRawUnsafe<any[]>(`SELECT ${MEMBER_COLS} FROM planner_events e WHERE e.id = $1::uuid`, id);
  if (!current[0]) return bad(reply, 'Event not found', 404);
  const body = (req.body ?? {}) as Record<string, unknown>;
  // Validate the merged result so start/end are always checked together.
  const merged = { ...current[0], ...body };
  const parsed = parsePlannerEventInput(merged, false);
  if (!parsed.ok) return bad(reply, parsed.error);
  const v = parsed.value;
  if ('parentId' in body) {
    const parentErr = await checkParent(req, v.parentId, id);
    if (parentErr) return bad(reply, parentErr);
  }
  const keys = Object.keys(v).filter((k) => COLUMN[k] && (k in body || k === 'endDate'));
  if (!keys.length) return ok(reply, { id });
  const sets = keys.map((k, i) => `${COLUMN[k]} = $${i + 1}${CAST[COLUMN[k]] ?? ''}`);
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE planner_events SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${keys.length + 1}::uuid`,
    ...keys.map((k) => toParam(k, v[k])), id,
  );
  // More seats (or no limit) can let waitlisted members move up.
  if ('capacity' in body) void promoteWaitlist(req.server, id).catch((err) => req.log.warn({ err }, 'planner promote failed'));
  return ok(reply, { id });
}

// DELETE /api/planner/admin/events/:id — also removes events inside it and their requests.
export async function adminDeleteEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const paid = await req.server.prisma.$queryRawUnsafe<{ n: number }[]>(
    `SELECT COUNT(*)::int AS n FROM planner_event_requests r JOIN planner_events e ON e.id = r.event_id
      WHERE (e.id = $1::uuid OR e.parent_id = $1::uuid) AND r.paid_at IS NOT NULL`, id,
  );
  if (Number(paid[0]?.n ?? 0) > 0 && (req.query as any)?.force !== 'true') {
    return bad(reply, `${paid[0].n} member(s) paid for this event. Refund them in Razorpay first, then delete again.`, 409);
  }
  const n = await req.server.prisma.$executeRawUnsafe(`DELETE FROM planner_events WHERE id = $1::uuid`, id);
  if (!n) return bad(reply, 'Event not found', 404);
  return ok(reply, { id });
}

// POST /api/planner/admin/events/:id/check-in-code — new code (the old QR stops working).
export async function adminResetCheckInCodeHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const code = newCheckInCode();
  const n = await req.server.prisma.$executeRawUnsafe(`UPDATE planner_events SET check_in_code = $1 WHERE id = $2::uuid`, code, id);
  if (!n) return bad(reply, 'Event not found', 404);
  return ok(reply, { id, checkInCode: code });
}

// GET /api/planner/admin/events/:id/attendees — everyone the event concerns, for check-in and CSV.
export async function adminAttendeesHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const ev = await req.server.prisma.$queryRawUnsafe<any[]>(`SELECT ${ADMIN_COLS} FROM planner_events e WHERE e.id = $1::uuid`, id);
  if (!ev[0]) return bad(reply, 'Event not found', 404);
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `WITH ev AS (SELECT * FROM planner_events WHERE id = $1::uuid),
     people AS (
       SELECT m.id AS member_id, 'included'::text AS source FROM members m, ev
        WHERE m.status = 'active' AND m.deleted_at IS NULL
          AND (ev.included_batch_ids IS NULL OR (m.batch_id IS NOT NULL AND jsonb_exists(ev.included_batch_ids, m.batch_id::text)))
       UNION
       SELECT r.member_id, 'request' FROM planner_event_requests r WHERE r.event_id = $1::uuid AND r.status <> 'cancelled'
       UNION
       SELECT a.member_id, 'attended' FROM planner_attendance a WHERE a.event_id = $1::uuid
     ),
     uniq AS (SELECT member_id, MIN(source) AS source FROM people GROUP BY member_id)
     SELECT m.id::text AS "memberId", TRIM(m.first_name || ' ' || COALESCE(m.last_name, '')) AS name, m.phone,
            m.member_id AS "memberCode", b.name AS "batchName",
            CASE WHEN EXISTS (SELECT 1 FROM people p WHERE p.member_id = m.id AND p.source = 'included') THEN 'included' ELSE 'add-on' END AS access,
            r.status AS "requestStatus", r.amount_paise AS "amountPaise", r.paid_at AS "paidAt",
            a.checked_in_at AS "checkedInAt", a.method AS "checkInMethod"
       FROM uniq u
       JOIN members m ON m.id = u.member_id
       LEFT JOIN batches b ON b.id = m.batch_id
       LEFT JOIN planner_event_requests r ON r.event_id = $1::uuid AND r.member_id = m.id
       LEFT JOIN planner_attendance a ON a.event_id = $1::uuid AND a.member_id = m.id
      ORDER BY (a.checked_in_at IS NULL), name
      LIMIT 5000`,
    id,
  );
  return ok(reply, { event: ev[0], attendees: rows, checkInUrl: `${userWebUrl()}/calendar/check-in?e=${id}&c=${ev[0].checkInCode ?? ''}` });
}

// POST /api/planner/admin/events/:id/attendance { memberId, attended }
export async function adminMarkAttendanceHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const { memberId, attended } = (req.body ?? {}) as { memberId?: string; attended?: boolean };
  if (!UUID_RE.test(id) || typeof memberId !== 'string' || !UUID_RE.test(memberId)) return bad(reply, 'Invalid event or member');
  if (typeof attended !== 'boolean') return bad(reply, 'attended must be true or false');
  const ev = await req.server.prisma.$queryRawUnsafe<{ points: number }[]>(`SELECT points FROM planner_events WHERE id = $1::uuid`, id);
  if (!ev[0]) return bad(reply, 'Event not found', 404);
  if (attended) await recordAttendance(req.server.prisma, id, memberId, Number(ev[0].points ?? 0), 'admin', await actingAdminId(req));
  else await removeAttendance(req.server.prisma, id, memberId);
  return ok(reply, { id, memberId, attended });
}

// GET /api/planner/admin/requests?status=…|all&eventId=
export async function adminListRequestsHandler(req: FastifyRequest, reply: FastifyReply) {
  const q = req.query as { status?: string; eventId?: string };
  const params: unknown[] = [];
  const where: string[] = [];
  const status = q.status ?? 'pending';
  if (status !== 'all') {
    if (!REQUEST_STATUSES.includes(status as RequestStatus)) return bad(reply, 'Unknown status');
    params.push(status); where.push(`r.status = $${params.length}`);
  }
  if (q.eventId) {
    if (!UUID_RE.test(q.eventId)) return bad(reply, 'Invalid event id');
    params.push(q.eventId); where.push(`r.event_id = $${params.length}::uuid`);
  }
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT r.id::text AS id, r.status, r.note, r.admin_note AS "adminNote", r.created_at AS "createdAt",
            r.decided_at AS "decidedAt", a.full_name AS "decidedByName", r.hold_until AS "holdUntil",
            r.amount_paise AS "amountPaise", r.paid_at AS "paidAt",
            e.id::text AS "eventId", e.title AS "eventTitle", to_char(e.start_date, 'YYYY-MM-DD') AS "startDate",
            to_char(e.end_date, 'YYYY-MM-DD') AS "endDate", p.title AS "parentTitle", e.price_inr::float8 AS "priceInr",
            e.capacity,
            m.id::text AS "memberId", TRIM(m.first_name || ' ' || COALESCE(m.last_name, '')) AS "memberName",
            m.phone AS "memberPhone", m.member_id AS "memberCode", b.name AS "batchName"
       FROM planner_event_requests r
       JOIN planner_events e ON e.id = r.event_id
       LEFT JOIN planner_events p ON p.id = e.parent_id
       JOIN members m ON m.id = r.member_id
       LEFT JOIN batches b ON b.id = m.batch_id
       LEFT JOIN admins a ON a.id = r.decided_by
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY r.created_at DESC
      LIMIT 500`,
    ...params,
  );
  return ok(reply, rows);
}

// POST /api/planner/admin/requests/:id/decide { status: 'confirmed' | 'declined', adminNote? }
export async function adminDecideRequestHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const { status, adminNote } = (req.body ?? {}) as { status?: string; adminNote?: unknown };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid request id');
  if (status !== 'confirmed' && status !== 'declined') return bad(reply, 'status must be confirmed or declined');
  const note = typeof adminNote === 'string' ? adminNote.trim().slice(0, 1000) || null : null;
  const adminId = await actingAdminId(req);
  const result = await req.server.prisma.$transaction(async (tx: any) => {
    const cur = (await tx.$queryRawUnsafe(
      `SELECT event_id::text AS "eventId", status, paid_at AS "paidAt" FROM planner_event_requests WHERE id = $1::uuid`, id,
    ) as any[])[0];
    if (!cur || cur.status === 'cancelled') return { error: 'Request not found or withdrawn by the member', code: 404 };
    const ev = await lockEvent(tx, cur.eventId);
    if (!ev) return { error: 'Event not found', code: 404 };
    if (status === 'confirmed' && cur.status !== 'confirmed' && ev.capacity !== null) {
      const taken = await seatsTakenFor(tx, cur.eventId, id);
      if (taken >= ev.capacity) return { error: `All ${ev.capacity} seats are taken. Add seats to the event first, or decline.`, code: 409 };
    }
    const rows = await tx.$queryRawUnsafe(
      `UPDATE planner_event_requests
          SET status = $1, admin_note = $2, decided_by = $3::uuid, decided_at = NOW(), hold_until = NULL, updated_at = NOW()
        WHERE id = $4::uuid
        RETURNING member_id::text AS member_id`,
      status, note, adminId, id,
    ) as { member_id: string }[];
    return { memberId: rows[0].member_id, title: ev.title, eventId: cur.eventId, wasPaid: !!cur.paidAt, freed: cur.status === 'confirmed' || cur.status === 'awaiting_payment' || cur.status === 'offered' };
  });
  if ('error' in result) return bad(reply, result.error as string, result.code);
  void notifyMembers(req.server, {
    memberIds: [result.memberId],
    title: status === 'confirmed' ? 'Your spot is confirmed' : 'About your event request',
    body: status === 'confirmed'
      ? `You're confirmed for ${result.title}.${note ? ` ${note}` : ''}`
      : `Your request for ${result.title} was not approved.${note ? ` ${note}` : ''}`,
    type: 'planner_request',
    actionUrl: '/calendar',
  });
  if (status === 'declined' && result.freed) void promoteWaitlist(req.server, result.eventId).catch(() => {});
  return ok(reply, { id, status, refundNeeded: status === 'declined' && result.wasPaid });
}

// ── Member ─────────────────────────────────────────────────────────────

async function loadMemberPlanner(req: FastifyRequest) {
  const memberId = req.memberId!;
  const today = istToday(new Date());
  const [member, rows, reqs, seats, attended] = await Promise.all([
    req.server.prisma.$queryRawUnsafe<{ batch_id: string | null }[]>(`SELECT batch_id::text FROM members WHERE id = $1::uuid`, memberId),
    req.server.prisma.$queryRawUnsafe<PlannerEventRow[]>(
      `SELECT ${MEMBER_COLS} FROM planner_events e
        WHERE e.is_published
          AND (e.parent_id IS NULL OR EXISTS (SELECT 1 FROM planner_events p WHERE p.id = e.parent_id AND p.is_published))`,
    ),
    req.server.prisma.$queryRawUnsafe<{ event_id: string; status: RequestStatus; admin_note: string | null; hold_until: Date | null }[]>(
      `SELECT event_id::text, status, admin_note, hold_until FROM planner_event_requests WHERE member_id = $1::uuid`, memberId,
    ),
    loadSeatsTaken(req.server.prisma),
    req.server.prisma.$queryRawUnsafe<{ event_id: string }[]>(`SELECT event_id::text FROM planner_attendance WHERE member_id = $1::uuid`, memberId),
  ]);
  const requestMap = new Map(reqs.map((r) => [r.event_id, r.status]));
  const notes = new Map(reqs.map((r) => [r.event_id, r.admin_note]));
  const holds = new Map(reqs.map((r) => [r.event_id, r.hold_until]));
  const planner = buildMemberPlanner(rows, member[0]?.batch_id ?? null, requestMap, today, {
    seatsTaken: seats, attended: new Set(attended.map((a) => a.event_id)),
  });
  return { today, planner, notes, holds };
}

const findEvent = (planner: { events: MemberPlannerEvent[]; past: MemberPlannerEvent[] }, id: string) =>
  [...planner.events, ...planner.past].flatMap((e) => [e, ...e.children]).find((e) => e.id === id);

// GET /api/planner — the member's calendar.
export async function memberPlannerHandler(req: FastifyRequest, reply: FastifyReply) {
  const { today, planner, notes, holds } = await loadMemberPlanner(req);
  const decorate = (e: any): any => ({
    ...e, adminNote: notes.get(e.id) ?? null, holdUntil: holds.get(e.id) ?? null, children: e.children.map(decorate),
  });
  return ok(reply, {
    today,
    events: planner.events.map(decorate),
    lineup: planner.lineup.map(decorate),
    past: planner.past.map(decorate),
  });
}

// GET /api/planner/latest — when the newest upcoming event was added (header "new" dot).
export async function memberLatestHandler(req: FastifyRequest, reply: FastifyReply) {
  const rows = await req.server.prisma.$queryRawUnsafe<{ latest: Date | null }[]>(
    `SELECT MAX(created_at) AS latest FROM planner_events WHERE is_published AND end_date >= $1::date`, istToday(new Date()),
  );
  return ok(reply, { latest: rows[0]?.latest ?? null });
}

type OrderOut = { orderId: string; amount: number; currency: string; keyId: string; title: string };

/** Create (or reuse) the Razorpay order for a held seat. */
async function orderForRequest(req: FastifyRequest, eventId: string, title: string, priceInr: number): Promise<OrderOut> {
  const amountPaise = Math.round(priceInr * 100);
  const cur = (await req.server.prisma.$queryRawUnsafe<{ order: string | null; amount: number | null }[]>(
    `SELECT razorpay_order_id AS "order", amount_paise AS amount FROM planner_event_requests WHERE event_id = $1::uuid AND member_id = $2::uuid`,
    eventId, req.memberId!,
  ))[0];
  let orderId = cur?.order && Number(cur.amount) === amountPaise ? cur.order : null;
  if (!orderId) {
    const order: any = await getRazorpay().orders.create({
      amount: amountPaise, currency: 'INR',
      receipt: `tbt-event-${req.memberId!.slice(0, 8)}-${Date.now()}`,
      notes: { type: 'planner_event', eventId, memberId: req.memberId! },
    });
    orderId = order.id as string;
    await req.server.prisma.$executeRawUnsafe(
      `UPDATE planner_event_requests SET razorpay_order_id = $1, amount_paise = $2, updated_at = NOW()
        WHERE event_id = $3::uuid AND member_id = $4::uuid`,
      orderId, amountPaise, eventId, req.memberId!,
    );
  }
  return { orderId, amount: amountPaise, currency: 'INR', keyId: env.RAZORPAY_KEY_ID as string, title };
}

// POST /api/planner/events/:id/request { note? } — ask for an add-on (paid ones return a payment order).
export async function memberRequestHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const note = typeof (req.body as any)?.note === 'string' ? (req.body as any).note.trim().slice(0, 500) || null : null;
  const { planner } = await loadMemberPlanner(req);
  const ev = findEvent(planner, id);
  if (!ev) return bad(reply, 'Event not found', 404);
  if (ev.requestsClosed && (ev.status === 'addon' || ev.status === 'declined')) return bad(reply, 'Requests for this event have closed', 409);
  if (!ev.canRequest) return bad(reply, ev.status === 'pending' || ev.status === 'waitlisted' ? 'You have already requested this event' : 'This event cannot be requested', 409);
  const paid = isPaid(ev.priceInr);
  if (paid && (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET)) return bad(reply, 'Online payment is not available right now', 503);

  const status = await req.server.prisma.$transaction(async (tx: any) => {
    const locked = await lockEvent(tx, id);
    const taken = await seatsTakenFor(tx, id);
    const s = newRequestStatus({ capacity: locked?.capacity ?? null, priceInr: locked?.priceInr ?? null }, taken);
    await tx.$executeRawUnsafe(
      `INSERT INTO planner_event_requests (event_id, member_id, status, note, hold_until)
       VALUES ($1::uuid, $2::uuid, $3, $4, CASE WHEN $3 = 'awaiting_payment' THEN NOW() + ($5 || ' minutes')::interval END)
       ON CONFLICT (event_id, member_id) DO UPDATE
         SET status = EXCLUDED.status, note = EXCLUDED.note, hold_until = EXCLUDED.hold_until, admin_note = NULL,
             decided_by = NULL, decided_at = NULL, updated_at = NOW()`,
      id, req.memberId!, s, note, String(PAY_HOLD_MINUTES),
    );
    return s;
  });

  const m = await req.server.prisma.$queryRawUnsafe<{ name: string }[]>(
    `SELECT TRIM(first_name || ' ' || COALESCE(last_name, '')) AS name FROM members WHERE id = $1::uuid`, req.memberId!,
  );
  const memberName = m[0]?.name || 'A member';
  if (status === 'pending' || status === 'waitlisted') {
    void createAdminNotification(req.server.prisma, {
      title: status === 'waitlisted' ? 'Joined an event waitlist' : 'New event request',
      body: `${memberName} ${status === 'waitlisted' ? 'joined the waitlist for' : 'requested'} ${ev.title}`,
      type: 'planner_request',
      metadata: { eventId: id, memberId: req.memberId },
    });
    (req.server as any).io?.to('admin').emit('admin:planner_request', { eventId: id, memberId: req.memberId, memberName, eventTitle: ev.title, status });
  }
  let payment: OrderOut | null = null;
  if (status === 'awaiting_payment') {
    try {
      payment = await orderForRequest(req, id, ev.title, ev.priceInr as number);
    } catch (err) {
      req.log.error({ err }, 'planner order create failed');
      return bad(reply, 'Could not start the payment. Try again.', 502);
    }
  }
  return ok(reply, { id, status, payment });
}

// POST /api/planner/events/:id/pay — (re)open payment for a held or offered seat.
export async function memberPayHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) return bad(reply, 'Online payment is not available right now', 503);
  const { planner } = await loadMemberPlanner(req);
  const ev = findEvent(planner, id);
  if (!ev || !ev.canPay) return bad(reply, 'There is nothing to pay for on this event', 409);
  // A hold that ran out keeps the seat only if one is still free.
  const outcome = await req.server.prisma.$transaction(async (tx: any) => {
    const locked = await lockEvent(tx, id);
    const row = (await tx.$queryRawUnsafe(
      `SELECT id::text, hold_until > NOW() AS live FROM planner_event_requests WHERE event_id = $1::uuid AND member_id = $2::uuid`,
      id, req.memberId!,
    ) as { id: string; live: boolean }[])[0];
    if (!row) return 'gone';
    if (!row.live) {
      const taken = await seatsTakenFor(tx, id, row.id);
      if (locked?.capacity !== null && locked?.capacity !== undefined && taken >= locked.capacity) {
        await tx.$executeRawUnsafe(`UPDATE planner_event_requests SET status = 'waitlisted', hold_until = NULL, updated_at = NOW() WHERE id = $1::uuid`, row.id);
        return 'waitlisted';
      }
    }
    await tx.$executeRawUnsafe(
      `UPDATE planner_event_requests SET hold_until = GREATEST(COALESCE(hold_until, NOW()), NOW() + ($2 || ' minutes')::interval), updated_at = NOW()
        WHERE id = $1::uuid`,
      row.id, String(PAY_HOLD_MINUTES),
    );
    return 'ok';
  });
  if (outcome === 'gone') return bad(reply, 'There is nothing to pay for on this event', 409);
  if (outcome === 'waitlisted') return ok(reply, { id, status: 'waitlisted', payment: null });
  try {
    return ok(reply, { id, status: ev.status, payment: await orderForRequest(req, id, ev.title, ev.priceInr as number) });
  } catch (err) {
    req.log.error({ err }, 'planner order create failed');
    return bad(reply, 'Could not start the payment. Try again.', 502);
  }
}

// POST /api/planner/events/:id/pay/verify { razorpayOrderId, razorpayPaymentId, razorpaySignature }
export async function memberVerifyPaymentHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = (req.body ?? {}) as Record<string, unknown>;
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  if (typeof razorpayOrderId !== 'string' || typeof razorpayPaymentId !== 'string' || typeof razorpaySignature !== 'string'
    || !verifyPaymentSignature(razorpayOrderId, razorpayPaymentId, razorpaySignature)) {
    return bad(reply, 'The payment could not be verified', 400);
  }
  const mine = await req.server.prisma.$queryRawUnsafe<unknown[]>(
    `SELECT 1 FROM planner_event_requests WHERE razorpay_order_id = $1 AND event_id = $2::uuid AND member_id = $3::uuid`,
    razorpayOrderId, id, req.memberId!,
  );
  if (!mine.length) return bad(reply, 'Payment does not match this event', 404);
  const out = await confirmPaidRequest(req.server, razorpayOrderId, razorpayPaymentId);
  return ok(reply, { id, status: 'confirmed', result: out });
}

// DELETE /api/planner/events/:id/request — withdraw an open request (not a paid seat).
export async function memberCancelRequestHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const rows = await req.server.prisma.$queryRawUnsafe<{ held: boolean }[]>(
    `UPDATE planner_event_requests SET status = 'cancelled', hold_until = NULL, updated_at = NOW()
      WHERE event_id = $1::uuid AND member_id = $2::uuid AND status IN ('pending', 'waitlisted', 'awaiting_payment', 'offered')
      RETURNING TRUE AS held`,
    id, req.memberId!,
  );
  if (!rows.length) return bad(reply, 'No open request to withdraw', 404);
  void promoteWaitlist(req.server, id).catch(() => {});
  return ok(reply, { id, status: 'cancelled' });
}

// POST /api/planner/events/:id/check-in { code } — scanned from the QR at the venue.
export async function memberCheckInHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const code = typeof (req.body as any)?.code === 'string' ? (req.body as any).code.trim().toUpperCase() : '';
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const evRow = (await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT check_in_code AS code, points, title, to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(end_date, 'YYYY-MM-DD') AS "endDate"
       FROM planner_events WHERE id = $1::uuid AND is_published`, id,
  ))[0];
  if (!evRow) return bad(reply, 'Event not found', 404);
  if (!code || !evRow.code || code !== String(evRow.code).toUpperCase()) return bad(reply, 'This check-in code is not valid. Scan the QR at the venue again.', 400);
  if (!canCheckIn(evRow, istToday(new Date()))) return bad(reply, 'Check-in opens on the day of the event', 409);
  const { planner } = await loadMemberPlanner(req);
  const ev = findEvent(planner, id);
  const inIt = (s?: string) => s === 'included' || s === 'confirmed';
  if (!ev || !(inIt(ev.status) || ev.children.some((c) => inIt(c.status)))) {
    return bad(reply, 'You are not on the list for this event. Please speak to the team at the desk.', 403);
  }
  const points = Number(evRow.points ?? 0);
  const fresh = await recordAttendance(req.server.prisma, id, req.memberId!, points, 'qr', null);
  return ok(reply, { id, title: evRow.title, checkedIn: true, already: !fresh, points: fresh ? points : 0 });
}

// GET /api/planner/events/:id/ics — calendar file for the event.
export async function memberIcsHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const { planner } = await loadMemberPlanner(req);
  const ev = findEvent(planner, id);
  if (!ev) return bad(reply, 'Event not found', 404);
  const content = eventIcs(ev, `${userWebUrl()}/calendar?event=${id}`, new Date());
  const filename = `${ev.title.replace(/[^a-z0-9]+/gi, '-').replace(/(^-|-$)/g, '').slice(0, 60) || 'event'}.ics`;
  return ok(reply, { filename, content });
}
