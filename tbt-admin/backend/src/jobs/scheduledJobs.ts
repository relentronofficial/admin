// Every scheduled job: when it runs, what it does, and a preview that only reads.
import type { FastifyInstance } from 'fastify';
import type { env as Env } from '../config/env.js';
import type { JobSchedule } from '../lib/scheduledJobLogic.js';
import { runMonthlyReports, runWeeklyReports } from '../lib/batchReports.js';
import { runWeeklyCourseReports } from '../lib/courseReports.js';
import { FIRST_AUTO_BATCH } from '../lib/batchCourseReportLogic.js';
import { previewMondayCourseReports, runMondayCourseReports } from '../lib/batchCourseReports.js';
import { listMembersDueWeeklyReport, sendWeeklyReportReminders } from '../lib/weeklyReportReminders.js';
import { istWeekStart } from '../lib/weeklyReportGate.js';
import { liveLifelineRazorpayReader } from '../lib/lifelineCredit.js';
import { previewCourseExpiryReminder, runCourseExpiryReminder } from './courseExpiryReminder.js';
import { previewDisappearingSweep, runDisappearingSweep } from './disappearingMessages.js';
import { previewEscalationSweep, runEscalationSweep } from './helpdeskEscalation.js';
import { previewTrymAgeing, runTrymAgeing, runTrymCheck } from '../modules/home/trymCheck.js';
import { previewPlannerReminders, previewPlannerWaitlist, runPlannerReminders, runPlannerWaitlist } from '../lib/plannerData.js';
import { RECONCILE_EXPIRE_DAYS, RECONCILE_MIN_AGE_MINUTES, runLifelineReconciliation } from './lifelineReconcile.js';
import { runVoiceBroadcastDispatch } from '../lib/voiceBroadcastDispatch.js';
import { sqlVoiceBroadcastStore } from '../lib/voiceBroadcastData.js';
import { getVoiceProvider, voiceProviderProblem } from '../lib/voiceCallProvider.js';
import { runInAppVoiceBroadcasts } from '../lib/inAppVoiceCalls.js';
import { MAX_LATE_MINUTES, VOICE_BROADCAST_JOB_KEY, activeVoiceChannel } from '../lib/voiceBroadcastLogic.js';

export interface JobContext {
  fastify: FastifyInstance;
  now: Date;
  shouldStop: () => Promise<boolean>;
}

/** What a run right now would touch. */
export interface JobPreview {
  count: number;
  unit: string;
  notes: string[];
}

export interface ScheduledJob {
  key: string;
  name: string;
  description: string;
  scheduleText: string;
  schedule: JobSchedule;
  /** Sends WhatsApp, push or in-app messages to members. */
  messagesMembers: boolean;
  unavailable?: (e: typeof Env) => string | null;
  run: (ctx: JobContext) => Promise<Record<string, unknown>>;
  preview: (fastify: FastifyInstance, now: Date) => Promise<JobPreview>;
}

const count = async (f: FastifyInstance, sql: string, ...v: unknown[]) =>
  Number((await f.prisma.$queryRawUnsafe<{ n: number }[]>(sql, ...v))[0]?.n ?? 0);

const FREE_TEXT_NOTE =
  'Sent as plain WhatsApp text: members who have not messaged you in 24 hours may not receive it.';

async function previewBatchReport(fastify: FastifyInstance): Promise<JobPreview> {
  const n = await count(fastify,
    `SELECT COUNT(*)::int AS n FROM members m JOIN batches b ON b.id = m.batch_id
      WHERE m.status = 'active' AND m.deleted_at IS NULL AND b.is_active AND COALESCE(m.phone, '') <> ''`);
  return {
    count: n,
    unit: 'members at most',
    notes: [
      'Members whose batch has not started, or with no tasks in the period, are skipped.',
      'Without an approved WhatsApp template it goes as plain text, which members who have not messaged you in 24 hours may not receive.',
    ],
  };
}

const MONDAY_REPORT_KEY = 'monday_course_report';

export const SCHEDULED_JOBS: ScheduledJob[] = [
  {
    key: VOICE_BROADCAST_JOB_KEY,
    name: 'Voice broadcasts',
    description: 'Rings every active member of a batch inside the web and mobile app at the time an admin scheduled on Support → Voice Broadcasts, and plays the uploaded recording when they answer. Only members with the app open hear it ring. Calls only between 9 AM and 9 PM IST; a broadcast more than an hour late is marked missed, never started.',
    scheduleText: 'Every minute',
    schedule: { kind: 'every', minutes: 1 },
    messagesMembers: true,
    unavailable: (e) => (activeVoiceChannel() === 'phone' ? voiceProviderProblem(e) : null),
    run: async ({ fastify, now, shouldStop }) => {
      if (activeVoiceChannel() === 'in_app') {
        return { ...(await runInAppVoiceBroadcasts(fastify.prisma, fastify.io, now)) };
      }
      const provider = await getVoiceProvider();
      if (!provider) return { skipped: 'Calling provider is not set up.' };
      return {
        ...(await runVoiceBroadcastDispatch(sqlVoiceBroadcastStore(fastify.prisma), provider, {
          now: () => new Date(),
          shouldStop,
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        })),
      };
    },
    preview: async (fastify, now) => {
      const due = await count(fastify,
        `SELECT COUNT(*)::int AS n FROM voice_broadcasts
          WHERE status = 'scheduled' AND scheduled_at <= $1::timestamptz
            AND scheduled_at >= $1::timestamptz - make_interval(mins => $2::int)`, now, MAX_LATE_MINUTES);
      const upcoming = await count(fastify, `SELECT COUNT(*)::int AS n FROM voice_broadcasts WHERE status = 'scheduled'`);
      return {
        count: due,
        unit: 'broadcasts due to start now',
        notes: [
          `${upcoming} scheduled in all.`,
          'Each member is called once. The preview places no calls.',
        ],
      };
    },
  },
  {
    key: 'trym_payment_check',
    name: 'Trym payment check',
    description: 'Asks Trym for ZRM payments of the last 3 days and adds any the webhook missed (unlocking the course when the buyer has an account).',
    scheduleText: 'Daily 7:00 AM',
    schedule: { kind: 'daily', hour: 7, minute: 0, catchUpMinutes: 240 },
    messagesMembers: false,
    unavailable: (e) => (e.TRYM_API_KEY ? null : 'TRYM_API_KEY is not set.'),
    run: async ({ fastify, now }) => ({ ...(await runTrymCheck(fastify, now)) }),
    preview: async () => ({
      count: 0,
      unit: 'payments (unknown until Trym is asked)',
      notes: ['The preview does not call Trym. Use "Check Trym now" on ZRM → Trym payments to see results.'],
    }),
  },
  {
    key: 'trym_payment_ageing',
    name: 'Trym payment ageing alert',
    description: 'Alerts admins once about each ZRM payment still waiting for a member after 24 hours.',
    scheduleText: 'Every hour',
    schedule: { kind: 'every', minutes: 60 },
    messagesMembers: false,
    run: async ({ fastify }) => ({ ...(await runTrymAgeing(fastify)) }),
    preview: (fastify) => previewTrymAgeing(fastify),
  },
  {
    key: 'lifeline_reconcile',
    name: 'Lifeline payment check',
    description: 'Credits lifeline payments Razorpay captured but the app missed, and expires orders unpaid for 7 days.',
    scheduleText: 'Every 15 minutes',
    schedule: { kind: 'every', minutes: 15 },
    messagesMembers: false,
    unavailable: (e) => {
      if (e.LIFELINE_RECONCILE_DISABLED === 'true') return 'Turned off by LIFELINE_RECONCILE_DISABLED.';
      return e.RAZORPAY_KEY_ID && e.RAZORPAY_KEY_SECRET ? null : 'Razorpay is not set up.';
    },
    run: async ({ fastify }) => ({
      ...(await runLifelineReconciliation(fastify.prisma, liveLifelineRazorpayReader, {
        info: (m) => fastify.log.info(m),
        warn: (m) => fastify.log.warn(m),
        error: (o, m) => fastify.log.error(o, m),
      })),
    }),
    preview: async (fastify) => {
      const due = await count(fastify,
        `SELECT COUNT(*)::int AS n FROM lifeline_razorpay_orders
          WHERE status = 'created' AND created_at < NOW() - make_interval(mins => $1::int)`, RECONCILE_MIN_AGE_MINUTES);
      const old = await count(fastify,
        `SELECT COUNT(*)::int AS n FROM lifeline_razorpay_orders
          WHERE status = 'created' AND created_at < NOW() - make_interval(days => $1::int)`, RECONCILE_EXPIRE_DAYS);
      return {
        count: due,
        unit: 'unpaid orders to check',
        notes: [
          `${old} of them are over ${RECONCILE_EXPIRE_DAYS} days old and will be marked expired unless Razorpay shows a payment.`,
          'The preview does not ask Razorpay, so it cannot say how many were paid.',
        ],
      };
    },
  },
  {
    key: 'helpdesk_escalation',
    name: 'Helpdesk escalation',
    description: 'Alerts admins about support tickets nobody has acknowledged in time. Only recent tickets.',
    scheduleText: 'Every 2 minutes',
    schedule: { kind: 'every', minutes: 2 },
    messagesMembers: false,
    run: ({ fastify }) => runEscalationSweep(fastify.prisma, fastify.io ?? null),
    preview: (fastify) => previewEscalationSweep(fastify.prisma),
  },
  {
    key: 'planner_reminders',
    name: 'Calendar event reminders',
    description: 'Reminds members of calendar events they are included or confirmed for: a day before, and an hour before when the event has a start time. In-app, push and WhatsApp.',
    scheduleText: 'Every 15 minutes',
    schedule: { kind: 'every', minutes: 15 },
    messagesMembers: true,
    run: ({ fastify, now, shouldStop }) => runPlannerReminders(fastify, now, shouldStop),
    preview: (fastify, now) => previewPlannerReminders(fastify, now),
  },
  {
    key: 'planner_waitlist',
    name: 'Calendar seats and waitlist',
    description: 'Releases paid add-on seats whose payment time ran out, and moves waitlisted members up into free seats (they are notified).',
    scheduleText: 'Every 15 minutes',
    schedule: { kind: 'every', minutes: 15 },
    messagesMembers: true,
    run: ({ fastify, shouldStop }) => runPlannerWaitlist(fastify, shouldStop),
    preview: (fastify) => previewPlannerWaitlist(fastify),
  },
  {
    key: 'disappearing_messages',
    name: 'Disappearing messages',
    description: 'Deletes group messages older than the time limit set on their group. Cannot be undone.',
    scheduleText: 'Every hour',
    schedule: { kind: 'every', minutes: 60 },
    messagesMembers: false,
    run: ({ fastify, shouldStop }) => runDisappearingSweep(fastify.prisma, fastify.io ?? null, shouldStop),
    preview: (fastify) => previewDisappearingSweep(fastify.prisma),
  },
  {
    key: MONDAY_REPORT_KEY,
    name: 'Monday course report (in-app)',
    description: `Last week’s course report as a private in-app message with a notification, to active batches numbered ${FIRST_AUTO_BATCH} and above. Sent from the admin who switches it on.`,
    scheduleText: 'Monday 9:00 AM',
    schedule: { kind: 'daily', weekday: 1, hour: 9, minute: 0, catchUpMinutes: 180 },
    messagesMembers: true,
    run: ({ fastify, now, shouldStop }) => runMondayCourseReports(fastify, MONDAY_REPORT_KEY, now, shouldStop),
    preview: previewMondayCourseReports,
  },
  {
    key: 'weekly_report_reminder',
    name: 'Saturday weekly report reminder',
    description: 'In-app, push and WhatsApp reminder to members who have not submitted this week’s report.',
    scheduleText: 'Saturday 6:00 PM',
    schedule: { kind: 'daily', weekday: 6, hour: 18, minute: 0, catchUpMinutes: 240 },
    messagesMembers: true,
    run: async ({ fastify, now, shouldStop }) => ({ ...(await sendWeeklyReportReminders(fastify, now, shouldStop)) }),
    preview: async (fastify, now) => {
      const due = await listMembersDueWeeklyReport(fastify, istWeekStart(now));
      return {
        count: due.length,
        unit: 'members due this week',
        notes: [`${due.filter((m) => m.remindedAt).length} of them were already reminded this week.`, FREE_TEXT_NOTE],
      };
    },
  },
  {
    key: 'course_expiry_reminder',
    name: 'Course expiry reminder',
    description: 'One WhatsApp message to members whose course access ends within 3 days.',
    scheduleText: 'Daily 8:00 AM',
    schedule: { kind: 'daily', hour: 8, minute: 0, catchUpMinutes: 240 },
    messagesMembers: true,
    run: ({ fastify, now, shouldStop }) => runCourseExpiryReminder(fastify.prisma, now, shouldStop),
    preview: async (fastify, now) => {
      const p = await previewCourseExpiryReminder(fastify.prisma, now);
      return { ...p, notes: [...p.notes, FREE_TEXT_NOTE] };
    },
  },
  {
    key: 'batch_weekly_report',
    name: 'Weekly batch report',
    description: 'WhatsApp progress report to batch members, plus an in-app and push reminder when tasks are pending.',
    scheduleText: 'Sunday 9:30 PM',
    schedule: { kind: 'daily', weekday: 0, hour: 21, minute: 30, catchUpMinutes: 120 },
    messagesMembers: true,
    run: async ({ fastify, now, shouldStop }) => ({ ...(await runWeeklyReports(fastify.prisma, now, shouldStop)) }),
    preview: previewBatchReport,
  },
  {
    key: 'batch_monthly_report',
    name: 'Monthly batch report',
    description: 'WhatsApp progress report to batch members for the whole month.',
    scheduleText: 'Last day of the month, 9:00 PM',
    schedule: { kind: 'daily', lastDayOfMonth: true, hour: 21, minute: 0, catchUpMinutes: 150 },
    messagesMembers: true,
    run: async ({ fastify, now, shouldStop }) => ({ ...(await runMonthlyReports(fastify.prisma, now, shouldStop)) }),
    preview: previewBatchReport,
  },
  {
    key: 'course_weekly_report',
    name: 'Weekly course report (WhatsApp)',
    description: 'One WhatsApp message per member covering every course they have not finished.',
    scheduleText: 'Sunday 8:30 PM',
    schedule: { kind: 'daily', weekday: 0, hour: 20, minute: 30, catchUpMinutes: 180 },
    messagesMembers: true,
    run: async ({ fastify, now, shouldStop }) => ({ ...(await runWeeklyCourseReports(fastify.prisma, now, shouldStop)) }),
    preview: async (fastify) => {
      const base = `FROM course_enrollments e JOIN members m ON m.id = e.member_id JOIN courses c ON c.id = e.course_id
         WHERE e.completed_at IS NULL AND c.is_active AND m.status = 'active' AND m.deleted_at IS NULL
           AND COALESCE(m.phone, '') <> ''`;
      const members = await count(fastify, `SELECT COUNT(DISTINCT e.member_id)::int AS n ${base}`);
      const enrollments = await count(fastify, `SELECT COUNT(*)::int AS n ${base}`);
      return {
        count: members,
        unit: 'members at most',
        notes: [`${enrollments} unfinished courses in total, combined into one message per member.`, FREE_TEXT_NOTE],
      };
    },
  },
];

export const findScheduledJob = (key: string) => SCHEDULED_JOBS.find((j) => j.key === key);
