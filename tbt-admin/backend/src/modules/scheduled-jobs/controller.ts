import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getActingAdmin } from '../../lib/adminRole.js';
import { canManageScheduledJobs, nextRunAt } from '../../lib/scheduledJobLogic.js';
import { RUN_STALE_MINUTES, blockedReason } from '../../jobs/scheduledJobRunner.js';
import { SCHEDULED_JOBS, findScheduledJob } from '../../jobs/scheduledJobs.js';

const fail = (reply: FastifyReply, status: number, message: string) =>
  reply.status(status).send({ success: false, error: { message } });

async function requireManager(req: FastifyRequest, reply: FastifyReply) {
  const admin = await getActingAdmin(req);
  if (admin && canManageScheduledJobs(admin.role)) return admin;
  fail(reply, 403, 'Only Admins and Super Admins can manage scheduled jobs.');
  return null;
}

export async function listScheduledJobsHandler(req: FastifyRequest, reply: FastifyReply) {
  if (!(await requireManager(req, reply))) return reply;
  const db = req.server.prisma;
  const settings = await db.$queryRawUnsafe<any[]>(
    `SELECT s.job_key, s.enabled, s.updated_at, a.full_name AS updated_by
       FROM scheduled_job_settings s LEFT JOIN admins a ON a.id = s.updated_by`,
  );
  const runs = await db.$queryRawUnsafe<any[]>(
    `SELECT DISTINCT ON (job_key) job_key, status, started_at, finished_at, summary, error,
            (status = 'running' AND heartbeat_at < NOW() - make_interval(mins => ${RUN_STALE_MINUTES})) AS interrupted
       FROM scheduled_job_runs ORDER BY job_key, started_at DESC`,
  );
  const settingOf = new Map(settings.map((s) => [s.job_key, s]));
  const lastRunOf = new Map(runs.map((r) => [r.job_key, r]));
  const now = new Date();

  return reply.send({
    success: true,
    data: SCHEDULED_JOBS.map((j) => {
      const s = settingOf.get(j.key);
      const r = lastRunOf.get(j.key);
      const enabled = s?.enabled === true;
      const blocked = blockedReason(j);
      return {
        key: j.key,
        name: j.name,
        description: j.description,
        scheduleText: j.scheduleText,
        messagesMembers: j.messagesMembers,
        enabled,
        blockedReason: blocked,
        nextRunAt: enabled && !blocked ? nextRunAt(j.schedule, now) : null,
        updatedAt: s?.updated_at ?? null,
        updatedBy: s?.updated_by ?? null,
        lastRun: r
          ? {
              status: r.interrupted ? 'interrupted' : r.status,
              startedAt: r.started_at,
              finishedAt: r.finished_at,
              summary: r.summary,
              error: r.error,
            }
          : null,
      };
    }),
  });
}

export async function previewScheduledJobHandler(req: FastifyRequest, reply: FastifyReply) {
  if (!(await requireManager(req, reply))) return reply;
  const job = findScheduledJob((req.params as { key: string }).key);
  if (!job) return fail(reply, 404, 'Unknown job.');
  return reply.send({ success: true, data: await job.preview(req.server, new Date()) });
}

const setSchema = z.object({ enabled: z.boolean() });

export async function setScheduledJobHandler(req: FastifyRequest, reply: FastifyReply) {
  const admin = await requireManager(req, reply);
  if (!admin) return reply;
  const job = findScheduledJob((req.params as { key: string }).key);
  if (!job) return fail(reply, 404, 'Unknown job.');
  const body = setSchema.safeParse(req.body);
  if (!body.success) return fail(reply, 400, 'enabled must be true or false.');
  const { enabled } = body.data;
  const blocked = enabled ? blockedReason(job) : null;
  if (blocked) return fail(reply, 409, blocked);

  // enabled_at moves only off → on: a slot that began earlier is never run late.
  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO scheduled_job_settings (job_key, enabled, enabled_at, updated_by)
     VALUES ($1, $2::boolean, CASE WHEN $2::boolean THEN NOW() END, $3::uuid)
     ON CONFLICT (job_key) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       enabled_at = CASE WHEN NOT EXCLUDED.enabled THEN NULL
                         WHEN scheduled_job_settings.enabled THEN scheduled_job_settings.enabled_at
                         ELSE NOW() END,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    job.key, enabled, admin.id,
  );
  req.log.info(`[scheduled-jobs] ${job.key} switched ${enabled ? 'on' : 'off'} by admin ${admin.id}`);
  return reply.send({ success: true, data: { key: job.key, enabled } });
}
