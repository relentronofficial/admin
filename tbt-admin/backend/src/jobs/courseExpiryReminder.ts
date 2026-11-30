import type { PrismaClient } from '@prisma/client';
import { claimSend, releaseSend } from '../lib/scheduledSends.js';
import { sendWhatsappMessage } from '../lib/whatsapp.js';

const JOB_KEY = 'course_expiry_reminder';
const WITHIN_MS = 3 * 86_400_000;

interface ExpiringAccess {
  id: string;
  expiresAt: Date;
  member: { phone: string | null; firstName: string | null };
  course: { title: string };
}

const listExpiring = (prisma: PrismaClient, now: Date) =>
  prisma.courseAccess.findMany({
    where: {
      isActive: true,
      accessType: 'duration',
      expiresAt: { gte: now, lte: new Date(now.getTime() + WITHIN_MS) },
      member: { status: 'active', deletedAt: null },
    },
    select: {
      id: true,
      expiresAt: true,
      member: { select: { phone: true, firstName: true } },
      course: { select: { title: true } },
    },
  }) as Promise<ExpiringAccess[]>;

/** Extending the access changes expiresAt, so the new date gets its own reminder. */
const dedupeKey = (a: ExpiringAccess) => `${a.id}:${a.expiresAt.toISOString()}`;

/** One WhatsApp per access and expiry date; a failed send is tried again the next day. */
export async function runCourseExpiryReminder(prisma: PrismaClient, now: Date, shouldStop: () => Promise<boolean>) {
  const result = { sent: 0, failed: 0, skipped: 0 };
  for (const record of await listExpiring(prisma, now)) {
    if (await shouldStop()) return { ...result, stoppedEarly: true };
    const { phone, firstName } = record.member;
    const key = dedupeKey(record);
    if (!phone || !(await claimSend(prisma, JOB_KEY, key))) {
      result.skipped++;
      continue;
    }
    const expiresOn = record.expiresAt.toLocaleDateString('en-IN', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
    });
    const message = `Hi ${firstName ?? 'there'}, your access to "${record.course.title}" expires on ${expiresOn}. Renew now to keep learning!`;
    if (await sendWhatsappMessage(phone, message).catch(() => false)) {
      result.sent++;
    } else {
      result.failed++;
      await releaseSend(prisma, JOB_KEY, key);
    }
  }
  return result;
}

export async function previewCourseExpiryReminder(prisma: PrismaClient, now: Date) {
  const due = (await listExpiring(prisma, now)).filter((a) => a.member.phone);
  const sent = due.length
    ? await prisma.$queryRawUnsafe<{ dedupe_key: string }[]>(
        `SELECT dedupe_key FROM scheduled_message_sends WHERE job_key = $1 AND dedupe_key = ANY($2::text[])`,
        JOB_KEY, due.map(dedupeKey),
      )
    : [];
  return { count: due.length - sent.length, unit: 'messages', notes: [`${sent.length} more were already sent.`] };
}
