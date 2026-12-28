// SQL for phoned (channel 'phone') Voice Broadcasts (raw-SQL tables voice_broadcasts /
// voice_broadcast_calls, created by VOICE_BROADCAST_DDL in plugins/prisma.ts).
import type { FastifyInstance } from 'fastify';
import { FINAL_CALL_STATUSES, IN_FLIGHT_CALL_STATUSES, type CallStatus, type PlannedCall, type RecipientInput } from './voiceBroadcastLogic.js';
import type { ClaimedCall, InFlightCall, VoiceBroadcastStore } from './voiceBroadcastDispatch.js';

type Db = Pick<FastifyInstance['prisma'], '$queryRawUnsafe' | '$executeRawUnsafe'>;

const FINAL_SQL = FINAL_CALL_STATUSES.map((s) => `'${s}'`).join(',');
const IN_FLIGHT_SQL = IN_FLIGHT_CALL_STATUSES.map((s) => `'${s}'`).join(',');

/** Active members of a batch who would be called (phone not yet checked). */
export async function loadBatchRecipients(db: Db, batchId: string): Promise<RecipientInput[]> {
  return db.$queryRawUnsafe<RecipientInput[]>(
    `SELECT m.id::text AS "memberId",
            COALESCE(NULLIF(TRIM(CONCAT_WS(' ', m.first_name, m.last_name)), ''), m.member_id, 'Member') AS name,
            m.phone
       FROM members m
      WHERE m.batch_id = $1::uuid AND m.status = 'active' AND m.deleted_at IS NULL
      ORDER BY m.first_name, m.last_name`,
    batchId,
  );
}

export function sqlVoiceBroadcastStore(db: Db): VoiceBroadcastStore {
  return {
    async markMissed(now, maxLate) {
      return db.$executeRawUnsafe(
        `UPDATE voice_broadcasts SET status = 'missed', updated_at = NOW(),
                last_error = 'Not started: the call job was not running at the scheduled time'
          WHERE channel = 'phone' AND status = 'scheduled' AND scheduled_at < $1::timestamptz - make_interval(mins => $2::int)`,
        now, maxLate,
      );
    },
    async claimDue(now, maxLate) {
      return db.$queryRawUnsafe(
        `UPDATE voice_broadcasts SET status = 'in_progress', started_at = NOW(), updated_at = NOW()
          WHERE channel = 'phone' AND status = 'scheduled' AND scheduled_at <= $1::timestamptz
            AND scheduled_at >= $1::timestamptz - make_interval(mins => $2::int)
          RETURNING id::text, batch_id::text AS "batchId"`,
        now, maxLate,
      );
    },
    batchRecipients: (batchId) => loadBatchRecipients(db, batchId),
    async insertCalls(broadcastId, calls: PlannedCall[]) {
      if (!calls.length) return;
      await db.$executeRawUnsafe(
        `INSERT INTO voice_broadcast_calls (broadcast_id, member_id, member_name, phone, status, error, ended_at)
         SELECT $1::uuid, x.member_id::uuid, x.member_name, x.phone, x.status, x.error,
                CASE WHEN x.status = 'skipped' THEN NOW() END
           FROM jsonb_to_recordset($2::jsonb) AS x(member_id text, member_name text, phone text, status text, error text)
         ON CONFLICT (broadcast_id, phone) DO NOTHING`,
        broadcastId,
        JSON.stringify(calls.map((c) => ({ member_id: c.memberId, member_name: c.name, phone: c.phone, status: c.status, error: c.error }))),
      );
    },
    async inFlightCalls(limit) {
      return db.$queryRawUnsafe<InFlightCall[]>(
        `SELECT id::text, provider_call_id AS sid, status, placed_at AS "placedAt"
           FROM voice_broadcast_calls
          WHERE broadcast_id IN (SELECT id FROM voice_broadcasts WHERE channel = 'phone')
            AND status IN (${IN_FLIGHT_SQL}) AND (placed_at IS NULL OR placed_at < NOW() - INTERVAL '20 seconds')
          ORDER BY placed_at NULLS FIRST LIMIT $1::int`,
        limit,
      );
    },
    async updateCall(id, p) {
      await db.$executeRawUnsafe(
        `UPDATE voice_broadcast_calls
            SET status = $2,
                provider_call_id = COALESCE($3, provider_call_id),
                duration_seconds = COALESCE($4::int, duration_seconds),
                error = COALESCE($5, error),
                ended_at = CASE WHEN $6::boolean THEN COALESCE(ended_at, NOW()) ELSE ended_at END,
                updated_at = NOW()
          WHERE id = $1::uuid`,
        id, p.status as CallStatus, p.sid ?? null, p.durationSeconds ?? null, p.error ?? null, !!p.ended,
      );
    },
    async claimQueuedCall() {
      const rows = await db.$queryRawUnsafe<ClaimedCall[]>(
        `UPDATE voice_broadcast_calls c
            SET status = 'calling', placed_at = NOW(), updated_at = NOW()
           FROM voice_broadcasts b
          WHERE c.id = (
                  SELECT c2.id FROM voice_broadcast_calls c2
                    JOIN voice_broadcasts b2 ON b2.id = c2.broadcast_id AND b2.status = 'in_progress' AND b2.channel = 'phone'
                   WHERE c2.status = 'queued'
                   ORDER BY b2.scheduled_at, c2.created_at, c2.id
                   LIMIT 1 FOR UPDATE OF c2 SKIP LOCKED)
            AND b.id = c.broadcast_id AND c.status = 'queued'
          RETURNING c.id::text, c.phone, c.broadcast_id::text AS "broadcastId", b.audio_url AS "audioUrl", b.audio_seconds AS "audioSeconds"`,
      );
      return rows[0] ?? null;
    },
    async cancelQueued(reason) {
      return db.$executeRawUnsafe(
        `UPDATE voice_broadcast_calls SET status = 'canceled', error = $1, ended_at = NOW(), updated_at = NOW()
          WHERE status = 'queued'`,
        reason,
      );
    },
    async completeFinished() {
      return db.$executeRawUnsafe(
        `UPDATE voice_broadcasts b SET status = 'completed', finished_at = NOW(), updated_at = NOW()
          WHERE b.channel = 'phone' AND b.status = 'in_progress'
            AND NOT EXISTS (SELECT 1 FROM voice_broadcast_calls c WHERE c.broadcast_id = b.id AND c.status NOT IN (${FINAL_SQL}))`,
      );
    },
  };
}
