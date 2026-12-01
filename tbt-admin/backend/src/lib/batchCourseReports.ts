// Sends each member of a batch last week's course report as a private chat message.
import type { FastifyInstance } from 'fastify';
import { buildChatReport, buildNotStartedReport, courseWeek, getsMondayReport, lastWeek, type ReportWeek } from './batchCourseReportLogic.js';
import { notifyMembers } from './notifications.js';
import { claimSend } from './scheduledSends.js';

const JOB_KEY = 'batch_course_report_chat';
const SUBJECT = 'Weekly Course Report';

export interface BatchReportRow {
  memberId: string;
  name: string;
  status: 'due' | 'sent' | 'skipped';
  reason?: string;
  message?: string;
}

const dedupeKey = (memberId: string, week: ReportWeek) => `${memberId}:${week.key}`;

/** Every active member of the batch with the text they would get. Read-only. */
export async function previewBatchCourseReports(
  prisma: FastifyInstance['prisma'],
  batchId: string,
  now: Date,
): Promise<{ week: ReportWeek; rows: BatchReportRow[] }> {
  const week = lastWeek(now);
  const members = await prisma.member.findMany({
    where: { batchId, status: 'active', deletedAt: null },
    select: { id: true, firstName: true, lastName: true, createdAt: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });
  const ids = members.map((m) => m.id);
  const [enrollments, progress, sent] = await Promise.all([
    prisma.courseEnrollment.findMany({
      where: {
        memberId: { in: ids },
      },
      select: {
        memberId: true,
        enrolledAt: true,
        completedAt: true,
        course: {
          select: {
            title: true,
            isActive: true,
            courseEpisodes: { where: { isVisible: true }, orderBy: { order: 'asc' }, select: { id: true, title: true } },
          },
        },
      },
      orderBy: { enrolledAt: 'asc' },
    }),
    prisma.courseEpisodeProgress.findMany({
      where: { memberId: { in: ids }, completed: true },
      select: { memberId: true, episodeId: true, completedAt: true },
    }),
    prisma.$queryRawUnsafe<Array<{ dedupe_key: string }>>(
      `SELECT dedupe_key FROM scheduled_message_sends WHERE job_key = $1 AND dedupe_key = ANY($2::text[])`,
      JOB_KEY, ids.map((id) => dedupeKey(id, week)),
    ),
  ]);
  const progressOf = new Map(progress.map((p) => [`${p.memberId}:${p.episodeId}`, p]));
  const started = new Set([...enrollments, ...progress].map((x) => x.memberId));
  const sentKeys = new Set(sent.map((s) => s.dedupe_key));

  const rows = members.map((m): BatchReportRow => {
    const row = { memberId: m.id, name: `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim() || 'Member' };
    const firstName = m.firstName?.trim() || 'there';
    const status = sentKeys.has(dedupeKey(m.id, week)) ? 'sent' : 'due';
    if (!started.has(m.id)) {
      if (m.createdAt >= week.end) return { ...row, status: 'skipped', reason: 'Joined after that week' };
      return { ...row, status, reason: 'Not started', message: buildNotStartedReport(firstName, week) };
    }
    const courses = enrollments
      .filter((e) => e.memberId === m.id && e.course.isActive && e.course.courseEpisodes.length > 0
        && e.enrolledAt < week.end
        // A course finished before that week has nothing to report.
        && (!e.completedAt || e.completedAt >= week.start))
      .map((e) => courseWeek(e.course.title, e.course.courseEpisodes.map((ep) => {
        const p = progressOf.get(`${m.id}:${ep.id}`);
        return { title: ep.title, completed: !!p, completedAt: p?.completedAt ?? null };
      }), week));
    if (courses.length === 0) return { ...row, status: 'skipped', reason: 'No course in progress that week' };
    return { ...row, status, message: buildChatReport(firstName, courses, week) };
  });
  return { week, rows };
}

/** Sends to the chosen members (all when left out) still due. Each member gets it once a week. */
export async function sendBatchCourseReports(
  fastify: FastifyInstance,
  input: {
    batchId: string;
    memberIds?: string[];
    adminId: string;
    now: Date;
    shouldStop?: () => Promise<boolean>;
  },
): Promise<{ sent: number; skipped: number; failed: string[]; stoppedEarly?: true }> {
  const { week, rows } = await previewBatchCourseReports(fastify.prisma, input.batchId, input.now);
  const chosen = new Set(input.memberIds ?? rows.map((r) => r.memberId));
  const due = rows.filter((r) => r.status === 'due' && chosen.has(r.memberId));
  let sent = 0;
  const failed: string[] = [];
  let stoppedEarly = false;

  for (const { memberId, name, message } of due) {
    if (await input.shouldStop?.()) {
      stoppedEarly = true;
      break;
    }
    try {
      // The claim commits with the message, so a failure leaves the member due.
      const out = await fastify.prisma.$transaction(async (tx) => {
        if (!(await claimSend(tx, JOB_KEY, dedupeKey(memberId, week)))) return null;
        const open = await tx.conversation.findFirst({
          where: { memberId, subject: SUBJECT, status: 'open' },
          orderBy: { lastMessageAt: 'desc' },
          select: { id: true },
        });
        const convo = open
          ? await tx.conversation.update({
              where: { id: open.id },
              data: { lastMessageAt: new Date(), memberUnreadCount: { increment: 1 }, memberHidden: false },
            })
          : await tx.conversation.create({ data: { memberId, subject: SUBJECT, memberUnreadCount: 1 } });
        const msg = await tx.directMessage.create({
          data: { conversationId: convo.id, memberId, senderId: input.adminId, senderType: 'admin', body: message },
        });
        return { id: msg.id, conversationId: convo.id };
      });
      if (!out) continue;
      sent++;
      fastify.io?.to(`user:${memberId}`).emit('message:new', { messageId: out.id });
      await notifyMembers(fastify, {
        memberIds: [memberId],
        title: 'Your weekly course report',
        body: `Your report for ${week.label} is in your messages.`,
        type: 'message',
        actionUrl: `/messages?conversation=${out.conversationId}&message=${out.id}`,
        data: { conversationId: out.conversationId, messageId: out.id },
      });
    } catch (err) {
      fastify.log.error({ err, memberId }, '[batch-course-report] send failed');
      failed.push(name);
    }
  }
  return {
    sent,
    skipped: chosen.size - sent - failed.length,
    failed,
    ...(stoppedEarly && { stoppedEarly: true as const }),
  };
}

/** Active batches the Monday job covers. A batch that began after the week is left out. */
async function mondayBatches(prisma: FastifyInstance['prisma'], now: Date) {
  const batches = await prisma.batch.findMany({
    where: { isActive: true, startsAt: { lt: lastWeek(now).end } },
    select: { id: true, name: true },
    orderBy: { startsAt: 'asc' },
  });
  return batches.filter((b) => getsMondayReport(b.name));
}

export async function previewMondayCourseReports(fastify: FastifyInstance, now: Date) {
  const notes: string[] = [];
  let count = 0;
  for (const batch of await mondayBatches(fastify.prisma, now)) {
    const { rows } = await previewBatchCourseReports(fastify.prisma, batch.id, now);
    const due = rows.filter((r) => r.status === 'due').length;
    const sent = rows.filter((r) => r.status === 'sent').length;
    count += due;
    notes.push(`${batch.name}: ${due} to send, ${sent} already sent, ${rows.length - due - sent} skipped.`);
  }
  notes.push(`Week: ${lastWeek(now).label}. Monday's run covers the week that has just ended.`);
  return { count, unit: 'members due a report', notes };
}

/** The messages come from the admin who switched the job on. */
export async function runMondayCourseReports(
  fastify: FastifyInstance,
  jobKey: string,
  now: Date,
  shouldStop: () => Promise<boolean>,
) {
  const rows = await fastify.prisma.$queryRawUnsafe<Array<{ updated_by: string | null }>>(
    `SELECT updated_by::text AS updated_by FROM scheduled_job_settings WHERE job_key = $1`, jobKey,
  );
  const adminId = rows[0]?.updated_by;
  if (!adminId) throw new Error('No admin to send from. Switch the job off and on again.');

  const total: { sent: number; skipped: number; failed: number; stoppedEarly?: true } = { sent: 0, skipped: 0, failed: 0 };
  for (const batch of await mondayBatches(fastify.prisma, now)) {
    const r = await sendBatchCourseReports(fastify, { batchId: batch.id, adminId, now, shouldStop });
    total.sent += r.sent;
    total.skipped += r.skipped;
    total.failed += r.failed.length;
    if (r.stoppedEarly) return { ...total, stoppedEarly: true as const };
  }
  return total;
}
