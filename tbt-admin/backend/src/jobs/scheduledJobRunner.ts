// Runs the scheduled jobs (jobs/scheduledJobs.ts) from Postgres — no Redis.
//
// Every 30 s each instance looks for jobs that are switched on and due, and
// claims the run with INSERT … ON CONFLICT on scheduled_job_runs, so one
// instance runs it. A run that fails or is cut off is not repeated for the same
// slot: a missing message is better than a double one.
//
// Every job starts switched off (scheduled_job_settings has no row) and is
// switched on in Admin → System → Scheduled Jobs.
import type { FastifyInstance } from 'fastify';
import { env } from '../config/env.js';
import { canMessageMembers, currentSlot } from '../lib/scheduledJobLogic.js';
import { SCHEDULED_JOBS, type ScheduledJob } from './scheduledJobs.js';

const TICK_MS = 30_000;
const HEARTBEAT_MS = 5_000;
/** No heartbeat for this long = the instance died mid-run. */
export const RUN_STALE_MINUTES = 10;
const KEEP_RUNS_DAYS = 30;
const KEEP_SENDS_DAYS = 120;

type Db = Pick<FastifyInstance['prisma'], '$queryRawUnsafe' | '$executeRawUnsafe'>;

/** Why this job may not run on this service, or null. */
export function blockedReason(job: ScheduledJob, service = process.env.K_SERVICE): string | null {
  if (job.messagesMembers && !canMessageMembers(service)) {
    return 'Messages members, so it only runs on the production service.';
  }
  return job.unavailable?.(env) ?? null;
}

/**
 * Claims one run. Null when another instance has it, the job is off, it was
 * switched on after this slot began, or an earlier run is still going.
 */
export async function claimRun(db: Db, jobKey: string, slot: { key: string; startsAt: Date }): Promise<string | null> {
  const rows = await db.$queryRawUnsafe<{ id: string }[]>(
    `INSERT INTO scheduled_job_runs (job_key, slot_key)
     SELECT $1::text, $2::text
      WHERE EXISTS (SELECT 1 FROM scheduled_job_settings
                     WHERE job_key = $1::text AND enabled AND enabled_at <= $3::timestamptz)
        AND NOT EXISTS (SELECT 1 FROM scheduled_job_runs
                         WHERE job_key = $1::text AND status = 'running'
                           AND heartbeat_at > NOW() - make_interval(mins => ${RUN_STALE_MINUTES}))
     ON CONFLICT (job_key, slot_key) DO NOTHING
     RETURNING id::text AS id`,
    jobKey, slot.key, slot.startsAt,
  );
  return rows[0]?.id ?? null;
}

/**
 * Asked by a job between members: records that the run is alive, and says stop
 * once the job is switched off. Stops too when the database can't be reached.
 */
export function makeShouldStop(db: Db, jobKey: string, runId: string, everyMs = HEARTBEAT_MS): () => Promise<boolean> {
  let checkedAt = 0;
  let stopped = false;
  return async () => {
    if (stopped) return true;
    if (Date.now() - checkedAt < everyMs) return false;
    checkedAt = Date.now();
    try {
      const rows = await db.$queryRawUnsafe<{ enabled: boolean | null }[]>(
        `UPDATE scheduled_job_runs SET heartbeat_at = NOW() WHERE id = $1::uuid
         RETURNING (SELECT enabled FROM scheduled_job_settings WHERE job_key = $2::text) AS enabled`,
        runId, jobKey,
      );
      stopped = rows[0]?.enabled !== true;
    } catch {
      stopped = true;
    }
    return stopped;
  };
}

const running = new Set<string>();

export interface JobRunResult {
  ran: boolean;
  summary?: Record<string, unknown>;
  error?: string;
}

/** Runs the job if it is on, due and not claimed elsewhere. */
export async function runJobIfDue(fastify: FastifyInstance, job: ScheduledJob, now = new Date()): Promise<JobRunResult> {
  if (running.has(job.key) || blockedReason(job)) return { ran: false };
  const slot = currentSlot(job.schedule, now);
  if (!slot) return { ran: false };
  const db = fastify.prisma;

  running.add(job.key);
  try {
    const runId = await claimRun(db, job.key, slot);
    if (!runId) return { ran: false };

    let status = 'done';
    let summary: Record<string, unknown> | undefined;
    let error: string | undefined;
    try {
      summary = await job.run({ fastify, now, shouldStop: makeShouldStop(db, job.key, runId) });
      if (summary.stoppedEarly) status = 'stopped';
    } catch (err) {
      status = 'failed';
      error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      fastify.log.error({ err }, `[scheduled-jobs] ${job.key} failed`);
    }
    await db.$executeRawUnsafe(
      `UPDATE scheduled_job_runs
          SET status = $2::text, finished_at = NOW(), summary = $3::jsonb, error = $4::text
        WHERE id = $1::uuid`,
      runId, status, JSON.stringify(summary ?? {}), error ?? null,
    );
    return { ran: true, summary, error };
  } finally {
    running.delete(job.key);
  }
}

export function startScheduledJobRunner(fastify: FastifyInstance): void {
  let prunedAt = 0;
  const tick = async () => {
    try {
      const on = await fastify.prisma.$queryRawUnsafe<{ job_key: string }[]>(
        `SELECT job_key FROM scheduled_job_settings WHERE enabled`,
      );
      const keys = new Set(on.map((r) => r.job_key));
      for (const job of SCHEDULED_JOBS) {
        // Not awaited: a long run must not hold up the others.
        if (keys.has(job.key)) {
          runJobIfDue(fastify, job).catch((err) => fastify.log.error({ err }, `[scheduled-jobs] ${job.key}`));
        }
      }
      if (Date.now() - prunedAt > 3_600_000) {
        prunedAt = Date.now();
        await fastify.prisma.$executeRawUnsafe(
          `DELETE FROM scheduled_job_runs WHERE started_at < NOW() - make_interval(days => ${KEEP_RUNS_DAYS})`);
        await fastify.prisma.$executeRawUnsafe(
          `DELETE FROM scheduled_message_sends WHERE sent_at < NOW() - make_interval(days => ${KEEP_SENDS_DAYS})`);
      }
    } catch (err) {
      fastify.log.warn({ err }, '[scheduled-jobs] check failed');
    }
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref?.();
  fastify.log.info('[scheduled-jobs] checks every 30 s for jobs switched on in the admin panel');
}
