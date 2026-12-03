/**
 * ZRM (Zero Rupee Marketing) workshop on /home. Spec: ZRM_WORKSHOP_SPECKIT.md.
 *
 * Member (the /home sign-in cookie, never the member session):
 *   GET  /api/home/zrm                           the live run's 3 days, as this person sees them
 *   POST /api/home/zrm/days/:dayNumber/answer    { attended } after the day ends
 * Public (no sign-in):
 *   GET  /api/home/zrm/hero                      the hero image and what the countdown counts to
 * Admin (Clerk):
 *   /api/home/admin/zrm/runs …, /days/:dayId/bonus-videos …, /days/:dayId/attendance,
 *   GET/PUT /api/home/admin/zrm/settings         { heroImageUrl }
 *
 * What a day shows is decided by lib/zrmLogic.ts. Links and videos a person may
 * not see yet are never sent: a locked day has no Zoom link in the response.
 * Tables: ZRM_DDL in plugins/prisma.ts.
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  canAnswer, cleanHeroImageUrl, dayStates, tasksVisible, validateRunInput, zrmCountdown,
  type ZrmDayState, type ZrmDayTimes, type ZrmProgressRow, type ZrmTask,
} from '../../lib/zrmLogic.js';
import { requirePerson } from './controller.js';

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
  if (!run) return { run: null, days: [], serverNow: now.toISOString() };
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
  const bonus = await loadBonus(db, verifiedDays);

  return {
    run: { id: run.id, title: run.title, subtitle: run.subtitle },
    serverNow: now.toISOString(),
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
        tasks: tasksVisible(p) ? tasksOf(d) : [],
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

async function heroImageUrl(db: Db): Promise<string | null> {
  const rows = await db.$queryRawUnsafe<Array<{ hero_image_url: string | null }>>(
    `SELECT hero_image_url FROM zrm_settings WHERE id = 1`,
  );
  return rows[0]?.hero_image_url ?? null;
}

// GET /api/home/zrm/hero: public. Only times and titles: no links, no people.
export async function zrmHeroHandler(req: FastifyRequest, reply: FastifyReply) {
  const db = dbOf(req);
  const now = new Date();
  const runs = await db.$queryRawUnsafe<RunRow[]>(`SELECT id, title, subtitle, is_live, created_at FROM zrm_runs`);
  const days = await loadDays(db, runs.map((r) => r.id));
  const countdown = zrmCountdown(
    runs.map((r) => ({
      id: r.id, title: r.title, isLive: r.is_live,
      days: days.filter((d) => d.run_id === r.id).map((d) => ({
        dayNumber: d.day_number, title: d.title, startsAt: new Date(d.starts_at), endsAt: new Date(d.ends_at),
      })),
    })),
    now,
  );
  return ok(reply, {
    serverNow: now.toISOString(),
    heroImageUrl: await heroImageUrl(db),
    next: countdown.next ? { ...countdown.next, startsAt: countdown.next.startsAt.toISOString() } : null,
    liveNow: countdown.liveNow ? { ...countdown.liveNow, endsAt: countdown.liveNow.endsAt.toISOString() } : null,
  });
}

// GET /api/home/admin/zrm/settings
export async function zrmAdminGetSettingsHandler(req: FastifyRequest, reply: FastifyReply) {
  return ok(reply, { heroImageUrl: await heroImageUrl(dbOf(req)) });
}

// PUT /api/home/admin/zrm/settings  { heroImageUrl: string | null }
export async function zrmAdminSaveSettingsHandler(req: FastifyRequest, reply: FastifyReply) {
  const url = cleanHeroImageUrl((req.body as any)?.heroImageUrl);
  if (!url.ok) return fail(reply, 400, 'The hero image must be an https link.');
  await dbOf(req).$executeRawUnsafe(
    `INSERT INTO zrm_settings (id, hero_image_url, updated_at) VALUES (1, $1, NOW())
     ON CONFLICT (id) DO UPDATE SET hero_image_url = EXCLUDED.hero_image_url, updated_at = NOW()`,
    url.url,
  );
  return ok(reply, { heroImageUrl: url.url });
}

const answerSchema = z.object({ attended: z.boolean() });

// POST /api/home/zrm/days/:dayNumber/answer
export async function zrmAnswerHandler(
  req: FastifyRequest<{ Params: { dayNumber: string } }>,
  reply: FastifyReply,
) {
  const person = await requirePerson(req, reply);
  if (!person) return reply;
  const parsed = answerSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Please choose Yes or No.');
  const dayNumber = Number(req.params.dayNumber);
  const db = dbOf(req);
  const now = new Date();

  const view = await zrmViewFor(db, person.phone, now);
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
    person.phone, row.id, parsed.data.attended ? 'yes' : 'no', now,
  );
  return ok(reply, await zrmViewFor(db, person.phone, now));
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
