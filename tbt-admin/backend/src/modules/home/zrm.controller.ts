/**
 * ZRM (Zero Rupee Marketing) workshop on /home. Spec: ZRM_WORKSHOP_SPECKIT.md.
 *
 * Member (the /home sign-in cookie, never the member session):
 *   GET  /api/home/zrm                           the live run's 3 days, as this person sees them
 *   POST /api/home/zrm/days/:dayNumber/answer    { attended } after the day ends
 * Member session (the ZRM course, sold at /courses/:id):
 *   GET  /api/home/member/zrm                    preview, or the 3 days once the course is bought
 *   POST /api/home/member/zrm/days/:dayNumber/answer
 *   PUT  /api/home/member/zrm/days/:dayNumber/tasks   { title, done } tick a task
 *   PUT  /api/home/member/zrm/prep               { items } the "get ready" ticks
 *   GET  /api/home/member/zrm/certificate        PDF, once all 3 days are completed
 * Admin (Clerk):
 *   /api/home/admin/zrm/runs …, /days/:dayId/bonus-videos …, /days/:dayId/attendance,
 *   /completion-bonus … (the 3-day completion bonus videos, ZRM-wide),
 *   /settings, /sales-page { previewVideoUrl, testimonials }
 *
 * What a day shows is decided by lib/zrmLogic.ts. Links and videos a person may
 * not see yet are never sent: a locked day has no Zoom link in the response.
 * Tables: ZRM_DDL in plugins/prisma.ts.
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  allDaysCompleted, attendedAllDays, canAnswer, cleanPrepItems, dayStates, tasksVisible, testimonialsOf, validateRunInput, validateSalesPage,
  type ZrmDayState, type ZrmDayTimes, type ZrmProgressRow, type ZrmTask,
} from '../../lib/zrmLogic.js';
import { requirePerson } from './controller.js';
import { normalizePhone } from '../../lib/phoneNumber.js';
import { invalidateCache } from '../../lib/cache.js';
import { buildCourseCertificatePdf } from '../user/controller.js';

export interface Db {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

const ok = (reply: FastifyReply, data: unknown, meta?: unknown) =>
  reply.header('Cache-Control', 'no-store').send({ success: true, data, ...(meta ? { meta } : {}) });
const fail = (reply: FastifyReply, status: number, error: string, extra: Record<string, unknown> = {}) =>
  reply.header('Cache-Control', 'no-store').status(status).send({ success: false, data: null, error, ...extra });
const dbOf = (req: FastifyRequest) => req.server.prisma as unknown as Db;

interface DayRow {
  id: string;
  run_id: string;
  day_number: number;
  title: string;
  description: string | null;
  starts_at: Date;
  ends_at: Date;
  zoom_join_url: string | null;
  zoom_recording_url: string | null;
  recording_bunny_id: string | null;
  recording_embed_url: string | null;
  tasks: unknown;
}
interface BonusRow {
  id: string;
  day_id: string;
  title: string;
  bunny_video_id: string | null;
  embed_url: string;
  thumbnail_url: string | null;
  sort_order: number;
}
interface RunRow { id: string; title: string; subtitle: string | null; is_live: boolean; created_at: Date }

const DAY_COLUMNS = `id, run_id, day_number, title, description, starts_at, ends_at, zoom_join_url,
  zoom_recording_url, recording_bunny_id, recording_embed_url, tasks`;

/** The stored task list, cleaned (old rows and bad JSON read as no tasks). */
const tasksOf = (d: DayRow): ZrmTask[] =>
  Array.isArray(d.tasks)
    ? d.tasks.flatMap((t) =>
        t && typeof t.title === 'string' && t.title.trim()
          ? [{ title: t.title, detail: typeof t.detail === 'string' && t.detail.trim() ? t.detail : null }]
          : [],
      )
    : [];

async function loadDays(db: Db, runIds: string[]): Promise<DayRow[]> {
  if (!runIds.length) return [];
  return db.$queryRawUnsafe<DayRow[]>(
    `SELECT ${DAY_COLUMNS} FROM zrm_days WHERE run_id = ANY($1::uuid[]) ORDER BY run_id, day_number`,
    runIds,
  );
}
async function loadBonus(db: Db, dayIds: string[]): Promise<BonusRow[]> {
  if (!dayIds.length) return [];
  return db.$queryRawUnsafe<BonusRow[]>(
    `SELECT id, day_id, title, bunny_video_id, embed_url, thumbnail_url, sort_order
     FROM zrm_bonus_videos WHERE day_id = ANY($1::uuid[]) ORDER BY sort_order, created_at`,
    dayIds,
  );
}

type CompletionBonusRow = Omit<BonusRow, 'day_id'>;
async function loadCompletionBonus(db: Db): Promise<CompletionBonusRow[]> {
  return db.$queryRawUnsafe<CompletionBonusRow[]>(
    `SELECT id, title, bunny_video_id, embed_url, thumbnail_url, sort_order
     FROM zrm_completion_bonus_videos ORDER BY sort_order, created_at`,
  ).catch(() => [] as CompletionBonusRow[]);
}

const toTimes = (d: DayRow): ZrmDayTimes => ({
  id: d.id,
  dayNumber: d.day_number,
  startsAt: new Date(d.starts_at),
  endsAt: new Date(d.ends_at),
  hasRecording: !!d.recording_embed_url,
  hasZoomRecording: !!d.zoom_recording_url,
});

// ── Member ──────────────────────────────────────────────────────────────────

/** The live run as this phone sees it, or { run: null } when there is none. */
export async function zrmViewFor(db: Db, phone: string, now: Date) {
  const runs = await db.$queryRawUnsafe<RunRow[]>(
    `SELECT id, title, subtitle, is_live, created_at FROM zrm_runs WHERE is_live LIMIT 1`,
  );
  const run = runs[0];
  if (!run) {
    return {
      run: null, days: [], serverNow: now.toISOString(), allCompleted: false, prep: [] as string[],
      completionBonusCount: 0, completionBonusVideos: [] as Array<{ id: string; title: string; embedUrl: string; thumbnailUrl: string | null }>,
    };
  }
  const days = await loadDays(db, [run.id]);
  const progressRows = await db.$queryRawUnsafe<Array<{
    day_id: string; answer: 'yes' | 'no' | null; completed_at: Date | null; verified: boolean;
  }>>(
    `SELECT day_id, answer, completed_at, verified FROM zrm_progress
     WHERE phone_e164 = $1 AND day_id = ANY($2::uuid[])`,
    phone, days.map((d) => d.id),
  );
  const progress: ZrmProgressRow[] = progressRows.map((p) => ({
    dayId: p.day_id, answer: p.answer, completedAt: p.completed_at ? new Date(p.completed_at) : null, verified: p.verified,
  }));
  const states = dayStates(days.map(toTimes), progress, now);
  const verifiedDays = progress.filter((p) => p.verified).map((p) => p.dayId);
  const [bonus, completionBonus] = await Promise.all([loadBonus(db, verifiedDays), loadCompletionBonus(db)]);
  // The 3-day completion bonus: its videos are only sent once every day was attended.
  const attendedAll = attendedAllDays(days.map((d) => d.id), progress);
  const [ticks, prepRows] = phone
    ? await Promise.all([
        db.$queryRawUnsafe<Array<{ day_id: string; task_title: string }>>(
          `SELECT day_id, task_title FROM zrm_task_done WHERE phone_e164 = $1 AND day_id = ANY($2::uuid[])`,
          phone, days.map((d) => d.id),
        ),
        db.$queryRawUnsafe<Array<{ items: unknown }>>(`SELECT items FROM zrm_prep WHERE phone_e164 = $1`, phone),
      ])
    : [[], []];
  const isTicked = (dayId: string, title: string) => ticks.some((t) => t.day_id === dayId && t.task_title === title);

  return {
    run: { id: run.id, title: run.title, subtitle: run.subtitle },
    serverNow: now.toISOString(),
    allCompleted: allDaysCompleted(states),
    prep: cleanPrepItems(prepRows[0]?.items) ?? [],
    completionBonusCount: completionBonus.length,
    completionBonusVideos: attendedAll
      ? completionBonus.map((b) => ({ id: b.id, title: b.title, embedUrl: b.embed_url, thumbnailUrl: b.thumbnail_url }))
      : [],
    days: days.map((d, i) => {
      const state: ZrmDayState = states[i];
      const p = progress.find((x) => x.dayId === d.id);
      const completed = state === 'done' || state === 'recording_pending';
      const watchUpload = completed && !!d.recording_embed_url;
      return {
        dayNumber: d.day_number,
        title: d.title,
        description: d.description,
        startsAt: new Date(d.starts_at).toISOString(),
        endsAt: new Date(d.ends_at).toISOString(),
        state,
        answer: p?.answer ?? null,
        verified: !!p?.verified,
        // Only while the join window is open.
        zoomJoinUrl: state === 'live' ? d.zoom_join_url : null,
        // After the day is completed: the upload for everyone, the Zoom link for "No".
        recordingEmbedUrl: watchUpload ? d.recording_embed_url : null,
        zoomRecordingUrl: completed && p?.answer === 'no' ? d.zoom_recording_url : null,
        // With the recording, for people who attended (Yes or admin-marked).
        tasks: tasksVisible(p) ? tasksOf(d).map((t) => ({ ...t, done: isTicked(d.id, t.title) })) : [],
        // Only for people an admin marked attended.
        bonusVideos: p?.verified
          ? bonus.filter((b) => b.day_id === d.id).map((b) => ({
              id: b.id, title: b.title, embedUrl: b.embed_url, thumbnailUrl: b.thumbnail_url,
            }))
          : [],
      };
    }),
  };
}

// GET /api/home/zrm
export async function zrmGetHandler(req: FastifyRequest, reply: FastifyReply) {
  const person = await requirePerson(req, reply);
  if (!person) return reply;
  return ok(reply, await zrmViewFor(dbOf(req), person.phone, new Date()));
}

const answerSchema = z.object({ attended: z.boolean() });

/** Saves a Yes/No for one day; replies itself. Shared by /home and the ZRM course page. */
async function answerFor(
  req: FastifyRequest<{ Params: { dayNumber: string } }>,
  reply: FastifyReply,
  phone: string,
) {
  const parsed = answerSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Please choose Yes or No.');
  const dayNumber = Number(req.params.dayNumber);
  const db = dbOf(req);
  const now = new Date();

  const view = await zrmViewFor(db, phone, now);
  const day = view.days.find((d) => d.dayNumber === dayNumber);
  if (!view.run || !day) return fail(reply, 404, 'This workshop day was not found.');
  const row = (await loadDays(db, [view.run.id])).find((d) => d.day_number === dayNumber)!;
  const verdict = canAnswer(day.state, toTimes(row), now);
  if (verdict === 'locked') return fail(reply, 403, `Finish Day ${dayNumber - 1} first.`, { code: 'LOCKED' });
  if (verdict === 'not_ended') return fail(reply, 409, 'You can answer once this session has ended.', { code: 'NOT_ENDED' });

  await db.$executeRawUnsafe(
    `INSERT INTO zrm_progress (phone_e164, day_id, answer, answered_at, completed_at)
     VALUES ($1, $2::uuid, $3, $4::timestamptz, $4::timestamptz)
     ON CONFLICT (phone_e164, day_id) DO UPDATE SET answer = EXCLUDED.answer, answered_at = EXCLUDED.answered_at,
       completed_at = COALESCE(zrm_progress.completed_at, EXCLUDED.completed_at)`,
    phone, row.id, parsed.data.attended ? 'yes' : 'no', now,
  );
  return { view: await zrmViewFor(db, phone, now) };
}

// POST /api/home/zrm/days/:dayNumber/answer
export async function zrmAnswerHandler(
  req: FastifyRequest<{ Params: { dayNumber: string } }>,
  reply: FastifyReply,
) {
  const person = await requirePerson(req, reply);
  if (!person) return reply;
  const done = await answerFor(req, reply, person.phone);
  return done && 'view' in done ? ok(reply, done.view) : reply;
}

// ── ZRM course (member session) ─────────────────────────────────────────────
// The workshop is sold as a course (zrm_settings.course_id, ₹499). Its
// /courses/:id page shows the workshop: a preview with every link and video
// held back until the member has valid access to that course (bought it),
// then the same 3 days as /home. Progress is keyed by the member's phone in
// E.164, so a member who also signs in on /home sees the same answers.

/** The course that sells the workshop, or null when none is set. */
export async function zrmCourseId(db: Db): Promise<string | null> {
  const rows = await db.$queryRawUnsafe<Array<{ course_id: string | null }>>(
    `SELECT course_id::text AS course_id FROM zrm_settings WHERE id = 1`,
  );
  return rows[0]?.course_id ?? null;
}

async function memberZrmContext(req: FastifyRequest) {
  const prisma = req.server.prisma as any;
  const courseId = await zrmCourseId(dbOf(req));
  const member = await prisma.member.findUnique({ where: { id: req.memberId }, select: { phone: true } });
  const phoneCheck = normalizePhone(member?.phone ?? '');
  const access = courseId
    ? await prisma.courseAccess.findFirst({
        where: { memberId: req.memberId, courseId },
        select: { isActive: true, accessType: true, expiresAt: true },
      })
    : null;
  return {
    courseId,
    phone: phoneCheck.ok ? phoneCheck.e164 : null,
    hasAccess: courseAccessValid(access, new Date()),
  };
}

/** Same rule as the course pages (user/controller.ts isAccessValid). */
export function courseAccessValid(
  a: { isActive: boolean; accessType: string; expiresAt: Date | null } | null | undefined,
  now: Date,
): boolean {
  if (!a || !a.isActive) return false;
  if (a.accessType === 'lifetime') return true;
  return !!a.expiresAt && new Date(a.expiresAt) > now;
}

type ZrmView = Awaited<ReturnType<typeof zrmViewFor>>;

/** What someone who has not bought the course sees: titles and dates, nothing to join or watch. */
export function zrmPreview(view: ZrmView): ZrmView {
  if (!view.run) return view;
  return {
    ...view,
    allCompleted: false,
    prep: [],
    completionBonusVideos: [],
    days: view.days.map((d) => ({
      ...d,
      state: 'locked' as ZrmDayState,
      answer: null,
      verified: false,
      zoomJoinUrl: null,
      recordingEmbedUrl: null,
      zoomRecordingUrl: null,
      tasks: [],
      bonusVideos: [],
    })),
  };
}

/** Shown around the workshop on the course page: how many joined, the preview video, quotes. */
async function salesInfo(req: FastifyRequest, courseId: string | null) {
  const db = dbOf(req);
  const [rows, joinedCount] = await Promise.all([
    db.$queryRawUnsafe<Array<{ preview_video_url: string | null; testimonials: unknown }>>(
      `SELECT preview_video_url, testimonials FROM zrm_settings WHERE id = 1`,
    ),
    courseId
      ? (req.server.prisma as any).courseAccess.count({ where: { courseId, isActive: true } }) as Promise<number>
      : Promise.resolve(0),
  ]);
  return {
    joinedCount,
    previewVideoUrl: rows[0]?.preview_video_url ?? null,
    testimonials: testimonialsOf(rows[0]?.testimonials),
  };
}

// GET /api/home/member/zrm → { courseId, hasAccess, run, days, serverNow, allCompleted, prep, joinedCount, previewVideoUrl, testimonials }
export async function zrmMemberGetHandler(req: FastifyRequest, reply: FastifyReply) {
  const ctx = await memberZrmContext(req);
  const now = new Date();
  // Without a usable phone there is no progress to read; the preview needs none.
  const [view, sales] = await Promise.all([zrmViewFor(dbOf(req), ctx.phone ?? '', now), salesInfo(req, ctx.courseId)]);
  const paid = ctx.hasAccess && !!ctx.phone;
  return ok(reply, { courseId: ctx.courseId, hasAccess: paid, ...sales, ...(paid ? view : zrmPreview(view)) });
}

/** The member's paid context, or a reply already sent. */
async function paidContext(req: FastifyRequest, reply: FastifyReply) {
  const ctx = await memberZrmContext(req);
  if (!ctx.hasAccess) { fail(reply, 403, 'Buy the workshop to open the days.', { code: 'NOT_PURCHASED' }); return null; }
  if (!ctx.phone) { fail(reply, 400, 'Your phone number on your profile is not valid. Please contact support.'); return null; }
  return ctx as typeof ctx & { phone: string; courseId: string };
}

async function memberView(req: FastifyRequest, ctx: { courseId: string; phone: string }) {
  const [view, sales] = await Promise.all([zrmViewFor(dbOf(req), ctx.phone, new Date()), salesInfo(req, ctx.courseId)]);
  return { courseId: ctx.courseId, hasAccess: true, ...sales, ...view };
}

const taskSchema = z.object({ title: z.string().min(1).max(200), done: z.boolean() });

// PUT /api/home/member/zrm/days/:dayNumber/tasks { title, done }
export async function zrmMemberTaskHandler(
  req: FastifyRequest<{ Params: { dayNumber: string } }>,
  reply: FastifyReply,
) {
  const parsed = taskSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Choose a task.');
  const ctx = await paidContext(req, reply);
  if (!ctx) return reply;
  const db = dbOf(req);
  const view = await zrmViewFor(db, ctx.phone, new Date());
  const day = view.days.find((d) => d.dayNumber === Number(req.params.dayNumber));
  // Only a task the person can see (it is sent once they attended).
  if (!view.run || !day || !day.tasks.some((t) => t.title === parsed.data.title)) {
    return fail(reply, 404, 'This task was not found.');
  }
  const row = (await loadDays(db, [view.run.id])).find((d) => d.day_number === day.dayNumber)!;
  if (parsed.data.done) {
    await db.$executeRawUnsafe(
      `INSERT INTO zrm_task_done (phone_e164, day_id, task_title) VALUES ($1, $2::uuid, $3) ON CONFLICT DO NOTHING`,
      ctx.phone, row.id, parsed.data.title,
    );
  } else {
    await db.$executeRawUnsafe(
      `DELETE FROM zrm_task_done WHERE phone_e164 = $1 AND day_id = $2::uuid AND task_title = $3`,
      ctx.phone, row.id, parsed.data.title,
    );
  }
  return ok(reply, await memberView(req, ctx));
}

// PUT /api/home/member/zrm/prep { items }
export async function zrmMemberPrepHandler(req: FastifyRequest<{ Body: { items?: unknown } }>, reply: FastifyReply) {
  const items = cleanPrepItems(req.body?.items);
  if (!items) return fail(reply, 400, 'Choose from the checklist.');
  const ctx = await paidContext(req, reply);
  if (!ctx) return reply;
  await dbOf(req).$executeRawUnsafe(
    `INSERT INTO zrm_prep (phone_e164, items, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (phone_e164) DO UPDATE SET items = EXCLUDED.items, updated_at = NOW()`,
    ctx.phone, JSON.stringify(items),
  );
  return ok(reply, { items });
}

// GET /api/home/member/zrm/certificate → PDF
// Issued once all 3 days are completed. It is the course certificate of the ZRM
// course: the enrollment gets its completedAt, so the public
// /verify/course/:certId page confirms it like any other course certificate.
export async function zrmMemberCertificateHandler(req: FastifyRequest, reply: FastifyReply) {
  const ctx = await paidContext(req, reply);
  if (!ctx) return reply;
  const view = await zrmViewFor(dbOf(req), ctx.phone, new Date());
  if (!view.allCompleted) return fail(reply, 403, 'Finish all 3 days to get your certificate.', { code: 'NOT_COMPLETED' });
  const prisma = req.server.prisma as any;
  const [course, member] = await Promise.all([
    prisma.course.findUnique({ where: { id: ctx.courseId }, select: { id: true, title: true } }),
    prisma.member.findUnique({ where: { id: req.memberId }, select: { id: true, firstName: true, lastName: true } }),
  ]);
  if (!course || !member) return fail(reply, 404, 'Course not found.');
  const existing = await prisma.courseEnrollment.findUnique({
    where: { memberId_courseId: { memberId: member.id, courseId: course.id } },
    select: { completedAt: true },
  });
  const completedAt: Date = existing?.completedAt ?? new Date();
  if (!existing) {
    await prisma.courseEnrollment.create({ data: { memberId: member.id, courseId: course.id, completedAt, progressPercentage: 100 } });
  } else if (!existing.completedAt) {
    await prisma.courseEnrollment.update({
      where: { memberId_courseId: { memberId: member.id, courseId: course.id } },
      data: { completedAt, progressPercentage: 100 },
    });
  }
  const certId = Buffer.from(`${member.id}:${course.id}`).toString('base64url');
  const name = `${member.firstName}${member.lastName ? ` ${member.lastName}` : ''}`;
  const pdf = await buildCourseCertificatePdf(name, course.title, new Date(completedAt).toISOString(), certId.slice(0, 16).toUpperCase());
  reply.header('Content-Type', 'application/pdf');
  reply.header('Content-Disposition', `attachment; filename="zrm-certificate.pdf"`);
  reply.header('X-Certificate-Id', certId);
  return reply.send(pdf);
}

// POST /api/home/member/zrm/days/:dayNumber/answer { attended }
export async function zrmMemberAnswerHandler(
  req: FastifyRequest<{ Params: { dayNumber: string } }>,
  reply: FastifyReply,
) {
  const ctx = await memberZrmContext(req);
  if (!ctx.hasAccess) return fail(reply, 403, 'Buy the workshop to open the days.', { code: 'NOT_PURCHASED' });
  if (!ctx.phone) return fail(reply, 400, 'Your phone number on your profile is not valid. Please contact support.');
  const done = await answerFor(req, reply, ctx.phone);
  // Attending the 3rd day can open Mentorship for a /home account (/me courseOnly).
  void invalidateCache((req.server as any).redis ?? null, `me:${req.memberId}`);
  return done && 'view' in done ? ok(reply, { courseId: ctx.courseId, hasAccess: true, ...(await salesInfo(req, ctx.courseId)), ...done.view }) : reply;
}

// ── Admin ───────────────────────────────────────────────────────────────────

function runJson(r: RunRow, days: DayRow[], bonus: BonusRow[], people?: number) {
  const ist = (d: Date, opt: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', ...opt }).format(new Date(d));
  return {
    id: r.id,
    title: r.title,
    subtitle: r.subtitle,
    isLive: r.is_live,
    createdAt: r.created_at,
    people: people ?? 0,
    days: days.filter((d) => d.run_id === r.id).map((d) => ({
      id: d.id,
      dayNumber: d.day_number,
      title: d.title,
      description: d.description,
      date: ist(d.starts_at, { year: 'numeric', month: '2-digit', day: '2-digit' }),
      startTime: ist(d.starts_at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      endTime: ist(d.ends_at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      startsAt: d.starts_at,
      endsAt: d.ends_at,
      zoomJoinUrl: d.zoom_join_url,
      zoomRecordingUrl: d.zoom_recording_url,
      recordingBunnyId: d.recording_bunny_id,
      recordingEmbedUrl: d.recording_embed_url,
      tasks: tasksOf(d),
      bonusVideos: bonus.filter((b) => b.day_id === d.id).map((b) => ({
        id: b.id, title: b.title, bunnyVideoId: b.bunny_video_id, embedUrl: b.embed_url,
        thumbnailUrl: b.thumbnail_url, sortOrder: b.sort_order,
      })),
    })),
  };
}

async function loadRuns(db: Db, id?: string) {
  const runs = await db.$queryRawUnsafe<RunRow[]>(
    `SELECT id, title, subtitle, is_live, created_at FROM zrm_runs
     WHERE ($1::uuid IS NULL OR id = $1::uuid) ORDER BY is_live DESC, created_at DESC`,
    id ?? null,
  );
  const days = await loadDays(db, runs.map((r) => r.id));
  const bonus = await loadBonus(db, days.map((d) => d.id));
  const counts = await db.$queryRawUnsafe<Array<{ run_id: string; n: number }>>(
    `SELECT d.run_id, COUNT(DISTINCT p.phone_e164)::int AS n FROM zrm_progress p
     JOIN zrm_days d ON d.id = p.day_id WHERE d.run_id = ANY($1::uuid[]) GROUP BY d.run_id`,
    runs.map((r) => r.id),
  );
  return runs.map((r) => runJson(r, days, bonus, counts.find((c) => c.run_id === r.id)?.n));
}

// GET /api/home/admin/zrm/runs
export async function zrmAdminListRunsHandler(req: FastifyRequest, reply: FastifyReply) {
  return ok(reply, await loadRuns(dbOf(req)));
}

async function writeDays(tx: Db, runId: string, days: ReturnType<typeof validateRunInput> & { ok: true }) {
  for (const d of days.days) {
    await tx.$executeRawUnsafe(
      `INSERT INTO zrm_days (run_id, day_number, title, description, starts_at, ends_at, zoom_join_url,
         zoom_recording_url, recording_bunny_id, recording_embed_url, tasks)
       VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7, $8, $9, $10, $11::jsonb)
       ON CONFLICT (run_id, day_number) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description,
         starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, zoom_join_url = EXCLUDED.zoom_join_url,
         zoom_recording_url = EXCLUDED.zoom_recording_url, recording_bunny_id = EXCLUDED.recording_bunny_id,
         recording_embed_url = EXCLUDED.recording_embed_url, tasks = EXCLUDED.tasks`,
      runId, d.dayNumber, d.title, d.description, d.startsAt, d.endsAt, d.zoomJoinUrl,
      d.zoomRecordingUrl, d.recordingBunnyId, d.recordingEmbedUrl, JSON.stringify(d.tasks),
    );
  }
}

// POST /api/home/admin/zrm/runs
export async function zrmAdminCreateRunHandler(req: FastifyRequest, reply: FastifyReply) {
  const v = validateRunInput(req.body);
  if (!v.ok) return fail(reply, 400, 'Please fix the highlighted fields.', { fields: v.errors });
  const db = dbOf(req);
  const id = await db.$transaction(async (tx) => {
    const rows = await tx.$queryRawUnsafe<Array<{ id: string }>>(
      `INSERT INTO zrm_runs (title, subtitle) VALUES ($1, $2) RETURNING id`, v.title, v.subtitle,
    );
    await writeDays(tx, rows[0].id, v);
    return rows[0].id;
  });
  return ok(reply, (await loadRuns(db, id))[0]);
}

// PUT /api/home/admin/zrm/runs/:id
export async function zrmAdminUpdateRunHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const v = validateRunInput(req.body);
  if (!v.ok) return fail(reply, 400, 'Please fix the highlighted fields.', { fields: v.errors });
  const db = dbOf(req);
  const found = await db.$transaction(async (tx) => {
    const n = await tx.$executeRawUnsafe(
      `UPDATE zrm_runs SET title = $2, subtitle = $3, updated_at = NOW() WHERE id = $1::uuid`,
      req.params.id, v.title, v.subtitle,
    );
    if (!n) return false;
    // Day rows keep their ids, so answers and attendance stay attached.
    await writeDays(tx, req.params.id, v);
    return true;
  });
  if (!found) return fail(reply, 404, 'Workshop run not found.');
  return ok(reply, (await loadRuns(db, req.params.id))[0]);
}

// DELETE /api/home/admin/zrm/runs/:id
export async function zrmAdminDeleteRunHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const db = dbOf(req);
  const used = await db.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT COUNT(*)::int AS n FROM zrm_progress p JOIN zrm_days d ON d.id = p.day_id WHERE d.run_id = $1::uuid`,
    req.params.id,
  );
  if ((used[0]?.n ?? 0) > 0) {
    return fail(reply, 409, 'People have answers or attendance in this run, so it cannot be deleted.');
  }
  const n = await db.$executeRawUnsafe(`DELETE FROM zrm_runs WHERE id = $1::uuid`, req.params.id);
  if (!n) return fail(reply, 404, 'Workshop run not found.');
  return ok(reply, { deleted: true });
}

// POST /api/home/admin/zrm/runs/:id/live { live }
export async function zrmAdminSetLiveHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: { live?: unknown } }>,
  reply: FastifyReply,
) {
  if (typeof req.body?.live !== 'boolean') return fail(reply, 400, 'live must be true or false.');
  const live = req.body.live;
  const db = dbOf(req);
  const found = await db.$transaction(async (tx) => {
    if (live) await tx.$executeRawUnsafe(`UPDATE zrm_runs SET is_live = false WHERE is_live AND id <> $1::uuid`, req.params.id);
    return tx.$executeRawUnsafe(`UPDATE zrm_runs SET is_live = $2, updated_at = NOW() WHERE id = $1::uuid`, req.params.id, live);
  });
  if (!found) return fail(reply, 404, 'Workshop run not found.');
  return ok(reply, { live });
}

const bonusSchema = z.object({
  title: z.string().trim().min(1).max(150),
  embedUrl: z.string().trim().url().startsWith('https://'),
  bunnyVideoId: z.string().trim().max(100).nullish(),
  thumbnailUrl: z.string().trim().url().startsWith('https://').nullish().or(z.literal('')),
});

// POST /api/home/admin/zrm/days/:dayId/bonus-videos
export async function zrmAdminAddBonusHandler(req: FastifyRequest<{ Params: { dayId: string } }>, reply: FastifyReply) {
  const parsed = bonusSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Give the video a title and upload it first.');
  const b = parsed.data;
  const db = dbOf(req);
  const rows = await db.$queryRawUnsafe<Array<{ id: string }>>(
    `INSERT INTO zrm_bonus_videos (day_id, title, embed_url, bunny_video_id, thumbnail_url, sort_order)
     SELECT d.id, $2, $3, $4, $5, COALESCE((SELECT MAX(sort_order) + 1 FROM zrm_bonus_videos WHERE day_id = d.id), 0)
     FROM zrm_days d WHERE d.id = $1::uuid
     RETURNING id`,
    req.params.dayId, b.title, b.embedUrl, b.bunnyVideoId ?? null, b.thumbnailUrl || null,
  );
  if (!rows[0]) return fail(reply, 404, 'Workshop day not found.');
  return ok(reply, { id: rows[0].id });
}

// PUT /api/home/admin/zrm/days/:dayId/bonus-videos/:videoId
export async function zrmAdminUpdateBonusHandler(
  req: FastifyRequest<{ Params: { dayId: string; videoId: string } }>,
  reply: FastifyReply,
) {
  const parsed = bonusSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Give the video a title and upload it first.');
  const b = parsed.data;
  const n = await dbOf(req).$executeRawUnsafe(
    `UPDATE zrm_bonus_videos SET title = $3, embed_url = $4, bunny_video_id = $5, thumbnail_url = $6
     WHERE id = $2::uuid AND day_id = $1::uuid`,
    req.params.dayId, req.params.videoId, b.title, b.embedUrl, b.bunnyVideoId ?? null, b.thumbnailUrl || null,
  );
  if (!n) return fail(reply, 404, 'Bonus video not found.');
  return ok(reply, { id: req.params.videoId });
}

// DELETE /api/home/admin/zrm/days/:dayId/bonus-videos/:videoId
export async function zrmAdminDeleteBonusHandler(
  req: FastifyRequest<{ Params: { dayId: string; videoId: string } }>,
  reply: FastifyReply,
) {
  const n = await dbOf(req).$executeRawUnsafe(
    `DELETE FROM zrm_bonus_videos WHERE id = $2::uuid AND day_id = $1::uuid`, req.params.dayId, req.params.videoId,
  );
  if (!n) return fail(reply, 404, 'Bonus video not found.');
  return ok(reply, { deleted: true });
}

// PUT /api/home/admin/zrm/days/:dayId/bonus-videos/reorder { ids }
export async function zrmAdminReorderBonusHandler(
  req: FastifyRequest<{ Params: { dayId: string }; Body: { ids?: unknown } }>,
  reply: FastifyReply,
) {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length > 100 || !ids.every((x) => typeof x === 'string')) {
    return fail(reply, 400, 'ids must be a list of video ids.');
  }
  const db = dbOf(req);
  await db.$transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx.$executeRawUnsafe(
        `UPDATE zrm_bonus_videos SET sort_order = $3 WHERE id = $2::uuid AND day_id = $1::uuid`,
        req.params.dayId, ids[i], i,
      );
    }
  });
  return ok(reply, { ids });
}

// ── 3-day completion bonus (ZRM-wide) ─────────────────────────────────────

const completionBonusJson = (b: CompletionBonusRow) => ({
  id: b.id, title: b.title, embedUrl: b.embed_url, bunnyVideoId: b.bunny_video_id,
  thumbnailUrl: b.thumbnail_url, sortOrder: Number(b.sort_order),
});

// GET /api/home/admin/zrm/completion-bonus
export async function zrmAdminListCompletionBonusHandler(req: FastifyRequest, reply: FastifyReply) {
  return ok(reply, (await loadCompletionBonus(dbOf(req))).map(completionBonusJson));
}

// POST /api/home/admin/zrm/completion-bonus
export async function zrmAdminAddCompletionBonusHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = bonusSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Give the video a title and upload it first.');
  const b = parsed.data;
  const rows = await dbOf(req).$queryRawUnsafe<Array<{ id: string }>>(
    `INSERT INTO zrm_completion_bonus_videos (title, embed_url, bunny_video_id, thumbnail_url, sort_order)
     VALUES ($1, $2, $3, $4, COALESCE((SELECT MAX(sort_order) + 1 FROM zrm_completion_bonus_videos), 0))
     RETURNING id`,
    b.title, b.embedUrl, b.bunnyVideoId ?? null, b.thumbnailUrl || null,
  );
  return ok(reply, { id: rows[0]?.id });
}

// PUT /api/home/admin/zrm/completion-bonus/:videoId
export async function zrmAdminUpdateCompletionBonusHandler(
  req: FastifyRequest<{ Params: { videoId: string } }>,
  reply: FastifyReply,
) {
  const parsed = bonusSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Give the video a title and upload it first.');
  const b = parsed.data;
  const n = await dbOf(req).$executeRawUnsafe(
    `UPDATE zrm_completion_bonus_videos SET title = $2, embed_url = $3, bunny_video_id = $4, thumbnail_url = $5
     WHERE id = $1::uuid`,
    req.params.videoId, b.title, b.embedUrl, b.bunnyVideoId ?? null, b.thumbnailUrl || null,
  );
  if (!n) return fail(reply, 404, 'Bonus video not found.');
  return ok(reply, { id: req.params.videoId });
}

// DELETE /api/home/admin/zrm/completion-bonus/:videoId
export async function zrmAdminDeleteCompletionBonusHandler(
  req: FastifyRequest<{ Params: { videoId: string } }>,
  reply: FastifyReply,
) {
  const n = await dbOf(req).$executeRawUnsafe(
    `DELETE FROM zrm_completion_bonus_videos WHERE id = $1::uuid`, req.params.videoId,
  );
  if (!n) return fail(reply, 404, 'Bonus video not found.');
  return ok(reply, { deleted: true });
}

// PUT /api/home/admin/zrm/completion-bonus/reorder { ids }
export async function zrmAdminReorderCompletionBonusHandler(
  req: FastifyRequest<{ Body: { ids?: unknown } }>,
  reply: FastifyReply,
) {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length > 100 || !ids.every((x) => typeof x === 'string')) {
    return fail(reply, 400, 'ids must be a list of video ids.');
  }
  await dbOf(req).$transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx.$executeRawUnsafe(`UPDATE zrm_completion_bonus_videos SET sort_order = $2 WHERE id = $1::uuid`, ids[i], i);
    }
  });
  return ok(reply, { ids });
}

const attendanceListSchema = z.object({
  search: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
  limit: z.coerce.number().int().min(1).max(200).catch(50),
  only: z.enum(['all', 'answered']).catch('all'),
});

// GET /api/home/admin/zrm/runs/:id/attendance
export async function zrmAdminAttendanceHandler(
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) {
  const { search, page, limit, only } = attendanceListSchema.parse(req.query ?? {});
  const db = dbOf(req);
  const days = await loadDays(db, [req.params.id]);
  if (!days.length) return fail(reply, 404, 'Workshop run not found.');
  const like = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
  const where = `($1::text IS NULL OR s.full_name ILIKE $1 OR s.phone_e164 ILIKE $1 OR s.city ILIKE $1 OR s.email ILIKE $1)
    AND (s.survey_at IS NOT NULL)
    AND ($4::text = 'all' OR EXISTS (SELECT 1 FROM zrm_progress p WHERE p.phone_e164 = s.phone_e164 AND p.day_id = ANY($5::uuid[])))`;
  const dayIds = days.map((d) => d.id);
  const [rows, count] = await Promise.all([
    db.$queryRawUnsafe<Array<{ phone: string; full_name: string; city: string | null; email: string | null; created_at: Date }>>(
      `SELECT s.phone_e164 AS phone, s.full_name, s.city, s.email, s.created_at FROM home_signups s
       WHERE ${where} ORDER BY s.created_at DESC, s.phone_e164 LIMIT $2::int OFFSET $3::int`,
      like, limit, (page - 1) * limit, only, dayIds,
    ),
    db.$queryRawUnsafe<Array<{ total: number }>>(
      `SELECT COUNT(*)::int AS total FROM home_signups s WHERE ${where}`,
      like, limit, (page - 1) * limit, only, dayIds,
    ),
  ]);
  const progress = rows.length
    ? await db.$queryRawUnsafe<Array<{ phone_e164: string; day_id: string; answer: string | null; completed_at: Date | null; verified: boolean }>>(
        `SELECT phone_e164, day_id, answer, completed_at, verified FROM zrm_progress
         WHERE day_id = ANY($1::uuid[]) AND phone_e164 = ANY($2::text[])`,
        dayIds, rows.map((r) => r.phone),
      )
    : [];
  const data = rows.map((r) => ({
    phone: r.phone,
    fullName: r.full_name,
    city: r.city,
    email: r.email,
    signedUpAt: r.created_at,
    days: days.map((d) => {
      const p = progress.find((x) => x.phone_e164 === r.phone && x.day_id === d.id);
      return {
        dayId: d.id,
        dayNumber: d.day_number,
        answer: p?.answer ?? null,
        completed: !!p && (!!p.completed_at || p.verified),
        verified: !!p?.verified,
      };
    }),
  }));
  return ok(reply, data, { total: count[0]?.total ?? 0, page, limit });
}

const markSchema = z.object({
  phones: z.array(z.string().trim().min(5).max(20)).min(1).max(500),
  verified: z.boolean(),
});

// PUT /api/home/admin/zrm/days/:dayId/attendance { phones, verified }
export async function zrmAdminMarkAttendanceHandler(
  req: FastifyRequest<{ Params: { dayId: string } }>,
  reply: FastifyReply,
) {
  const parsed = markSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Choose up to 500 people.');
  const db = dbOf(req);
  const day = await db.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM zrm_days WHERE id = $1::uuid`, req.params.dayId);
  if (!day[0]) return fail(reply, 404, 'Workshop day not found.');
  const clerkId = (req as any).user as string | undefined;
  const admin = clerkId
    ? await db.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM admins WHERE clerk_id = $1 LIMIT 1`, clerkId)
    : [];
  const phones = [...new Set(parsed.data.phones)];
  const changed = parsed.data.verified
    ? await db.$executeRawUnsafe(
        `INSERT INTO zrm_progress (phone_e164, day_id, verified, verified_at, verified_by_admin_id)
         SELECT s.phone_e164, $1::uuid, true, NOW(), $3::uuid FROM home_signups s WHERE s.phone_e164 = ANY($2::text[])
         ON CONFLICT (phone_e164, day_id) DO UPDATE SET verified = true, verified_at = NOW(),
           verified_by_admin_id = EXCLUDED.verified_by_admin_id`,
        req.params.dayId, phones, admin[0]?.id ?? null,
      )
    : await db.$executeRawUnsafe(
        `UPDATE zrm_progress SET verified = false, verified_at = NULL, verified_by_admin_id = NULL
         WHERE day_id = $1::uuid AND phone_e164 = ANY($2::text[])`,
        req.params.dayId, phones,
      );
  return ok(reply, { changed });
}

// GET /api/home/admin/zrm/settings → { courseId, course, previewVideoUrl, testimonials }
export async function zrmAdminGetSettingsHandler(req: FastifyRequest, reply: FastifyReply) {
  const courseId = await zrmCourseId(dbOf(req));
  const [course, sales] = await Promise.all([
    courseId
      ? (req.server.prisma as any).course.findUnique({ where: { id: courseId }, select: { id: true, title: true, price: true } })
      : null,
    salesInfo(req, null),
  ]);
  return ok(reply, {
    courseId: course ? courseId : null, course, previewVideoUrl: sales.previewVideoUrl, testimonials: sales.testimonials,
  });
}

// PUT /api/home/admin/zrm/sales-page { previewVideoUrl, testimonials }
export async function zrmAdminSaveSalesPageHandler(req: FastifyRequest, reply: FastifyReply) {
  const v = validateSalesPage(req.body);
  if (!v.ok) return fail(reply, 400, 'Please fix the highlighted fields.', { fields: v.errors });
  await dbOf(req).$executeRawUnsafe(
    `INSERT INTO zrm_settings (id, preview_video_url, testimonials, updated_at) VALUES (1, $1, $2::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE SET preview_video_url = EXCLUDED.preview_video_url,
       testimonials = EXCLUDED.testimonials, updated_at = NOW()`,
    v.previewVideoUrl, JSON.stringify(v.testimonials),
  );
  return ok(reply, { previewVideoUrl: v.previewVideoUrl, testimonials: v.testimonials });
}

const settingsSchema = z.object({ courseId: z.string().uuid().nullable() });

// PUT /api/home/admin/zrm/settings { courseId }
export async function zrmAdminSaveSettingsHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Choose a course.');
  const { courseId } = parsed.data;
  if (courseId) {
    const course = await (req.server.prisma as any).course.findUnique({ where: { id: courseId }, select: { id: true } });
    if (!course) return fail(reply, 404, 'Course not found.');
  }
  await dbOf(req).$executeRawUnsafe(
    `INSERT INTO zrm_settings (id, course_id, updated_at) VALUES (1, $1::uuid, NOW())
     ON CONFLICT (id) DO UPDATE SET course_id = EXCLUDED.course_id, updated_at = NOW()`,
    courseId,
  );
  return ok(reply, { courseId });
}
