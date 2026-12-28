// In-app Voice Broadcast calls: at the scheduled time every active member of the
// batch gets a "ringing" call row. A member who has the web or mobile app open
// sees a ringing call screen; when they answer, the app plays the recording and
// the call ends with it. No phone number and no calling provider are involved
// (the Twilio path is lib/voiceBroadcastDispatch.ts, unused while
// activeVoiceChannel() is 'in_app').
//
// The database row is the truth. The socket event voice_call:changed only makes
// open apps re-read it sooner: it may not reach a member connected to another
// Cloud Run instance, so apps also ask again after `checkInSeconds`
// (nextCheckSeconds), which is timed to the member's next scheduled broadcast.
import type { FastifyInstance } from 'fastify';
import {
  FINAL_CALL_STATUSES,
  MAX_LATE_MINUTES,
  RING_SECONDS,
  isWithinCallWindow,
  nextCheckSeconds,
} from './voiceBroadcastLogic.js';

type Db = Pick<FastifyInstance['prisma'], '$queryRawUnsafe' | '$executeRawUnsafe'>;
type Io = Pick<FastifyInstance['io'], 'to'>;

export const VOICE_CALL_EVENT = 'voice_call:changed';
/** An answer or a status write that was already on its way when the ring ended still counts. */
export const RING_GRACE_SECONDS = 15;
/** An answered call whose app never reported the end (closed mid-call) is closed this long after the recording. */
const ANSWERED_CLOSE_AFTER_SECONDS = 120;

const FINAL_SQL = FINAL_CALL_STATUSES.map((s) => `'${s}'`).join(',');

export function notifyVoiceCall(io: Io | undefined, memberIds: Array<string | null>) {
  for (const id of memberIds) if (id) io?.to(`user:${id}`).emit(VOICE_CALL_EVENT, {});
}

/** One run of the "voice_broadcasts" job for in-app calls. */
export async function runInAppVoiceBroadcasts(db: Db, io: Io | undefined, now: Date) {
  const missed = await db.$executeRawUnsafe(
    `UPDATE voice_broadcasts SET status = 'missed', updated_at = NOW(),
            last_error = 'Not started: the call job was not running at the scheduled time'
      WHERE channel = 'in_app' AND status = 'scheduled'
        AND scheduled_at < $1::timestamptz - make_interval(mins => $2::int)`,
    now, MAX_LATE_MINUTES,
  );

  // Close calls that rang out, and answered calls whose app went away.
  const expired = await db.$executeRawUnsafe(
    `UPDATE voice_broadcast_calls c
        SET status = CASE WHEN c.rang_at IS NULL THEN 'not_open' ELSE 'no_answer' END,
            ended_at = NOW(), updated_at = NOW()
       FROM voice_broadcasts b
      WHERE b.id = c.broadcast_id AND b.channel = 'in_app' AND c.status = 'ringing'
        AND c.placed_at < NOW() - make_interval(secs => $1::int)`,
    RING_SECONDS + RING_GRACE_SECONDS,
  );
  await db.$executeRawUnsafe(
    `UPDATE voice_broadcast_calls c SET status = 'answered', ended_at = NOW(), updated_at = NOW()
       FROM voice_broadcasts b
      WHERE b.id = c.broadcast_id AND b.channel = 'in_app' AND c.status = 'in_progress'
        AND c.answered_at < NOW() - make_interval(secs => b.audio_seconds + $1::int)`,
    ANSWERED_CLOSE_AFTER_SECONDS,
  );

  // Start due broadcasts. One statement, so a broadcast can never be marked
  // started without its calls, and two runs can never ring a member twice.
  let started: Array<{ broadcastId: string; memberId: string | null }> = [];
  if (isWithinCallWindow(now)) {
    started = await db.$queryRawUnsafe(
      `WITH due AS (
         UPDATE voice_broadcasts SET status = 'in_progress', started_at = NOW(), updated_at = NOW()
          WHERE channel = 'in_app' AND status = 'scheduled' AND scheduled_at <= $1::timestamptz
            AND scheduled_at >= $1::timestamptz - make_interval(mins => $2::int)
          RETURNING id, batch_id
       ), ins AS (
         INSERT INTO voice_broadcast_calls (broadcast_id, member_id, member_name, status, placed_at)
         SELECT due.id, m.id,
                COALESCE(NULLIF(TRIM(CONCAT_WS(' ', m.first_name, m.last_name)), ''), m.member_id, 'Member'),
                'ringing', NOW()
           FROM due JOIN members m ON m.batch_id = due.batch_id AND m.status = 'active' AND m.deleted_at IS NULL
         RETURNING broadcast_id, member_id
       )
       SELECT due.id::text AS "broadcastId", ins.member_id::text AS "memberId"
         FROM due LEFT JOIN ins ON ins.broadcast_id = due.id`,
      now, MAX_LATE_MINUTES,
    );
    notifyVoiceCall(io, started.map((r) => r.memberId));
  }

  const completed = await db.$executeRawUnsafe(
    `UPDATE voice_broadcasts b SET status = 'completed', finished_at = NOW(), updated_at = NOW()
      WHERE b.channel = 'in_app' AND b.status = 'in_progress'
        AND NOT EXISTS (SELECT 1 FROM voice_broadcast_calls c WHERE c.broadcast_id = b.id AND c.status NOT IN (${FINAL_SQL}))`,
  );

  return {
    missed,
    started: new Set(started.map((r) => r.broadcastId)).size,
    ringing: started.filter((r) => r.memberId).length,
    expired,
    completed,
  };
}

export interface IncomingVoiceCall {
  id: string; title: string; audioUrl: string; audioSeconds: number; secondsLeft: number;
}

/** The member's ringing call, if any, and when their app should ask again. */
export async function incomingVoiceCall(db: Db, memberId: string): Promise<{ call: IncomingVoiceCall | null; checkInSeconds: number }> {
  const [calls, next] = await Promise.all([
    db.$queryRawUnsafe<IncomingVoiceCall[]>(
      `SELECT c.id::text, b.title, b.audio_url AS "audioUrl", b.audio_seconds AS "audioSeconds",
              GREATEST(1, CEIL($2::int - EXTRACT(EPOCH FROM NOW() - c.placed_at)))::int AS "secondsLeft"
         FROM voice_broadcast_calls c JOIN voice_broadcasts b ON b.id = c.broadcast_id
        WHERE c.member_id = $1::uuid AND c.status = 'ringing'
          AND b.channel = 'in_app' AND b.status = 'in_progress'
          AND c.placed_at > NOW() - make_interval(secs => $2::int)
        ORDER BY c.placed_at, c.id LIMIT 1`,
      memberId, RING_SECONDS,
    ),
    db.$queryRawUnsafe<Array<{ seconds: number | null }>>(
      `SELECT CEIL(EXTRACT(EPOCH FROM MIN(vb.scheduled_at) - NOW()))::int AS seconds
         FROM voice_broadcasts vb JOIN members m ON m.batch_id = vb.batch_id
        WHERE m.id = $1::uuid AND m.status = 'active' AND vb.channel = 'in_app' AND vb.status = 'scheduled'
          AND vb.scheduled_at > NOW() - make_interval(mins => $2::int)`,
      memberId, MAX_LATE_MINUTES,
    ),
  ]);
  return { call: calls[0] ?? null, checkInSeconds: nextCheckSeconds(next[0]?.seconds ?? null) };
}

/** The app is showing the ringing screen (tells "did not answer" from "app not open"). */
export async function markVoiceCallRang(db: Db, memberId: string, callId: string): Promise<boolean> {
  return (await db.$executeRawUnsafe(
    `UPDATE voice_broadcast_calls SET rang_at = COALESCE(rang_at, NOW()), updated_at = NOW()
      WHERE id = $1::uuid AND member_id = $2::uuid AND status = 'ringing'`,
    callId, memberId,
  )) > 0;
}

/** Only the first device to answer wins; false when it is no longer ringing. */
export async function answerVoiceCall(db: Db, memberId: string, callId: string): Promise<boolean> {
  return (await db.$executeRawUnsafe(
    `UPDATE voice_broadcast_calls c
        SET status = 'in_progress', rang_at = COALESCE(c.rang_at, NOW()), answered_at = NOW(), updated_at = NOW()
       FROM voice_broadcasts b
      WHERE c.id = $1::uuid AND c.member_id = $2::uuid AND c.status = 'ringing'
        AND b.id = c.broadcast_id AND b.channel = 'in_app' AND b.status = 'in_progress'
        AND c.placed_at > NOW() - make_interval(secs => $3::int)`,
    callId, memberId, RING_SECONDS + RING_GRACE_SECONDS,
  )) > 0;
}

export async function declineVoiceCall(db: Db, memberId: string, callId: string): Promise<boolean> {
  return (await db.$executeRawUnsafe(
    `UPDATE voice_broadcast_calls
        SET status = 'declined', rang_at = COALESCE(rang_at, NOW()), ended_at = NOW(), updated_at = NOW()
      WHERE id = $1::uuid AND member_id = $2::uuid AND status = 'ringing'`,
    callId, memberId,
  )) > 0;
}

/** The recording finished or the member hung up after hearing `seconds` of it. */
export async function endVoiceCall(db: Db, memberId: string, callId: string, seconds: number): Promise<boolean> {
  return (await db.$executeRawUnsafe(
    `UPDATE voice_broadcast_calls c
        SET status = 'answered', duration_seconds = LEAST($3::int, b.audio_seconds), ended_at = NOW(), updated_at = NOW()
       FROM voice_broadcasts b
      WHERE c.id = $1::uuid AND c.member_id = $2::uuid AND c.status = 'in_progress' AND b.id = c.broadcast_id`,
    callId, memberId, Math.max(0, Math.min(3600, Math.round(seconds))),
  )) > 0;
}
