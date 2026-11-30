import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

// Run claims, the stop check, the sweeps and the previews against a REAL
// PostgreSQL. Opt-in and LOCAL ONLY: set SCHEDULED_JOBS_PG_TEST_URL to a throwaway
// local database. Everything runs in its own schema. Skipped in CI (no database).

vi.mock('../config/env.js', () => ({ env: { RAZORPAY_KEY_ID: 'k', RAZORPAY_KEY_SECRET: 's' } }));
vi.mock('../lib/whatsapp.js', () => ({ sendWhatsappMessage: async () => true, sendWhatsappTemplateMessage: async () => true }));
vi.mock('../lib/adminNotifications.js', () => ({ createAdminNotification: async () => {} }));
vi.mock('../lib/helpdeskActivityLog.js', () => ({ logTicketActivity: async () => {} }));
vi.mock('../lib/pushNotifications.js', () => ({ sendPushToMember: async () => {} }));
vi.mock('../lib/notifications.js', () => ({ notifyMembers: async () => {} }));

const RAW_URL = process.env.SCHEDULED_JOBS_PG_TEST_URL ?? '';
if (RAW_URL && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(RAW_URL).hostname)) {
  throw new Error('SCHEDULED_JOBS_PG_TEST_URL must point at localhost.');
}

const { SCHEDULED_JOBS_DDL } = await import('../plugins/prisma.js');
const { claimRun, makeShouldStop, runJobIfDue } = await import('./scheduledJobRunner.js');
const { claimSend, releaseSend } = await import('../lib/scheduledSends.js');
const { previewDisappearingSweep, runDisappearingSweep } = await import('./disappearingMessages.js');
const { previewEscalationSweep, runEscalationSweep } = await import('./helpdeskEscalation.js');
const { findScheduledJob } = await import('./scheduledJobs.js');
const { setScheduledJobHandler, listScheduledJobsHandler } = await import('../modules/scheduled-jobs/controller.js');

const SCHEMA = 'scheduled_jobs_it';
const ADMIN = '10000000-0000-4000-8000-000000000001';
const G1 = '20000000-0000-4000-8000-000000000001';
const G2 = '20000000-0000-4000-8000-000000000002';
const JOB = 'helpdesk_escalation';
const never = async () => false;

describe.skipIf(!RAW_URL)('scheduled jobs on Postgres', () => {
  let db: PrismaClient;
  const run = (sql: string, ...v: unknown[]) => db.$executeRawUnsafe(sql, ...v);
  const slot = (key: string, startsAt = new Date(Date.now() + 1000)) => ({ key, startsAt });
  const turn = (on: boolean) =>
    run(`INSERT INTO scheduled_job_settings (job_key, enabled, enabled_at) VALUES ($1, $2, NOW())
         ON CONFLICT (job_key) DO UPDATE SET enabled = $2`, JOB, on);

  beforeAll(async () => {
    const admin = new PrismaClient({ datasources: { db: { url: RAW_URL } } });
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.$executeRawUnsafe(`CREATE SCHEMA ${SCHEMA}`);
    await admin.$disconnect();
    const url = new URL(RAW_URL);
    url.searchParams.set('schema', SCHEMA);
    db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    await run(`CREATE TABLE admins (id UUID PRIMARY KEY, full_name TEXT)`);
    await run(`INSERT INTO admins VALUES ('${ADMIN}', 'Admin One')`);
    for (let i = 0; i < 2; i++) for (const sql of SCHEDULED_JOBS_DDL) await run(sql); // idempotent
    await run(`CREATE TABLE helpdesk_settings (id UUID PRIMARY KEY DEFAULT gen_random_uuid())`);
    await run(`CREATE TABLE helpdesk_tickets (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), subject TEXT, name TEXT,
                 display_number INT, status VARCHAR(50) DEFAULT 'new', escalated_at TIMESTAMPTZ, created_at TIMESTAMPTZ)`);
    await run(`CREATE TABLE chat_groups (id UUID PRIMARY KEY, name TEXT, disappearing_duration_seconds INT)`);
    await run(`CREATE TABLE chat_group_messages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), group_id UUID,
                 deleted_for_everyone BOOLEAN NOT NULL DEFAULT FALSE, deleted_at TIMESTAMPTZ, created_at TIMESTAMPTZ)`);
    await run(`INSERT INTO chat_groups VALUES ('${G1}', 'Short', 3600), ('${G2}', 'Forever', NULL)`);
  });
  beforeEach(() => run(`TRUNCATE scheduled_job_settings, scheduled_job_runs, scheduled_message_sends, helpdesk_tickets, chat_group_messages`));
  afterAll(async () => {
    await run(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await db.$disconnect();
  });

  it('claims nothing while off, and one run per slot across instances while on', async () => {
    expect(await claimRun(db, JOB, slot('a'))).toBeNull();
    await turn(true);
    const ids = await Promise.all(Array.from({ length: 8 }, () => claimRun(db, JOB, slot('a'))));
    expect(ids.filter(Boolean)).toHaveLength(1);
    await turn(false);
    expect(await claimRun(db, JOB, slot('b'))).toBeNull();
  });

  it('never runs a slot that began before the job was switched on', async () => {
    await turn(true);
    expect(await claimRun(db, JOB, slot('a', new Date(Date.now() - 60_000)))).toBeNull();
  });

  it('waits for a live run, not for a dead one', async () => {
    await turn(true);
    const first = await claimRun(db, JOB, slot('a'));
    expect(await claimRun(db, JOB, slot('b'))).toBeNull();
    await run(`UPDATE scheduled_job_runs SET heartbeat_at = NOW() - interval '11 minutes' WHERE id = $1::uuid`, first);
    expect(await claimRun(db, JOB, slot('b'))).not.toBeNull();
  });

  it('tells a running job to stop once it is switched off', async () => {
    await turn(true);
    const id = (await claimRun(db, JOB, slot('a')))!;
    const shouldStop = makeShouldStop(db, JOB, id, 0);
    expect(await shouldStop()).toBe(false);
    await turn(false);
    expect(await shouldStop()).toBe(true);
  });

  it('claims each message once, and again after a release', async () => {
    const got = await Promise.all(Array.from({ length: 5 }, () => claimSend(db, 'j', 'k')));
    expect(got.filter(Boolean)).toHaveLength(1);
    await releaseSend(db, 'j', 'k');
    expect(await claimSend(db, 'j', 'k')).toBe(true);
  });

  const fake = () => ({
    prisma: Object.assign(Object.create(db), {
      $queryRawUnsafe: db.$queryRawUnsafe.bind(db),
      $executeRawUnsafe: db.$executeRawUnsafe.bind(db),
      helpdeskSettings: { findFirst: async () => ({ escalationMinutes: 10 }) },
      admin: { findUnique: async () => ({ id: ADMIN, fullName: 'Admin One', role: 'admin' }) },
    }),
    io: null,
    log: { info: () => {}, warn: () => {}, error: () => {} },
  }) as any;

  it('escalates recent tickets only, each once', async () => {
    await run(`INSERT INTO helpdesk_tickets (subject, name, status, created_at) VALUES
      ('fresh', 'x', 'new', NOW() - interval '5 minutes'), ('due', 'x', 'new', NOW() - interval '20 minutes'),
      ('old', 'x', 'new', NOW() - interval '3 days'), ('seen', 'x', 'open', NOW() - interval '20 minutes')`);
    const { prisma } = fake();
    expect(await previewEscalationSweep(prisma)).toMatchObject({ count: 1, notes: ['1 older unacknowledged tickets are left alone.'] });
    const both = await Promise.all([runEscalationSweep(prisma, null), runEscalationSweep(prisma, null)]);
    expect(both.reduce((n, r) => n + r.escalated, 0)).toBe(1);
  });

  it('deletes only expired messages of groups with a limit, in batches', async () => {
    await run(`INSERT INTO chat_group_messages (group_id, created_at)
      SELECT '${G1}'::uuid, NOW() - interval '2 hours' FROM generate_series(1, 1200)`);
    await run(`INSERT INTO chat_group_messages (group_id, created_at) VALUES ('${G1}', NOW()), ('${G2}', NOW() - interval '9 days')`);
    expect(await previewDisappearingSweep(db)).toEqual({ count: 1200, unit: 'messages to delete', notes: ['Short: 1200'] });
    expect(await runDisappearingSweep(db, null, async () => true)).toEqual({ deleted: 0, stoppedEarly: true });
    expect(await runDisappearingSweep(db, null, never)).toEqual({ deleted: 1200 });
    expect((await previewDisappearingSweep(db)).count).toBe(0);
  });

  it('switches on through the API, runs, records, and lists the result', async () => {
    const f = fake();
    const call = async (h: any, body?: unknown, params = { key: JOB }) => {
      const out: any = { status: 200 };
      const reply: any = { status: (s: number) => ((out.status = s), reply), send: (b: unknown) => ((out.body = b), reply) };
      await h({ server: f, user: 'u', log: f.log, body, params }, reply);
      return out;
    };
    expect((await call(setScheduledJobHandler, { enabled: 'yes' })).status).toBe(400);
    expect((await call(setScheduledJobHandler, { enabled: true }, { key: 'nope' })).status).toBe(404);
    expect((await call(setScheduledJobHandler, { enabled: true }, { key: 'batch_weekly_report' })).status).toBe(409);
    expect((await call(setScheduledJobHandler, { enabled: true })).status).toBe(200);

    const before: any[] = await db.$queryRawUnsafe(`SELECT enabled_at FROM scheduled_job_settings`);
    await call(setScheduledJobHandler, { enabled: true }); // again: keeps its start
    expect(await db.$queryRawUnsafe(`SELECT enabled_at FROM scheduled_job_settings`)).toEqual(before);

    const job = findScheduledJob(JOB)!;
    const later = new Date(Date.now() + 4 * 60_000);
    expect(await runJobIfDue(f, job, later)).toEqual({ ran: true, summary: { escalated: 0 }, error: undefined });
    expect(await runJobIfDue(f, job, later)).toEqual({ ran: false });
    const broken = { ...job, run: async () => { throw new Error('boom'); } };
    expect(await runJobIfDue(f, broken, new Date(Date.now() + 8 * 60_000))).toMatchObject({ ran: true, error: 'boom' });

    const row = (await call(listScheduledJobsHandler)).body.data.find((j: any) => j.key === JOB);
    expect(row).toMatchObject({ enabled: true, updatedBy: 'Admin One', lastRun: { status: 'failed', error: 'boom' } });

    f.prisma.admin.findUnique = async () => ({ id: ADMIN, role: 'mentor' });
    expect((await call(setScheduledJobHandler, { enabled: false })).status).toBe(403);
    expect((await call(listScheduledJobsHandler)).status).toBe(403);
  });
});
