import type { FastifyReply, FastifyRequest } from 'fastify';
import { notifyMembers } from '../../lib/notifications.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import {
  buildMemberPlanner, istToday, parsePlannerEventInput, REQUEST_STATUSES,
  type PlannerEventRow, type RequestStatus,
} from '../../lib/plannerLogic.js';

// Member calendar / planner. Admin (Clerk) manages events at /api/planner/admin/*;
// members (JWT cookie) read their calendar and request add-ons at /api/planner/*.
// Tables: planner_events, planner_event_requests (lib/plannerLogic.ts PLANNER_DDL).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (reply: FastifyReply, error: string, code = 400) => reply.status(code).send({ success: false, data: null, error });

const EVENT_COLS = `e.id::text AS id, e.parent_id::text AS "parentId", e.title, e.description,
  e.audience_note AS "audienceNote", e.tag_label AS "tagLabel", e.city, e.cover_image_url AS "coverImageUrl",
  to_char(e.start_date, 'YYYY-MM-DD') AS "startDate", to_char(e.end_date, 'YYYY-MM-DD') AS "endDate",
  e.included_batch_ids AS "includedBatchIds", e.allow_addon AS "allowAddon", e.is_published AS "isPublished",
  e.sort_order AS "sortOrder", e.created_at AS "createdAt", e.updated_at AS "updatedAt"`;

// camelCase field → column, for create/update.
const COLUMN: Record<string, string> = {
  parentId: 'parent_id', title: 'title', description: 'description', audienceNote: 'audience_note',
  tagLabel: 'tag_label', city: 'city', coverImageUrl: 'cover_image_url', startDate: 'start_date',
  endDate: 'end_date', includedBatchIds: 'included_batch_ids', allowAddon: 'allow_addon',
  isPublished: 'is_published', sortOrder: 'sort_order',
};
const CAST: Record<string, string> = { parent_id: '::uuid', start_date: '::date', end_date: '::date', included_batch_ids: '::jsonb' };
const toParam = (k: string, v: unknown) => (k === 'includedBatchIds' && v !== null ? JSON.stringify(v) : v);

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

// ── Admin ──────────────────────────────────────────────────────────────

// GET /api/planner/admin/events?scope=upcoming|past|all
export async function adminListEventsHandler(req: FastifyRequest, reply: FastifyReply) {
  const scope = (req.query as { scope?: string }).scope ?? 'upcoming';
  const today = istToday(new Date());
  // An event inside another one counts as upcoming/past by its parent's dates.
  const effEnd = `COALESCE(p.end_date, e.end_date)`;
  const where = scope === 'past' ? `WHERE ${effEnd} < $1::date` : scope === 'all' ? `WHERE $1::text IS NOT NULL` : `WHERE ${effEnd} >= $1::date`;
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${EVENT_COLS},
            (SELECT COUNT(*)::int FROM planner_event_requests r WHERE r.event_id = e.id AND r.status = 'pending') AS "pendingRequests",
            (SELECT COUNT(*)::int FROM planner_event_requests r WHERE r.event_id = e.id AND r.status = 'confirmed') AS "confirmedRequests"
       FROM planner_events e
       LEFT JOIN planner_events p ON p.id = e.parent_id
       ${where}
      ORDER BY e.start_date ${scope === 'past' ? 'DESC' : 'ASC'}, e.sort_order, e.title`,
    today,
  );
  return reply.send({ success: true, data: rows, error: null });
}

// POST /api/planner/admin/events
export async function adminCreateEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = parsePlannerEventInput(req.body, false);
  if (!parsed.ok) return bad(reply, parsed.error);
  const v = parsed.value;
  const parentErr = await checkParent(req, v.parentId);
  if (parentErr) return bad(reply, parentErr);
  const keys = Object.keys(v).filter((k) => COLUMN[k]);
  const cols = keys.map((k) => COLUMN[k]);
  const vals = keys.map((k, i) => `$${i + 1}${CAST[COLUMN[k]] ?? ''}`);
  const rows = await req.server.prisma.$queryRawUnsafe<{ id: string }[]>(
    `INSERT INTO planner_events (${cols.join(', ')}) VALUES (${vals.join(', ')}) RETURNING id::text`,
    ...keys.map((k) => toParam(k, v[k])),
  );
  return reply.status(201).send({ success: true, data: { id: rows[0].id }, error: null });
}

// PUT /api/planner/admin/events/:id — send only the fields to change.
export async function adminUpdateEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const current = await req.server.prisma.$queryRawUnsafe<any[]>(`SELECT ${EVENT_COLS} FROM planner_events e WHERE e.id = $1::uuid`, id);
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
  if (!keys.length) return reply.send({ success: true, data: { id }, error: null });
  const sets = keys.map((k, i) => `${COLUMN[k]} = $${i + 1}${CAST[COLUMN[k]] ?? ''}`);
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE planner_events SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${keys.length + 1}::uuid`,
    ...keys.map((k) => toParam(k, v[k])), id,
  );
  return reply.send({ success: true, data: { id }, error: null });
}

// DELETE /api/planner/admin/events/:id — also removes events inside it and their requests.
export async function adminDeleteEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const n = await req.server.prisma.$executeRawUnsafe(`DELETE FROM planner_events WHERE id = $1::uuid`, id);
  if (!n) return bad(reply, 'Event not found', 404);
  return reply.send({ success: true, data: { id }, error: null });
}

// GET /api/planner/admin/requests?status=pending|confirmed|declined|cancelled|all&eventId=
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
            r.decided_at AS "decidedAt", a.full_name AS "decidedByName",
            e.id::text AS "eventId", e.title AS "eventTitle", to_char(e.start_date, 'YYYY-MM-DD') AS "startDate",
            to_char(e.end_date, 'YYYY-MM-DD') AS "endDate", p.title AS "parentTitle",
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
  return reply.send({ success: true, data: rows, error: null });
}

// POST /api/planner/admin/requests/:id/decide { status: 'confirmed' | 'declined', adminNote? }
export async function adminDecideRequestHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const { status, adminNote } = (req.body ?? {}) as { status?: string; adminNote?: unknown };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid request id');
  if (status !== 'confirmed' && status !== 'declined') return bad(reply, 'status must be confirmed or declined');
  const note = typeof adminNote === 'string' ? adminNote.trim().slice(0, 1000) || null : null;
  const admin = await req.server.prisma.admin.findFirst({ where: { clerkId: req.user as any }, select: { id: true } });
  const rows = await req.server.prisma.$queryRawUnsafe<{ member_id: string; title: string }[]>(
    `UPDATE planner_event_requests r
        SET status = $1, admin_note = $2, decided_by = $3::uuid, decided_at = NOW(), updated_at = NOW()
       FROM planner_events e
      WHERE r.id = $4::uuid AND e.id = r.event_id AND r.status <> 'cancelled'
      RETURNING r.member_id::text AS member_id, e.title`,
    status, note, admin?.id ?? null, id,
  );
  if (!rows[0]) return bad(reply, 'Request not found or cancelled by the member', 404);
  const { member_id, title } = rows[0];
  void notifyMembers(req.server, {
    memberIds: [member_id],
    title: status === 'confirmed' ? 'Your spot is confirmed' : 'About your event request',
    body: status === 'confirmed'
      ? `You're confirmed for ${title}.${note ? ` ${note}` : ''}`
      : `Your request for ${title} was not approved.${note ? ` ${note}` : ''}`,
    type: 'planner_request',
    actionUrl: '/calendar',
  });
  return reply.send({ success: true, data: { id, status }, error: null });
}

// ── Member ─────────────────────────────────────────────────────────────

async function loadMemberPlanner(req: FastifyRequest) {
  const memberId = req.memberId!;
  const today = istToday(new Date());
  const [member, rows, reqs] = await Promise.all([
    req.server.prisma.$queryRawUnsafe<{ batch_id: string | null }[]>(`SELECT batch_id::text FROM members WHERE id = $1::uuid`, memberId),
    req.server.prisma.$queryRawUnsafe<PlannerEventRow[]>(
      `SELECT ${EVENT_COLS} FROM planner_events e
        WHERE e.is_published
          AND (e.parent_id IS NULL OR EXISTS (SELECT 1 FROM planner_events p WHERE p.id = e.parent_id AND p.is_published))`,
    ),
    req.server.prisma.$queryRawUnsafe<{ event_id: string; status: RequestStatus; note: string | null; admin_note: string | null }[]>(
      `SELECT event_id::text, status, note, admin_note FROM planner_event_requests WHERE member_id = $1::uuid`, memberId,
    ),
  ]);
  const requestMap = new Map(reqs.map((r) => [r.event_id, r.status]));
  const notes = new Map(reqs.map((r) => [r.event_id, r.admin_note]));
  const planner = buildMemberPlanner(rows, member[0]?.batch_id ?? null, requestMap, today);
  return { today, planner, notes };
}

// GET /api/planner — the member's calendar.
export async function memberPlannerHandler(req: FastifyRequest, reply: FastifyReply) {
  const { today, planner, notes } = await loadMemberPlanner(req);
  const withNote = (e: any): any => ({ ...e, adminNote: notes.get(e.id) ?? null, children: e.children.map(withNote) });
  return reply.send({
    success: true,
    data: { today, events: planner.events.map(withNote), lineup: planner.lineup.map(withNote) },
    error: null,
  });
}

// POST /api/planner/events/:id/request { note? } — ask for an add-on event.
export async function memberRequestHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const note = typeof (req.body as any)?.note === 'string' ? (req.body as any).note.trim().slice(0, 500) || null : null;
  const { planner } = await loadMemberPlanner(req);
  const all = planner.events.flatMap((e) => [e, ...e.children]);
  const ev = all.find((e) => e.id === id);
  if (!ev) return bad(reply, 'Event not found', 404);
  if (!ev.canRequest) return bad(reply, ev.status === 'pending' ? 'You have already requested this event' : 'This event cannot be requested', 409);
  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO planner_event_requests (event_id, member_id, status, note)
     VALUES ($1::uuid, $2::uuid, 'pending', $3)
     ON CONFLICT (event_id, member_id) DO UPDATE
       SET status = 'pending', note = EXCLUDED.note, admin_note = NULL, decided_by = NULL, decided_at = NULL, updated_at = NOW()`,
    id, req.memberId!, note,
  );
  const m = await req.server.prisma.$queryRawUnsafe<{ name: string }[]>(
    `SELECT TRIM(first_name || ' ' || COALESCE(last_name, '')) AS name FROM members WHERE id = $1::uuid`, req.memberId!,
  );
  const memberName = m[0]?.name || 'A member';
  void createAdminNotification(req.server.prisma, {
    title: 'New event request',
    body: `${memberName} requested ${ev.title}`,
    type: 'planner_request',
    metadata: { eventId: id, memberId: req.memberId },
  });
  (req.server as any).io?.to('admin').emit('admin:planner_request', { eventId: id, memberId: req.memberId, memberName, eventTitle: ev.title });
  return reply.send({ success: true, data: { id, status: 'pending' }, error: null });
}

// DELETE /api/planner/events/:id/request — withdraw a pending request.
export async function memberCancelRequestHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return bad(reply, 'Invalid event id');
  const n = await req.server.prisma.$executeRawUnsafe(
    `UPDATE planner_event_requests SET status = 'cancelled', updated_at = NOW()
      WHERE event_id = $1::uuid AND member_id = $2::uuid AND status = 'pending'`,
    id, req.memberId!,
  );
  if (!n) return bad(reply, 'No pending request to withdraw', 404);
  return reply.send({ success: true, data: { id, status: 'cancelled' }, error: null });
}
