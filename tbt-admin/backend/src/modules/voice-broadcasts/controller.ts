// Voice Broadcasts admin API (/api/voice-broadcasts, Clerk; Admin / Super Admin).
// Admins schedule a recorded message for a batch; the "voice_broadcasts"
// scheduled job (jobs/scheduledJobs.ts) starts the calls. Nothing here calls anyone.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getActingAdmin } from '../../lib/adminRole.js';
import {
  activeVoiceChannel,
  canManageVoiceBroadcasts,
  planRecipients,
  summarizeCalls,
  validateBroadcastInput,
  VOICE_BROADCAST_JOB_KEY,
  type BroadcastInput,
} from '../../lib/voiceBroadcastLogic.js';
import { loadBatchRecipients } from '../../lib/voiceBroadcastData.js';
import { notifyVoiceCall } from '../../lib/inAppVoiceCalls.js';
import { voiceProviderProblem } from '../../lib/voiceCallProvider.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ok = (reply: FastifyReply, data: unknown) => reply.send({ success: true, data, error: null });
const fail = (reply: FastifyReply, status: number, error: string) => reply.status(status).send({ success: false, data: null, error });

type IdParams = { id: string };

async function requireManager(req: FastifyRequest, reply: FastifyReply) {
  const acting = await getActingAdmin(req).catch(() => null);
  if (!acting) { fail(reply, 403, 'Admin account not found'); return null; }
  if (!canManageVoiceBroadcasts(acting.role as string)) { fail(reply, 403, 'Only Admin and Super Admin can manage voice broadcasts.'); return null; }
  return acting;
}

const BROADCAST_COLUMNS = `
  vb.id::text, vb.title, vb.channel, vb.batch_id::text AS "batchId", b.name AS "batchName",
  vb.audio_url AS "audioUrl", vb.audio_name AS "audioName", vb.audio_seconds AS "audioSeconds",
  vb.scheduled_at AS "scheduledAt", vb.status, vb.created_at AS "createdAt", vb.started_at AS "startedAt",
  vb.finished_at AS "finishedAt", vb.cancelled_at AS "cancelledAt", vb.last_error AS "lastError",
  ca.full_name AS "createdByName", xa.full_name AS "cancelledByName"`;
const BROADCAST_FROM = `
  FROM voice_broadcasts vb
  LEFT JOIN batches b ON b.id = vb.batch_id
  LEFT JOIN admins ca ON ca.id = vb.created_by
  LEFT JOIN admins xa ON xa.id = vb.cancelled_by`;

async function withCounts(prisma: any, rows: any[]) {
  if (!rows.length) return rows;
  const calls = await prisma.$queryRawUnsafe(
    `SELECT broadcast_id::text AS "broadcastId", status FROM voice_broadcast_calls WHERE broadcast_id = ANY($1::uuid[])`,
    rows.map((r) => r.id),
  ) as Array<{ broadcastId: string; status: string }>;
  return rows.map((r) => ({ ...r, calls: summarizeCalls(calls.filter((c) => c.broadcastId === r.id).map((c) => c.status)) }));
}

async function loadBroadcast(prisma: any, id: string) {
  const rows = await prisma.$queryRawUnsafe(`SELECT ${BROADCAST_COLUMNS} ${BROADCAST_FROM} WHERE vb.id = $1::uuid`, id) as any[];
  return rows[0] ? (await withCounts(prisma, rows))[0] : null;
}

/** Callable members of a batch now (the real list is taken again when the broadcast starts). */
async function recipientCounts(prisma: any, batchId: string) {
  const members = await loadBatchRecipients(prisma, batchId);
  // In-app calls need no phone number.
  if (activeVoiceChannel() === 'in_app') return { members: members.length, callable: members.length, noPhone: 0 };
  const planned = planRecipients(members);
  return { members: planned.length, callable: planned.filter((p) => p.status === 'queued').length, noPhone: planned.filter((p) => p.status === 'skipped').length };
}

// GET /api/voice-broadcasts
export async function listBroadcastsHandler(req: FastifyRequest, reply: FastifyReply) {
  if (!(await requireManager(req, reply))) return;
  const prisma = req.server.prisma;
  const rows = await prisma.$queryRawUnsafe(
    `SELECT ${BROADCAST_COLUMNS} ${BROADCAST_FROM}
      ORDER BY CASE WHEN vb.status IN ('scheduled', 'in_progress') THEN 0 ELSE 1 END,
               CASE WHEN vb.status IN ('scheduled', 'in_progress') THEN vb.scheduled_at END ASC,
               vb.scheduled_at DESC
      LIMIT 200`,
  ) as any[];
  const job = await prisma.$queryRawUnsafe(
    `SELECT enabled FROM scheduled_job_settings WHERE job_key = $1::text`, VOICE_BROADCAST_JOB_KEY,
  ).catch(() => []) as Array<{ enabled: boolean }>;
  const channel = activeVoiceChannel();
  const problem = channel === 'phone' ? voiceProviderProblem() : null;
  return ok(reply, {
    broadcasts: await withCounts(prisma, rows),
    channel,
    provider: { ready: !problem, problem },
    job: { key: VOICE_BROADCAST_JOB_KEY, enabled: job[0]?.enabled === true },
  });
}

// GET /api/voice-broadcasts/recipients?batchId=
export async function recipientsHandler(req: FastifyRequest<{ Querystring: { batchId?: string } }>, reply: FastifyReply) {
  if (!(await requireManager(req, reply))) return;
  const batchId = req.query?.batchId ?? '';
  if (!UUID.test(batchId)) return fail(reply, 400, 'Choose a batch.');
  return ok(reply, await recipientCounts(req.server.prisma, batchId));
}

// GET /api/voice-broadcasts/:id/calls
export async function listCallsHandler(req: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
  if (!(await requireManager(req, reply))) return;
  if (!UUID.test(req.params.id)) return fail(reply, 400, 'Invalid broadcast id');
  const prisma = req.server.prisma;
  const broadcast = await loadBroadcast(prisma, req.params.id);
  if (!broadcast) return fail(reply, 404, 'Broadcast not found');
  const calls = await prisma.$queryRawUnsafe(
    `SELECT c.id::text, c.member_id::text AS "memberId", c.member_name AS "memberName", COALESCE(c.phone, m.phone) AS phone, c.status,
            c.duration_seconds AS "durationSeconds", c.error, c.placed_at AS "placedAt", c.ended_at AS "endedAt"
       FROM voice_broadcast_calls c LEFT JOIN members m ON m.id = c.member_id
      WHERE c.broadcast_id = $1::uuid
      ORDER BY c.member_name NULLS LAST, c.id`,
    req.params.id,
  );
  return ok(reply, { broadcast, calls });
}

async function checkBatch(prisma: any, reply: FastifyReply, batchId: string) {
  const batch = await prisma.$queryRawUnsafe(`SELECT id FROM batches WHERE id = $1::uuid`, batchId) as unknown[];
  if (!batch.length) { fail(reply, 400, 'That batch does not exist.'); return false; }
  const counts = await recipientCounts(prisma, batchId);
  if (!counts.callable) { fail(reply, 400, activeVoiceChannel() === 'in_app' ? 'This batch has no active members.' : 'This batch has no active members with a valid phone number.'); return false; }
  return true;
}

// POST /api/voice-broadcasts
export async function createBroadcastHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await requireManager(req, reply);
  if (!acting) return;
  const v = validateBroadcastInput((req.body ?? {}) as BroadcastInput, new Date());
  if (!v.ok) return fail(reply, 400, v.error);
  const prisma = req.server.prisma;
  if (!(await checkBatch(prisma, reply, v.value.batchId))) return;
  const rows = await prisma.$queryRawUnsafe(
    `INSERT INTO voice_broadcasts (title, batch_id, audio_url, audio_name, audio_seconds, scheduled_at, created_by, channel)
     VALUES ($1, $2::uuid, $3, $4, $5::int, $6::timestamptz, $7::uuid, $8) RETURNING id::text`,
    v.value.title, v.value.batchId, v.value.audioUrl, v.value.audioName, v.value.audioSeconds, v.value.scheduledAt, acting.id, activeVoiceChannel(),
  ) as Array<{ id: string }>;
  return ok(reply, await loadBroadcast(prisma, rows[0].id));
}

// PUT /api/voice-broadcasts/:id — only while still scheduled
export async function updateBroadcastHandler(req: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
  if (!(await requireManager(req, reply))) return;
  if (!UUID.test(req.params.id)) return fail(reply, 400, 'Invalid broadcast id');
  const v = validateBroadcastInput((req.body ?? {}) as BroadcastInput, new Date());
  if (!v.ok) return fail(reply, 400, v.error);
  const prisma = req.server.prisma;
  if (!(await checkBatch(prisma, reply, v.value.batchId))) return;
  const n = await prisma.$executeRawUnsafe(
    `UPDATE voice_broadcasts
        SET title = $2, batch_id = $3::uuid, audio_url = $4, audio_name = $5, audio_seconds = $6::int,
            scheduled_at = $7::timestamptz, updated_at = NOW()
      WHERE id = $1::uuid AND status = 'scheduled'`,
    req.params.id, v.value.title, v.value.batchId, v.value.audioUrl, v.value.audioName, v.value.audioSeconds, v.value.scheduledAt,
  );
  if (!n) return fail(reply, 409, 'Only a broadcast that has not started can be edited.');
  return ok(reply, await loadBroadcast(prisma, req.params.id));
}

// POST /api/voice-broadcasts/:id/cancel — before it starts, or to stop the calls not answered yet
export async function cancelBroadcastHandler(req: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
  const acting = await requireManager(req, reply);
  if (!acting) return;
  if (!UUID.test(req.params.id)) return fail(reply, 400, 'Invalid broadcast id');
  const prisma = req.server.prisma;
  const done = await prisma.$transaction(async (tx: any) => {
    const n = await tx.$executeRawUnsafe(
      `UPDATE voice_broadcasts SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $2::uuid, updated_at = NOW()
        WHERE id = $1::uuid AND status IN ('scheduled', 'in_progress')`,
      req.params.id, acting.id,
    );
    if (!n) return null;
    // A phoned call that is already ringing cannot be recalled; an in-app one stops ringing.
    return await tx.$queryRawUnsafe(
      `UPDATE voice_broadcast_calls SET status = 'canceled', error = 'Broadcast cancelled', ended_at = NOW(), updated_at = NOW()
        WHERE broadcast_id = $1::uuid
          AND (status = 'queued'
               OR (status = 'ringing' AND EXISTS (SELECT 1 FROM voice_broadcasts WHERE id = $1::uuid AND channel = 'in_app')))
        RETURNING member_id::text AS "memberId"`,
      req.params.id,
    ) as Array<{ memberId: string | null }>;
  });
  if (!done) return fail(reply, 409, 'This broadcast has already finished.');
  notifyVoiceCall(req.server.io, done.map((r: { memberId: string | null }) => r.memberId));
  return ok(reply, await loadBroadcast(prisma, req.params.id));
}

// DELETE /api/voice-broadcasts/:id — only one that never placed a call
export async function deleteBroadcastHandler(req: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
  if (!(await requireManager(req, reply))) return;
  if (!UUID.test(req.params.id)) return fail(reply, 400, 'Invalid broadcast id');
  const n = await req.server.prisma.$executeRawUnsafe(
    `DELETE FROM voice_broadcasts vb
      WHERE vb.id = $1::uuid AND vb.status IN ('scheduled', 'cancelled', 'missed')
        AND NOT EXISTS (SELECT 1 FROM voice_broadcast_calls c WHERE c.broadcast_id = vb.id AND c.placed_at IS NOT NULL)`,
    req.params.id,
  );
  if (!n) return fail(reply, 409, 'A broadcast that placed calls is kept for its history. Cancel it instead.');
  return ok(reply, { deleted: req.params.id });
}
