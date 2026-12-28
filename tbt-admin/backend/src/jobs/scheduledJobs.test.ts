import { describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  RAZORPAY_KEY_ID: 'k', RAZORPAY_KEY_SECRET: 's',
  // Placeholder values only — no call is ever placed by these tests.
  TWILIO_ACCOUNT_SID: 'AC_test', TWILIO_AUTH_TOKEN: 'test', TWILIO_PHONE_NUMBER: '+10000000000',
}) as Record<string, string>);
vi.mock('../config/env.js', () => ({ env }));
const wa = vi.hoisted(() => ({ ok: true, sent: [] as string[][] }));
vi.mock('../lib/whatsapp.js', () => ({
  sendWhatsappMessage: async (phone: string, text: string) => { wa.sent.push([phone, text]); return wa.ok; },
  sendWhatsappTemplateMessage: async () => true,
}));
vi.mock('../lib/pushNotifications.js', () => ({ sendPushToMember: async () => {} }));
vi.mock('../lib/notifications.js', () => ({ notifyMembers: async () => {} }));
vi.mock('../lib/lifelineCredit.js', () => ({ liveLifelineRazorpayReader: {}, creditLifelineOrder: async () => ({}) }));

const { SCHEDULED_JOBS, findScheduledJob } = await import('./scheduledJobs.js');
const { blockedReason } = await import('./scheduledJobRunner.js');
const { runCourseExpiryReminder } = await import('./courseExpiryReminder.js');
const { runWeeklyCourseReports } = await import('../lib/courseReports.js');

const never = async () => false;
const NOW = new Date('2026-12-06T15:00:00Z');

/** Only the claim statements of scheduledSends.ts. */
function claims() {
  const set = new Set<string>();
  return {
    $queryRawUnsafe: async (_q: string, job: string, key: string) => {
      if (set.has(`${job}|${key}`)) return [];
      set.add(`${job}|${key}`);
      return [{ job_key: job }];
    },
    $executeRawUnsafe: async (_q: string, job: string, key: string) => Number(set.delete(`${job}|${key}`)),
  };
}

describe('job list', () => {
  it('has unique keys and windows that end before midnight IST', () => {
    expect(new Set(SCHEDULED_JOBS.map((j) => j.key)).size).toBe(SCHEDULED_JOBS.length);
    for (const { schedule: s } of SCHEDULED_JOBS) {
      if (s.kind === 'daily') expect(s.hour * 60 + s.minute + s.catchUpMinutes).toBeLessThan(24 * 60);
    }
  });

  it('keeps every messaging job off staging and local', () => {
    const messaging = SCHEDULED_JOBS.filter((j) => j.messagesMembers);
    expect(messaging.map((j) => j.key)).toEqual([
      'voice_broadcasts', 'planner_reminders', 'planner_waitlist', 'monday_course_report', 'weekly_report_reminder', 'course_expiry_reminder', 'batch_weekly_report', 'batch_monthly_report', 'course_weekly_report',
    ]);
    for (const j of messaging) {
      expect(blockedReason(j, 'tbt-backend')).toBeNull();
      expect(blockedReason(j, 'tbt-backend-staging')).toMatch(/production/);
      expect(blockedReason(j, undefined)).toMatch(/production/);
    }
  });

  it('voice broadcasts never run without a calling provider', () => {
    const job = findScheduledJob('voice_broadcasts')!;
    const saved = env.TWILIO_AUTH_TOKEN;
    delete env.TWILIO_AUTH_TOKEN;
    expect(blockedReason(job, 'tbt-backend')).toMatch(/Twilio/);
    env.TWILIO_AUTH_TOKEN = saved;
    delete env.TWILIO_PHONE_NUMBER;
    expect(blockedReason(job, 'tbt-backend')).toMatch(/caller number/);
    env.TWILIO_PHONE_NUMBER = '+10000000000';
    expect(blockedReason(job, 'tbt-backend')).toBeNull();
  });

  it('respects LIFELINE_RECONCILE_DISABLED', () => {
    const job = findScheduledJob('lifeline_reconcile')!;
    expect(blockedReason(job, 'tbt-backend')).toBeNull();
    env.LIFELINE_RECONCILE_DISABLED = 'true';
    expect(blockedReason(job, 'tbt-backend')).toMatch(/LIFELINE/);
    delete env.LIFELINE_RECONCILE_DISABLED;
  });
});

describe('course expiry reminder', () => {
  const access = (expiresAt = new Date('2026-12-08T00:00:00Z')) => ({
    id: 'a1', expiresAt, member: { phone: '9', firstName: 'Asha' }, course: { title: 'Ads' },
  });

  it('is sent once per expiry date, and again after a failure', async () => {
    wa.sent.length = 0;
    let row = access();
    const db: any = { ...claims(), courseAccess: { findMany: async () => [row] } };
    wa.ok = false;
    expect(await runCourseExpiryReminder(db, NOW, never)).toEqual({ sent: 0, failed: 1, skipped: 0 });
    wa.ok = true;
    expect(await runCourseExpiryReminder(db, NOW, never)).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(await runCourseExpiryReminder(db, NOW, never)).toEqual({ sent: 0, failed: 0, skipped: 1 });
    row = access(new Date('2026-12-09T00:00:00Z')); // extended
    expect((await runCourseExpiryReminder(db, NOW, never)).sent).toBe(1);
  });

  it('stops when switched off', async () => {
    wa.sent.length = 0;
    const db: any = { ...claims(), courseAccess: { findMany: async () => [access()] } };
    expect(await runCourseExpiryReminder(db, NOW, async () => true)).toMatchObject({ sent: 0, stoppedEarly: true });
    expect(wa.sent).toEqual([]);
  });
});

describe('weekly course report', () => {
  function db() {
    const rows = new Map<string, any>();
    const courses: Record<string, number> = { c1: 2, c2: 4, empty: 0 };
    return {
      rows,
      ...claims(),
      member: { findUnique: async () => ({ id: 'm1', firstName: 'Asha', phone: '9', status: 'active' }) },
      courseEnrollment: {
        findMany: async () => Object.keys(courses).map((courseId) => ({ memberId: 'm1', courseId })),
        findUnique: async () => ({ enrolledAt: new Date('2026-12-01T00:00:00Z'), completedAt: null }),
      },
      course: { findUnique: async ({ where }: any) => ({ id: where.id, title: where.id, isActive: true }) },
      courseEpisode: {
        findMany: async ({ where }: any) =>
          Array.from({ length: courses[where.courseId]! }, (_, i) => ({ id: `${where.courseId}-${i}`, title: `L${i}`, order: i })),
      },
      courseEpisodeProgress: { findMany: async () => [{ episodeId: 'c1-0' }] },
      courseWeeklyReport: {
        findUnique: async ({ where }: any) => rows.get(where.memberId_courseId_weekNumber.courseId) ?? null,
        upsert: async ({ where, create, update }: any) => {
          const id = where.memberId_courseId_weekNumber.courseId;
          const row = { ...(rows.get(id) ?? { id, ...create }), ...update };
          rows.set(id, row);
          return row;
        },
        updateMany: async ({ where, data }: any) => {
          for (const id of where.id.in) rows.set(id, { ...rows.get(id), ...data });
        },
      },
    } as any;
  }

  it('sends one message for all courses, once a week', async () => {
    wa.sent.length = 0;
    wa.ok = true;
    const d = db();
    expect(await runWeeklyCourseReports(d, NOW, never)).toEqual({ sent: 1, failed: 0, skipped: 0, total: 1 });
    expect(wa.sent).toHaveLength(1);
    expect(wa.sent[0]![1]).toContain('Course: c1\nProgress: 50% (1 of 2 lessons)\nNext: L1');
    expect(wa.sent[0]![1]).toContain('Course: c2');
    expect(wa.sent[0]![1]).not.toContain('empty');
    expect([...d.rows.values()].map((r: any) => r.whatsappStatus)).toEqual(['sent', 'sent']);
    // A second instance, or rows lost: the claim still holds.
    d.rows.clear();
    expect(await runWeeklyCourseReports(d, NOW, never)).toMatchObject({ sent: 0, skipped: 1 });
    expect(wa.sent).toHaveLength(1);
  });

  it('stops when switched off', async () => {
    wa.sent.length = 0;
    expect(await runWeeklyCourseReports(db(), NOW, async () => true)).toMatchObject({ sent: 0, stoppedEarly: true });
    expect(wa.sent).toEqual([]);
  });
});
