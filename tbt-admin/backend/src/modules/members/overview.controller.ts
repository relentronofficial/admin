/**
 * Member 360: everything about one member, for the panel beside an admin's
 * call screen and the "Overview" tab of /members/:id.
 * MEMBER_CALL_PROFILE_SPECKIT.md.
 *
 *   GET   /api/members/:id/overview            all sections (each fails on its own)
 *   POST  /api/members/:id/reveal-contact      full phone/email for roles that see them masked (logged)
 *   GET   /api/members/:id/call-notes          notes + follow-ups for this member
 *   PUT   /api/members/:id/call-notes          autosave this admin's note for one call
 *   POST  /api/members/:id/follow-ups          add a follow-up item
 *   PATCH /api/members/follow-ups/:followUpId  mark done / undo
 *   GET   /api/members/follow-ups/mine         the acting admin's open follow-ups
 *   POST  /api/members/:id/brief               AI talking points (OpenRouter, per-admin daily limit)
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { getActingAdmin } from '../../lib/adminRole.js';
import { summarizeCourseLessons, type LessonInput } from '../../lib/memberCourseSkips.js';
import { computeMemberHealth } from '../../lib/memberHealth.js';
import {
  BRIEF_DAILY_LIMIT, buildHeatmap, canViewMemberOverview, describeDevice, findStuckPoints, maskEmail, maskPhone,
  mergeTimeline, percentile, quizInsight, seesFullContact, sinceLastCall, type TimelineItem,
} from '../../lib/memberOverviewLogic.js';
import { profileExtrasSelect } from '../../lib/memberProfileExtras.js';
import { getActivityToday, getMemberDailyRows } from '../../lib/memberActivity.js';
import { computeMemberStats } from '../../lib/tbtStats.js';
import { cacheGet, cacheSet } from '../../lib/cache.js';
import { AssistantServiceError, openRouterComplete, usableKey } from '../../lib/assistant/openRouter.js';

type Db = any;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


function fail(reply: FastifyReply, status: number, message: string) {
  return reply.code(status).send({ success: false, data: null, error: message });
}

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);
const daysSince = (v: unknown, now: Date) => (v ? Math.max(0, Math.floor((now.getTime() - new Date(v as any).getTime()) / 86_400_000)) : null);
const cleanContext = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : 'page');

type Acting = { id: string; fullName: string | null; role: string | null };

/** Acting admin + access to this member, or null (reply already sent). */
export async function authorizeOverview(req: FastifyRequest, reply: FastifyReply, memberId: string): Promise<Acting | null> {
  if (!UUID_RE.test(memberId)) { fail(reply, 400, 'Invalid member id'); return null; }
  const acting = (await getActingAdmin(req)) as Acting | null;
  if (!acting) { fail(reply, 403, 'Admin account not found'); return null; }
  const db: Db = req.server.prisma;
  const [m] = await db.$queryRawUnsafe(
    `SELECT id, account_manager_id FROM members WHERE id = $1::uuid AND deleted_at IS NULL`, memberId,
  ) as Array<{ id: string; account_manager_id: string | null }>;
  if (!m) { fail(reply, 404, 'Member not found'); return null; }
  if (canViewMemberOverview(acting.role, { isAccountManager: false, bookedOnTheirCall: false, inTheirMeeting: false })) return acting;
  const [rel] = await db.$queryRawUnsafe(
    `SELECT EXISTS (SELECT 1 FROM support_call_bookings b JOIN support_call_sessions s ON s.id = b.session_id
                     WHERE b.member_id = $1::uuid AND s.host_admin_id = $2::uuid) AS booked,
            EXISTS (SELECT 1 FROM onboarding_meeting_participants pm JOIN onboarding_meeting_participants pa ON pa.meeting_id = pm.meeting_id
                     WHERE pm.member_id = $1::uuid AND pa.admin_id = $2::uuid) AS meeting`,
    memberId, acting.id,
  ).catch(() => [{ booked: false, meeting: false }]) as Array<{ booked: boolean; meeting: boolean }>;
  const ok = canViewMemberOverview(acting.role, {
    isAccountManager: m.account_manager_id === acting.id,
    bookedOnTheirCall: !!rel?.booked,
    inTheirMeeting: !!rel?.meeting,
  });
  if (!ok) { fail(reply, 403, 'You can only see members assigned to you or on your calls'); return null; }
  return acting;
}

async function logView(db: Db, adminId: string, memberId: string, context: string, action: 'view' | 'reveal' | 'brief') {
  await db.$executeRawUnsafe(
    `INSERT INTO member_profile_views (admin_id, member_id, context, action) VALUES ($1::uuid, $2::uuid, $3, $4)`,
    adminId, memberId, context, action,
  ).catch(() => {});
}

async function section<T>(log: FastifyRequest['log'], name: string, fn: () => Promise<T>): Promise<T | { error: 'unavailable' }> {
  try {
    return await fn();
  } catch (err) {
    log.warn({ err, section: name }, 'member overview section failed');
    return { error: 'unavailable' };
  }
}

// ── Sections ─────────────────────────────────────────────────────────────────

async function loadHeader(db: Db, memberId: string, fullContact: boolean, now: Date) {
  const [rows, extras, coins, stats] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT m.id, m.member_id AS "memberCode", m.first_name AS "firstName", m.last_name AS "lastName", m.email, m.phone,
              m.alternate_phone AS "alternatePhone", m.profile_photo_url AS "photoUrl", m.city, m.state, m.gender::text AS gender, m.dob,
              m.status::text AS status, m.verification_status::text AS "verificationStatus", m.membership_plan::text AS "membershipPlan",
              m.current_tier AS "currentTier", m.created_at AS "joinedAt", m.last_active_at AS "lastActiveAt", m.last_seen_at AS "lastSeenAt",
              m.onboarding_completed AS "onboardingCompleted", m.business_name AS "businessName", m.business_type AS "businessType",
              m.business_established_on AS "businessEstablishedOn", m.product_service_type AS "productServiceType",
              m.instagram_link AS "instagramLink", m.annual_turnover AS "annualTurnover", m.goal_after_90_days AS "goalAfter90Days",
              m.gst_number AS "gstNumber", m.marketing_channels AS "marketingChannels", m.has_marketing_team AS "hasMarketingTeam",
              m.has_video_editing AS "hasVideoEditing", m.business_address AS "businessAddress", m.sector, m.industry,
              m.sub_industry AS "subIndustry", m.role, m.team_size AS "teamSize", m.registered_office AS "registeredOffice",
              m.target_network_description AS "targetNetworkDescription", m.business_stage::text AS "businessStage",
              m.current_challenges AS "currentChallenges", m.preferred_session_mode::text AS "preferredSessionMode",
              m.pincode, m.marketing_channel_name AS "marketingChannelName", m.marketing_team_details AS "marketingTeamDetails",
              m.video_editing_details AS "videoEditingDetails", m.domain_hosting_details AS "domainHostingDetails",
              m.batch_id AS "batchId", b.name AS "batchName", p.name AS "programName",
              am.id AS "accountManagerId", am.full_name AS "accountManagerName"
         FROM members m
         LEFT JOIN batches b ON b.id = m.batch_id
         LEFT JOIN programs p ON p.id = b.program_id
         LEFT JOIN admins am ON am.id = m.account_manager_id
        WHERE m.id = $1::uuid`, memberId),
    db.$queryRawUnsafe(
      `SELECT ${profileExtrasSelect('x')} FROM members m LEFT JOIN member_profile_extras x ON x.member_id = m.id WHERE m.id = $1::uuid`, memberId,
    ).catch(() => [{}]),
    db.$queryRawUnsafe(`SELECT COALESCE(SUM(points), 0) AS total FROM tbt_activity_log WHERE member_id = $1::uuid`, memberId).catch(() => [{ total: 0 }]),
    computeMemberStats(db, memberId).catch(() => ({ totalPoints: 0, currentStreak: 0 })),
  ]);
  const m = rows[0];
  const lastActive = m.lastActiveAt ? new Date(m.lastActiveAt) : null;
  const modules = await db.$queryRawUnsafe(
    `SELECT mentorship_modules FROM member_module_settings WHERE member_id = $1::uuid`, memberId,
  ).then((r: any[]) => r[0]?.mentorship_modules ?? null).catch(() => null);
  const contact = {
    email: fullContact ? m.email : maskEmail(m.email),
    phone: fullContact ? m.phone : maskPhone(m.phone),
    alternatePhone: fullContact ? m.alternatePhone : maskPhone(m.alternatePhone),
    masked: !fullContact,
  };
  const { email: _e, phone: _p, alternatePhone: _a, ...rest } = m;
  return {
    ...rest,
    ...contact,
    joinedAt: iso(m.joinedAt),
    lastActiveAt: iso(m.lastActiveAt),
    lastSeenAt: iso(m.lastSeenAt),
    onlineNow: !!lastActive && now.getTime() - lastActive.getTime() < 3 * 60_000,
    coins: n(coins[0]?.total),
    streak: stats.currentStreak,
    points: stats.totalPoints,
    mentorshipModules: modules,
    extras: extras[0] ?? {},
  };
}

async function loadCourses(db: Db, memberId: string) {
  const [enrollments, episodes, progress, jumps, access, quizzes] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT ce.course_id AS "courseId", c.title, c.module, ce.enrolled_at AS "enrolledAt", ce.completed_at AS "completedAt"
         FROM course_enrollments ce JOIN courses c ON c.id = ce.course_id
        WHERE ce.member_id = $1::uuid ORDER BY ce.enrolled_at DESC`, memberId),
    db.$queryRawUnsafe(
      `SELECT e.id, e.course_id AS "courseId", e.title, e."order", e.duration_seconds AS "durationSeconds"
         FROM course_episodes e JOIN course_enrollments ce ON ce.course_id = e.course_id AND ce.member_id = $1::uuid
        WHERE e.is_visible = true`, memberId),
    db.$queryRawUnsafe(
      `SELECT episode_id AS "episodeId", completed, completed_at AS "completedAt", actual_watched_secs AS "watched",
              created_at AS "startedAt", updated_at AS "updatedAt"
         FROM course_episode_progress WHERE member_id = $1::uuid`, memberId),
    db.$queryRawUnsafe(
      `SELECT metadata->>'episodeId' AS "episodeId", COUNT(*)::int AS c FROM security_logs
        WHERE member_id = $1::uuid AND event_type = 'EXCESSIVE_SKIPPING' GROUP BY 1`, memberId).catch(() => []),
    db.$queryRawUnsafe(
      `SELECT course_id AS "courseId", access_type::text AS "accessType", expires_at AS "expiresAt", is_active AS "isActive"
         FROM course_access WHERE member_id = $1::uuid`, memberId).catch(() => []),
    db.$queryRawUnsafe(
      `SELECT q.episode_id AS "episodeId", e.course_id AS "courseId", e.title AS "lessonTitle", q.score, q.passed, q.answers,
              q.attempted_at AS "attemptedAt", e.quiz_data AS "quizData"
         FROM course_quiz_attempts q JOIN course_episodes e ON e.id = q.episode_id
        WHERE q.member_id = $1::uuid ORDER BY q.attempted_at DESC LIMIT 200`, memberId).catch(() => []),
  ]);
  const prog = new Map<string, any>(progress.map((p: any) => [p.episodeId, p]));
  const jump = new Map<string, number>(jumps.map((j: any) => [j.episodeId, n(j.c)]));
  const acc = new Map<string, any>(access.map((a: any) => [a.courseId, a]));

  const courses = enrollments.map((e: any) => {
    const eps = episodes.filter((x: any) => x.courseId === e.courseId);
    const lessons: LessonInput[] = eps.map((x: any) => {
      const p = prog.get(x.id);
      return {
        id: x.id, title: x.title, order: n(x.order), durationSeconds: n(x.durationSeconds),
        started: !!p, completed: !!p?.completed, watchedSeconds: n(p?.watched), jumpEvents: jump.get(x.id) ?? 0,
      };
    });
    const summary = summarizeCourseLessons(lessons);
    const ps = eps.map((x: any) => prog.get(x.id)).filter(Boolean);
    const lastWatched = ps.map((p: any) => p.updatedAt).sort((a: any, b: any) => +new Date(b) - +new Date(a))[0] ?? null;
    const current = summary.lessons.find((l) => l.state !== 'completed' && !l.skipped) ?? null;
    const q = quizzes.filter((x: any) => x.courseId === e.courseId);
    const a = acc.get(e.courseId);
    return {
      courseId: e.courseId,
      title: e.title,
      module: e.module ?? null,
      enrolledAt: iso(e.enrolledAt),
      completedAt: iso(e.completedAt),
      ...summary,
      watchSeconds: ps.reduce((s: number, p: any) => s + n(p.watched), 0),
      lastWatchedAt: iso(lastWatched),
      currentLesson: current?.title ?? null,
      quizzes: { taken: q.length, passed: q.filter((x: any) => x.passed).length, averageScore: q.length ? Math.round(q.reduce((s: number, x: any) => s + n(x.score), 0) / q.length) : null },
      access: a ? { type: a.accessType, expiresAt: iso(a.expiresAt), active: !!a.isActive } : null,
    };
  });

  const insight = quizInsight(quizzes.map((x: any) => ({
    lessonTitle: x.lessonTitle, score: n(x.score), passed: !!x.passed,
    answers: x.answers && typeof x.answers === 'object' ? x.answers : null,
    questions: Array.isArray(x.quizData?.questions) ? x.quizData.questions : [],
  })));
  const episodeTitle = new Map<string, { title: string; courseTitle: string }>();
  for (const ep of episodes) episodeTitle.set(ep.id, { title: ep.title, courseTitle: enrollments.find((e: any) => e.courseId === ep.courseId)?.title ?? '' });
  return { courses, insight, raw: { progress, quizzes, episodeTitle } };
}

async function loadWorkshops(db: Db, memberId: string) {
  const rows = await db.$queryRawUnsafe(
    `SELECT w.id, w.title, we.status,
            (SELECT COUNT(*) FROM workshop_episodes ep JOIN challenges ch ON ch.id = ep.challenge_id WHERE ch.workshop_id = w.id)::int AS total,
            (SELECT COUNT(*) FROM member_episode_progress mp JOIN workshop_episodes ep ON ep.id = mp.episode_id JOIN challenges ch ON ch.id = ep.challenge_id
              WHERE ch.workshop_id = w.id AND mp.member_id = $1::uuid AND mp.is_completed)::int AS completed
       FROM workshop_enrollments we JOIN workshops w ON w.id = we.workshop_id
      WHERE we.member_id = $1::uuid ORDER BY we.enrolled_at DESC LIMIT 20`, memberId);
  return rows.map((r: any) => ({ ...r, total: n(r.total), completed: n(r.completed), percent: n(r.total) ? Math.round((n(r.completed) / n(r.total)) * 100) : 0 }));
}

async function loadTasks(db: Db, memberId: string) {
  const [counts, latest] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT status::text AS status, COUNT(*)::int AS c,
              COUNT(*) FILTER (WHERE status = 'pending' AND created_at < NOW() - INTERVAL '3 days')::int AS stale,
              COUNT(*) FILTER (WHERE status IN ('rejected','resubmission_required') AND updated_at > NOW() - INTERVAL '30 days')::int AS recent_rejects
         FROM task_submissions WHERE member_id = $1::uuid GROUP BY status`, memberId),
    db.$queryRawUnsafe(
      `SELECT s.id, t.title, s.status::text AS status, s.day_number AS "dayNumber", s.feedback, s.created_at AS "submittedAt",
              s.reviewed_at AS "reviewedAt", a.full_name AS "reviewedBy", s.proof_url AS "proofUrl", s.response_value AS "response"
         FROM task_submissions s JOIN tasks t ON t.id = s.task_id LEFT JOIN admins a ON a.id = s.reviewed_by
        WHERE s.member_id = $1::uuid ORDER BY s.created_at DESC LIMIT 10`, memberId),
  ]);
  const by = (st: string) => n(counts.find((c: any) => c.status === st)?.c);
  return {
    submitted: counts.reduce((s: number, c: any) => s + n(c.c), 0),
    approved: by('approved'),
    rejected: by('rejected'),
    resubmissionRequired: by('resubmission_required'),
    pending: by('pending'),
    waitingOver3Days: counts.reduce((s: number, c: any) => s + n(c.stale), 0),
    rejectedLast30Days: counts.reduce((s: number, c: any) => s + n(c.recent_rejects), 0),
    latest: latest.map((l: any) => ({ ...l, submittedAt: iso(l.submittedAt), reviewedAt: iso(l.reviewedAt) })),
  };
}

async function loadBatch(db: Db, memberId: string, batchId: string | null) {
  if (!batchId) return null;
  const [[b], days, [att], breaks, [settings]] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT b.id, b.name, b.starts_at AS "startsAt", p.name AS "programName", COALESCE(p.duration_days, 90) AS "durationDays"
         FROM batches b LEFT JOIN programs p ON p.id = b.program_id WHERE b.id = $1::uuid`, batchId),
    db.$queryRawUnsafe(
      `SELECT status, COUNT(*)::int AS c, MAX(day_number) AS max_day FROM member_day_progress
        WHERE member_id = $1::uuid AND batch_id = $2::uuid GROUP BY status`, memberId, batchId),
    db.$queryRawUnsafe(
      `SELECT COUNT(*) FILTER (WHERE status = 'present')::int AS present, COUNT(*)::int AS marked FROM member_attendance
        WHERE member_id = $1::uuid AND batch_id = $2::uuid`, memberId, batchId).catch(() => [{ present: 0, marked: 0 }]),
    db.$queryRawUnsafe(
      `SELECT start_day AS "startDay", end_day AS "endDay", status, reason FROM batch_break_requests
        WHERE member_id = $1::uuid AND batch_id = $2::uuid ORDER BY created_at DESC LIMIT 5`, memberId, batchId).catch(() => []),
    db.$queryRawUnsafe(
      `SELECT extended_days, lifelines_total, lifelines_used FROM member_batch_settings WHERE member_id = $1::uuid AND batch_id = $2::uuid`,
      memberId, batchId).catch(() => [null]),
  ]);
  if (!b) return null;
  const totalDays = n(b.durationDays) + n(settings?.extended_days);
  const dayIndex = b.startsAt ? Math.floor((Date.now() - new Date(b.startsAt).getTime()) / 86_400_000) + 1 : null;
  const count = (st: string) => n(days.find((d: any) => d.status === st)?.c);
  return {
    id: b.id, name: b.name, programName: b.programName,
    currentDay: dayIndex === null ? null : Math.max(0, Math.min(totalDays, dayIndex)),
    totalDays,
    daysApproved: count('approved'),
    daysPending: count('pending_approval'),
    daysInProgress: count('in_progress'),
    daysRejected: count('rejected'),
    attendance: { present: n(att?.present), marked: n(att?.marked) },
    breaks,
    lifelines: settings ? { total: n(settings.lifelines_total ?? 3), used: n(settings.lifelines_used) } : null,
  };
}

async function loadSupport(db: Db, memberId: string) {
  const [tickets, [tc], calls] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT id, display_number AS "number", subject, status, priority, created_at AS "createdAt", updated_at AS "updatedAt"
         FROM helpdesk_tickets WHERE member_id = $1::uuid ORDER BY created_at DESC LIMIT 5`, memberId),
    db.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status NOT IN ('resolved','closed'))::int AS open,
              COUNT(*) FILTER (WHERE status NOT IN ('resolved','closed') AND created_at < NOW() - INTERVAL '3 days')::int AS stale
         FROM helpdesk_tickets WHERE member_id = $1::uuid`, memberId),
    db.$queryRawUnsafe(
      `SELECT b.id, b.status AS "bookingStatus", s.id AS "sessionId", s.title, s.category, s.starts_at AS "startsAt",
              s.duration_minutes AS "durationMinutes", s.status AS "sessionStatus", a.full_name AS "hostName"
         FROM support_call_bookings b JOIN support_call_sessions s ON s.id = b.session_id LEFT JOIN admins a ON a.id = s.host_admin_id
        WHERE b.member_id = $1::uuid ORDER BY s.starts_at DESC LIMIT 30`, memberId).catch(() => []),
  ]);
  const now = Date.now();
  const mapped = calls.map((c: any) => ({ ...c, startsAt: iso(c.startsAt) }));
  const past = mapped.filter((c: any) => Date.parse(c.startsAt) < now);
  return {
    tickets: { total: n(tc?.total), open: n(tc?.open), openOver3Days: n(tc?.stale), latest: tickets.map((t: any) => ({ ...t, createdAt: iso(t.createdAt), updatedAt: iso(t.updatedAt) })) },
    calls: {
      attended: past.filter((c: any) => c.bookingStatus === 'attended').length,
      noShows: past.filter((c: any) => c.bookingStatus === 'no_show').length,
      cancelled: mapped.filter((c: any) => c.bookingStatus === 'cancelled').length,
      upcoming: mapped.filter((c: any) => Date.parse(c.startsAt) >= now && c.bookingStatus === 'booked' && c.sessionStatus === 'scheduled').reverse(),
      recent: past.slice(0, 8),
    },
  };
}

async function loadRevenue(db: Db, memberId: string, goal: unknown) {
  const rows = await db.$queryRawUnsafe(
    `SELECT week_number AS "week", year, revenue_generated AS "revenue", number_of_orders AS "orders", ad_budget_spent AS "adSpend", roas, updated_at AS "updatedAt"
       FROM member_revenue_reports WHERE member_id = $1::uuid ORDER BY year DESC, week_number DESC`, memberId);
  return {
    goal: goal ?? null,
    totalToDate: rows.reduce((s: number, r: any) => s + n(r.revenue), 0),
    latest: rows[0] ? { ...rows[0], revenue: n(rows[0].revenue), updatedAt: iso(rows[0].updatedAt) } : null,
    weeks: rows.slice(0, 8).reverse().map((r: any) => ({ week: n(r.week), year: n(r.year), revenue: n(r.revenue), orders: r.orders === null ? null : n(r.orders) })),
  };
}

async function loadPayments(db: Db, memberId: string) {
  const [courses, credits, expiring] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT p.id, c.title, p.amount, p.currency, p.method::text AS method, p.status::text AS status, p.paid_at AS "paidAt", p.created_at AS "createdAt"
         FROM course_payments p JOIN courses c ON c.id = p.course_id WHERE p.member_id = $1::uuid ORDER BY p.created_at DESC LIMIT 10`, memberId).catch(() => []),
    db.$queryRawUnsafe(
      `SELECT id, credit_type AS "type", quantity, amount_inr AS amount, status, created_at AS "createdAt"
         FROM credit_purchases WHERE member_id = $1::uuid ORDER BY created_at DESC LIMIT 10`, memberId).catch(() => []),
    db.$queryRawUnsafe(
      `SELECT c.title, a.expires_at AS "expiresAt" FROM course_access a JOIN courses c ON c.id = a.course_id
        WHERE a.member_id = $1::uuid AND a.is_active AND a.expires_at IS NOT NULL AND a.expires_at < NOW() + INTERVAL '14 days'
        ORDER BY a.expires_at ASC`, memberId).catch(() => []),
  ]);
  const fix = (r: any) => ({ ...r, amount: n(r.amount), paidAt: iso(r.paidAt), createdAt: iso(r.createdAt) });
  const all = [...courses, ...credits].map((r: any) => r.paidAt ?? r.createdAt).filter(Boolean).sort((a: any, b: any) => +new Date(b) - +new Date(a));
  return {
    courses: courses.map(fix),
    credits: credits.map(fix),
    pending: [...courses, ...credits].filter((r: any) => ['pending', 'created'].includes(String(r.status))).length,
    lastPaymentAt: iso(all[0] ?? null),
    accessEndingSoon: expiring.map((e: any) => ({ title: e.title, expiresAt: iso(e.expiresAt), expired: Date.parse(e.expiresAt) < Date.now() })),
  };
}

async function loadExtraEvents(db: Db, memberId: string) {
  const [submissions, tickets, revenue, posts, sessions, payments] = await Promise.all([
    db.$queryRawUnsafe(`SELECT t.title, s.status::text AS status, s.created_at AS at FROM task_submissions s JOIN tasks t ON t.id = s.task_id WHERE s.member_id = $1::uuid ORDER BY s.created_at DESC LIMIT 30`, memberId).catch(() => []),
    db.$queryRawUnsafe(`SELECT id, subject, created_at AS at FROM helpdesk_tickets WHERE member_id = $1::uuid ORDER BY created_at DESC LIMIT 15`, memberId).catch(() => []),
    db.$queryRawUnsafe(`SELECT week_number, year, revenue_generated, updated_at AS at FROM member_revenue_reports WHERE member_id = $1::uuid ORDER BY updated_at DESC LIMIT 10`, memberId).catch(() => []),
    db.$queryRawUnsafe(`SELECT left(content, 80) AS content, created_at AS at FROM community_posts WHERE member_id = $1::uuid ORDER BY created_at DESC LIMIT 10`, memberId).catch(() => []),
    db.$queryRawUnsafe(`SELECT user_agent AS "userAgent", ip_address AS ip, started_at AS at, last_active_at AS "lastActiveAt" FROM member_sessions WHERE member_id = $1::uuid ORDER BY started_at DESC LIMIT 10`, memberId).catch(() => []),
    db.$queryRawUnsafe(`SELECT c.title, p.status::text AS status, COALESCE(p.paid_at, p.created_at) AS at FROM course_payments p JOIN courses c ON c.id = p.course_id WHERE p.member_id = $1::uuid ORDER BY p.created_at DESC LIMIT 10`, memberId).catch(() => []),
  ]);
  return { submissions, tickets, revenue, posts, sessions, payments };
}

async function loadComparison(db: Db, memberId: string, batchId: string | null) {
  if (!batchId) return null;
  const rows = await db.$queryRawUnsafe(
    `SELECT m.id,
            (SELECT COUNT(*) FROM task_submissions s WHERE s.member_id = m.id AND s.status = 'approved')::int AS tasks,
            (SELECT COUNT(*) FROM member_attendance a WHERE a.member_id = m.id AND a.batch_id = $1::uuid AND a.status = 'present')::int AS attendance,
            -- Counted like the Courses section: visible lessons of courses the member is enrolled in.
            (SELECT COUNT(*) FROM course_episode_progress p
               JOIN course_episodes e ON e.id = p.episode_id AND e.is_visible = true
               JOIN course_enrollments ce ON ce.course_id = e.course_id AND ce.member_id = m.id
              WHERE p.member_id = m.id AND p.completed)::int AS lessons
       FROM members m WHERE m.batch_id = $1::uuid AND m.deleted_at IS NULL AND m.status = 'active'
      LIMIT 2000`, batchId);
  const me = rows.find((r: any) => r.id === memberId);
  const others = rows.filter((r: any) => r.id !== memberId);
  if (!me || !others.length) return { batchSize: rows.length, lessons: null, tasks: null, attendance: null };
  const pick = (k: string) => ({ value: n(me[k]), percentile: percentile(n(me[k]), others.map((o: any) => n(o[k]))), batchAverage: Math.round((others.reduce((s: number, o: any) => s + n(o[k]), 0) / others.length) * 10) / 10 });
  return { batchSize: rows.length, lessons: pick('lessons'), tasks: pick('tasks'), attendance: pick('attendance') };
}

async function loadPsychometric(db: Db, memberId: string) {
  const [r] = await db.$queryRawUnsafe(
    `SELECT r.percentage, r.level, r.business_readiness_percent AS readiness, r.recommended_business AS recommended,
            r.strong_dimensions AS strong, r.weak_dimensions AS weak, r.created_at AS "takenAt"
       FROM psy_results r JOIN psy_candidates c ON c.id = r.candidate_id
      WHERE c.member_id = $1::uuid ORDER BY r.created_at DESC LIMIT 1`, memberId);
  return r ? { ...r, percentage: n(r.percentage), readiness: r.readiness === null ? null : n(r.readiness), takenAt: iso(r.takenAt) } : null;
}

async function previousCallAt(db: Db, memberId: string, currentSessionId: string | null) {
  const [r] = await db.$queryRawUnsafe(
    `SELECT MAX(s.starts_at) AS at FROM support_call_bookings b JOIN support_call_sessions s ON s.id = b.session_id
      WHERE b.member_id = $1::uuid AND b.status IN ('attended','booked') AND s.starts_at < NOW() - INTERVAL '30 minutes'
        AND ($2::uuid IS NULL OR s.id <> $2::uuid)`, memberId, currentSessionId).catch(() => [{ at: null }]);
  return r?.at ? new Date(r.at) : null;
}

/** Builds the whole overview. Exported for the AI brief. */
export async function buildMemberOverview(req: FastifyRequest, memberId: string, acting: Acting, opts: { sessionId?: string | null } = {}) {
  const db: Db = req.server.prisma;
  const log = req.log;
  const now = new Date();
  const header = await loadHeader(db, memberId, seesFullContact(acting.role), now);

  const [coursesRaw, workshops, tasks, batch, support, revenue, payments, extra, comparison, psychometric, prevCall, activityRows] = await Promise.all([
    section(log, 'courses', () => loadCourses(db, memberId)),
    section(log, 'workshops', () => loadWorkshops(db, memberId)),
    section(log, 'tasks', () => loadTasks(db, memberId)),
    section(log, 'batch', () => loadBatch(db, memberId, header.batchId)),
    section(log, 'support', () => loadSupport(db, memberId)),
    section(log, 'revenue', () => loadRevenue(db, memberId, (header.extras as any)?.revenueGoalAfterTbt)),
    section(log, 'payments', () => loadPayments(db, memberId)),
    section(log, 'events', () => loadExtraEvents(db, memberId)),
    section(log, 'comparison', () => loadComparison(db, memberId, header.batchId)),
    section(log, 'psychometric', () => loadPsychometric(db, memberId)),
    previousCallAt(db, memberId, opts.sessionId && UUID_RE.test(opts.sessionId) ? opts.sessionId : null),
    section(log, 'heatmap', async () => {
      const today = await getActivityToday(db);
      const from = new Date(Date.parse(`${today}T00:00:00Z`) - 83 * 86_400_000).toISOString().slice(0, 10);
      return { today, rows: await getMemberDailyRows(db, memberId, from) };
    }),
  ]);

  const ok = <T,>(v: T | { error: 'unavailable' }): v is T => !(v && typeof v === 'object' && 'error' in (v as any));
  const cr = ok(coursesRaw) ? coursesRaw : null;
  const ev = ok(extra) ? extra : null;
  const heat = ok(activityRows) ? buildHeatmap(activityRows.today, activityRows.rows) : null;
  const sup = ok(support) ? support : null;
  const tk = ok(tasks) ? tasks : null;

  // Timeline + "since last call" from the same events.
  const items: TimelineItem[] = [];
  const dated: Array<{ kind: string; at: Date }> = [];
  if (cr) {
    for (const p of cr.raw.progress as any[]) {
      const t = cr.raw.episodeTitle.get(p.episodeId);
      if (!t) continue;
      if (p.completed && p.completedAt) {
        items.push({ kind: 'lesson_completed', title: `Completed "${t.title}" (${t.courseTitle})`, at: iso(p.completedAt)! });
        dated.push({ kind: 'lessonsCompleted', at: new Date(p.completedAt) });
      } else if (p.updatedAt) {
        items.push({ kind: 'lesson_watched', title: `Watched "${t.title}" (${t.courseTitle})`, at: iso(p.updatedAt)! });
      }
    }
    for (const q of cr.raw.quizzes as any[]) {
      items.push({ kind: 'quiz', title: `${q.passed ? 'Passed' : 'Failed'} the "${q.lessonTitle}" quiz (${n(q.score)}%)`, at: iso(q.attemptedAt)! });
      dated.push({ kind: 'quizzes', at: new Date(q.attemptedAt) });
    }
  }
  if (ev) {
    for (const s of ev.submissions as any[]) { items.push({ kind: 'task', title: `Submitted "${s.title}" (${String(s.status).replace(/_/g, ' ')})`, at: iso(s.at)! }); dated.push({ kind: 'tasksSubmitted', at: new Date(s.at) }); }
    for (const t of ev.tickets as any[]) { items.push({ kind: 'ticket', title: `Raised a ticket: ${t.subject}`, at: iso(t.at)! }); dated.push({ kind: 'ticketsRaised', at: new Date(t.at) }); }
    for (const r of ev.revenue as any[]) { items.push({ kind: 'revenue', title: `Reported revenue ₹${n(r.revenue_generated).toLocaleString('en-IN')} (week ${r.week_number})`, at: iso(r.at)! }); dated.push({ kind: 'revenueReports', at: new Date(r.at) }); }
    for (const p of ev.posts as any[]) items.push({ kind: 'post', title: `Posted in the community: ${p.content}`, at: iso(p.at)! });
    for (const s of ev.sessions as any[]) items.push({ kind: 'login', title: `Signed in (${describeDevice(s.userAgent).browser}, ${describeDevice(s.userAgent).os})`, at: iso(s.at)! });
    for (const p of ev.payments as any[]) items.push({ kind: 'payment', title: `Payment for "${p.title}" (${p.status})`, at: iso(p.at)! });
  }
  if (sup) for (const c of sup.calls.recent as any[]) items.push({ kind: 'call', title: `${c.title} call (${String(c.bookingStatus).replace(/_/g, ' ')})`, at: c.startsAt });

  const coursesList = cr?.courses ?? [];
  const lastLessonAt = cr ? (cr.raw.progress as any[]).filter((p) => p.completed && p.completedAt).map((p) => p.completedAt).sort((a, b) => +new Date(b) - +new Date(a))[0] : null;
  const health = computeMemberHealth({
    daysSinceActive: daysSince(header.lastActiveAt, now),
    activeDaysLast14: heat ? heat.days.slice(-14).filter((d) => d.minutes > 0).length : 0,
    daysSinceJoined: daysSince(header.joinedAt, now),
    daysSinceLesson: daysSince(lastLessonAt, now),
    enrolled: coursesList.length > 0 || (ok(workshops) && workshops.length > 0),
    rejectedTasks30d: tk?.rejectedLast30Days ?? 0,
    staleOpenTickets: sup?.tickets.openOver3Days ?? 0,
    noShows60d: sup ? sup.calls.recent.filter((c: any) => c.bookingStatus === 'no_show' && Date.parse(c.startsAt) > now.getTime() - 60 * 86_400_000).length : 0,
    avgCoursePercent: coursesList.length ? Math.round(coursesList.reduce((s: number, c: any) => s + c.percentComplete, 0) / coursesList.length) : null,
  });

  const stuck = cr ? findStuckPoints(
    (cr.raw.progress as any[]).map((p) => ({ courseTitle: cr.raw.episodeTitle.get(p.episodeId)?.courseTitle ?? '', lessonTitle: cr.raw.episodeTitle.get(p.episodeId)?.title ?? '', startedAt: new Date(p.startedAt), completed: !!p.completed })).filter((x) => x.lessonTitle),
    (ev?.submissions ?? []).map((s: any) => ({ taskTitle: s.title, status: s.status })),
    (cr.raw.quizzes as any[]).map((q) => ({ lessonTitle: q.lessonTitle, passed: !!q.passed, attemptedAt: new Date(q.attemptedAt) })),
    now,
  ) : [];

  const lastSession = ev?.sessions?.[0];
  return {
    generatedAt: now.toISOString(),
    header,
    health,
    stuck,
    sinceLastCall: sinceLastCall(prevCall, dated),
    courses: cr ? { list: coursesList } : coursesRaw,
    quizInsight: cr ? cr.insight : coursesRaw,
    workshops,
    tasks,
    batch,
    support,
    revenue,
    payments,
    activity: mergeTimeline(items, 40),
    heatmap: heat ?? activityRows,
    comparison,
    psychometric,
    device: ev ? (lastSession ? { ...describeDevice(lastSession.userAgent), lastSignInAt: iso(lastSession.at), lastActiveAt: iso(lastSession.lastActiveAt), sessions: ev.sessions.length } : null) : extra,
  };
}

// ── Handlers ─────────────────────────────────────────────────────────────────

export async function getMemberOverviewHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const q = req.query as { context?: string; sessionId?: string; fresh?: string };
  const acting = await authorizeOverview(req, reply, id);
  if (!acting) return reply;
  const redis = (req.server as any).redis ?? null;
  const key = `member-overview:${id}:${seesFullContact(acting.role) ? 'full' : 'masked'}:${q.sessionId ?? ''}`;
  void logView(req.server.prisma, acting.id, id, cleanContext(q.context), 'view');
  if (q.fresh !== '1') {
    const hit = await cacheGet<any>(redis, key).catch(() => null);
    if (hit) return reply.send({ success: true, data: { ...hit, cached: true }, error: null });
  }
  try {
    const data = await buildMemberOverview(req, id, acting, { sessionId: q.sessionId ?? null });
    void cacheSet(redis, key, data, 60);
    return reply.send({ success: true, data: { ...data, cached: false }, error: null });
  } catch (err) {
    req.log.error({ err, memberId: id }, 'member overview failed');
    return fail(reply, 500, 'Could not load this member');
  }
}

export async function revealMemberContactHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const acting = await authorizeOverview(req, reply, id);
  if (!acting) return reply;
  const [m] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT email, phone, alternate_phone AS "alternatePhone" FROM members WHERE id = $1::uuid`, id,
  );
  await logView(req.server.prisma, acting.id, id, cleanContext((req.body as any)?.context), 'reveal');
  return reply.send({ success: true, data: m ?? null, error: null });
}

const mapNote = (r: any) => ({ id: r.id, context: r.context, body: r.body, adminId: r.admin_id, adminName: r.admin_name ?? null, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) });
const mapFollowUp = (r: any) => ({
  id: r.id, memberId: r.member_id, memberName: r.member_name ?? null, text: r.text, context: r.context,
  dueDate: r.due_date ? new Date(r.due_date).toISOString().slice(0, 10) : null, doneAt: iso(r.done_at),
  adminId: r.admin_id, adminName: r.admin_name ?? null, createdAt: iso(r.created_at),
});

export async function listCallNotesHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const acting = await authorizeOverview(req, reply, id);
  if (!acting) return reply;
  const db: Db = req.server.prisma;
  const [notes, followUps] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT n.*, a.full_name AS admin_name FROM member_call_notes n LEFT JOIN admins a ON a.id = n.admin_id
        WHERE n.member_id = $1::uuid AND btrim(n.body) <> '' ORDER BY n.updated_at DESC LIMIT 50`, id),
    db.$queryRawUnsafe(
      `SELECT f.*, a.full_name AS admin_name FROM member_follow_ups f LEFT JOIN admins a ON a.id = f.admin_id
        WHERE f.member_id = $1::uuid ORDER BY (f.done_at IS NOT NULL), f.due_date NULLS LAST, f.created_at DESC LIMIT 100`, id),
  ]);
  return reply.send({ success: true, data: { notes: notes.map(mapNote), followUps: followUps.map(mapFollowUp), myAdminId: acting.id }, error: null });
}

export async function saveCallNoteHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const body = (req.body ?? {}) as { context?: string; body?: string };
  if (typeof body.body !== 'string' || body.body.length > 20_000) return fail(reply, 400, 'Note must be text up to 20,000 characters');
  const acting = await authorizeOverview(req, reply, id);
  if (!acting) return reply;
  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO member_call_notes (member_id, admin_id, context, body) VALUES ($1::uuid, $2::uuid, $3, $4)
     ON CONFLICT (member_id, admin_id, context) DO UPDATE SET body = EXCLUDED.body, updated_at = NOW()
     RETURNING *`,
    id, acting.id, cleanContext(body.context), body.body,
  );
  return reply.send({ success: true, data: mapNote({ ...row, admin_name: acting.fullName }), error: null });
}

export async function createFollowUpHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const body = (req.body ?? {}) as { text?: string; dueDate?: string | null; context?: string };
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > 500) return fail(reply, 400, 'Write the follow-up (up to 500 characters)');
  const due = body.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : null;
  const acting = await authorizeOverview(req, reply, id);
  if (!acting) return reply;
  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO member_follow_ups (member_id, admin_id, context, text, due_date) VALUES ($1::uuid, $2::uuid, $3, $4, $5::date) RETURNING *`,
    id, acting.id, cleanContext(body.context), text, due,
  );
  return reply.send({ success: true, data: mapFollowUp({ ...row, admin_name: acting.fullName }), error: null });
}

export async function updateFollowUpHandler(req: FastifyRequest, reply: FastifyReply) {
  const { followUpId } = req.params as { followUpId: string };
  const { done } = (req.body ?? {}) as { done?: boolean };
  if (!UUID_RE.test(followUpId) || typeof done !== 'boolean') return fail(reply, 400, 'Invalid request');
  const [f] = await req.server.prisma.$queryRawUnsafe<any[]>(`SELECT member_id FROM member_follow_ups WHERE id = $1::uuid`, followUpId);
  if (!f) return fail(reply, 404, 'Follow-up not found');
  const acting = await authorizeOverview(req, reply, f.member_id);
  if (!acting) return reply;
  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `UPDATE member_follow_ups SET done_at = ${done ? 'NOW()' : 'NULL'} WHERE id = $1::uuid RETURNING *`, followUpId,
  );
  return reply.send({ success: true, data: mapFollowUp(row), error: null });
}

export async function myFollowUpsHandler(req: FastifyRequest, reply: FastifyReply) {
  const acting = await getActingAdmin(req);
  if (!acting) return fail(reply, 403, 'Admin account not found');
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT f.*, trim(concat(m.first_name, ' ', coalesce(m.last_name, ''))) AS member_name
       FROM member_follow_ups f JOIN members m ON m.id = f.member_id
      WHERE f.admin_id = $1::uuid AND f.done_at IS NULL AND m.deleted_at IS NULL
      ORDER BY f.due_date NULLS LAST, f.created_at ASC LIMIT 100`, acting.id,
  ).catch(() => []);
  return reply.send({ success: true, data: rows.map(mapFollowUp), error: null });
}

/** Compact facts for the AI brief: no contact details, no ids. */
export function briefFacts(o: any): string {
  const h = o.header ?? {};
  const lines: string[] = [];
  lines.push(`Member: ${[h.firstName, h.lastName].filter(Boolean).join(' ')}; plan ${h.membershipPlan}; status ${h.status}; joined ${h.joinedAt?.slice(0, 10)}; business ${h.businessName ?? '-'} (${h.businessType ?? '-'}); batch ${h.batchName ?? '-'}.`);
  lines.push(`Health: ${o.health?.level} (${o.health?.score}/100). ${(o.health?.reasons ?? []).join('; ')}`);
  if (o.stuck?.length) lines.push(`Possible sticking points: ${o.stuck.map((s: any) => s.text).join('; ')}`);
  for (const c of o.courses?.list ?? []) lines.push(`Course "${c.title}": ${c.percentComplete}% done (${c.completed}/${c.total}), ${c.skipped} skipped, ${c.partial} partly watched, quizzes passed ${c.quizzes.passed}/${c.quizzes.taken}.`);
  if (o.tasks && !o.tasks.error) lines.push(`Tasks: ${o.tasks.submitted} submitted, ${o.tasks.approved} approved, ${o.tasks.rejected + o.tasks.resubmissionRequired} sent back, ${o.tasks.pending} waiting for review.`);
  if (o.batch && !o.batch.error) lines.push(`Batch program: day ${o.batch.currentDay}/${o.batch.totalDays}, ${o.batch.daysApproved} days approved, attendance ${o.batch.attendance.present}.`);
  if (o.support && !o.support.error) lines.push(`Support: ${o.support.tickets.open} open tickets of ${o.support.tickets.total}; calls attended ${o.support.calls.attended}, missed ${o.support.calls.noShows}.`);
  if (o.revenue && !o.revenue.error) lines.push(`Revenue reported to date: ₹${o.revenue.totalToDate}; goal: ${o.revenue.goal ?? 'not set'}.`);
  if (o.quizInsight?.weakQuestions?.length) lines.push(`Quiz questions often wrong: ${o.quizInsight.weakQuestions.map((w: any) => w.question).join(' | ')}`);
  if (o.sinceLastCall) lines.push(`Since the last call (${o.sinceLastCall.since.slice(0, 10)}): ${JSON.stringify(o.sinceLastCall.counts)}`);
  return lines.join('\n');
}

export async function memberBriefHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const key = usableKey((env as any).OPENROUTER_API_KEY);
  if (!key) return fail(reply, 503, 'The AI service is not set up on this server');
  const acting = await authorizeOverview(req, reply, id);
  if (!acting) return reply;
  const db: Db = req.server.prisma;
  const [{ c }] = await db.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS c FROM member_call_briefs WHERE admin_id = $1::uuid
      AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`, acting.id,
  );
  if (n(c) >= BRIEF_DAILY_LIMIT) return fail(reply, 429, `You can make ${BRIEF_DAILY_LIMIT} briefs a day. It resets at midnight IST.`);

  const overview = await buildMemberOverview(req, id, acting, { sessionId: (req.body as any)?.sessionId ?? null });
  const complete = openRouterComplete(key, (info) => req.log.warn({ info }, 'member brief AI call failed'));
  try {
    const res = await complete([
      { role: 'system', content: 'You prepare a support person at Tamil Business Tribe (a business-coaching community) for a call with one member. From the facts, write: a 2-3 sentence summary of where the member stands, then 3-5 short questions or talking points for this call, most useful first. Plain text, no markdown headings, under 150 words. Only use the facts given.' },
      { role: 'user', content: briefFacts(overview) },
    ], []);
    const text = (typeof res.message.content === 'string' ? res.message.content : '').trim();
    if (!text) return fail(reply, 502, 'The AI service returned nothing. Please try again.');
    await db.$executeRawUnsafe(
      `INSERT INTO member_call_briefs (member_id, admin_id, brief, cost_usd) VALUES ($1::uuid, $2::uuid, $3, $4)`, id, acting.id, text, res.costUsd ?? null,
    ).catch(() => {});
    void logView(db, acting.id, id, cleanContext((req.body as any)?.context), 'brief');
    return reply.send({ success: true, data: { brief: text, remainingToday: BRIEF_DAILY_LIMIT - n(c) - 1 }, error: null });
  } catch (err) {
    if (err instanceof AssistantServiceError) return fail(reply, 502, err.message);
    req.log.error({ err }, 'member brief failed');
    return fail(reply, 500, 'Could not make the brief');
  }
}
