import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { taskIdsSchema, taskInitiativeSchema, updateTaskSchema } from './schema.js';
import { archivedTaskIds, archiveTasks, notArchivedWhere, restoreTasks } from '../../lib/taskArchive.js';
import { notifyMembers } from '../../lib/notifications.js';
import { mergeAudiences, notifyWeeklyGraphChanged, resolveTaskAudience } from '../../lib/weeklyGraphNotify.js';
import { checkFeedbackEdit, editedFeedbackNotificationBody, parseVoiceNoteUrl, reviewNotificationBody } from '../../lib/taskReviewVoiceNote.js';

export async function listTasksHandler(request: FastifyRequest, reply: FastifyReply) {
  const { programId, stepId, archived, page = 1, limit = 500 } = request.query as any;
  const where: any = {};
  if (programId) where.programId = programId;
  if (stepId) where.stepId = stepId;
  // Archived tasks are listed only on request (?archived=true).
  if (archived === 'true') where.id = { in: await archivedTaskIds(request.server.prisma) };
  else Object.assign(where, await notArchivedWhere(request.server.prisma));

  const [tasks, total] = await Promise.all([
    request.server.prisma.task.findMany({
      where,
      skip: (Number(page) - 1) * Number(limit),
      take: Number(limit),
      // id breaks ties: without it rows can repeat or go missing between pages.
      orderBy: [{ dayNumber: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
      include: { program: { select: { id: true, name: true } } },
    }),
    request.server.prisma.task.count({ where }),
  ]);

  // Hydrate raw SQL columns (timer_seconds, member_id) not in Prisma schema
  const taskIds = tasks.map((t) => t.id);
  let rawRows: Array<{
    id: string; timer_seconds: number | null; member_id: string | null; member_name: string | null;
    graph_milestone_id: string | null; graph_milestone_label: string | null; submission_count: number;
  }> = [];
  if (taskIds.length > 0) {
    rawRows = await request.server.prisma.$queryRawUnsafe<any[]>(`
      SELECT t.id, t.timer_seconds, t.member_id,
             CONCAT(m.first_name, ' ', m.last_name) AS member_name,
             t.graph_milestone_id::text AS graph_milestone_id, gm.label AS graph_milestone_label,
             (SELECT COUNT(*)::int FROM task_submissions ts WHERE ts.task_id = t.id) AS submission_count
      FROM tasks t
      LEFT JOIN members m ON m.id = t.member_id
      LEFT JOIN graph_milestones gm ON gm.id = t.graph_milestone_id
      WHERE t.id = ANY($1::uuid[])
    `, taskIds);
  }
  const rawMap = new Map(rawRows.map((r) => [r.id, r]));
  const enriched = tasks.map((t) => {
    const raw = rawMap.get(t.id);
    return {
      ...t, timerSeconds: raw?.timer_seconds ?? null, memberId: raw?.member_id ?? null, memberName: raw?.member_name ?? null,
      // Weekly Graph milestone the task is mapped to (Tasks tab filters/group-by).
      graphMilestoneId: raw?.graph_milestone_id ?? null, graphMilestoneLabel: raw?.graph_milestone_label ?? null,
      submissionCount: raw?.submission_count ?? 0,
    };
  });

  return reply.send({ success: true, data: enriched, meta: { total, page: Number(page), limit: Number(limit) }, error: null });
}

export async function createTaskInitiativeHandler(request: FastifyRequest, reply: FastifyReply) {
  let body: ReturnType<typeof taskInitiativeSchema.parse>;
  try {
    body = taskInitiativeSchema.parse(request.body);
  } catch (err) {
    if (err instanceof ZodError) {
      const msg = err.errors[0]?.message ?? 'Invalid input';
      return reply.status(400).send({ success: false, data: null, error: msg });
    }
    throw err;
  }

  const program = await request.server.prisma.program.findUnique({ where: { id: body.programId } });
  if (!program) {
    return reply.status(404).send({ success: false, data: null, error: 'Program not found' });
  }

  const task = await request.server.prisma.task.create({
    data: {
      programId: body.programId,
      stepId: body.stepId || null,
      dayNumber: body.dayNumber,
      title: body.title,
      description: body.description ?? null,
      deliverables: body.deliverables ?? null,
      contentUrl: body.contentUrl ?? null,
      basePoints: body.basePoints,
      proofType: body.proofType,
      estimatedMinutes: body.estimatedMinutes,
      isMilestone: body.isMilestone,
      milestoneLabel: body.milestoneLabel ?? null,
      bonusPoints: body.bonusPoints,
      sortOrder: body.sortOrder,
    },
    include: { program: { select: { id: true, name: true } } },
  });
  const timerSecs = body.timerSeconds != null ? Number(body.timerSeconds) : null;
  const memberId = body.memberId ?? null;
  if (timerSecs !== null || memberId !== null) {
    const setClauses: string[] = [];
    const vals: unknown[] = [];
    let pi = 1;
    if (timerSecs !== null) { setClauses.push(`timer_seconds = $${pi++}`); vals.push(timerSecs); }
    if (memberId !== null)  { setClauses.push(`member_id = $${pi++}::uuid`); vals.push(memberId); }
    vals.push(task.id);
    await request.server.prisma.$executeRawUnsafe(
      `UPDATE tasks SET ${setClauses.join(', ')} WHERE id = $${pi}::uuid`,
      ...vals
    );
  }
  void resolveTaskAudience(request.server.prisma, [task.id]).then((a) =>
    notifyWeeklyGraphChanged(request.server, a, 'task_created'));
  // Fetch member name for the response
  let memberName: string | null = null;
  if (memberId) {
    const member = await request.server.prisma.member.findUnique({
      where: { id: memberId },
      select: { firstName: true, lastName: true },
    }).catch(() => null);
    if (member) memberName = `${member.firstName ?? ''} ${member.lastName ?? ''}`.trim();
  }
  return reply.status(201).send({ success: true, data: { ...task, timerSeconds: timerSecs, memberId, memberName }, error: null });
}

export async function getTaskHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const task = await request.server.prisma.task.findUnique({
    where: { id },
    include: { program: true, submissions: { take: 10, orderBy: { createdAt: 'desc' } } },
  });
  if (!task) return reply.status(404).send({ success: false, data: null, error: 'Task not found' });
  return reply.send({ success: true, data: task, error: null });
}

export async function updateTaskHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  let body: ReturnType<typeof updateTaskSchema.parse>;
  try {
    body = updateTaskSchema.parse(request.body);
  } catch (err) {
    if (err instanceof ZodError) {
      return reply.status(400).send({ success: false, data: null, error: err.errors[0]?.message ?? 'Invalid input' });
    }
    throw err;
  }
  // Strip raw SQL-only columns before passing to Prisma
  const { timerSeconds, memberId, ...prismaBody } = body as any;
  // Normalize empty-string UUID fields to null (Postgres rejects "" as invalid UUID)
  const data: any = { ...prismaBody };
  if (data.stepId === '') data.stepId = null;
  const audienceBefore = await resolveTaskAudience(request.server.prisma, [id]);
  const task = await request.server.prisma.task.update({ where: { id }, data });

  // Persist raw SQL columns that Prisma doesn't know about
  const setClauses: string[] = [];
  const vals: unknown[] = [];
  let pi = 1;
  if (timerSeconds !== undefined) { setClauses.push(`timer_seconds = $${pi++}`); vals.push(timerSeconds != null ? Number(timerSeconds) : null); }
  if (memberId !== undefined) {
    if (memberId != null) { setClauses.push(`member_id = $${pi++}::uuid`); vals.push(memberId); }
    else                  { setClauses.push('member_id = NULL'); }
  }
  if (setClauses.length) {
    vals.push(id);
    await request.server.prisma.$executeRawUnsafe(
      `UPDATE tasks SET ${setClauses.join(', ')} WHERE id = $${pi}::uuid`,
      ...vals
    );
  }

  // A changed dayNumber moves the activity to another week; refresh everyone
  // who could see it before or after the change.
  void resolveTaskAudience(request.server.prisma, [id]).then((after) =>
    notifyWeeklyGraphChanged(request.server, mergeAudiences(audienceBefore, after), 'task_updated'));
  return reply.send({ success: true, data: { ...task, timerSeconds: timerSeconds ?? null, memberId: memberId ?? null }, error: null });
}

export async function deleteTaskHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const audience = await resolveTaskAudience(request.server.prisma, [id]);
  await request.server.prisma.task.delete({ where: { id } });
  void notifyWeeklyGraphChanged(request.server, audience, 'task_deleted');
  return reply.send({ success: true, data: null, error: null });
}

async function setArchived(request: FastifyRequest, reply: FastifyReply, archive: boolean) {
  const parsed = taskIdsSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.errors[0]?.message ?? 'Invalid input' });
  }
  const ids = [...new Set(parsed.data.ids)];
  const changed = await (archive ? archiveTasks : restoreTasks)(request.server.prisma, ids);
  request.log.info({ admin: request.user, archive, count: changed.length }, '[tasks] archive state changed');
  if (changed.length > 0) {
    void resolveTaskAudience(request.server.prisma, changed).then((a) =>
      notifyWeeklyGraphChanged(request.server, a, archive ? 'task_archived' : 'task_restored'));
  }
  return reply.send({ success: true, data: { changed: changed.length, skipped: ids.length - changed.length }, error: null });
}

// POST /api/tasks/archive { ids } — hide tasks; submissions and points are kept
export const archiveTasksHandler = (request: FastifyRequest, reply: FastifyReply) => setArchived(request, reply, true);

// POST /api/tasks/restore { ids } — undo an archive
export const restoreTasksHandler = (request: FastifyRequest, reply: FastifyReply) => setArchived(request, reply, false);

// PUT /api/tasks/submissions/:subId/review — admin approves or rejects a single task submission
export async function reviewTaskSubmissionHandler(request: FastifyRequest, reply: FastifyReply) {
  const { subId } = request.params as { subId: string };
  const { action, feedback, bonusPoints, feedbackVoiceUrl } = request.body as {
    action: 'approve' | 'reject';
    feedback?: string;
    bonusPoints?: number;
    feedbackVoiceUrl?: string | null;
  };
  const admin = await request.server.prisma.admin.findFirst({ where: { clerkId: request.user }, select: { id: true } });
  const adminId = admin?.id ?? null;

  if (action !== 'approve' && action !== 'reject') {
    return reply.status(400).send({ success: false, data: null, error: 'action must be approve or reject' });
  }
  if (!UUID_RE.test(subId)) {
    return reply.status(400).send({ success: false, data: null, error: 'Invalid submission id' });
  }
  const voice = parseVoiceNoteUrl(feedbackVoiceUrl);
  if (!voice.ok) return reply.status(400).send({ success: false, data: null, error: voice.error });

  // Raw-SQL uuid params need explicit ::uuid casts — Postgres has no uuid = text
  // operator (this query 500'd on every approve/reject without it).
  const sub = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ts.*, ts.status::text AS status, t.base_points as "basePoints", t.bonus_points as "bonusPoints",
            t.is_milestone as "isMilestone", t.milestone_label as "milestoneLabel"
     FROM task_submissions ts JOIN tasks t ON t.id = ts.task_id WHERE ts.id = $1::uuid`,
    subId,
  );
  if (!sub[0]) return reply.status(404).send({ success: false, data: null, error: 'Submission not found' });
  const s = sub[0];

  // Guard: if already approved and admin is trying to approve again with no bonus,
  // block the duplicate to prevent re-awarding base points.
  const alreadyApproved = s.status === 'approved';
  if (alreadyApproved && action === 'approve' && !(bonusPoints && bonusPoints > 0)) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: 'Submission already approved. Provide bonusPoints to award additional points.',
    });
  }

  const newStatus = action === 'approve' ? 'approved' : 'rejected';
  // newStatus is one of two fixed literals, inlined so Postgres coerces it to the
  // SubmissionStatus enum (a text parameter would not be); ids cast to uuid.
  await request.server.prisma.$executeRawUnsafe(
    `UPDATE task_submissions
        SET status='${newStatus}', reviewed_by=$1::uuid, reviewed_at=NOW(), feedback=$2,
            feedback_voice_url=$4, feedback_edited_at=NULL, updated_at=NOW()
      WHERE id=$3::uuid`,
    adminId, feedback?.trim() || null, subId, voice.url,
  );

  if (action === 'approve') {
    // Status alone isn't enough: approve → reject → approve passes the
    // alreadyApproved check again. The ledger is the record of what was paid
    // (same check as the member self-assessment path), so never pay base or
    // milestone points for the same submission/task twice.
    const [basePaid, milestonePaid] = await Promise.all([
      request.server.prisma.pointsLedger.findFirst({
        where: { memberId: s.member_id, referenceType: 'task_submission', referenceId: subId },
        select: { id: true },
      }),
      request.server.prisma.pointsLedger.findFirst({
        where: { memberId: s.member_id, referenceType: 'milestone', referenceId: s.task_id },
        select: { id: true },
      }),
    ]);

    // Base points — only award on first approval. If the day-approval path already set
    // status='approved', skip base points entirely to prevent double XP.
    if (!alreadyApproved && !basePaid && s.basePoints > 0) {
      await request.server.prisma.pointsLedger.create({
        data: {
          memberId: s.member_id,
          points: s.basePoints,
          reason: `Task approved`,
          referenceType: 'task_submission',
          referenceId: subId,
        },
      }).catch(() => {});
    }

    // Milestone bonus — only on first approval
    if (!alreadyApproved && !milestonePaid && s.isMilestone && s.bonusPoints > 0) {
      await request.server.prisma.pointsLedger.create({
        data: {
          memberId: s.member_id,
          points: s.bonusPoints,
          reason: s.milestoneLabel ? `Milestone: ${s.milestoneLabel}` : 'Milestone bonus',
          referenceType: 'milestone',
          referenceId: s.task_id,
        },
      }).catch(() => {});
    }

    // Admin-supplied bonus points — allowed at any time (first review or subsequent)
    if (bonusPoints && bonusPoints > 0) {
      await request.server.prisma.pointsLedger.create({
        data: {
          memberId: s.member_id,
          points: bonusPoints,
          reason: `Task review bonus`,
          referenceType: 'task_submission',
          referenceId: subId,
        },
      }).catch(() => {});
    }

    // Batch-inline tasks (batch_id set) deep-link to that exact day; program
    // tasks (batch_id null) fall back to the batch program's own landing —
    // still a specific, relevant page rather than the generic dashboard.
    void notifyMembers(request.server, {
      memberIds: [s.member_id],
      title: 'Task Approved ✓',
      body: reviewNotificationBody('approve', feedback?.trim() || null, !!voice.url),
      type: 'task_approved',
      actionUrl: s.batch_id && s.day_number != null ? `/batch-program/${s.day_number}` : '/batch-program',
    });
  } else {
    void notifyMembers(request.server, {
      memberIds: [s.member_id],
      title: 'Task Needs Revision',
      body: reviewNotificationBody('reject', feedback?.trim() || null, !!voice.url),
      type: 'task_rejected',
      actionUrl: s.batch_id && s.day_number != null ? `/batch-program/${s.day_number}` : '/batch-program',
    });
  }

  void notifyWeeklyGraphChanged(request.server, { memberIds: [s.member_id] }, 'task_reviewed');
  return reply.send({ success: true, data: { id: subId, status: newStatus }, error: null });
}

// PUT /api/tasks/submissions/:subId/feedback { feedback?, feedbackVoiceUrl? }
// Edit the review comment (text and/or voice note) after it was sent, without
// changing the status or the points. The member is notified of the new comment.
export async function updateTaskFeedbackHandler(request: FastifyRequest, reply: FastifyReply) {
  const { subId } = request.params as { subId: string };
  const body = (request.body ?? {}) as { feedback?: unknown; feedbackVoiceUrl?: unknown };
  if (!UUID_RE.test(subId)) return reply.status(400).send({ success: false, data: null, error: 'Invalid submission id' });
  if (body.feedback !== undefined && body.feedback !== null && typeof body.feedback !== 'string') {
    return reply.status(400).send({ success: false, data: null, error: 'feedback must be text' });
  }
  const feedback = typeof body.feedback === 'string' ? body.feedback.trim().slice(0, 1000) || null : null;
  const voice = parseVoiceNoteUrl(body.feedbackVoiceUrl);
  if (!voice.ok) return reply.status(400).send({ success: false, data: null, error: voice.error });

  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT member_id, batch_id, day_number, status::text AS status FROM task_submissions WHERE id = $1::uuid`,
    subId,
  );
  const s = rows[0];
  if (!s) return reply.status(404).send({ success: false, data: null, error: 'Submission not found' });
  const check = checkFeedbackEdit(s.status, feedback, !!voice.url);
  if (!check.ok) return reply.status(check.status).send({ success: false, data: null, error: check.error });

  await request.server.prisma.$executeRawUnsafe(
    `UPDATE task_submissions SET feedback = $1, feedback_voice_url = $2, feedback_edited_at = NOW() WHERE id = $3::uuid`,
    feedback, voice.url, subId,
  );
  void notifyMembers(request.server, {
    memberIds: [s.member_id],
    title: 'Comment updated on your task',
    body: editedFeedbackNotificationBody(feedback, !!voice.url),
    type: 'task_feedback_updated',
    actionUrl: s.batch_id && s.day_number != null ? `/batch-program/${s.day_number}` : '/batch-program',
  });
  return reply.send({ success: true, data: { id: subId, feedback, feedbackVoiceUrl: voice.url }, error: null });
}

// ── Task submissions across all batches (admin Tasks → Submissions tab) ──────
// GET /api/tasks/submissions?batchId=&memberId=&status=&from=YYYY-MM-DD&to=YYYY-MM-DD&dayNumber=&search=&limit=&page=&order=
// memberId: one member's submissions (admin member page → Tasks tab).
// batchId: a batch uuid, or "none" for submissions with no batch at all.
// order: "batch" (default — batch name, then newest) or "recent" (newest first).
// page: 1-based; rows are offset by (page-1)*limit.
// A submission's batch is its own batch_id, falling back to the member's batch
// (program-task submissions are stored without batch_id).
// from/to are IST calendar dates, both inclusive.
const SUBMISSION_STATUSES = ['pending', 'approved', 'rejected', 'resubmission_required'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listAllTaskSubmissionsHandler(request: FastifyRequest, reply: FastifyReply) {
  const q = request.query as {
    batchId?: string; memberId?: string; status?: string; from?: string; to?: string;
    dayNumber?: string; search?: string; limit?: string; page?: string; order?: string;
    /** One submission (Member Activity → open a task to review it). */
    id?: string;
  };
  if (q.id && !UUID_RE.test(q.id)) {
    return reply.status(400).send({ success: false, data: null, error: 'id must be a submission id' });
  }

  if (q.order && q.order !== 'batch' && q.order !== 'recent') {
    return reply.status(400).send({ success: false, data: null, error: 'order must be "batch" or "recent"' });
  }
  if (q.batchId && q.batchId !== 'none' && !UUID_RE.test(q.batchId)) {
    return reply.status(400).send({ success: false, data: null, error: 'batchId must be a batch id or "none"' });
  }
  if (q.memberId && !UUID_RE.test(q.memberId)) {
    return reply.status(400).send({ success: false, data: null, error: 'memberId must be a member id' });
  }
  if (q.status && !SUBMISSION_STATUSES.includes(q.status)) {
    return reply.status(400).send({ success: false, data: null, error: `status must be one of ${SUBMISSION_STATUSES.join(', ')}` });
  }
  if ((q.from && !ISO_DATE.test(q.from)) || (q.to && !ISO_DATE.test(q.to))) {
    return reply.status(400).send({ success: false, data: null, error: 'from/to must be YYYY-MM-DD' });
  }
  const dayNumber = q.dayNumber ? parseInt(q.dayNumber, 10) : null;
  if (q.dayNumber && (!Number.isFinite(dayNumber) || (dayNumber as number) < 1)) {
    return reply.status(400).send({ success: false, data: null, error: 'dayNumber must be a positive integer' });
  }
  const limit = Math.min(1000, Math.max(1, parseInt(q.limit ?? '500', 10) || 500));
  const page = Math.max(1, parseInt(q.page ?? '1', 10) || 1);
  const orderBy = q.order === 'recent'
    ? 'ts.created_at DESC, ts.id'
    : 'b.name ASC NULLS LAST, ts.created_at DESC, ts.id';
  const search = q.search?.trim() ? `%${q.search.trim()}%` : null;

  // Filters shared by the rows query and the per-status counts. Status itself is
  // applied to the rows only, so the count cards always show every status.
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const where: string[] = [];
  if (q.batchId === 'none') where.push('COALESCE(ts.batch_id, m.batch_id) IS NULL');
  else if (q.batchId) where.push(`COALESCE(ts.batch_id, m.batch_id) = ${p(q.batchId)}::uuid`);
  if (q.from) where.push(`ts.created_at >= (${p(q.from)}::date)::timestamp AT TIME ZONE 'Asia/Kolkata'`);
  if (q.to) where.push(`ts.created_at < ((${p(q.to)}::date + 1))::timestamp AT TIME ZONE 'Asia/Kolkata'`);
  if (q.memberId) where.push(`ts.member_id = ${p(q.memberId)}::uuid`);
  if (q.id) where.push(`ts.id = ${p(q.id)}::uuid`);
  if (dayNumber) where.push(`ts.day_number = ${p(dayNumber)}::int`);
  if (search) {
    const s = p(search);
    where.push(`(m.first_name ILIKE ${s} OR m.last_name ILIKE ${s}
                 OR (m.first_name || ' ' || COALESCE(m.last_name, '')) ILIKE ${s}
                 OR m.phone ILIKE ${s} OR m.member_id ILIKE ${s} OR t.title ILIKE ${s})`);
  }
  const baseWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const fromSql = `FROM task_submissions ts
     JOIN tasks t ON t.id = ts.task_id
     JOIN members m ON m.id = ts.member_id
     LEFT JOIN batches b ON b.id = COALESCE(ts.batch_id, m.batch_id)
     LEFT JOIN admins r ON r.id = ts.reviewed_by
     LEFT JOIN admins am ON am.id = m.account_manager_id
     LEFT JOIN programs pg ON pg.id = t.program_id
     LEFT JOIN course_episodes ce ON ce.id = t.course_episode_id
     LEFT JOIN courses c ON c.id = ce.course_id`;

  const countParams = [...params];
  const rowWhere = q.status
    ? `${baseWhere ? `${baseWhere} AND` : 'WHERE'} ts.status::text = ${p(q.status)}`
    : baseWhere;
  const limitParam = p(limit);
  const offsetParam = p((page - 1) * limit);

  const [rows, counts] = await Promise.all([
    request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT ts.id, ts.task_id AS "taskId", ts.member_id AS "memberId",
              ts.response_value AS "responseValue", ts.proof_url AS "proofUrl",
              ts.proof_type AS "proofType", ts.proof_items AS "proofItems", ts.status::text AS status, ts.feedback,
              ts.feedback_voice_url AS "feedbackVoiceUrl", ts.feedback_edited_at AS "feedbackEditedAt",
              ts.day_number AS "dayNumber", ts.created_at AS "submittedAt",
              ts.updated_at AS "updatedAt", ts.reviewed_at AS "reviewedAt",
              r.full_name AS "reviewerName",
              ts.submitted_after_expiry AS "submittedAfterExpiry",
              ts.timer_started_at AS "timerStartedAt",
              t.title AS "taskTitle", t.base_points AS "basePoints",
              t.proof_type AS "taskProofType", t.deliverables, t.is_milestone AS "isMilestone",
              t.timer_seconds AS "timerSeconds",
              m.first_name AS "firstName", m.last_name AS "lastName", m.phone AS "memberPhone",
              m.member_id AS "memberCode", m.profile_photo_url AS "profilePhotoUrl",
              am.id AS "accountManagerId", am.full_name AS "accountManagerName",
              b.id AS "batchId", b.name AS "batchName",
              t.day_number AS "taskDayNumber", pg.name AS "programName",
              ce.id AS "lessonId", ce.title AS "lessonTitle", c.id AS "courseId", c.title AS "courseTitle"
       ${fromSql}
       ${rowWhere}
       ORDER BY ${orderBy}
       LIMIT ${limitParam}::int OFFSET ${offsetParam}::int`,
      ...params,
    ),
    request.server.prisma.$queryRawUnsafe<{ status: string; count: bigint }[]>(
      `SELECT ts.status::text AS status, COUNT(*) AS count ${fromSql} ${baseWhere} GROUP BY ts.status`,
      ...countParams,
    ),
  ]);

  const statusCounts: Record<string, number> = Object.fromEntries(SUBMISSION_STATUSES.map((s) => [s, 0]));
  for (const c of counts) statusCounts[c.status] = Number(c.count);
  const total = q.status
    ? statusCounts[q.status] ?? 0
    : Object.values(statusCounts).reduce((a, b) => a + b, 0);

  return reply.send({
    success: true,
    data: rows,
    meta: { total, returned: rows.length, limit, page, totalPages: Math.max(1, Math.ceil(total / limit)), statusCounts },
    error: null,
  });
}
