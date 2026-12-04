// Database side of in-app support voice calls: call legs (history), missed-call
// alerts, recordings and the monthly usage alert. Rules live in
// supportCallHistory.ts (pure); this file only reads/writes and notifies.
import type { FastifyInstance } from 'fastify';
import { env } from '../config/env.js';
import {
  istMonth,
  legMinutes,
  parseUsageSettings,
  shouldSendUsageAlert,
  usageThresholdMinutes,
  type UsageSettings,
} from './supportCallHistory.js';
import { createAdminNotification } from './adminNotifications.js';
import { sendWhatsappMessage } from './whatsapp.js';
import { sendPushToMember } from './pushNotifications.js';

type Db = { $queryRawUnsafe: (q: string, ...v: any[]) => Promise<any>; $executeRawUnsafe: (q: string, ...v: any[]) => Promise<any> };

const USAGE_SETTINGS_KEY = 'voice_usage';
const USAGE_ALERT_MONTH_KEY = 'voice_usage_alert_month';

// ── Legs ────────────────────────────────────────────────────────────────────

/** Opens a leg for this person; an earlier open leg of theirs on the same call is closed (they re-joined). */
export async function openLeg(db: Db, p: { sessionId: string; kind: 'member' | 'host'; personId: string; name: string }): Promise<string> {
  await db.$executeRawUnsafe(
    `UPDATE support_call_legs SET left_at = NOW(), end_reason = 'rejoined'
     WHERE session_id = $1::uuid AND kind = $2 AND person_id = $3::uuid AND left_at IS NULL`,
    p.sessionId, p.kind, p.personId,
  );
  const rows = await db.$queryRawUnsafe(
    `INSERT INTO support_call_legs (session_id, kind, person_id, name) VALUES ($1::uuid, $2, $3::uuid, $4) RETURNING id`,
    p.sessionId, p.kind, p.personId, p.name.slice(0, 200),
  );
  return rows[0].id as string;
}

/** Closes the caller's own open leg. Returns false when it is not theirs or already closed. */
export async function closeLeg(db: Db, p: { legId: string; kind: 'member' | 'host'; personId: string; reason: string }): Promise<boolean> {
  const rows = await db.$queryRawUnsafe(
    `UPDATE support_call_legs SET left_at = NOW(), end_reason = $4
     WHERE id = $1::uuid AND kind = $2 AND person_id = $3::uuid AND left_at IS NULL
     RETURNING id`,
    p.legId, p.kind, p.personId, p.reason.slice(0, 30),
  );
  return rows.length > 0;
}

/** Open legs on a session (people currently on the call, per our own records). */
export async function openLegs(db: Db, sessionId: string): Promise<Array<{ kind: string; person_id: string; joined_at: Date }>> {
  return db.$queryRawUnsafe(
    `SELECT kind, person_id, joined_at FROM support_call_legs WHERE session_id = $1::uuid AND left_at IS NULL`,
    sessionId,
  );
}

// ── Usage ───────────────────────────────────────────────────────────────────

export async function loadUsageSettings(db: Db): Promise<UsageSettings> {
  const rows = await db.$queryRawUnsafe(`SELECT value FROM support_call_settings WHERE key = $1`, USAGE_SETTINGS_KEY);
  return parseUsageSettings(rows[0]?.value);
}

export async function saveUsageSettings(db: Db, s: UsageSettings): Promise<void> {
  await db.$executeRawUnsafe(
    `INSERT INTO support_call_settings (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    USAGE_SETTINGS_KEY, JSON.stringify(s),
  );
}

/** Support-call participant minutes used this IST month (legs joined this month). */
export async function monthUsage(db: Db, now: Date) {
  const { month, start, end } = istMonth(now);
  const rows = await db.$queryRawUnsafe(
    `SELECT l.joined_at, l.left_at, s.starts_at, s.duration_minutes
     FROM support_call_legs l JOIN support_call_sessions s ON s.id = l.session_id
     WHERE l.joined_at >= $1 AND l.joined_at < $2`,
    start, end,
  );
  const minutes = (rows as any[]).reduce(
    (acc, r) => acc + legMinutes(
      { joinedAt: new Date(r.joined_at), leftAt: r.left_at ? new Date(r.left_at) : null },
      { startsAt: new Date(r.starts_at), durationMinutes: Number(r.duration_minutes) },
      now,
    ),
    0,
  );
  const settings = await loadUsageSettings(db);
  const last = await db.$queryRawUnsafe(`SELECT value FROM support_call_settings WHERE key = $1`, USAGE_ALERT_MONTH_KEY);
  const lastAlertMonth = typeof last[0]?.value === 'string' ? (last[0].value as string) : null;
  return { month, minutes, settings, thresholdMinutes: usageThresholdMinutes(settings), lastAlertMonth };
}

/** Sends the monthly usage alert once per month when the threshold is crossed. Never throws. */
export async function maybeSendUsageAlert(server: FastifyInstance, now = new Date()): Promise<void> {
  try {
    const db = server.prisma as unknown as Db;
    const u = await monthUsage(db, now);
    if (!shouldSendUsageAlert({ minutes: u.minutes, settings: u.settings, month: u.month, lastAlertMonth: u.lastAlertMonth })) return;
    // Claim this month first, so two instances cannot both send it.
    const claimed = await db.$queryRawUnsafe(
      `INSERT INTO support_call_settings (key, value, updated_at) VALUES ($1, to_jsonb($2::text), NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
       WHERE support_call_settings.value IS DISTINCT FROM EXCLUDED.value
       RETURNING key`,
      USAGE_ALERT_MONTH_KEY, u.month,
    );
    if (!claimed.length) return;
    const pct = Math.round((u.minutes / u.settings.allowanceMinutes) * 100);
    const body = `Support voice calls have used ${u.minutes.toLocaleString('en-IN')} of ${u.settings.allowanceMinutes.toLocaleString('en-IN')} LiveKit minutes this month (${pct}%). Workshop and onboarding calls use the same LiveKit allowance and are not counted here.`;
    await createAdminNotification(server.prisma as any, {
      title: 'Voice call usage alert',
      body,
      type: 'support_call_usage',
      metadata: { month: u.month, minutes: u.minutes, allowance: u.settings.allowanceMinutes },
    });
    server.io?.to('admin').emit('admin:support_call_usage', { month: u.month, minutes: u.minutes, allowance: u.settings.allowanceMinutes });
    if (env.ADMIN_WHATSAPP_NUMBER) await sendWhatsappMessage(env.ADMIN_WHATSAPP_NUMBER, `⚠️ TBT ${body}`).catch(() => false);
  } catch (err) {
    server.log.warn({ err }, 'support call usage alert check failed');
  }
}

// ── Missed calls ────────────────────────────────────────────────────────────

/**
 * Records a missed call once per member per session and alerts the team: the
 * admin bell, the admin socket, WhatsApp to the slot's host (or the admin
 * intake number), and a note to the member. Returns false when already raised.
 */
export async function raiseMissedCall(
  server: FastifyInstance,
  p: {
    sessionId: string;
    memberId: string;
    memberName: string;
    title: string;
    category: string;
    startsAt: Date;
    hostAdminId: string | null;
    waitedSeconds: number;
  },
): Promise<boolean> {
  const db = server.prisma as unknown as Db;
  const rows = await db.$queryRawUnsafe(
    `INSERT INTO support_call_missed (session_id, member_id, waited_seconds) VALUES ($1::uuid, $2::uuid, $3)
     ON CONFLICT (session_id, member_id) DO NOTHING RETURNING id`,
    p.sessionId, p.memberId, Math.max(0, Math.round(p.waitedSeconds)),
  );
  if (!rows.length) return false;

  const when = p.startsAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const text = `📞 Missed call: ${p.memberName} is waiting on the voice call "${p.title}" (${when} IST). Open the TBT admin panel to answer.`;
  const metadata = { sessionId: p.sessionId, memberId: p.memberId, memberName: p.memberName, title: p.title, hostAdminId: p.hostAdminId };

  await createAdminNotification(server.prisma as any, { title: 'Missed support call', body: text, type: 'support_call_missed', metadata });
  try { server.io?.to('admin').emit('admin:support_call_missed', metadata); } catch { /* non-fatal */ }

  // WhatsApp the host when the slot has one with a phone; otherwise the admin intake number.
  let hostPhone: string | null = null;
  if (p.hostAdminId) {
    const host = await (server.prisma as any).admin.findUnique({ where: { id: p.hostAdminId }, select: { phone: true } }).catch(() => null);
    hostPhone = host?.phone?.trim() || null;
  }
  const to = hostPhone || env.ADMIN_WHATSAPP_NUMBER || null;
  if (to) await sendWhatsappMessage(to, text).catch(() => false);

  // Let the member know the team was alerted.
  const title = 'The team has been alerted';
  const message = `No one picked up your "${p.title}" call yet. We've alerted the team — stay on the call or they will call you back.`;
  try {
    await (server.prisma as any).appNotification.create({
      data: { title, message, type: 'support_call_missed', actionUrl: '/mentorship', recipients: { create: [{ memberId: p.memberId }] } },
    });
    await sendPushToMember(server.prisma, p.memberId, title, message, { type: 'support_call_missed' }).catch(() => {});
  } catch (err) {
    server.log.warn({ err, sessionId: p.sessionId }, 'missed call member notification failed');
  }
  return true;
}

// ── Recordings ──────────────────────────────────────────────────────────────

export function recordingsConfigured(): boolean {
  return !!(env.CLOUDFLARE_R2_ACCOUNT_ID && env.CLOUDFLARE_R2_ACCESS_KEY_ID && env.CLOUDFLARE_R2_SECRET_ACCESS_KEY && env.CLOUDFLARE_R2_BUCKET_NAME);
}

/** R2 object key for a recording: an unguessable id under a private prefix. */
export function recordingObjectKey(sessionId: string, recordingId: string): string {
  return `private/support-call-recordings/${sessionId}/${recordingId}.ogg`;
}

/** Audio-only recording of the session's call room, written straight to R2. */
export async function startAudioEgress(roomName: string, objectKey: string): Promise<string> {
  const { EgressClient, EncodedFileOutput, EncodedFileType, S3Upload } = await import('livekit-server-sdk');
  const egress = new EgressClient(String(env.LIVEKIT_WS_URL).replace(/^wss?:\/\//, 'https://'), env.LIVEKIT_API_KEY!, env.LIVEKIT_API_SECRET!);
  const output = new EncodedFileOutput({
    fileType: EncodedFileType.OGG,
    filepath: objectKey,
    output: {
      case: 's3',
      value: new S3Upload({
        accessKey: env.CLOUDFLARE_R2_ACCESS_KEY_ID!,
        secret: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY!,
        bucket: env.CLOUDFLARE_R2_BUCKET_NAME!,
        region: 'auto',
        endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        forcePathStyle: true,
      }),
    },
  });
  const info = await egress.startRoomCompositeEgress(roomName, output, { audioOnly: true });
  return info.egressId;
}

export async function stopAudioEgress(egressId: string): Promise<void> {
  const { EgressClient } = await import('livekit-server-sdk');
  const egress = new EgressClient(String(env.LIVEKIT_WS_URL).replace(/^wss?:\/\//, 'https://'), env.LIVEKIT_API_KEY!, env.LIVEKIT_API_SECRET!);
  await egress.stopEgress(egressId);
}

/** Short-lived signed link to play a recording; the object is never public. */
export async function recordingPlaybackUrl(objectKey: string): Promise<string> {
  const { S3Client, GetObjectCommand } = await import('@aws-sdk/client-s3');
  const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID || '', secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || '' },
  });
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: env.CLOUDFLARE_R2_BUCKET_NAME, Key: objectKey, ResponseContentType: 'audio/ogg' }), { expiresIn: 3600 });
}
