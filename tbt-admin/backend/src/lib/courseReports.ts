// DB + WhatsApp orchestration for the Weekly Course Report + Feedback
// feature. Pure calculation (week math, stats, message copy, eligibility)
// lives in courseReportLogic.ts and is unit-tested there; this file wires
// that logic to Prisma and the existing WhatsApp sender (backend/src/lib/whatsapp.ts).
// Mirrors the equivalent split in batchReportLogic.ts / batchReports.ts for
// the separate Batch Program report feature — same idempotency-by-unique-key
// and "never lose the report on WhatsApp failure" guarantees.

import { storedWeek } from './weeklyReportForm.js';
import { claimSend } from './scheduledSends.js';
import { istWeekStart } from './weeklyReportGate.js';
import { sendWhatsappMessage } from './whatsapp.js';
import { createAdminNotification } from './adminNotifications.js';
import { env } from '../config/env.js';
import {
  buildCombinedCourseReportMessage,
  buildCourseReportMessage,
  buildEpisodeFeedbackMessage,
  buildFeedbackMessage,
  computeCourseStats,
  computeWeekNumberForDate,
  isEligibleEnrollment,
  type CourseReportStats,
} from './courseReportLogic.js';

export interface GeneratedCourseReport {
  eligible: boolean;
  reason?: string;
  member?: { id: string; firstName: string; phone: string | null };
  course?: { id: string; title: string };
  weekNumber?: number;
  stats?: CourseReportStats;
  completedTitles?: string[];
  pendingTitles?: string[];
  message?: string;
}

/** Computes (but does not send or log) a report for one member+course. Safe
 * to use for an admin preview — no side effects. */
export async function generateMemberCourseReport(
  prisma: any,
  memberId: string,
  courseId: string,
  now: Date = new Date(),
): Promise<GeneratedCourseReport> {
  const member = await prisma.member.findUnique({
    where: { id: memberId },
    select: { id: true, firstName: true, phone: true, status: true },
  });
  if (!member) return { eligible: false, reason: 'Member not found' };

  const enrollment = await prisma.courseEnrollment.findUnique({
    where: { memberId_courseId: { memberId, courseId } },
    select: { enrolledAt: true, completedAt: true },
  });
  if (!enrollment) return { eligible: false, reason: 'Member is not enrolled in this course' };

  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, title: true, isActive: true },
  });
  if (!course) return { eligible: false, reason: 'Course not found' };
  if (!course.isActive) return { eligible: false, reason: 'Course is not active' };

  if (!isEligibleEnrollment(member, enrollment)) {
    return {
      eligible: false,
      reason: enrollment.completedAt
        ? 'Course already completed — weekly cycle has stopped for this member'
        : 'Member/enrollment not eligible (inactive status or missing phone)',
    };
  }

  const weekNumber = computeWeekNumberForDate(now, enrollment.enrolledAt);

  const episodes: { id: string; title: string; order: number }[] = await prisma.courseEpisode.findMany({
    where: { courseId, isVisible: true },
    select: { id: true, title: true, order: true },
    orderBy: { order: 'asc' },
  });
  const completedRows: { episodeId: string }[] = await prisma.courseEpisodeProgress.findMany({
    where: { memberId, completed: true, episode: { courseId } },
    select: { episodeId: true },
  });
  const completedIds = new Set(completedRows.map((r) => r.episodeId));

  const completedTitles = episodes.filter((e) => completedIds.has(e.id)).map((e) => e.title);
  const pendingTitles = episodes.filter((e) => !completedIds.has(e.id)).map((e) => e.title);

  const stats = computeCourseStats({ totalLessons: episodes.length, completedLessons: completedTitles.length });

  return {
    eligible: true,
    member: { id: member.id, firstName: member.firstName, phone: member.phone },
    course: { id: course.id, title: course.title },
    weekNumber,
    stats,
    completedTitles,
    pendingTitles,
  };
}

export interface DeliverCourseReportResult {
  status: 'sent' | 'failed' | 'skipped';
  reason?: string;
  reportId?: string;
}

/** Stores this week's report for one member+course. */
async function saveCourseReport(
  prisma: any,
  memberId: string,
  courseId: string,
  report: GeneratedCourseReport,
  newRemarks?: string | null,
): Promise<{ row: { id: string }; alreadySent: boolean; remarks: string | null }> {
  const key = { memberId_courseId_weekNumber: { memberId, courseId, weekNumber: report.weekNumber! } };
  const existing = await prisma.courseWeeklyReport.findUnique({
    where: key,
    select: { whatsappStatus: true, remarks: true },
  });

  // Admin-provided remarks win; otherwise preserve whatever was already
  // saved on the row (lets admin set remarks ahead of the cron run).
  const remarks = newRemarks !== undefined ? newRemarks : existing?.remarks ?? null;
  const data = {
    progressPercentage: report.stats!.progressPercentage,
    completedLessons: report.stats!.completedLessons,
    totalLessons: report.stats!.totalLessons,
    completedTitles: report.completedTitles,
    pendingTitles: report.pendingTitles,
    remarks,
  };
  const row = await prisma.courseWeeklyReport.upsert({
    where: key,
    create: { memberId, courseId, weekNumber: report.weekNumber!, ...data },
    update: data,
  });
  return { row, alreadySent: existing?.whatsappStatus === 'sent', remarks };
}

/** Generates, upserts, sends and logs a weekly report for one member+course.
 * Used by the admin manual "create/send" trigger; the weekly job sends one
 * combined message instead (deliverCombinedCourseReport). */
export async function deliverMemberCourseReport(
  prisma: any,
  memberId: string,
  courseId: string,
  opts: { remarks?: string | null; force?: boolean; now?: Date } = {},
): Promise<DeliverCourseReportResult> {
  const now = opts.now ?? new Date();
  const report = await generateMemberCourseReport(prisma, memberId, courseId, now);
  if (!report.eligible || !report.member || !report.course || !report.weekNumber || !report.stats) {
    return { status: 'skipped', reason: report.reason };
  }

  const { row, alreadySent, remarks } = await saveCourseReport(prisma, memberId, courseId, report, opts.remarks);

  if (alreadySent && !opts.force) {
    return { status: 'skipped', reason: 'Already sent for this week', reportId: row.id };
  }

  if (!report.member.phone) {
    await prisma.courseWeeklyReport.update({
      where: { id: row.id },
      data: { status: 'failed', whatsappStatus: 'failed', whatsappFailureReason: 'No phone number on file' },
    });
    return { status: 'skipped', reason: 'No phone number on file', reportId: row.id };
  }

  const message = buildCourseReportMessage({
    userName: report.member.firstName,
    courseName: report.course.title,
    weekNumber: report.weekNumber,
    stats: report.stats,
    completedTitles: report.completedTitles ?? [],
    pendingTitles: report.pendingTitles ?? [],
    remarks,
  });

  console.log(
    `[CourseReport] send attempt — memberId:${memberId} courseId:${courseId} week:${report.weekNumber} force:${opts.force ?? false}`,
  );

  let ok = false;
  let errMsg: string | null = null;
  try {
    ok = await sendWhatsappMessage(report.member.phone, message);
    if (!ok) errMsg = 'WABA send returned false';
  } catch (err) {
    errMsg = err instanceof Error ? err.message : String(err);
  }

  if (ok) {
    console.log(
      `[CourseReport] WhatsApp delivered — memberId:${memberId} courseId:${courseId} week:${report.weekNumber}`,
    );
  } else {
    console.warn(
      `[CourseReport] WhatsApp not delivered — memberId:${memberId} courseId:${courseId} week:${report.weekNumber} reason:${errMsg ?? 'unknown'}`,
    );
  }

  await prisma.courseWeeklyReport.update({
    where: { id: row.id },
    data: {
      status: ok ? 'sent' : 'failed',
      whatsappStatus: ok ? 'sent' : 'failed',
      whatsappSentAt: ok ? new Date() : undefined,
      whatsappFailureReason: ok ? null : errMsg,
    },
  }).catch(() => { /* logging must never fault the delivery loop */ });

  return ok ? { status: 'sent', reportId: row.id } : { status: 'failed', reason: errMsg ?? undefined, reportId: row.id };
}

export interface RunCourseReportsResult {
  sent: number;
  failed: number;
  skipped: number;
  total: number;
  stoppedEarly?: boolean;
}

/** One WhatsApp message covering all of a member's unfinished courses. The
 * member is claimed per IST week before sending, so it goes out once. */
export async function deliverCombinedCourseReport(
  prisma: any,
  memberId: string,
  courseIds: string[],
  now: Date,
): Promise<DeliverCourseReportResult> {
  const due: { rowId: string; phone: string; firstName: string; courseName: string; stats: CourseReportStats; nextLesson: string | null; remarks: string | null }[] = [];
  for (const courseId of courseIds) {
    const report = await generateMemberCourseReport(prisma, memberId, courseId, now);
    if (!report.eligible || !report.member?.phone || !report.course || !report.weekNumber || !report.stats?.totalLessons) continue;
    const { row, alreadySent, remarks } = await saveCourseReport(prisma, memberId, courseId, report);
    if (alreadySent) continue;
    due.push({
      rowId: row.id,
      phone: report.member.phone,
      firstName: report.member.firstName,
      courseName: report.course.title,
      stats: report.stats,
      nextLesson: report.pendingTitles?.[0] ?? null,
      remarks,
    });
  }
  const first = due[0];
  if (!first) return { status: 'skipped', reason: 'Nothing to report' };

  const week = istWeekStart(now).toISOString().slice(0, 10);
  if (!(await claimSend(prisma, 'course_weekly_report', `${memberId}:${week}`))) {
    return { status: 'skipped', reason: 'Already sent for this week' };
  }

  const ok = await sendWhatsappMessage(
    first.phone,
    buildCombinedCourseReportMessage({ userName: first.firstName, courses: due }),
  ).catch(() => false);
  await prisma.courseWeeklyReport.updateMany({
    where: { id: { in: due.map((d) => d.rowId) } },
    data: {
      status: ok ? 'sent' : 'failed',
      whatsappStatus: ok ? 'sent' : 'failed',
      whatsappSentAt: ok ? new Date() : undefined,
      whatsappFailureReason: ok ? null : 'WABA send returned false',
    },
  }).catch(() => { /* logging must never fault the delivery loop */ });
  return ok ? { status: 'sent' } : { status: 'failed', reason: 'WABA send returned false' };
}

/** Weekly job: one message per active member with unfinished courses. One
 * member's failure never aborts the run for anyone else. Enrollments with
 * completedAt already set are excluded by the query itself — that's what stops
 * the weekly cycle at course completion. */
export async function runWeeklyCourseReports(
  prisma: any,
  now: Date,
  shouldStop: () => Promise<boolean>,
): Promise<RunCourseReportsResult> {
  const enrollments: { memberId: string; courseId: string }[] = await prisma.courseEnrollment.findMany({
    where: { completedAt: null, member: { status: 'active', deletedAt: null } },
    select: { memberId: true, courseId: true },
    orderBy: { enrolledAt: 'asc' },
  });
  const coursesOf = new Map<string, string[]>();
  for (const e of enrollments) coursesOf.set(e.memberId, [...(coursesOf.get(e.memberId) ?? []), e.courseId]);

  let sent = 0, failed = 0, skipped = 0;
  for (const [memberId, courseIds] of coursesOf) {
    if (await shouldStop()) return { sent, failed, skipped, total: coursesOf.size, stoppedEarly: true };
    const result = await deliverCombinedCourseReport(prisma, memberId, courseIds, now).catch(
      (err): DeliverCourseReportResult => ({ status: 'failed', reason: err instanceof Error ? err.message : String(err) }),
    );
    if (result.status === 'sent') sent++;
    else if (result.status === 'failed') failed++;
    else skipped++;
  }
  return { sent, failed, skipped, total: coursesOf.size };
}

// ── Member → admin feedback ─────────────────────────────────────────────

export interface DeliverFeedbackResult {
  status: 'sent' | 'skipped' | 'failed';
  reason?: string;
  feedbackId: string;
}

/** Upserts the member's feedback for the current week and WhatsApps it to
 * ADMIN_WHATSAPP_NUMBER if configured. The DB write always happens first and
 * always succeeds independently of the WhatsApp leg — feedback is never lost
 * on send failure, and an unconfigured admin number is not an error (the
 * caller still gets an in-app admin_notifications + socket alert — see the
 * courseReportRoutes controller). */
export async function deliverMemberFeedbackToAdmin(
  prisma: any,
  memberId: string,
  courseId: string,
  input: { feedback: string; remarks?: string | null; batchWeek?: number },
  now: Date = new Date(),
): Promise<DeliverFeedbackResult> {
  const member = await prisma.member.findUnique({
    where: { id: memberId },
    select: { firstName: true, createdAt: true },
  });
  const enrollment = await prisma.courseEnrollment.findUnique({
    where: { memberId_courseId: { memberId, courseId } },
    select: { enrolledAt: true },
  });
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { title: true } });
  if (!member || !course) {
    throw new Error('Member or course not found');
  }

  // Weeks count from enrollment; a report about a course the member isn't enrolled
  // in (any published catalog course) counts from the day they joined.
  // Answers to the admin's questions belong to the batch week instead.
  const weekNumber = input.batchWeek ?? computeWeekNumberForDate(now, enrollment?.enrolledAt ?? member.createdAt);
  const storedWeekNumber = input.batchWeek ? storedWeek(input.batchWeek) : weekNumber;

  const row = await prisma.courseWeeklyFeedback.upsert({
    where: { memberId_courseId_weekNumber: { memberId, courseId, weekNumber: storedWeekNumber } },
    create: { memberId, courseId, weekNumber: storedWeekNumber, feedback: input.feedback, remarks: input.remarks ?? null },
    // submittedAt moves on resubmit: the mandatory weekly-report gate counts the latest submit time.
    update: { feedback: input.feedback, remarks: input.remarks ?? null, submittedAt: now },
  });

  if (!env.ADMIN_WHATSAPP_NUMBER) {
    await prisma.courseWeeklyFeedback.update({
      where: { id: row.id },
      data: { whatsappStatus: 'skipped' },
    }).catch(() => {});
    return { status: 'skipped', reason: 'ADMIN_WHATSAPP_NUMBER not configured', feedbackId: row.id };
  }

  const message = buildFeedbackMessage({
    userName: member.firstName,
    courseName: course.title,
    weekNumber,
    feedback: input.feedback,
    remarks: input.remarks,
  });

  let ok = false;
  let errMsg: string | null = null;
  try {
    ok = await sendWhatsappMessage(env.ADMIN_WHATSAPP_NUMBER, message);
    if (!ok) errMsg = 'WABA send returned false';
  } catch (err) {
    errMsg = err instanceof Error ? err.message : String(err);
  }

  await prisma.courseWeeklyFeedback.update({
    where: { id: row.id },
    data: {
      whatsappStatus: ok ? 'sent' : 'failed',
      whatsappSentAt: ok ? new Date() : undefined,
      whatsappFailureReason: ok ? null : errMsg,
    },
  }).catch(() => {});

  void createAdminNotification(prisma, {
    title: 'New Weekly Course Feedback',
    body: `${member.firstName} — ${course.title} (Week ${weekNumber})`,
    type: 'course_weekly_feedback',
    metadata: { feedbackId: row.id, memberId, courseId, weekNumber },
  });

  return ok
    ? { status: 'sent', feedbackId: row.id }
    : { status: 'failed', reason: errMsg ?? undefined, feedbackId: row.id };
}

// ── Member → admin video (episode) feedback ─────────────────────────────

/** Upserts the member's feedback for one course episode and WhatsApps it to
 * ADMIN_WHATSAPP_NUMBER if configured. Same guarantee as
 * deliverMemberFeedbackToAdmin above: the DB write always happens first and
 * always succeeds independently of the WhatsApp leg — feedback is never lost
 * on send failure, and an unconfigured admin number is not an error (the
 * caller still gets an in-app admin_notifications + socket alert — see
 * submitEpisodeFeedbackHandler in course-reports/controller.ts). */
export async function deliverMemberEpisodeFeedbackToAdmin(
  prisma: any,
  memberId: string,
  episodeId: string,
  feedback: string | undefined,
  now: Date = new Date(),
  rating?: number,
  liked?: boolean,
): Promise<DeliverFeedbackResult> {
  const member = await prisma.member.findUnique({
    where: { id: memberId },
    select: { firstName: true },
  });
  const episode = await prisma.courseEpisode.findUnique({
    where: { id: episodeId },
    select: { title: true, courseId: true },
  });
  if (!member || !episode) {
    throw new Error('Member or episode not found');
  }
  const course = await prisma.course.findUnique({ where: { id: episode.courseId }, select: { title: true } });
  if (!course) {
    throw new Error('Course not found');
  }

  const feedbackText = feedback ?? '';
  const row = await prisma.courseEpisodeFeedback.upsert({
    where: { memberId_episodeId: { memberId, episodeId } },
    create: { memberId, courseId: episode.courseId, episodeId, feedback: feedbackText, rating: rating ?? null, liked: liked ?? null },
    update: { feedback: feedbackText, ...(rating != null ? { rating } : {}), ...(liked != null ? { liked } : {}) },
  });

  if (!env.ADMIN_WHATSAPP_NUMBER) {
    await prisma.courseEpisodeFeedback.update({
      where: { id: row.id },
      data: { whatsappStatus: 'skipped' },
    }).catch(() => {});
    void createAdminNotification(prisma, {
      title: 'New Video Feedback',
      body: `${member.firstName} — ${course.title} / ${episode.title}`,
      type: 'course_episode_feedback',
      metadata: { feedbackId: row.id, memberId, courseId: episode.courseId, episodeId },
    });
    return { status: 'skipped', reason: 'ADMIN_WHATSAPP_NUMBER not configured', feedbackId: row.id };
  }

  const submittedAt = now.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const message = buildEpisodeFeedbackMessage({
    userName: member.firstName,
    courseName: course.title,
    episodeName: episode.title,
    feedback,
    rating,
    liked,
    submittedAt,
  });

  let ok = false;
  let errMsg: string | null = null;
  try {
    ok = await sendWhatsappMessage(env.ADMIN_WHATSAPP_NUMBER, message);
    if (!ok) errMsg = 'WABA send returned false';
  } catch (err) {
    errMsg = err instanceof Error ? err.message : String(err);
  }

  await prisma.courseEpisodeFeedback.update({
    where: { id: row.id },
    data: {
      whatsappStatus: ok ? 'sent' : 'failed',
      whatsappSentAt: ok ? new Date() : undefined,
      whatsappFailureReason: ok ? null : errMsg,
    },
  }).catch(() => {});

  void createAdminNotification(prisma, {
    title: 'New Video Feedback',
    body: `${member.firstName} — ${course.title} / ${episode.title}`,
    type: 'course_episode_feedback',
    metadata: { feedbackId: row.id, memberId, courseId: episode.courseId, episodeId },
  });

  return ok
    ? { status: 'sent', feedbackId: row.id }
    : { status: 'failed', reason: errMsg ?? undefined, feedbackId: row.id };
}
