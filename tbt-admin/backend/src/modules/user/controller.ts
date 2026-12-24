import type { FastifyReply, FastifyRequest } from 'fastify';
import { LINK_RESOURCE_TYPE, linkButtonLabel } from '../../lib/resourceUrl.js';
import { isCourseOnlyMember, keepsCourseAccess, needsZrmAttendance, zrmAttendedAllDays } from '../../lib/homeMember.js';
import { phoneLookupVariants } from '../../lib/phoneNumber.js';
import { env } from '../../config/env.js';
import { generateBunnyToken } from '../../lib/bunnyToken.js';
import { bunnyCdnOrigin } from '../../lib/bunny.js';
import {
  computeLessonLockStates,
  isEpisodeUnlocked,
  type EpisodeForLockCheck,
  type ProgressRow,
} from '../../lib/lessonProgression.js';

import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { cacheGet, cacheSet, cacheNxSet, invalidateCache, cacheGetOrCompute } from '../../lib/cache.js';
import { checkRateLimit } from '../../lib/rateLimit.js';
import {
  notifyCourseEnrolled,
  notifyEpisodeCompleted,
  notifyCourseCompleted,
  notifyQuizPassed,
} from '../../lib/courseNotifications.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import { locationBody, locationFromBody, locationJson, type ChatLocation } from '../../lib/chatLocationLogic.js';
import { loadDirectLocations, saveDirectLocation } from '../../lib/chatLocationHandlers.js';
import { computeMemberStats, syncLegacyPointsToLedger } from '../../lib/tbtStats.js';
import { computeStreakSummary, type StreakActivityRow } from '../../lib/streakSummaryLogic.js';
import { QUALIFYING_SOURCES_SQL, resolveProgramTimezone, programToday, localDayKey, computeTierActiveDays } from '../../lib/activityDays.js';
import { computeStreakPointsSummary, type StreakPointsRow } from '../../lib/streakPointsLogic.js';
import { getRazorpay, verifyPaymentSignature, verifyWebhookSignature } from '../../lib/razorpay.js';
import { handlePlannerWebhookEvent } from '../../lib/plannerData.js';
import { grantCourseAccessAfterPayment, grantPaymentAccess, loadPaymentForGrant, paymentUsedElsewhere, receiptMismatch } from '../../lib/coursePaymentGrant.js';
import { trackActivity, recordActiveMinute, ACTIVITY_TIMEZONE, getActivityToday, getTrackingStartDate, getMemberDailyRows } from '../../lib/memberActivity.js';
import { pageSection } from '../../lib/insights/insightsLogic.js';
import { isActiveHeartbeat, buildUsageHistory } from '../../lib/memberActivityLogic.js';
import { isCourseModuleAllowed, validateModuleSelection, withGrantedCourseModules, type ModuleAccess } from '../../lib/mentorshipModules.js';
import {
  isInstagramConfigured,
  buildInstagramOAuthUrl,
  exchangeCodeForLongLivedToken,
  getInstagramUserInfo,
  getInstagramInsights,
  refreshLongLivedToken,
} from '../../lib/instagram.js';
import { loadMemberModuleAccess, loadActiveModuleOptions, invalidateMemberModuleAccess, saveMemberModuleSelection } from '../../lib/memberModuleAccess.js';
import { istWeekStart } from '../../lib/weeklyReportGate.js';
import { isWeeklyReportLocked as isWeeklyReportLockedRaw, WEEKLY_REPORT_REQUIRED } from '../../lib/weeklyReportAccess.js';
import { isCourseVisible } from '../../lib/courseVisibility.js';
import { summarizeDmReactions, type DmReactionSummary } from '../../lib/dmMessageActionRules.js';
import {
  computeSupportQuota,
  SUPPORT_USAGE_COUNTS_SQL,
  APPROVED_CREDIT_PURCHASES_SQL,
  COIN_UNLOCKED_BOOKINGS_SQL,
  COIN_PURCHASED_CALLS_SQL,
} from '../../lib/supportQuota.js';
import { hostRoleLabel,
  SUPPORT_CALL_CATEGORIES,
  callCardAction,
  canBook,
  canBookWithCoins,
  canCancelBooking,
  categoryQuota,
  coinRefundFor,
  isSupportCallCategory,
  isValidCoinCost,
  slotTimeMatches,
  joinState,
  sessionEndsAt,
  quotaBucketFor,
  canHostCategory,
  memberSeesSlot,
} from '../../lib/supportCallLogic.js';
import {
  COIN_CALL_SPEND_SOURCE,
  debitCoins,
  loadAllCallCoinCosts,
  loadCallCoinCost,
  loadCategoryQuota,
  loadCoinBalance,
  lockCoinWallet,
  mapSession,
  refundCallCoins,
  SESSION_COLUMNS,
} from '../../lib/supportCallData.js';
import { isSupportCallAudioConfigured, mintSupportCallAudioToken, supportCallIdentity, notifyIncomingCallsChanged, INCOMING_CALLS_RECHECK_MS } from '../../lib/supportCallAudio.js';
import { closeLeg, maybeSendUsageAlert, openLeg, openLegs, raiseMissedCall } from '../../lib/supportCallVoice.js';
import { canRaiseMissedCall } from '../../lib/supportCallHistory.js';
import {
  getCourseLifelines,
  consumeCourseLifeline,
  purchaseCourseLifelines,
  type CourseLifelineState,
} from '../../lib/courseLifelines.js';
import { clampLifelineCount } from '../../lib/lifelineCap.js';
import {
  creditCoinOrder,
  isLegacyCoinOrderFor,
  LEGACY_COIN_PACKAGE,
  legacyCoinPackage,
  mapCoinPackage,
  rupeesToPaise,
  type CoinPackage,
} from '../../lib/coinOrders.js';
import { handleAiCreditWebhookEvent } from '../../lib/aiCredits.js';
import { demoRevenue, demoSocial, demoStats } from '../../lib/mentorshipDemo.js';
import { buildDemoOverlay, isMentorshipDemoRequest, markDemo } from '../../lib/mentorshipDemoRequest.js';
import { notifyWeeklyGraphChanged } from '../../lib/weeklyGraphNotify.js';
import { handleLifelineWebhookEvent } from './lifelinePurchase.js';
import { loadProgramVideoProgress } from '../../lib/programVideoProgress.js';
import { normalizeProofItems, storedProofItems } from '../../lib/taskProofItems.js';
import { loadSetLockedEpisodeIds as loadSetLockedEpisodeIdsRaw } from '../../lib/restrictedAccess.js';
import {
  courseSetupFormBlocks as courseSetupFormBlocksRaw, setupFormBlocks as setupFormBlocksRaw, SETUP_FORM_CODE, SETUP_FORM_REQUIRED,
} from '../../lib/ecommerceSetupForm.js';
import { isUnlockAllMember, UNLOCK_ALL_ACCESS } from '../../lib/unlockAllVideos.js';

// Members with unlock-all-videos on (lib/unlockAllVideos.ts) skip every video gate below.
const isWeeklyReportLocked: typeof isWeeklyReportLockedRaw = async (prisma: any, memberId: any, ...rest: any[]) =>
  (await isUnlockAllMember(prisma, memberId)) ? false : (isWeeklyReportLockedRaw as any)(prisma, memberId, ...rest);
const loadSetLockedEpisodeIds: typeof loadSetLockedEpisodeIdsRaw = async (prisma: any, memberId: any, ...rest: any[]) =>
  (await isUnlockAllMember(prisma, memberId)) ? new Set<string>() : (loadSetLockedEpisodeIdsRaw as any)(prisma, memberId, ...rest);
const courseSetupFormBlocks: typeof courseSetupFormBlocksRaw = async (prisma: any, memberId: any, ...rest: any[]) =>
  (await isUnlockAllMember(prisma, memberId)) ? false : (courseSetupFormBlocksRaw as any)(prisma, memberId, ...rest);
const setupFormBlocks: typeof setupFormBlocksRaw = async (prisma: any, memberId: any, ...rest: any[]) =>
  (await isUnlockAllMember(prisma, memberId)) ? false : (setupFormBlocksRaw as any)(prisma, memberId, ...rest);

// ─── Shared helpers ───────────────────────────────────────────────────────────

function ok(reply: FastifyReply, data: unknown, meta?: object) {
  return reply.send({ success: true, data, error: null, ...(meta && { meta }) });
}

function fail(reply: FastifyReply, status: number, message: string) {
  return reply.status(status).send({ success: false, data: null, error: { code: 'ERROR', message } });
}

function isEnrolled(status: string | null | undefined): boolean {
  return status === 'active' || status === 'completed';
}

async function logActivity(prisma: any, memberId: string, action: string, metadata?: Record<string, unknown>): Promise<void> {
  await prisma.activityLog.create({
    data: { userId: memberId, userType: 'member', action, metadata: metadata ?? null },
  }).catch(() => {});
}

// Per-process singleflight for member stats recomputation. Closes the
// race window where N concurrent /api/user/me requests all pass the
// Redis SET NX check before the throttle key materialises and each
// fires the full computeMemberStats backfill — previously 7 concurrent
// hits caused 4×7 = 28 INSERTs on tbt_activity_log for a single member.
// With the map, the first caller runs the compute and every other
// caller in the same tick awaits the same Promise.
const _recalcInflight = new Map<string, Promise<void>>();

// GET /api/user/streak caches each member's summary for 60 s (getMyStreakHandler).
// Both daily-activity readouts are cached per member for 60 s — the navbar streak
// (getMyStreakHandler) and the dashboard Tier Access tile (getMentorshipStatsHandler).
function invalidateStreakCache(redis: any, memberId: string) {
  void invalidateCache(redis ?? null, `streak:${memberId}`);
  void invalidateCache(redis ?? null, `mentorship:stats:${memberId}`);
}

// Program calendar for daily activity (lib/activityDays.ts). New ledger rows are
// dated on this calendar so a day boundary is local midnight, not UTC midnight.
const PROGRAM_TZ = resolveProgramTimezone(env.PROGRAM_TIMEZONE);
const ACTIVITY_DATE_SQL = `(NOW() AT TIME ZONE '${PROGRAM_TZ}')::DATE`;

// Catalog card totals. Task time is the admin-set tasks.estimated_minutes of the
// active tasks on a course's visible episodes — never the focus-timer setting.
const CATALOG_TASK_MINUTES_JOIN = `LEFT JOIN (
  SELECT ce.course_id, SUM(t.estimated_minutes)::int AS task_minutes
  FROM tasks t JOIN course_episodes ce ON ce.id = t.course_episode_id
  WHERE t.is_active = true AND ce.is_visible = true
  GROUP BY ce.course_id
) tk ON tk.course_id = c.id`;

// videoSeconds is null unless every visible episode has a known duration, so a
// card never shows a partial sum as the course total.
function catalogDurationTotals(r: any): { videoSeconds: number | null; taskMinutes: number | null } {
  const totalSecs = Number(r.total_secs ?? 0);
  const missing = Number(r.missing_secs_count ?? 0);
  const taskMinutes = r.task_minutes != null ? Number(r.task_minutes) : null;
  return {
    videoSeconds: totalSecs > 0 && missing === 0 ? totalSecs : null,
    taskMinutes: taskMinutes != null && taskMinutes > 0 ? taskMinutes : null,
  };
}

// `markActive` is true for real member activity (lesson/episode/challenge/
// assignment). A profile read (`GET /me`) passes false: viewing or refreshing
// the page must not stamp `lastActiveAt`, which drives the Health recency
// score. Reads and activity use separate singleflight/throttle keys so a
// profile view can never swallow a real activity recalc.
async function recalculateMemberStats(
  prisma: any,
  memberId: string,
  redis?: any,
  { markActive = true }: { markActive?: boolean } = {},
): Promise<void> {
  // Real activity can start or extend today's streak — drop the cached header
  // streak now (before the throttle below can return early) so the navbar flame
  // reflects it on the next GET /api/user/streak instead of up to 60 s later.
  if (markActive) invalidateStreakCache(redis, memberId);

  const flightKey = `${memberId}:${markActive ? 'activity' : 'view'}`;
  const existing = _recalcInflight.get(flightKey);
  if (existing) return existing;

  const promise = (async () => {
    // Throttle: at most once per minute per member across processes.
    // The in-memory map above handles the intra-process race; Redis
    // covers cross-instance calls and the 60-second re-run window.
    const throttleKey = markActive ? `stats:recalc:${memberId}` : `stats:recalc:view:${memberId}`;
    const allowed = await cacheNxSet(redis ?? null, throttleKey, 60);
    if (!allowed) return;

    try {
      // Points + streak now come from the single `tbt_activity_log`
      // source of truth (see lib/tbtStats.ts). The helper lazily
      // backfills workshop/challenge/assignment/course_xp events into
      // the ledger, so this endpoint and the TBT Points screen always
      // agree.
      const { totalPoints, currentStreak } = await computeMemberStats(prisma, memberId);

      // Health score still uses episode-completion ratio + recency (not
      // point-based), so keep its own light-weight query.
      const [
        totalWorkshopEpisodes,
        completedWorkshopEpisodes,
        completedCourseEpisodes,
        totalCourseEpisodes,
        member,
      ] = await Promise.all([
        prisma.memberEpisodeProgress.count({ where: { memberId } }),
        prisma.memberEpisodeProgress.count({ where: { memberId, isCompleted: true } }),
        (prisma as any).courseEpisodeProgress.count({ where: { memberId, completed: true } }).catch(() => 0),
        (prisma as any).courseEpisodeProgress.count({ where: { memberId } }).catch(() => 0),
        prisma.member.findUnique({ where: { id: memberId }, select: { lastActiveAt: true, totalPoints: true, currentStreak: true, healthScore: true } }),
      ]);

      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const lastActive = member?.lastActiveAt ? new Date((member.lastActiveAt as Date).getTime()) : null;
      const lastActiveDay = lastActive ? new Date(lastActive.getFullYear(), lastActive.getMonth(), lastActive.getDate()) : null;
      const daysSinceActive = lastActiveDay ? Math.floor((today.getTime() - lastActiveDay.getTime()) / 86_400_000) : 999;
      const recencyScore = daysSinceActive === 0 ? 40 : daysSinceActive <= 1 ? 35 : daysSinceActive <= 3 ? 25 : daysSinceActive <= 7 ? 15 : daysSinceActive <= 30 ? 5 : 0;
      const totalEpisodes = (totalWorkshopEpisodes as number) + (totalCourseEpisodes as number);
      const completedEpisodes = (completedWorkshopEpisodes as number) + (completedCourseEpisodes as number);
      const completionScore = totalEpisodes > 0 ? Math.round((completedEpisodes / totalEpisodes) * 40) : 0;
      const streakScore = Math.min(20, currentStreak);
      const healthScore = recencyScore + completionScore + streakScore;

      await prisma.member.update({
        where: { id: memberId },
        data: { totalPoints, currentStreak, healthScore, ...(markActive ? { lastActiveAt: now } : {}) },
      });
      // Invalidate the /me cache whenever real activity happens OR whenever
      // the computed stats differ from what was previously stored — ensures the
      // profile page never shows a stale streak/health even for view-only recalcs.
      const statsChanged = totalPoints !== Number(member?.totalPoints ?? 0)
        || currentStreak !== (member?.currentStreak ?? 0)
        || healthScore !== (member?.healthScore ?? 0);
      if (markActive || statsChanged) await invalidateCache(redis ?? null, `me:${memberId}`);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[recalculateMemberStats] failed for member=${memberId}:`, err);
    }
  })();

  _recalcInflight.set(flightKey, promise);
  promise.finally(() => _recalcInflight.delete(flightKey));
  return promise;
}

function parseUserAgent(ua: string | undefined | null): {
  browser: string;
  os: string;
  deviceType: 'desktop' | 'mobile' | 'tablet';
} {
  if (!ua) return { browser: 'Unknown', os: 'Unknown', deviceType: 'desktop' };

  let deviceType: 'desktop' | 'mobile' | 'tablet' = 'desktop';
  if (/ipad|tablet|android(?!.*mobile)/i.test(ua)) deviceType = 'tablet';
  else if (/mobile|iphone|ipod|android|blackberry|windows phone/i.test(ua)) deviceType = 'mobile';

  let os = 'Unknown';
  if (/windows/i.test(ua)) os = 'Windows';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/macintosh|mac os x/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Unknown';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/samsungbrowser/i.test(ua)) browser = 'Samsung';
  else if (/firefox\//i.test(ua)) browser = 'Firefox';
  else if (/chrome\//i.test(ua)) browser = 'Chrome';
  else if (/safari\//i.test(ua)) browser = 'Safari';

  return { browser, os, deviceType };
}

// ─── Profile ─────────────────────────────────────────────────────────────────

export async function getMeHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const meKey = `me:${request.memberId}`;
  const cachedMe = await cacheGet<Record<string, unknown>>(redis, meKey);
  if (cachedMe) return ok(reply, cachedMe);

  // Fire-and-forget: refresh stats in the background so the response is not
  // blocked by 7 sequential INSERT statements on every 5-minute cache miss.
  // Stats (totalPoints, currentStreak, healthScore) are at most 60 s stale
  // (the per-member throttle window). If they change, recalc invalidates the
  // me: cache key and the next request picks up the updated values.
  void recalculateMemberStats(request.server.prisma, request.memberId!, redis ?? undefined, { markActive: false });

  // Tiers and ui-strings are global (not per-member) — cache them for 10 minutes so they
  // don't re-query on every 5-min /me cache miss for every member simultaneously.
  const [allTiers, uiStrings] = await Promise.all([
    cacheGetOrCompute<{ tierNumber: number; label: string; unlockConditionText: string | null }[]>(
      redis, 'global:tiers', 600,
      () => request.server.prisma.tier.findMany({
        where: { isActive: true },
        orderBy: { tierNumber: 'asc' },
        select: { tierNumber: true, label: true, unlockConditionText: true },
      }),
    ),
    cacheGetOrCompute<Record<string, unknown> | null>(
      redis, 'global:ui-strings', 600,
      () => request.server.prisma.uiStrings.findFirst() as any,
    ),
  ]);

  const [member] = await Promise.all([
    request.server.prisma.member.findUnique({
      where: { id: request.memberId },
      select: {
        id: true,
        memberId: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        dob: true,
        profilePhotoUrl: true,
        avatarGradient: true,
        currentTier: true,
        membershipPlan: true,
        city: true,
        state: true,
        businessName: true,
        businessType: true,
        businessAddress: true,
        businessEstablishedOn: true,
        productServiceType: true,
        annualTurnover: true,
        goalAfter90Days: true,
        gstNumber: true,
        industry: true,
        role: true,
        teamSize: true,
        registeredOffice: true,
        targetNetworkDescription: true,
        totalPoints: true,
        currentStreak: true,
        healthScore: true,
        notificationPrefs: true,
        batchId: true,
        lastActiveAt: true,
        status: true,
        verificationStatus: true,
        onboardingCompleted: true,
        onboardingSubmittedAt: true,
        onboardingReviewNote: true,
        displayBadges: {
          select: {
            badge: { select: { id: true, label: true, color: true, bgColor: true } },
          },
        },
        subscriptions: {
          where: { status: 'active' },
          orderBy: { endsAt: 'desc' },
          take: 1,
          select: { status: true, startsAt: true, endsAt: true },
        },
      },
    }),
  ]);

  if (!member) return fail(reply, 404, 'Member not found');

  // Accounts made by the /home sign-in see Courses and Community only (lib/homeMember.ts).
  const signupSource = await request.server.prisma
    .$queryRawUnsafe<Array<{ signup_source: string | null }>>(
      `SELECT signup_source FROM members WHERE id = $1::uuid`, request.memberId,
    )
    .then((r) => r[0]?.signup_source ?? null)
    .catch(() => null);
  // A /home account opens Mentorship once it attended all 3 ZRM days (or gets a batch / is approved).
  const zrmAttended = needsZrmAttendance({ ...(member as any), signupSource })
    ? await zrmAttendedAllDays(request.server.prisma as any, phoneLookupVariants((member as any).phone ?? '')).catch((err) => {
        request.log.warn({ err }, 'ZRM attendance lookup failed');
        return false;
      })
    : false;
  const courseOnly = isCourseOnlyMember({ ...(member as any), signupSource, zrmAttended });

  // Profile shows the same streak as the navbar and Dashboard (loadStreakSummary).
  const streak = await loadStreakSummary(request.server.prisma, redis, request.memberId!).catch(() => null);

  const activeSub = member.subscriptions[0] ?? null;
  const memberTier = member.currentTier ?? 1;

  const tiers = allTiers.map((t) => ({
    tierNumber: t.tierNumber,
    label: t.label,
    status: t.tierNumber <= memberTier ? 'unlocked' : 'locked',
    unlockConditionText: t.tierNumber <= memberTier ? null : (t.unlockConditionText ?? null),
  }));

  const personalLabel = uiStrings?.profilePersonalLabel ?? 'Personal Details';
  const subscriptionLabel = uiStrings?.profileSubscriptionLabel ?? 'Subscription';
  const tiersLabel = uiStrings?.profileTiersLabel ?? 'Tier Access';

  const sections = [
    {
      id: 'personal',
      label: personalLabel,
      fields: ['firstName', 'lastName', 'email', 'phone', 'dob', 'city', 'state', 'businessName'],
      fieldLabels: {
        firstName: uiStrings?.profileFirstNameLabel ?? 'First Name',
        lastName: uiStrings?.profileLastNameLabel ?? 'Last Name',
        email: uiStrings?.profileEmailLabel ?? 'Email',
        phone: uiStrings?.profilePhoneLabel ?? 'Phone',
        dob: uiStrings?.profileDobLabel ?? 'Date of Birth',
        city: 'City',
        state: 'State',
        businessName: 'Business Name',
      },
    },
    {
      id: 'subscription',
      label: subscriptionLabel,
      fields: ['startDate', 'endDate'],
      fieldLabels: {
        startDate: uiStrings?.profileSubStartLabel ?? 'Start Date',
        endDate: uiStrings?.profileSubEndLabel ?? 'End Date',
      },
    },
    { id: 'tiers', label: tiersLabel, fields: [] as string[], fieldLabels: {} },
  ];

  // Fire-and-forget: update device session + detect multiple concurrent devices
  // Throttled via Redis NX key to skip tracking if already tracked in the last 5 minutes
  const sessionDeviceId = request.headers['x-device-id'] as string | undefined;
  if (sessionDeviceId) {
    const prisma = request.server.prisma;
    const mId = request.memberId!;
    const ip = request.ip;
    const ua = request.headers['user-agent'] as string | undefined;
    void (async () => {
      const trackKey = `session-tracked:${mId}:${sessionDeviceId}`;
      const shouldTrack = await cacheNxSet(redis, trackKey, 300);
      if (!shouldTrack) return;

      const existing = await prisma.memberSession.findFirst({ where: { memberId: mId, deviceId: sessionDeviceId }, select: { id: true } }).catch(() => null);
      if (existing) {
        await prisma.memberSession.update({ where: { id: existing.id }, data: { lastActiveAt: new Date(), ipAddress: ip, userAgent: ua } }).catch(() => {});
      } else {
        await (prisma.memberSession.create as any)({ data: { memberId: mId, deviceId: sessionDeviceId, ipAddress: ip, userAgent: ua } }).catch(() => {});
      }
      // Check for >2 concurrent devices in the last hour; log once per hour to avoid flooding
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
      const [recentSessions, recentLog] = await Promise.all([
        prisma.memberSession.findMany({ where: { memberId: mId, lastActiveAt: { gt: oneHourAgo } }, select: { deviceId: true } }),
        prisma.securityLog.findFirst({ where: { memberId: mId, eventType: 'MULTIPLE_DEVICES', createdAt: { gt: oneHourAgo } }, select: { id: true } }),
      ]).catch(() => [[], null] as any);
      const uniqueDevices = new Set((recentSessions as any[]).map((s: any) => s.deviceId).filter(Boolean));
      if (!recentLog && uniqueDevices.size > 2) {
        await (prisma.securityLog.create as any)({
          data: { memberId: mId, eventType: 'MULTIPLE_DEVICES', metadata: { deviceCount: uniqueDevices.size, devices: Array.from(uniqueDevices), ipAddress: ip } },
        }).catch(() => {});
      }
    })().catch(() => {});
  }

  const mePayload = {
    id: member.id,
    memberId: (member as any).memberId ?? null,
    name: [member.firstName, member.lastName].filter(Boolean).join(' '),
    firstName: member.firstName,
    lastName: member.lastName ?? null,
    email: member.email,
    phone: member.phone,
    dob: member.dob ? member.dob.toISOString().split('T')[0] : null,
    avatarUrl: member.profilePhotoUrl ?? null,
    avatarGradient: member.avatarGradient ?? null,
    currentTier: memberTier,
    membershipPlan: member.membershipPlan,
    city: member.city ?? null,
    state: member.state ?? null,
    businessName: member.businessName ?? null,
    businessType: (member as any).businessType ?? null,
    businessAddress: (member as any).businessAddress ?? null,
    businessEstablishedOn: (member as any).businessEstablishedOn
      ? (member as any).businessEstablishedOn.toISOString().split('T')[0]
      : null,
    productServiceType: (member as any).productServiceType ?? null,
    annualTurnover: (member as any).annualTurnover ?? null,
    goalAfter90Days: (member as any).goalAfter90Days ?? null,
    gstNumber: (member as any).gstNumber ?? null,
    industry: (member as any).industry ?? null,
    role: (member as any).role ?? null,
    teamSize: (member as any).teamSize ?? null,
    registeredOffice: (member as any).registeredOffice ?? null,
    targetNetworkDescription: (member as any).targetNetworkDescription ?? null,
    batchId: member.batchId ?? null,
    lastActiveAt: (member as any).lastActiveAt
      ? (member as any).lastActiveAt.toISOString()
      : null,
    status: (member as any).status,
    verificationStatus: (member as any).verificationStatus,
    onboardingCompleted: (member as any).onboardingCompleted,
    onboardingSubmittedAt: (member as any).onboardingSubmittedAt
      ? (member as any).onboardingSubmittedAt.toISOString()
      : null,
    onboardingReviewNote: (member as any).onboardingReviewNote ?? null,
    courseOnly,
    // Converted /home user: Courses and Community stay open while pending (web SubscriptionGate).
    keepCourses: keepsCourseAccess({ signupSource, status: (member as any).status }),
    totalPoints: member.totalPoints,
    currentStreak: streak?.currentStreak ?? member.currentStreak,
    healthScore: member.healthScore,
    notificationPrefs: (member.notificationPrefs as any) ?? { email: true, push: true, sms: true },
    badges: member.displayBadges.map((db) => db.badge),
    subscription: activeSub
      ? {
          startDate: activeSub.startsAt.toISOString().split('T')[0],
          endDate: activeSub.endsAt.toISOString().split('T')[0],
          status: activeSub.status,
        }
      : null,
    tiers,
    sections,
    saveLabel: uiStrings?.profileSaveLabel ?? 'Save Changes',
    signOutLabel: uiStrings?.profileSignOutLabel ?? 'Sign Out',
  };
  void cacheSet(redis, meKey, mePayload, 300);
  return ok(reply, mePayload);
}

export async function updateMeHandler(request: FastifyRequest, reply: FastifyReply) {
  const body = request.body as Record<string, unknown>;
  const {
    firstName, lastName, phone, dob, city, state, businessName,
    // Extended business + personal fields (2026-07-28) — previously
    // several of these were sent by the mobile edit sheet and silently
    // dropped here; picking them up so the sheet actually persists.
    industry, businessType, businessAddress, businessEstablishedOn,
    productServiceType, annualTurnover, goalAfter90Days, gstNumber,
    role, teamSize, registeredOffice, targetNetworkDescription,
  } = body as {
    firstName?: string; lastName?: string; phone?: string;
    dob?: string | null; city?: string | null; state?: string | null;
    businessName?: string | null; industry?: string | null;
    businessType?: string | null; businessAddress?: string | null;
    businessEstablishedOn?: string | null; productServiceType?: string | null;
    annualTurnover?: string | null; goalAfter90Days?: string | null;
    gstNumber?: string | null; role?: string | null; teamSize?: string | null;
    registeredOffice?: string | null; targetNetworkDescription?: string | null;
  };

  const data: Record<string, unknown> = {};
  if (firstName?.trim()) data.firstName = firstName.trim();
  if (lastName !== undefined) data.lastName = lastName?.trim() || null;
  if (phone?.trim()) data.phone = phone.trim();
  if (dob !== undefined) data.dob = dob ? new Date(dob) : null;
  if (city !== undefined) data.city = city?.trim() || null;
  if (state !== undefined) data.state = state?.trim() || null;
  if (businessName !== undefined) data.businessName = businessName?.trim() || null;
  if (industry !== undefined) data.industry = industry?.trim() || null;
  if (businessType !== undefined) data.businessType = businessType?.trim() || null;
  if (businessAddress !== undefined) data.businessAddress = businessAddress?.trim() || null;
  if (businessEstablishedOn !== undefined) {
    data.businessEstablishedOn = businessEstablishedOn ? new Date(businessEstablishedOn) : null;
  }
  if (productServiceType !== undefined) data.productServiceType = productServiceType?.trim() || null;
  if (annualTurnover !== undefined) data.annualTurnover = annualTurnover?.trim() || null;
  if (goalAfter90Days !== undefined) data.goalAfter90Days = goalAfter90Days?.trim() || null;
  if (gstNumber !== undefined) data.gstNumber = gstNumber?.trim() || null;
  if (role !== undefined) data.role = role?.trim() || null;
  if (teamSize !== undefined) data.teamSize = teamSize?.trim() || null;
  if (registeredOffice !== undefined) data.registeredOffice = registeredOffice?.trim() || null;
  if (targetNetworkDescription !== undefined) {
    data.targetNetworkDescription = targetNetworkDescription?.trim() || null;
  }

  if (Object.keys(data).length === 0) return fail(reply, 400, 'No fields to update');

  const member = await request.server.prisma.member.update({
    where: { id: request.memberId },
    data,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      dob: true,
      profilePhotoUrl: true,
      avatarGradient: true,
    },
  });

  void invalidateCache(request.server.redis ?? null, `me:${request.memberId}`);
  if (businessType !== undefined || productServiceType !== undefined) {
    void invalidateMemberModuleAccess(request.server.redis ?? null, request.memberId!);
  }

  return ok(reply, {
    ...member,
    dob: member.dob ? member.dob.toISOString().split('T')[0] : null,
    avatarUrl: member.profilePhotoUrl ?? null,
  });
}

// ─── Courses (user-facing, published only) ────────────────────────────────────

export async function listUserCourseCategories(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const cacheKey = 'courses:categories:v1';
  const cached = await cacheGet<any[]>(redis, cacheKey);
  if (cached) return ok(reply, cached);

  const categories = await request.server.prisma.category.findMany({
    where: { courses: { some: { isPublished: true } } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  });
  void cacheSet(redis, cacheKey, categories, 300);
  return ok(reply, categories);
}

export async function listCourseModuleTabsHandler(request: FastifyRequest, reply: FastifyReply) {
  // Filter module tabs by the member's business type so only tabs with
  // at least one tagged course are shown. NULL/empty applicable_business_types
  // means the course is visible to all business types.
  const memberRows = await request.server.prisma.$queryRawUnsafe<{ business_type: string | null }[]>(
    `SELECT business_type FROM members WHERE id = $1::uuid`, request.memberId,
  ).catch(() => []);
  const businessType = memberRows[0]?.business_type ?? null;

  const params: any[] = [];
  let btFilter = '';
  if (businessType) {
    params.push(businessType);
    btFilter = `AND (applicable_business_types IS NULL OR applicable_business_types = '{}' OR $1 = ANY(applicable_business_types))`;
  }

  const rows = await request.server.prisma.$queryRawUnsafe<{ module: string }[]>(
    `SELECT DISTINCT module
     FROM courses
     WHERE module IS NOT NULL AND is_published = true AND is_active = true ${btFilter}
     ORDER BY module`,
    ...params,
  ).catch(() => [] as { module: string }[]);
  return ok(reply, rows.map(r => ({ title: r.module })));
}

export async function listUserCoursesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { page = 1, limit = 24, search, level, sort, category, moduleTitle, modules, courseType } = request.query as {
    page?: number;
    limit?: number;
    search?: string;
    level?: string;
    sort?: string;
    category?: string;
    moduleTitle?: string;
    modules?: string | string[];
    courseType?: string;
  };
  const moduleArr = modules ? (Array.isArray(modules) ? modules : [modules]) : null;

  const redis = request.server.redis ?? null;

  // Only cache non-search requests (search results vary per query and are rare)
  const canCache = !search?.trim();
  const catalogKey = canCache
    ? `courses:catalog:v5:${page}:${limit}:${sort ?? ''}:${category ?? ''}:${level ?? ''}:${moduleTitle ?? ''}:${moduleArr ? moduleArr.slice().sort().join(',') : ''}:${courseType ?? ''}`
    : null;

  type CatalogEntry = {
    id: string; title: string; slug: string; description: string | null;
    thumbnailUrl: string | null; level: string | null; durationHours: number | null;
    durationDisplay: string | null; taskDurationDisplay: string | null; price: number | null; isPublished: boolean;
    videoSeconds: number | null; taskMinutes: number | null;
    isFeatured: boolean; createdAt: Date; xpPerEpisode: number;
    instructor: any; module: string | null; requiredTier: number;
    applicableBusinessTypes: string[] | null;
    batchVisibilityIds: string[];
    _count: { lessons: number; enrollments: number };
  };
  type CatalogCache = { entries: CatalogEntry[]; total: number };

  let catalogEntries: CatalogEntry[] | null = null;
  let total = 0;

  if (catalogKey) {
    // Singleflight: all concurrent cache misses for the same catalog key share one DB round-trip.
    // TTL raised to 300s to reduce stampede frequency under real traffic.
    const result = await cacheGetOrCompute<CatalogCache>(redis, catalogKey, 300, async () => {
      // Fix B: single raw-SQL round-trip replaces count + findMany + modRows (3 → 1).
      const sqlParams: any[] = [];
      const conditions: string[] = ['c.is_published = true', 'c.is_active = true'];
      if (level) { sqlParams.push(level); conditions.push(`c.level = $${sqlParams.length}`); }
      if (category) { sqlParams.push(category); conditions.push(`c.category_id = $${sqlParams.length}::uuid`); }
      if (moduleTitle) { sqlParams.push(moduleTitle); conditions.push(`c.module = $${sqlParams.length}`); }
      if (moduleArr && moduleArr.length > 0) { sqlParams.push(moduleArr); conditions.push(`c.module = ANY($${sqlParams.length})`); }
      if (courseType === 'mentorship' || courseType === 'mini_course') { sqlParams.push(courseType); conditions.push(`c.course_type = $${sqlParams.length}`); }

      const orderClause = sort === 'popular'
        ? 'COALESCE(enr.enrollment_count, 0) DESC, c.is_featured DESC, c.created_at DESC'
        : 'c.is_featured DESC, c.created_at DESC';

      sqlParams.push(Number(limit));
      const limitParam = sqlParams.length;
      sqlParams.push((Number(page) - 1) * Number(limit));
      const offsetParam = sqlParams.length;

      const catalogSql = `
        SELECT
          c.id, c.title, c.slug, c.description, c.thumbnail_url, c.level,
          c.duration_hours, c.price, c.is_published, c.is_featured, c.created_at,
          c.xp_per_episode, c.module, c.required_tier, c.applicable_business_types, c.batch_visibility_ids,
          COALESCE(c.course_type, 'mentorship') AS course_type,
          a.id AS creator_id, a.full_name AS creator_full_name,
          a.profile_photo_url AS creator_profile_photo_url, a.designation AS creator_designation,
          COALESCE(ea.episode_count, 0)::int AS lesson_count,
          COALESCE(ea.total_secs, 0)::bigint AS total_secs,
          COALESCE(ea.total_timer_secs, 0)::bigint AS total_timer_secs,
          COALESCE(ea.missing_secs_count, 0)::int AS missing_secs_count, tk.task_minutes,
          COALESCE(enr.enrollment_count, 0)::int AS enrollment_count,
          COUNT(*) OVER () AS total_count
        FROM courses c
        LEFT JOIN admins a ON a.id = c.created_by
        LEFT JOIN (
          SELECT course_id, COUNT(*)::int AS episode_count,
                 SUM(COALESCE(duration_seconds, 0))::bigint AS total_secs,
                 SUM(COALESCE(timer_seconds, 0))::bigint AS total_timer_secs,
                 COUNT(*) FILTER (WHERE COALESCE(duration_seconds, 0) <= 0)::int AS missing_secs_count
          FROM course_episodes WHERE is_visible = true GROUP BY course_id
        ) ea ON ea.course_id = c.id
        ${CATALOG_TASK_MINUTES_JOIN}
        LEFT JOIN (
          SELECT course_id, COUNT(*)::int AS enrollment_count
          FROM course_enrollments GROUP BY course_id
        ) enr ON enr.course_id = c.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY ${orderClause}
        LIMIT $${limitParam} OFFSET $${offsetParam}
      `;

      const rows = await request.server.prisma.$queryRawUnsafe<any[]>(catalogSql, ...sqlParams)
        .catch(() => [] as any[]);

      const courseTotal = rows.length > 0 ? Number(rows[0].total_count) : 0;

      const entries: CatalogEntry[] = rows.map((r: any) => {
        const episodeCount = Number(r.lesson_count);
        const totalSecs = Number(r.total_secs);
        const storedHours = r.duration_hours ? Number(r.duration_hours) : null;
        const durationHours = totalSecs > 0 ? Math.round(totalSecs / 360) / 10 : storedHours;
        let durationDisplay: string | null = null;
        if (totalSecs > 0) {
          const mins = Math.ceil(totalSecs / 60);
          durationDisplay = mins < 60 ? `${mins}m` : `${Math.round(mins / 6) / 10}h`;
        } else if (storedHours && storedHours > 0) {
          durationDisplay = `${storedHours}h`;
        }
        const totalTimerSecs = Number(r.total_timer_secs);
        let taskDurationDisplay: string | null = null;
        if (totalTimerSecs > 0) {
          const tmins = Math.ceil(totalTimerSecs / 60);
          taskDurationDisplay = tmins < 60 ? `${tmins}m` : `${Math.round(tmins / 6) / 10}h`;
        }
        const creator = r.creator_id ? {
          id: r.creator_id, fullName: r.creator_full_name,
          profilePhotoUrl: r.creator_profile_photo_url, designation: r.creator_designation,
        } : null;
        return {
          id: r.id, title: r.title, slug: r.slug, description: r.description,
          thumbnailUrl: r.thumbnail_url, level: r.level, durationHours, durationDisplay, taskDurationDisplay,
          price: r.price ? Number(r.price) : null, isPublished: r.is_published,
          isFeatured: r.is_featured, createdAt: r.created_at, xpPerEpisode: r.xp_per_episode ?? 10,
          instructor: creator, module: r.module ?? null, requiredTier: Number(r.required_tier ?? 1),
          applicableBusinessTypes: (r.applicable_business_types as string[] | null) ?? null,
          batchVisibilityIds: (r.batch_visibility_ids as string[] | null) ?? [],
          courseType: (r.course_type as string) ?? 'mentorship',
          _count: { lessons: episodeCount, enrollments: Number(r.enrollment_count) },
          ...catalogDurationTotals(r),
        };
      });

      return { entries, total: courseTotal };
    });
    catalogEntries = result.entries;
    total = result.total;
  }

  if (!catalogEntries) {
    // search-only path: canCache=false → catalogKey=null → no singleflight needed
    // Search path: same single-query approach (no caching since results vary by query string).
    const searchTerm = search?.trim() ?? '';
    const searchParams: any[] = [];
    const searchConds: string[] = ['c.is_published = true', 'c.is_active = true'];
    if (searchTerm) {
      searchParams.push(`%${searchTerm}%`);
      const p = searchParams.length;
      searchConds.push(`(c.title ILIKE $${p} OR c.description ILIKE $${p})`);
    }
    if (moduleArr && moduleArr.length > 0) { searchParams.push(moduleArr); searchConds.push(`c.module = ANY($${searchParams.length})`); }
    if (courseType === 'mentorship' || courseType === 'mini_course') { searchParams.push(courseType); searchConds.push(`c.course_type = $${searchParams.length}`); }
    searchParams.push(Number(limit));
    const searchLimit = searchParams.length;
    searchParams.push((Number(page) - 1) * Number(limit));
    const searchOffset = searchParams.length;

    const searchSql = `
      SELECT
        c.id, c.title, c.slug, c.description, c.thumbnail_url, c.level,
        c.duration_hours, c.price, c.is_published, c.is_featured, c.created_at,
        c.xp_per_episode, c.module, c.required_tier, c.applicable_business_types, c.batch_visibility_ids,
        COALESCE(c.course_type, 'mentorship') AS course_type,
        a.id AS creator_id, a.full_name AS creator_full_name,
        a.profile_photo_url AS creator_profile_photo_url, a.designation AS creator_designation,
        COALESCE(ea.episode_count, 0)::int AS lesson_count,
        COALESCE(ea.total_secs, 0)::bigint AS total_secs,
        COALESCE(ea.total_timer_secs, 0)::bigint AS total_timer_secs,
        COALESCE(ea.missing_secs_count, 0)::int AS missing_secs_count, tk.task_minutes,
        COALESCE(enr.enrollment_count, 0)::int AS enrollment_count,
        COUNT(*) OVER () AS total_count
      FROM courses c
      LEFT JOIN admins a ON a.id = c.created_by
      LEFT JOIN (
        SELECT course_id, COUNT(*)::int AS episode_count,
               SUM(COALESCE(duration_seconds, 0))::bigint AS total_secs,
               SUM(COALESCE(timer_seconds, 0))::bigint AS total_timer_secs,
               COUNT(*) FILTER (WHERE COALESCE(duration_seconds, 0) <= 0)::int AS missing_secs_count
        FROM course_episodes WHERE is_visible = true GROUP BY course_id
      ) ea ON ea.course_id = c.id
      ${CATALOG_TASK_MINUTES_JOIN}
      LEFT JOIN (
        SELECT course_id, COUNT(*)::int AS enrollment_count
        FROM course_enrollments GROUP BY course_id
      ) enr ON enr.course_id = c.id
      WHERE ${searchConds.join(' AND ')}
      ORDER BY c.is_featured DESC, c.created_at DESC
      LIMIT $${searchLimit} OFFSET $${searchOffset}
    `;

    const searchRows = await request.server.prisma.$queryRawUnsafe<any[]>(searchSql, ...searchParams)
      .catch(() => [] as any[]);
    total = searchRows.length > 0 ? Number(searchRows[0].total_count) : 0;

    catalogEntries = searchRows.map((r: any) => {
      const episodeCount = Number(r.lesson_count);
      const totalSecs = Number(r.total_secs);
      const storedHours = r.duration_hours ? Number(r.duration_hours) : null;
      const durationHours = totalSecs > 0 ? Math.round(totalSecs / 360) / 10 : storedHours;
      let durationDisplay: string | null = null;
      if (totalSecs > 0) {
        const mins = Math.ceil(totalSecs / 60);
        durationDisplay = mins < 60 ? `${mins}m` : `${Math.round(mins / 6) / 10}h`;
      } else if (storedHours && storedHours > 0) {
        durationDisplay = `${storedHours}h`;
      }
      const totalTimerSecs = Number(r.total_timer_secs);
      let taskDurationDisplay: string | null = null;
      if (totalTimerSecs > 0) {
        const tmins = Math.ceil(totalTimerSecs / 60);
        taskDurationDisplay = tmins < 60 ? `${tmins}m` : `${Math.round(tmins / 6) / 10}h`;
      }
      const creator = r.creator_id ? {
        id: r.creator_id, fullName: r.creator_full_name,
        profilePhotoUrl: r.creator_profile_photo_url, designation: r.creator_designation,
      } : null;
      return {
        id: r.id, title: r.title, slug: r.slug, description: r.description,
        thumbnailUrl: r.thumbnail_url, level: r.level, durationHours, durationDisplay, taskDurationDisplay,
        price: r.price ? Number(r.price) : null, isPublished: r.is_published,
        isFeatured: r.is_featured, createdAt: r.created_at, xpPerEpisode: r.xp_per_episode ?? 10,
        instructor: creator, module: r.module ?? null, requiredTier: Number(r.required_tier ?? 1),
        applicableBusinessTypes: (r.applicable_business_types as string[] | null) ?? null,
        batchVisibilityIds: (r.batch_visibility_ids as string[] | null) ?? [],
        courseType: (r.course_type as string) ?? 'mentorship',
        _count: { lessons: episodeCount, enrollments: Number(r.enrollment_count) },
        ...catalogDurationTotals(r),
      };
    });
  }

  // Overlay per-member access — cached per member, TTL 60s.
  // courseAccess changes only when an admin grants/revokes access; 60s stale window is acceptable.
  // Cache is invalidated in courses/controller.ts on grant, revoke, and payment approval.
  const courseIds = catalogEntries.map((c) => c.id);
  const accessKey = `courses:access:${request.memberId}`;
  type AccessRow = { courseId: string; isActive: boolean; accessType: string; expiresAt: Date | null };
  const accessRecords = courseIds.length
    ? await cacheGetOrCompute<AccessRow[]>(redis, accessKey, 60, () =>
        (request.server.prisma as any).courseAccess.findMany({
          where: { memberId: request.memberId },
          select: { courseId: true, isActive: true, accessType: true, expiresAt: true },
        }).catch(() => [] as AccessRow[])
      )
    : [];
  const accessMap = new Map((accessRecords as any[]).map((a: any) => [a.courseId, a]));
  const unlockAll = await isUnlockAllMember(request.server.prisma, request.memberId);

  let data = catalogEntries.map((c) => ({
    ...c,
    hasAccess: unlockAll || isAccessValid(accessMap.get(c.id) ?? null),
  }));

  // CP-04/CP-13: Compute per-member personalization context (member override takes priority)
  let personalizationState: 'program' | 'direct' | 'new' = 'new';
  let allowedModules: string[] = [];
  let programName: string | null = null;

  // v3: added businessCategories + batchId for CV-04 admin-assigned category filter
  const personKey = `courses:personalization:v3:${request.memberId}`;
  type PersonCtx = { state: 'program' | 'direct' | 'new'; modules: string[]; name: string | null; sourceType: 'member_override' | 'program' | 'none'; memberTier: number; businessType: string | null; businessCategories: string[]; batchId: string | null };
  const personCtx = await cacheGetOrCompute<PersonCtx>(redis, personKey, 60, async () => {
    // Fetch batch_id + allowed_modules + current_tier + business_type + business_categories in one call
    const memberRows = await request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT m.batch_id, s.allowed_modules, m.current_tier, m.business_type, COALESCE(mbp.business_categories, '[]'::jsonb) AS business_categories
       FROM members m
       LEFT JOIN member_module_settings s ON s.member_id = m.id
       LEFT JOIN member_business_profiles mbp ON mbp.member_id = m.id
       WHERE m.id = $1::uuid`,
      request.memberId
    ).catch(() => []);
    const memberRow = memberRows[0];
    const memberTier = Number(memberRow?.current_tier ?? 1);
    const businessType: string | null = memberRow?.business_type ?? null;
    const businessCategories: string[] = (memberRow?.business_categories as string[] | null) ?? [];
    const batchId: string | null = memberRow?.batch_id ?? null;

    // CP-11: member-level override takes priority over program
    const memberModuleOverride = memberRow?.allowed_modules;
    if (memberModuleOverride !== null && memberModuleOverride !== undefined) {
      const parsed: string[] = Array.isArray(memberModuleOverride)
        ? memberModuleOverride
        : JSON.parse(memberModuleOverride);
      const overrideState: PersonCtx['state'] = parsed.length > 0 ? 'program' : 'direct';
      return { state: overrideState, modules: parsed, name: null, sourceType: 'member_override' as const, memberTier, businessType, businessCategories, batchId };
    }

    if (memberRow?.batch_id) {
      const batchRow = await request.server.prisma.$queryRawUnsafe<any[]>(
        `SELECT b.program_id::text, p.name, p.allowed_modules
         FROM batches b
         LEFT JOIN programs p ON p.id = b.program_id
         WHERE b.id = $1::uuid`,
        memberRow.batch_id
      ).catch(() => []);
      const b = batchRow[0];
      if (b) {
        const raw = b.allowed_modules;
        const mods: string[] = Array.isArray(raw) ? raw : (raw ? JSON.parse(raw) : []);
        if (mods.length > 0) {
          return { state: 'program' as const, modules: mods, name: b.name ?? null, sourceType: 'program' as const, memberTier, businessType, businessCategories, batchId };
        }
      }
      return { state: 'direct' as const, modules: [], name: null, sourceType: 'none' as const, memberTier, businessType, businessCategories, batchId };
    }

    const anyAccess = await (request.server.prisma as any).courseAccess.findFirst({
      where: { memberId: request.memberId, isActive: true },
      select: { id: true },
    }).catch(() => null);
    return anyAccess
      ? { state: 'direct' as const, modules: [], name: null, sourceType: 'none' as const, memberTier, businessType, businessCategories, batchId }
      : { state: 'new' as const, modules: [], name: null, sourceType: 'none' as const, memberTier, businessType, businessCategories, batchId };
  });

  personalizationState = personCtx.state;
  allowedModules = personCtx.modules;
  programName = personCtx.name;

  // Mentorship module selection (lib/mentorshipModules.ts). Once a member has
  // chosen, the catalog is filtered server-side to their effective modules —
  // the client never receives courses from modules they did not select.
  // Fail closed: if the selection cannot be read, refuse rather than return
  // every module.
  let moduleAccess: ModuleAccess;
  try {
    moduleAccess = await loadMemberModuleAccess(request.server.prisma, redis, request.memberId!);
  } catch (err) {
    request.log.error({ err }, 'mentorship module access lookup failed');
    return fail(reply, 503, 'Could not load your mentorship modules');
  }
  if (moduleAccess.selection !== null || moduleAccess.businessTypeDerived) {
    // Filter catalog for both explicit selection and business_type-derived access —
    // members should only see courses in their module regardless of how access was set.
    // A course an admin granted (active CourseAccess) always stays, as it does on
    // the course detail and content endpoints.
    const beforeModuleFilter = data.length;
    data = data.filter((c) => c.hasAccess || isCourseModuleAllowed(c.module, moduleAccess));
    total = Math.max(0, total - (beforeModuleFilter - data.length));
    personalizationState = 'program';
    allowedModules = moduleAccess.effective;
  }
  // The page shows only courses in allowedModules, so a granted course's module
  // must be in it — otherwise an admin grant outside the member's earlier module
  // choice (or the admin's own module limit) shows an empty mentorship page.
  if (personalizationState === 'program') {
    allowedModules = withGrantedCourseModules(
      allowedModules,
      data.filter((c) => c.hasAccess).map((c) => c.module),
      moduleAccess.selectable,
    );
  }

  // Filter out courses the member's tier cannot access yet (unless they have explicit access)
  const memberTier = personCtx.memberTier ?? 1;
  const beforeTierFilter = data.length;
  data = data.filter((c) => (c.requiredTier ?? 1) <= memberTier || c.hasAccess);
  total = Math.max(0, total - (beforeTierFilter - data.length));

  // CV-04: Admin-assigned category visibility gate (business_categories).
  // When admin has categorised the member, only matching or General Content
  // courses are shown. Falls back to the legacy single-businessType filter
  // for members with no admin-assigned categories (backward compat).
  const memberBusinessType = personCtx.businessType;
  const memberBusinessCategories: string[] = personCtx.businessCategories ?? [];
  if (unlockAll) {
    // Unlock-all test member: every course stays, and every module is open.
    allowedModules = [...new Set(data.map((c) => c.module).filter((m): m is string => !!m))];
  } else if (memberBusinessCategories.length > 0) {
    const beforeCatFilter = data.length;
    data = data.filter((c) =>
      isCourseVisible(
        { applicableBusinessTypes: c.applicableBusinessTypes, batchVisibilityIds: c.batchVisibilityIds },
        { businessCategories: memberBusinessCategories, batchId: personCtx.batchId ?? null },
      )
    );
    total = Math.max(0, total - (beforeCatFilter - data.length));
  } else {
    // Legacy: single self-selected business type (BT-06 system)
    const memberBusinessType = personCtx.businessType;
    if (memberBusinessType) {
      const beforeBizFilter = data.length;
      data = data.filter((c) => {
        const tags = c.applicableBusinessTypes;
        return !tags || tags.length === 0 || tags.includes(memberBusinessType);
      });
      total = Math.max(0, total - (beforeBizFilter - data.length));
    }
  }

  // CP-12/CP-13: Fetch module configs (shared across all members, longer TTL)
  const moduleConfigKey = 'courses:module-configs';
  type ModuleConfig = { moduleName: string; displayName: string | null; tagline: string | null; description: string | null; bannerUrl: string | null; iconUrl: string | null; accentColor: string | null; sortOrder: number };
  const moduleConfigs = await cacheGetOrCompute<ModuleConfig[]>(redis, moduleConfigKey, 300, () =>
    request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT module_name, display_name, tagline, description, banner_url, icon_url, accent_color, sort_order
       FROM module_config ORDER BY sort_order`
    ).then(rows => rows.map(r => ({
      moduleName: r.module_name,
      displayName: r.display_name ?? null,
      tagline: r.tagline ?? null,
      description: r.description ?? null,
      bannerUrl: r.banner_url ?? null,
      iconUrl: r.icon_url ?? null,
      accentColor: r.accent_color ?? null,
      sortOrder: Number(r.sort_order ?? 0),
    }))).catch(() => [] as ModuleConfig[])
  );

  return ok(reply, data, {
    total,
    page: Number(page),
    limit: Number(limit),
    personalizationState,
    allowedModules,
    programName,
    sourceType: moduleAccess.selection !== null ? 'member_selection' : personCtx.sourceType,
    moduleConfigs,
    memberBusinessType: memberBusinessType ?? null,
    mentorship: {
      selection: moduleAccess.selection,
      selectable: moduleAccess.selectable,
      effective: moduleAccess.effective,
      selectionRequired: moduleAccess.selectionRequired,
    },
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getUserCourseHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };

  if (!UUID_RE.test(id)) return fail(reply, 400, 'Invalid course ID');

  const prisma = request.server.prisma;
  const redis = request.server.redis ?? null;
  const memberId = request.memberId!;

  // Batch all independent queries in parallel — collapses ~6 sequential round-trips into 1.
  // Sections/modules are pre-fetched optimistically; on a rare 403/404 the fetches are wasted
  // but the common path (member has access) saves significant latency.
  const [
    course,
    accessRecord,
    visRows,
    memberVisRows,
    pendingPaymentRows,
    sectionRows,
    episodeSectionRows,
    moduleRows,
    episodeModuleRows,
    episodeTaskRows,
    moduleAccess,
    setLockedEpisodeIds,
  ] = await Promise.all([
    prisma.course.findUnique({
      where: { id },
      include: {
        creator: {
          select: { id: true, fullName: true, profilePhotoUrl: true, designation: true },
        },
        courseEpisodes: {
          where: { isVisible: true },
          orderBy: { order: 'asc' },
          include: {
            progress: {
              where: { memberId },
              select: { lastWatchedSecs: true, actualWatchedSecs: true, completed: true },
            },
          },
        },
        _count: { select: { enrollments: true } },
      },
    }),
    getCourseAccessRecord(prisma as any, memberId, id),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT applicable_business_types, batch_visibility_ids, COALESCE(course_type, 'mentorship') AS course_type, module,
              purchase_headline, video_preview_url, thank_you_note, key_highlights,
              bundle_course_ids, bundle_price, all_access_price, original_price
       FROM courses WHERE id = $1::uuid`, id,
    ).catch(() => [] as any[]),
    prisma.$queryRawUnsafe<{ business_categories: string[] | null; batch_id: string | null; current_tier: number | null }[]>(
      `SELECT COALESCE(mbp.business_categories, '[]'::jsonb) AS business_categories, m.batch_id, m.current_tier
       FROM members m LEFT JOIN member_business_profiles mbp ON mbp.member_id = m.id WHERE m.id = $1::uuid`, memberId,
    ).catch(() => [] as { business_categories: string[] | null; batch_id: string | null; current_tier: number | null }[]),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT id, method, razorpay_order_id FROM course_payments
       WHERE member_id = $1::uuid AND course_id = $2::uuid AND status = 'pending'
       ORDER BY created_at DESC LIMIT 1`,
      memberId, id,
    ).catch(() => [] as any[]),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT id, title, description, sort_order, timer_seconds FROM course_sections WHERE course_id = $1::uuid ORDER BY sort_order ASC`, id,
    ).catch(() => [] as any[]),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT e.id AS episode_id, e.section_id, e.timer_seconds AS episode_timer_seconds,
              e.streak_points AS streak_points,
              e.episode_side_content, e.episode_form_config,
              s.title AS section_title, s.sort_order AS section_sort_order, s.timer_seconds AS section_timer_seconds
       FROM course_episodes e LEFT JOIN course_sections s ON s.id = e.section_id
       WHERE e.course_id = $1::uuid`, id,
    ).catch(() => [] as any[]),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT id, title, description, sort_order, thumbnail_url FROM course_modules WHERE course_id = $1::uuid ORDER BY sort_order ASC`, id,
    ).catch(() => [] as any[]),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT cem.episode_id, cem.module_id FROM course_episode_modules cem
       JOIN course_modules cm ON cm.id = cem.module_id WHERE cm.course_id = $1::uuid`, id,
    ).catch(() => [] as any[]),
    // Admin-set estimated minutes of each episode's active tasks (same task set as
    // GET /episodes/:id/tasks) — drives the "Task" total on the /courses cards.
    prisma.$queryRawUnsafe<{ episode_id: string; task_minutes: number }[]>(
      `SELECT t.course_episode_id AS episode_id, SUM(t.estimated_minutes)::int AS task_minutes
       FROM tasks t JOIN course_episodes e ON e.id = t.course_episode_id
       WHERE e.course_id = $1::uuid AND t.is_active = true
       GROUP BY t.course_episode_id`, id,
    ).catch(() => [] as { episode_id: string; task_minutes: number }[]),
    loadMemberModuleAccess(prisma, redis, memberId).catch((): ModuleAccess => ({ restricted: false, selection: null, selectable: [], effective: [], selectionRequired: false, businessTypeDerived: false, entitled: null })),
    // Restrict Access (admin-only, lib/restrictedAccess.ts): episodes in video sets the
    // admin has not released to this member yet. Empty for everyone else.
    loadSetLockedEpisodeIds(prisma as any, memberId, id),
  ]);

  if (!course) return fail(reply, 404, 'Course not found');

  const hasAccess = isAccessValid(accessRecord);
  const unlockAll = await isUnlockAllMember(prisma, memberId);

  // Unpublished (draft) courses are hidden from the catalog; also refuse them by
  // direct link. Members who already have access or an enrollment keep it, so
  // unpublishing a course never cuts off someone who paid for it.
  if (!course.isPublished && !hasAccess) {
    const enrolled = await prisma.courseEnrollment.findUnique({
      where: { memberId_courseId: { memberId, courseId: id } },
      select: { id: true },
    }).catch(() => null);
    if (!enrolled) return fail(reply, 404, 'Course not found');
  }

  // Deactivated courses are hidden from the catalog; refuse direct URL access as well.
  if (!(course as any).isActive && !hasAccess) return fail(reply, 404, 'Course not found');

  // CV-05: business-category visibility gate (uses pre-fetched data).
  if (!isCourseVisible(
    {
      applicableBusinessTypes: (visRows[0]?.applicable_business_types as string[] | null) ?? null,
      batchVisibilityIds: (visRows[0]?.batch_visibility_ids as string[] | null) ?? [],
    },
    {
      businessCategories: (memberVisRows[0]?.business_categories as string[] | null) ?? [],
      batchId: memberVisRows[0]?.batch_id ?? null,
    },
  )) {
    return fail(reply, 403, 'Course not available for your account');
  }

  // Mentorship module gate (uses pre-fetched moduleAccess).
  // Explicit CourseAccess granted by an admin bypasses the module restriction.
  if (moduleAccess.restricted && !hasAccess && !isCourseModuleAllowed((course as any).module ?? null, moduleAccess)) {
    return fail(reply, 403, MODULE_NOT_SELECTED);
  }

  // Tier gate: uses current_tier already fetched in memberVisRows — no extra query needed.
  const requiredTier: number = (course as any).requiredTier ?? 1;
  if (requiredTier > 1 && !hasAccess) {
    const memberTier = Number(memberVisRows[0]?.current_tier ?? 1);
    if (memberTier < requiredTier) return fail(reply, 403, 'This course requires a higher tier');
  }

  const pendingPaymentRow = pendingPaymentRows[0] ?? null;

  // Resolve upsell / cross-sell / bundle course IDs to lightweight course objects
  const upsellIds: string[] = (course as any).upsellCourseIds ?? [];
  const crossSellIds: string[] = (course as any).crossSellCourseIds ?? [];
  const bundleIds: string[] = (() => {
    const raw = visRows[0]?.bundle_course_ids;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw as string[];
    try { return JSON.parse(raw as unknown as string) as string[]; } catch { return []; }
  })();
  let upsellCourses: any[] = [];
  let crossSellCourses: any[] = [];
  let bundleCourses: any[] = [];
  const allRelatedIds = [...new Set([...upsellIds, ...crossSellIds, ...bundleIds])];
  if (allRelatedIds.length > 0) {
    const related = await prisma.course.findMany({
      where: { id: { in: allRelatedIds }, isPublished: true },
      select: { id: true, title: true, slug: true, description: true, thumbnailUrl: true, level: true, totalLessons: true, price: true },
    });
    const relatedMap = new Map(related.map((c) => [c.id, c]));
    upsellCourses = upsellIds.map((rid) => relatedMap.get(rid)).filter(Boolean) as any[];
    crossSellCourses = crossSellIds.map((rid) => relatedMap.get(rid)).filter(Boolean) as any[];
    bundleCourses = bundleIds.map((rid) => relatedMap.get(rid)).filter(Boolean) as any[];
  }

  // "All Packages" tier: exactly what verifyAllAccessPaymentHandler grants —
  // every published mini course. Price = this course's own all_access_price,
  // else the global site_configs.all_packages_price (mini courses only).
  const allAccessPrice = (visRows[0] as any)?.course_type === 'mini_course'
    ? await resolveAllPackagesPrice(prisma, (visRows[0] as any)?.all_access_price)
    : ((visRows[0] as any)?.all_access_price != null ? Number((visRows[0] as any).all_access_price) : null);
  let allAccessCourses: { id: string; title: string; accessDurationDays: number | null }[] = [];
  if (allAccessPrice != null) {
    allAccessCourses = (await prisma.$queryRawUnsafe<{ id: string; title: string; access_duration_days: number | null }[]>(
      `SELECT id, title, access_duration_days FROM courses WHERE course_type = 'mini_course' AND is_published = true ORDER BY sort_order, title`,
    ).catch(() => [])).map((r) => ({
      id: r.id,
      title: r.title,
      accessDurationDays: r.access_duration_days != null ? Number(r.access_duration_days) : null,
    }));
  }

  const LESSON_BUNNY_URL_RE = /(?:iframe\.mediadelivery\.net\/embed|player\.mediadelivery\.net\/play)\/\d+\/([\w-]+)/;

  // Compute the sequential-unlock verdict for every episode in one pass
  // BEFORE mapping to the response shape, so we can splice the resulting
  // {locked, completed, watchPercent} into each lesson object atomically
  // (no chance of the map iterating out of order).
  const episodesForLock: EpisodeForLockCheck[] = course.courseEpisodes.map((ep) => ({
    id: ep.id,
    order: ep.order ?? 0,
    durationSeconds: ep.durationSeconds ?? null,
  }));
  const progressForLock: ProgressRow[] = course.courseEpisodes.flatMap((ep) => {
    const p = ep.progress?.[0];
    if (!p) return [];
    return [{
      episodeId: ep.id,
      actualWatchedSecs: p.actualWatchedSecs ?? 0,
      lastWatchedSecs: p.lastWatchedSecs ?? 0,
      isCompleted: p.completed ?? false,
    }];
  });
  const lockStatesByEpisode = new Map(
    computeLessonLockStates(episodesForLock, progressForLock, {
      requireSequential: unlockAll ? false : ((course as any).requireSequential ?? true),
      completionThresholdPercent: (course as any).completionThresholdPercent ?? 95,
    }).map((s) => [s.episodeId, s]),
  );

  const sections = (sectionRows as any[]).map((s) => ({
    id: s.id, title: s.title, description: s.description ?? null,
    sortOrder: Number(s.sort_order),
    timerSeconds: s.timer_seconds != null ? Number(s.timer_seconds) : null,
  }));

  const modules = (moduleRows as any[]).map((m) => ({
    id: m.id, title: m.title, description: m.description ?? null,
    sortOrder: Number(m.sort_order), thumbnailUrl: m.thumbnail_url ?? null,
  }));

  const episodeSectionMap = new Map(
    (episodeSectionRows as any[]).map((r) => [r.episode_id, {
      sectionId: r.section_id ?? null,
      sectionTitle: r.section_title ?? null,
      sectionOrder: r.section_sort_order != null ? Number(r.section_sort_order) : null,
      sectionTimerSeconds: r.section_timer_seconds != null ? Number(r.section_timer_seconds) : null,
      episodeTimerSeconds: r.episode_timer_seconds != null ? Number(r.episode_timer_seconds) : null,
      streakPoints: r.streak_points != null ? Number(r.streak_points) : 0,
      sideContent: r.episode_side_content ?? null,
      formConfig: r.episode_form_config ?? null,
    }]),
  );

  const episodeTaskMinutesMap = new Map(
    episodeTaskRows.map((r) => [r.episode_id, Number(r.task_minutes)]),
  );

  const episodeModuleMap = new Map<string, string[]>();
  for (const r of (episodeModuleRows as any[])) {
    if (!episodeModuleMap.has(r.episode_id)) episodeModuleMap.set(r.episode_id, []);
    episodeModuleMap.get(r.episode_id)!.push(r.module_id);
  }

  // Mandatory weekly report: from Saturday 18:00 IST until the member submits, no lesson
  // carries a playable URL (see lib/weeklyReportGate.ts). The client shows the report form.
  const weeklyReportLocked = hasAccess ? await isWeeklyReportLocked(prisma as any, memberId) : false;
  // E-commerce course: no playable URL until the member submits the Shopify Tech Setup
  // Form (lib/ecommerceSetupForm.ts). The client shows the form instead of the player.
  const setupFormRequired = hasAccess
    ? await setupFormBlocks(prisma as any, memberId, { courseType: (visRows[0] as any)?.course_type, module: (visRows[0] as any)?.module })
    : false;
  const mediaLocked = weeklyReportLocked || setupFormRequired;

  const lessons = course.courseEpisodes.map((ep) => {
    const prog = ep.progress?.[0];
    const lockState = lockStatesByEpisode.get(ep.id);
    // A set-locked lesson looks like any other locked lesson to the member; only the
    // neutral lockReason tells the player to say "not available yet".
    const setLocked = setLockedEpisodeIds.has(ep.id);
    const isLocked = (lockState?.locked ?? false) || setLocked;
    // Locked lessons never carry a playable URL. Even if a modified
    // client sends the request, the server returns null — the URL is
    // simply not there to intercept. Combined with the POST-progress
    // guard, this makes it impossible for a client to play a locked
    // video by API tampering.
    let videoUrl = hasAccess && !isLocked && !mediaLocked ? ep.videoUrl : null;
    const isDrmEnabled = !!(ep as any).drmEnabled;

    // Derive bunnyId from explicit field or embedded URL
    const urlMatch = ep.videoUrl?.match(LESSON_BUNNY_URL_RE);
    const bunnyId = (ep as any).bunnyVideoId ?? urlMatch?.[1] ?? null;

    // DRM episodes: sign the iframe URL with a time-limited token and suppress hlsUrl.
    // Suppressing hlsUrl forces the frontend to use the Bunny iframe embed, which handles
    // Widevine/FairPlay DRM internally. Sending hlsUrl for DRM videos would expose the
    // unencrypted HLS stream to PlyrPlayer, defeating DRM entirely.
    if (videoUrl && isDrmEnabled) {
      const tokenKey = env.BUNNY_TOKEN_AUTH_KEY;
      if (tokenKey && bunnyId) {
        const { token, expires } = generateBunnyToken(tokenKey, bunnyId);
        const sep = videoUrl.includes('?') ? '&' : '?';
        videoUrl = `${videoUrl}${sep}token=${token}&expires=${expires}`;
      } else if ((ep as any).bunnyDrmToken) {
        // Legacy fallback: static token stored in DB (no expiry — replace with BUNNY_TOKEN_AUTH_KEY)
        const sep = videoUrl.includes('?') ? '&' : '?';
        videoUrl = `${videoUrl}${sep}token=${(ep as any).bunnyDrmToken}`;
      }
    }

    // HLS URL: only for non-DRM episodes. DRM episodes use the signed iframe URL above.
    // Same lock check as videoUrl above — locked lessons carry no HLS.
    const cdn = env.BUNNY_CDN_URL
      ? (env.BUNNY_CDN_URL.startsWith('http') ? env.BUNNY_CDN_URL : `https://${env.BUNNY_CDN_URL}`).replace(/\/$/, '')
      : null;
    const hlsUrl = hasAccess && !isLocked && !mediaLocked && !isDrmEnabled && bunnyId && cdn
      ? `${cdn}/${bunnyId}/playlist.m3u8`
      : null;
    return {
      id: ep.id,
      title: ep.title,
      description: ep.description ?? null,
      videoUrl,
      hlsUrl,
      duration: ep.durationSeconds ? Math.round(ep.durationSeconds / 60) : null,
      durationSeconds: ep.durationSeconds ?? null,
      order: ep.order,
      isFree: false,
      resumeAtSeconds: prog?.lastWatchedSecs ?? 0,
      actualWatchedSecs: prog?.actualWatchedSecs ?? 0,
      isCompleted: prog?.completed ?? false,
      hasQuiz: Array.isArray((ep as any).quizData?.questions) && (ep as any).quizData.questions.length > 0,
      quizData: hasAccess && !isLocked && !setupFormRequired ? ((ep as any).quizData ?? null) : null,
      quizUnlockPercent: (ep as any).quizUnlockPercent ?? 80,
      // Sequential-unlock fields — see lib/lessonProgression.ts. `locked`
      // authoritatively tells the client whether to show the lock icon;
      // `watchPercent` drives the per-lesson progress bar without any
      // client-side math.
      locked: isLocked,
      unlocked: !setLocked && (lockState?.unlocked ?? true),
      lockReason: setLocked ? 'not_yet_available' : null,
      // The lesson actually holding this one back (see lessonProgression.ts) — lets the
      // player name it instead of always blaming the lesson listed just above.
      lockedBy: (() => {
        if (setLocked) return null;
        const blocker = lockState?.blockedByEpisodeId
          ? course.courseEpisodes.find((e) => e.id === lockState.blockedByEpisodeId) : null;
        return blocker ? { id: blocker.id, title: blocker.title } : null;
      })(),
      completedByThreshold: lockState?.completed ?? false,
      watchPercent: lockState?.watchPercent ?? null,
      // No focus timer for unlock-all test members (0 = no timer in the player).
      timerSeconds: unlockAll ? 0 : (episodeSectionMap.get(ep.id)?.episodeTimerSeconds ?? null),
      streakPoints: episodeSectionMap.get(ep.id)?.streakPoints ?? 0,
      sectionId: episodeSectionMap.get(ep.id)?.sectionId ?? null,
      sectionTitle: episodeSectionMap.get(ep.id)?.sectionTitle ?? null,
      sectionOrder: episodeSectionMap.get(ep.id)?.sectionOrder ?? null,
      sectionTimerSeconds: unlockAll ? 0 : (episodeSectionMap.get(ep.id)?.sectionTimerSeconds ?? null),
      moduleIds: episodeModuleMap.get(ep.id) ?? [],
      taskMinutes: episodeTaskMinutesMap.get(ep.id) ?? null,
      thumbnailUrl: ep.thumbnailUrl ?? null,
      sideContent: episodeSectionMap.get(ep.id)?.sideContent ?? null,
      formConfig: episodeSectionMap.get(ep.id)?.formConfig ?? null,
    };
  });

  return ok(reply, {
    id: course.id,
    title: course.title,
    slug: course.slug,
    description: course.description,
    thumbnailUrl: course.thumbnailUrl,
    level: course.level,
    durationHours: course.durationHours ? Number(course.durationHours) : null,
    price: (course as any).price ? Number((course as any).price) : null,
    isPublished: course.isPublished,
    isFeatured: course.isFeatured,
    createdAt: course.createdAt,
    instructor: course.creator ?? null,
    hasAccess,
    weeklyReportLocked,
    setupFormRequired,
    // Whether this server can take Razorpay payments (same check as create-order).
    // The web paywall decides on this instead of a build-time NEXT_PUBLIC key —
    // the Cloud Run --source build never received that key, so the Pay button was
    // hidden in production. Checkout gets keyId from the create-order response.
    razorpayEnabled: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
    accessType: accessRecord?.accessType ?? null,
    accessExpiresAt: accessRecord?.expiresAt ?? null,
    // Course setting: days of access a purchase gives (null = lifetime).
    accessDurationDays: (course as any).accessDurationDays ?? null,
    // This member's own access: when it started and the purchase behind it, if any.
    accessGrantedAt: accessRecord?.grantedAt ?? null,
    accessPurchase: accessRecord?.payment
      ? {
          paidAt: accessRecord.payment.paidAt ?? accessRecord.payment.createdAt ?? null,
          amount: accessRecord.payment.amount != null ? Number(accessRecord.payment.amount) : null,
          method: accessRecord.payment.method ?? null,
          status: accessRecord.payment.status ?? null,
        }
      : null,
    paymentLinkUrl: course.paymentLinkUrl ?? null,
    pendingPayment: pendingPaymentRow ? {
      id: pendingPaymentRow.id,
      paymentUrl: course.paymentLinkUrl ?? null,
      method: pendingPaymentRow.method ?? null,
      razorpayOrderId: pendingPaymentRow.razorpay_order_id ?? null,
    } : null,
    xpPerEpisode: (course as any).xpPerEpisode ?? 10,
    passingScorePercent: (course as any).passingScorePercent ?? 70,
    requireSequential: unlockAll ? false : ((course as any).requireSequential ?? true),
    completionThresholdPercent: (course as any).completionThresholdPercent ?? 95,
    lessons,
    sections,
    modules,
    _count: { lessons: lessons.length, enrollments: course._count?.enrollments ?? 0 },
    upsellCourses,
    crossSellCourses,
    courseType: (visRows[0] as any)?.course_type ?? 'mentorship',
    purchaseHeadline: (visRows[0] as any)?.purchase_headline ?? null,
    videoPreviewUrl: (visRows[0] as any)?.video_preview_url ?? null,
    thankYouNote: (visRows[0] as any)?.thank_you_note ?? null,
    keyHighlights: (() => {
      const raw = (visRows[0] as any)?.key_highlights;
      if (!raw) return [];
      if (Array.isArray(raw)) return raw;
      try { return JSON.parse(raw); } catch { return []; }
    })(),
    bundleCourseIds: bundleIds,
    bundleCourses,
    bundlePrice: (visRows[0] as any)?.bundle_price != null ? Number((visRows[0] as any).bundle_price) : null,
    allAccessPrice,
    allAccessCourses,
    originalPrice: (visRows[0] as any)?.original_price != null ? Number((visRows[0] as any).original_price) : null,
  });
}

export async function requestCourseAccessHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;

  const existingAccess = await getCourseAccessRecord(request.server.prisma as any, memberId, courseId);
  if (isAccessValid(existingAccess)) {
    return fail(reply, 409, 'You already have access to this course');
  }

  const course = await request.server.prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, title: true, price: true, isPublished: true, paymentLinkUrl: true },
  });
  if (!course || !course.isPublished) return fail(reply, 404, 'Course not found');

  // Idempotent — return the existing pending access request if already requested.
  // A pending Razorpay row is an unpaid (often abandoned) checkout, not an access
  // request: reusing it here returned without ever notifying the admins.
  const existing = await (request.server.prisma as any).coursePayment.findFirst({
    where: { memberId, courseId, status: 'pending', method: { not: 'razorpay' } },
    select: { id: true },
  }).catch(() => null);

  let paymentId: string;
  if (existing) {
    paymentId = existing.id;
  } else {
    const payment = await (request.server.prisma as any).coursePayment.create({
      data: {
        memberId,
        courseId,
        amount: course.price != null ? Number(course.price) : 0,
        currency: 'INR',
        method: 'external',
        status: 'pending',
      },
    });
    paymentId = payment.id;

    // Notify admin room so they see the request in real time
    try {
      request.server.io?.to('admin').emit('admin:course_access_request', {
        memberId,
        courseId,
        courseTitle: course.title,
      });
      void createAdminNotification(request.server.prisma, {
        title: 'Course Access Request',
        body: `A member requested access to "${course.title}".`,
        type: 'course_access_request',
        metadata: { memberId, courseId, courseTitle: course.title },
      });
    } catch {}
  }

  return ok(reply, { paymentId });
}

export async function enrollCourseHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };

  const course = await request.server.prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, isPublished: true },
  });
  if (!course || !course.isPublished) return fail(reply, 404, 'Course not found');

  // Check paid access
  const accessRecord = await getCourseAccessRecord(request.server.prisma as any, request.memberId, courseId);
  if (!isAccessValid(accessRecord)) {
    return fail(reply, 403, 'Purchase is required to enroll in this course. Contact support or purchase access.');
  }
  if (!(await isCourseInMemberModules(request, courseId))) return fail(reply, 403, MODULE_NOT_SELECTED);

  const existing = await request.server.prisma.courseEnrollment.findUnique({
    where: { memberId_courseId: { memberId: request.memberId, courseId } },
  });
  if (existing) return fail(reply, 409, 'Already enrolled in this course');

  const enrollment = await (request.server.prisma.courseEnrollment.create as any)({
    data: { memberId: request.memberId, courseId, progressPercentage: 0 },
    include: {
      course: {
        select: { id: true, title: true, thumbnailUrl: true, level: true, isFeatured: true, isPublished: true, slug: true, createdAt: true, durationHours: true },
      },
    },
  }) as any;

  void notifyCourseEnrolled({
    prisma: request.server.prisma as any,
    io: request.server.io,
    memberId: request.memberId!,
    courseId,
    courseTitle: enrollment.course?.title ?? '',
  }).catch(() => {});

  void invalidateCache(request.server.redis ?? null, `enrollments:v1:${request.memberId!}`);

  return reply.status(201).send({
    success: true,
    data: {
      id: enrollment.id,
      courseId: enrollment.courseId,
      memberId: enrollment.memberId,
      enrolledAt: enrollment.enrolledAt,
      completedAt: enrollment.completedAt,
      progressPercent: enrollment.progressPercentage,
      course: enrollment.course,
    },
    error: null,
  });
}

export async function getCertificateEligibilityHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId } = request.params as { courseId: string };

  const accessRecord = await getCourseAccessRecord(request.server.prisma as any, request.memberId, courseId);
  if (!isAccessValid(accessRecord)) return fail(reply, 403, 'Access required for this course');

  const course = await request.server.prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true },
  });

  if (!course) return fail(reply, 404, 'Course not found');

  const episodes = await request.server.prisma.courseEpisode.findMany({
    where: { courseId, isVisible: true },
    select: { id: true, durationSeconds: true },
  });

  const progress = await request.server.prisma.courseEpisodeProgress.findMany({
    where: { memberId: request.memberId, episode: { courseId, isVisible: true } },
    select: { episodeId: true, completed: true, actualWatchedSecs: true },
  });

  let validCompletions = 0;

  for (const ep of episodes) {
    const prog = progress.find((p) => p.episodeId === ep.id);
    if (prog?.completed) validCompletions++;
  }

  // Percentage based on completed lesson count — same definition as
  // remainingLessons, so both numbers on the certificate card agree.
  const completionPercentage = episodes.length > 0
    ? Math.round((validCompletions / episodes.length) * 100)
    : 0;

  const eligible = validCompletions === episodes.length && episodes.length > 0;
  const remainingLessons = episodes.length - validCompletions;

  // Check for security anomalies
  const securityLogs = await request.server.prisma.securityLog.findFirst({
    where: { memberId: request.memberId },
  });

  return ok(reply, {
    eligible,
    completionPercentage,
    remainingLessons,
    securityStatus: securityLogs ? 'flagged' : 'clear',
  });
}

export async function buildCourseCertificatePdf(
  memberName: string,
  courseTitle: string,
  completedAt: string,
  certId: string,
): Promise<Buffer> {
  const { default: PDFDocument } = await import('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 60 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width;

    // Dark background
    doc.rect(0, 0, W, doc.page.height).fill('#0d0d0d');
    // Red border
    doc.rect(24, 24, W - 48, doc.page.height - 48).lineWidth(2).stroke('#dc2626');
    // Accent rule lines
    doc.moveTo(60, 80).lineTo(W - 60, 80).lineWidth(0.5).stroke('#444');
    doc.moveTo(60, doc.page.height - 80).lineTo(W - 60, doc.page.height - 80).lineWidth(0.5).stroke('#444');

    // Header
    doc.fillColor('#dc2626').fontSize(10).font('Helvetica-Bold').text('TAMIL BUSINESS TRIBE', { align: 'center' });
    doc.fillColor('#ffffff').fontSize(32).font('Helvetica-Bold').text('CERTIFICATE OF COMPLETION', { align: 'center' });

    // Divider
    doc.fillColor('#333').rect(W / 2 - 40, 180, 80, 1).fill();

    // Body
    doc.moveDown(0.5);
    doc.fillColor('#a0a0a0').fontSize(12).font('Helvetica').text('This certifies that', { align: 'center' });
    doc.fillColor('#ffffff').fontSize(28).font('Helvetica-Bold').text(memberName, { align: 'center' });
    doc.fillColor('#a0a0a0').fontSize(12).font('Helvetica').text('has successfully completed', { align: 'center' });
    doc.fillColor('#dc2626').fontSize(18).font('Helvetica-Bold').text(courseTitle, { align: 'center' });

    // Details
    doc.moveDown(0.5);
    const completedLabel = new Date(completedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    const details = `Completed: ${completedLabel}   ·   Certificate ID: ${certId}`;
    doc.fillColor('#a0a0a0').fontSize(10).font('Helvetica').text(details, { align: 'center' });

    doc.end();
  });
}

export async function getCourseCertificateHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId } = request.params as { courseId: string };

  const accessRecord = await getCourseAccessRecord(request.server.prisma as any, request.memberId, courseId);
  if (!isAccessValid(accessRecord)) return fail(reply, 403, 'Access required for this course');

  const [course, member] = await Promise.all([
    request.server.prisma.course.findUnique({ where: { id: courseId }, select: { id: true, title: true } }),
    request.server.prisma.member.findUnique({ where: { id: request.memberId }, select: { id: true, firstName: true, lastName: true } }),
  ]);

  if (!course) return fail(reply, 404, 'Course not found');
  if (!member) return fail(reply, 404, 'Member not found');

  const episodes = await request.server.prisma.courseEpisode.findMany({
    where: { courseId, isVisible: true },
    select: { id: true },
  });

  if (episodes.length === 0) return fail(reply, 403, 'No episodes in this course');

  const progress = await (request.server.prisma as any).courseEpisodeProgress.findMany({
    where: { memberId: request.memberId, episodeId: { in: episodes.map((e: any) => e.id) }, completed: true },
    select: { episodeId: true, completedAt: true },
  });

  if (progress.length < episodes.length) {
    return fail(reply, 403, 'Certificate not earned — complete all lessons first');
  }

  const completedDates = (progress as any[]).map((p: any) => p.completedAt?.getTime?.() ?? 0);
  const latestMs = Math.max(0, ...completedDates);
  const completedAt = latestMs > 0 ? new Date(latestMs).toISOString() : new Date().toISOString();

  const memberName = `${member.firstName}${member.lastName ? ' ' + member.lastName : ''}`;
  // Full base64url — decodeable by the /api/pub/certificates/course/:certId verification endpoint
  const certId = Buffer.from(`${member.id}:${course.id}`).toString('base64url');
  // Short fingerprint for PDF footer display only
  const displayCertId = certId.slice(0, 16).toUpperCase();

  const pdfBuffer = await buildCourseCertificatePdf(memberName, course.title, completedAt, displayCertId);

  // Background: upload to R2 for persistent URL (non-blocking)
  void (async () => {
    const { CLOUDFLARE_R2_ACCOUNT_ID: accountId, CLOUDFLARE_R2_ACCESS_KEY_ID: keyId, CLOUDFLARE_R2_SECRET_ACCESS_KEY: secret, CLOUDFLARE_R2_BUCKET_NAME: bucket } = env;
    if (!accountId || !keyId || !secret || !bucket) return;
    const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
    const s3 = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: keyId, secretAccessKey: secret },
    });
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: `certificates/courses/${courseId}/${request.memberId}.pdf`,
      Body: pdfBuffer,
      ContentType: 'application/pdf',
    }));
  })().catch(() => {});

  reply.header('Content-Type', 'application/pdf');
  reply.header('Content-Disposition', `attachment; filename="certificate-${displayCertId}.pdf"`);
  return reply.send(pdfBuffer);
}

// ─── Enrollments ─────────────────────────────────────────────────────────────

export async function getEnrollmentsHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const cacheKey = `enrollments:v1:${request.memberId}`;
  const data = await cacheGetOrCompute<any[]>(redis, cacheKey, 60, async () => {
    const [enrollments, completedRows] = await Promise.all([
      (request.server.prisma.courseEnrollment.findMany as any)({
        where: { memberId: request.memberId },
        include: {
          course: {
            select: {
              id: true, title: true, slug: true, description: true,
              thumbnailUrl: true, level: true, durationHours: true,
              totalLessons: true, isPublished: true, isFeatured: true, createdAt: true,
              creator: { select: { id: true, fullName: true, profilePhotoUrl: true, designation: true } },
              _count: { select: { enrollments: true } },
            },
          },
        },
        orderBy: { enrolledAt: 'desc' },
      }),
      request.server.prisma.$queryRawUnsafe<Array<{ course_id: string; count: number }>>(
        `SELECT ce.course_id, COUNT(*)::int AS count
         FROM course_episode_progress cep
         JOIN course_episodes ce ON cep.episode_id = ce.id
         WHERE cep.member_id = $1::uuid AND cep.completed = true
         GROUP BY ce.course_id`,
        request.memberId,
      ).catch(() => [] as Array<{ course_id: string; count: number }>),
    ]);
    const completedMap = new Map(completedRows.map((r: any) => [r.course_id, Number(r.count)]));
    return (enrollments as any[]).map((e: any) => ({
      id: e.id, courseId: e.courseId, memberId: e.memberId, enrolledAt: e.enrolledAt,
      completedAt: e.completedAt ?? null, progressPercent: e.progressPercentage,
      completedLessons: completedMap.get(e.courseId) ?? 0,
      totalLessons: e.course?.totalLessons ?? 0,
      course: {
        ...e.course,
        durationHours: e.course?.durationHours ? Number(e.course.durationHours) : null,
        instructor: e.course?.creator ?? null,
        _count: {
          lessons: e.course?.totalLessons ?? 0,
          enrollments: e.course?._count?.enrollments ?? 0,
        },
      },
    }));
  });
  return ok(reply, data);
}

export async function getLessonProgressHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId } = request.params as { courseId: string };

  const accessRecord = await getCourseAccessRecord(request.server.prisma as any, request.memberId, courseId);
  if (!isAccessValid(accessRecord)) return fail(reply, 403, 'Access required for this course');
  if (!(await isCourseInMemberModules(request, courseId))) return fail(reply, 403, MODULE_NOT_SELECTED);

  const progress = await (request.server.prisma as any).courseEpisodeProgress.findMany({
    where: { memberId: request.memberId, episode: { courseId } },
    select: { episodeId: true, completed: true, completedAt: true },
  });

  const data = (progress as any[]).map((p) => ({
    lessonId: p.episodeId,
    completed: p.completed,
    watchedSeconds: 0,
    completedAt: p.completedAt ?? null,
  }));

  return ok(reply, data);
}

export async function markLessonCompleteHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId, lessonId: episodeId } = request.params as { courseId: string; lessonId: string };
  const { watchedSeconds, deltaSeconds, isCompleted: requestedCompletion, videoDuration, timerStartedAt, timerSeconds, interactionResponse } = request.body as {
    watchedSeconds?: number;
    deltaSeconds?: number;
    isCompleted?: boolean;
    videoDuration?: number;
    timerStartedAt?: number;
    timerSeconds?: number;
    interactionResponse?: string;
  };

  // Every DB round trip here costs ~0.35 s in production (Cloud Run → Supabase
  // pooler), so the independent reads run together instead of one after
  // another; the checks below still apply in the same order (same responses).
  // Course config is needed for thresholdFraction and the sequential-unlock
  // guard; the all-episodes + all-progress scan is deferred until this call is
  // about to write a NEW completion (see guard below).
  const [accessRecord, inMemberModules, episode, courseUnlockCfg, existingProgress, setLockedIds] = await Promise.all([
    getCourseAccessRecord(request.server.prisma as any, request.memberId, courseId),
    isCourseInMemberModules(request, courseId),
    request.server.prisma.courseEpisode.findFirst({
      where: { id: episodeId, courseId },
      select: { id: true, title: true, durationSeconds: true },
    }),
    (request.server.prisma as any).course.findUnique({
      where: { id: courseId },
      select: { requireSequential: true, completionThresholdPercent: true },
    }) as Promise<{ requireSequential: boolean | null; completionThresholdPercent: number | null } | null>,
    (request.server.prisma as any).courseEpisodeProgress.findUnique({
      where: { memberId_episodeId: { memberId: request.memberId, episodeId } },
      select: { completed: true, actualWatchedSecs: true, lastWatchedSecs: true, updatedAt: true },
    }),
    loadSetLockedEpisodeIds(request.server.prisma as any, request.memberId, courseId),
  ]);
  if (!isAccessValid(accessRecord)) return fail(reply, 403, 'Access required for this course');
  if (!inMemberModules) return fail(reply, 403, MODULE_NOT_SELECTED);
  if (!episode) return fail(reply, 404, 'Episode not found in this course');
  // Restrict Access: a lesson in a set not yet released to this member (lib/restrictedAccess.ts).
  if (setLockedIds.has(episodeId)) return fail(reply, 403, 'This lesson is not available yet.');
  if (await courseSetupFormBlocks(request.server.prisma as any, request.memberId, courseId)) {
    return reply.status(403).send({ success: false, error: SETUP_FORM_REQUIRED, code: SETUP_FORM_CODE });
  }
  const requireSequential = (await isUnlockAllMember(request.server.prisma, request.memberId))
    ? false
    : (courseUnlockCfg?.requireSequential ?? true);

  // Daily Time Spent: a validated progress post with real watched seconds is a
  // server-side "watching" signal (see lib/memberActivity.ts).
  if (Number(deltaSeconds) > 0) trackActivity(request.server.prisma, request.memberId, true);

  const now = new Date();
  
  // Safe increment of actualWatchedSecs (max 30s per heartbeat to prevent extreme skips)
  const safeDelta = Math.min(deltaSeconds ?? 0, 30);

  // Determine if the user is truly eligible for completion
  let finalIsCompleted = false;

  const deviceId = request.headers['x-device-id'] as string | undefined;

  // Log excessive skipping if the playhead jumped forward significantly without actual watch time
  if (
    watchedSeconds !== undefined && 
    existingProgress?.lastWatchedSecs !== undefined && 
    watchedSeconds - existingProgress.lastWatchedSecs > (safeDelta + 300)
  ) {
    await request.server.prisma.securityLog.create({
      data: {
        memberId: request.memberId,
        eventType: 'EXCESSIVE_SKIPPING',
        metadata: {
          episodeId,
          courseId,
          fromSecs: existingProgress.lastWatchedSecs,
          toSecs: watchedSeconds,
          reportedDelta: deltaSeconds
        }
      } as any
    }).catch(() => {});
  }

  // Update session last active time (bookkeeping only — never holds the response)
  if (deviceId) {
    void request.server.prisma.memberSession.updateMany({
      where: { memberId: request.memberId, deviceId },
      data: { lastActiveAt: new Date() }
    }).catch(() => {});
  }

  // Use the higher of (existing + delta) or the current playhead position.
  // The "video ended" call sends watchedSeconds ≈ videoDuration with no deltaSeconds,
  // so safeDelta is 0 — but the playhead is authoritative evidence of how far the
  // member got. EXCESSIVE_SKIPPING is already logged above when the jump is large.
  const cumulativeActualSecs = Math.max(
    (existingProgress?.actualWatchedSecs ?? 0) + safeDelta,
    watchedSeconds ?? 0,
  );

  // Server-authoritative completion. The trust model:
  //   * A completion that's already been recorded stays completed
  //     (idempotent — rewatching a completed lesson doesn't "un-complete").
  //   * Otherwise, completion requires the cumulative watched seconds
  //     to exceed `threshold%` of the episode's real duration.
  //     `cumulativeActualSecs` is the max of fraud-scrubbed heartbeat
  //     accumulation and the reported playhead — the playhead at "ended"
  //     equals the video duration, so a natural viewing always qualifies.
  //   * Fallback: when the episode has no `durationSeconds` recorded
  //     (metadata missing), we still honor the client's flag AS A
  //     LAST RESORT so pre-migration courses without duration data
  //     don't become impossible to complete.
  // Use the client-reported video duration as authoritative when available —
  // stored durationSeconds may be a placeholder (900–1800 s) from initial
  // seeding and will cause the threshold check to fail for short test videos.
  // Auto-patch the stored value when it diverges so future requests converge.
  const effectiveDuration =
    videoDuration && videoDuration > 0
      ? videoDuration
      : (episode.durationSeconds ?? 0);
  if (
    videoDuration &&
    videoDuration > 0 &&
    Math.abs(videoDuration - (episode.durationSeconds ?? 0)) > 5
  ) {
    await request.server.prisma.courseEpisode.update({
      where: { id: episodeId },
      data: { durationSeconds: Math.round(videoDuration) },
    });
  }
  const thresholdFraction =
    Math.max(0.5, Math.min(1, (courseUnlockCfg?.completionThresholdPercent ?? 95) / 100));
  if (existingProgress?.completed) {
    finalIsCompleted = true;
  } else if (effectiveDuration > 0) {
    const watchFraction = cumulativeActualSecs / effectiveDuration;
    // An explicit user action (Mark Complete button) is intentional — honour it at
    // the minimum threshold (0.5) rather than the stricter configured threshold.
    // Auto-completion (heartbeats and onEnded) still requires the full threshold.
    const required = requestedCompletion === true ? 0.5 : thresholdFraction;
    finalIsCompleted = watchFraction >= required;
  } else if (requestedCompletion === true && cumulativeActualSecs >= 5) {
    // Legacy fallback — episode has no duration metadata.
    finalIsCompleted = true;
  }

  // ── Sequential-unlock guard (deferred) ───────────────────────────────────────
  // Runs only when this call would write a new completion for the first time.
  // Heartbeats that don't reach the completion threshold skip this entirely
  // (saves 2 DB queries per 30-second tick). Security guarantee is preserved:
  // a modified client cannot record a locked lesson as complete — the guard
  // catches it whether the completion came from an explicit `isCompleted: true`
  // flag or from heartbeat accumulation reaching the server threshold.
  if (requireSequential && finalIsCompleted && !existingProgress?.completed) {
    const [allEpisodes, allProgress] = await Promise.all([
      request.server.prisma.courseEpisode.findMany({
        where: { courseId, isVisible: true },
        orderBy: { order: 'asc' },
        select: { id: true, order: true, durationSeconds: true },
      }),
      (request.server.prisma as any).courseEpisodeProgress.findMany({
        where: { memberId: request.memberId, episode: { courseId, isVisible: true } },
        select: { episodeId: true, actualWatchedSecs: true, lastWatchedSecs: true, completed: true },
      }),
    ]);
    const unlocked = isEpisodeUnlocked(
      episodeId,
      allEpisodes.map((e) => ({
        id: e.id,
        order: e.order ?? 0,
        durationSeconds: e.durationSeconds ?? null,
      })),
      allProgress.map((p: any) => ({
        episodeId: p.episodeId,
        actualWatchedSecs: p.actualWatchedSecs ?? 0,
        lastWatchedSecs: p.lastWatchedSecs ?? 0,
        isCompleted: p.completed ?? false,
      })),
      {
        requireSequential: true,
        completionThresholdPercent: courseUnlockCfg?.completionThresholdPercent ?? 95,
      },
    );
    if (!unlocked) {
      return fail(reply, 403,
        'This lesson is locked. Complete the previous lesson to unlock it.');
    }
  }

  const progress = await (request.server.prisma as any).courseEpisodeProgress.upsert({
    where: { memberId_episodeId: { memberId: request.memberId, episodeId } },
    create: {
      memberId: request.memberId,
      episodeId,
      completed: finalIsCompleted,
      completedAt: finalIsCompleted ? now : null,
      lastWatchedSecs: watchedSeconds ?? 0,
      actualWatchedSecs: cumulativeActualSecs,
    },
    update: {
      completed: finalIsCompleted ? true : undefined,
      completedAt: (finalIsCompleted && !existingProgress?.completed) ? now : undefined,
      lastWatchedSecs: watchedSeconds ?? undefined,
      actualWatchedSecs: cumulativeActualSecs,
    },
  });

  // Persist interaction response (agree/yes/disagree/no) for text lessons
  if (interactionResponse) {
    await request.server.prisma.$executeRawUnsafe(
      `UPDATE course_episode_progress SET interaction_response = $1 WHERE member_id = $2::uuid AND episode_id = $3::uuid`,
      interactionResponse, request.memberId, episodeId
    );
  }

  // 5.3 — fire-and-forget anomaly detection for course progress
  void (async () => {
    const prisma = request.server.prisma;
    const mId = request.memberId!;

    // Rapid episode switching: ≥5 distinct course episodes touched in 5 minutes
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);
    const recentCount = await (prisma as any).courseEpisodeProgress.count({
      where: { memberId: mId, updatedAt: { gt: fiveMinAgo } },
    }).catch(() => 0);
    if (recentCount >= 5) {
      await (prisma.securityLog.create as any)({
        data: {
          memberId: mId,
          eventType: 'RAPID_EPISODE_SWITCHING',
          metadata: { episodeCount: recentCount, windowMinutes: 5, episodeId, courseId, deviceId: deviceId ?? null },
        },
      }).catch(() => {});
    }

    // Abnormal progress speed: claimed ≥15s credit but wall clock says <5s since last heartbeat
    const wallClockElapsed = existingProgress?.updatedAt
      ? Math.floor((now.getTime() - (existingProgress.updatedAt as Date).getTime()) / 1000)
      : null;
    if (wallClockElapsed !== null && wallClockElapsed < 5 && safeDelta >= 15) {
      await (prisma.securityLog.create as any)({
        data: {
          memberId: mId,
          eventType: 'ABNORMAL_PROGRESS_SPEED',
          metadata: { episodeId, courseId, reportedDelta: deltaSeconds, safeDelta, wallClockElapsed, deviceId: deviceId ?? null },
        },
      }).catch(() => {});
    }
  })().catch(() => {});

  if (finalIsCompleted && !existingProgress?.completed) {
    // Course % and the XP award are independent — run them together.
    const [pct, courseForXp] = await Promise.all([
      recalculateCourseProgress(request, courseId),
      (async () => {
        const course = await request.server.prisma.course.findUnique({
          where: { id: courseId },
          select: { xpPerEpisode: true, title: true },
        });
        // XP (and its tbt_activity_log row) is written before the stats refresh
        // below reads it. Idempotent: ON CONFLICT on (member_id, episode_id).
        await awardEpisodeXp(
          request.server.prisma as any,
          request.memberId,
          courseId,
          episodeId,
          (course as any)?.xpPerEpisode ?? 10,
        );
        return course;
      })(),
    ]);
    // Bust the enrollments cache so the /courses page progress bars reflect the
    // new progressPercentage immediately (not after the 60 s TTL expires).
    void invalidateCache(request.server.redis ?? null, `enrollments:v1:${request.memberId!}`);
    void awardVideoStreakPoints(request.server.prisma as any, request.memberId!, episodeId);

    // Points / streak / health refresh: ~12 sequential statements (incl. the
    // ledger backfill), ~4–5 s in production — awaiting it pushed completions
    // past the client's 15 s timeout. It only updates the stored header totals
    // and clears the me: cache when done (same as GET /me, which also runs it
    // without waiting), so the completion response does not wait for it.
    void recalculateMemberStats(request.server.prisma, request.memberId!, request.server.redis, { markActive: true }).catch(() => {});

    // 7.1 — episode complete notification
    void notifyEpisodeCompleted({
      prisma: request.server.prisma as any,
      io: request.server.io,
      memberId: request.memberId!,
      courseId,
      episodeId,
      episodeTitle: (episode as any).title ?? 'Episode',
    }).catch(() => {});

    // 7.1 — course 100% complete notification
    if (pct === 100) {
      void notifyCourseCompleted({
        prisma: request.server.prisma as any,
        io: request.server.io,
        memberId: request.memberId!,
        courseId,
        courseTitle: (courseForXp as any)?.title ?? 'the course',
      }).catch(() => {});
    }
  }

  void invalidateCache(request.server.redis ?? null, `cont-learn:v2:${request.memberId!}`);

  // ── MG-04: Early Completion Bonus ────────────────────────────────────────
  let bonusXpAwarded = 0;
  let completedEarly = false;
  if (finalIsCompleted && !existingProgress?.completed && timerStartedAt && timerSeconds && timerSeconds > 0) {
    const elapsed = Math.floor((Date.now() - timerStartedAt) / 1000);
    if (elapsed < timerSeconds) {
      completedEarly = true;
      // Fetch bonus XP from site config
      const cfgRows = await request.server.prisma.$queryRawUnsafe<Array<{ early_completion_bonus_xp: number }>>(
        `SELECT early_completion_bonus_xp FROM site_configs LIMIT 1`
      ).catch(() => []);
      bonusXpAwarded = cfgRows[0]?.early_completion_bonus_xp ?? 5;
      // Award bonus XP
      if (bonusXpAwarded > 0) {
        await (request.server.prisma as any).memberXP.create({
          data: {
            memberId: request.memberId,
            courseId,
            episodeId,
            points: bonusXpAwarded,
            source: 'early_completion',
          },
        }).catch(() => {});
        // Mark progress row
        await request.server.prisma.$executeRawUnsafe(
          `UPDATE member_episode_progress SET completed_early = true, timer_started_at = $1, timer_seconds = $2 WHERE member_id = $3::uuid AND episode_id = $4::uuid`,
          new Date(timerStartedAt), timerSeconds, request.memberId, episodeId
        ).catch(() => {});
      }
    }
  }

  return ok(reply, {
    lessonId: episodeId,
    completed: progress.completed,
    watchedSeconds: progress.lastWatchedSecs,
    actualWatchedSecs: progress.actualWatchedSecs,
    completedAt: progress.completedAt?.toISOString() ?? null,
    bonusXpAwarded,
    completedEarly,
  });
}

async function recalculateCourseProgress(request: FastifyRequest, courseId: string): Promise<number> {
  // Only count visible episodes so hidden/draft episodes don't dilute the
  // percentage and prevent completedAt from being set when all visible lessons
  // have been finished.
  const [total, completed] = await Promise.all([
    request.server.prisma.courseEpisode.count({ where: { courseId, isVisible: true } }),
    (request.server.prisma as any).courseEpisodeProgress.count({
      where: { memberId: request.memberId, episode: { courseId, isVisible: true }, completed: true },
    }),
  ]);

  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

  await request.server.prisma.courseEnrollment.updateMany({
    where: { memberId: request.memberId, courseId },
    data: {
      progressPercentage: pct,
      completedAt: pct === 100 ? new Date() : null,
    },
  });

  return pct;
}

// ─── Course access helpers ────────────────────────────────────────────────────

async function getCourseAccessRecord(prisma: any, memberId: string, courseId: string) {
  if (await isUnlockAllMember(prisma, memberId)) return { ...UNLOCK_ALL_ACCESS } as any;
  return prisma.courseAccess.findUnique({
    where: { memberId_courseId: { memberId, courseId } },
    select: {
      id: true, isActive: true, accessType: true, expiresAt: true, grantedAt: true,
      payment: { select: { paidAt: true, createdAt: true, amount: true, method: true, status: true } },
    },
  }).catch(() => null);
}

const MODULE_NOT_SELECTED = 'This course belongs to a mentorship module you have not selected';

// Mentorship-module gate on course content (lib/mentorshipModules.ts). Applied
// on top of CourseAccess wherever content is served, so hiding a module in the
// UI is never the only barrier. Fails closed: a lookup error denies.
// Exception: explicit CourseAccess granted by an admin always bypasses the module gate —
// a member with direct access to a course must be able to access it regardless of module selection.
async function isCourseInMemberModules(request: FastifyRequest, courseId: string): Promise<boolean> {
  try {
    const access = await loadMemberModuleAccess(request.server.prisma, request.server.redis ?? null, request.memberId!);
    if (!access.restricted) return true;
    // Explicit admin-granted CourseAccess overrides module restrictions
    const courseAccess = await getCourseAccessRecord(request.server.prisma as any, request.memberId!, courseId);
    if (isAccessValid(courseAccess)) return true;
    const rows = await request.server.prisma.$queryRawUnsafe<{ module: string | null }[]>(
      `SELECT module FROM courses WHERE id = $1::uuid`, courseId,
    );
    return isCourseModuleAllowed(rows[0]?.module ?? null, access);
  } catch (err) {
    request.log.error({ err, courseId }, 'mentorship module gate failed');
    return false;
  }
}

function isAccessValid(access: { isActive: boolean; accessType: string; expiresAt: Date | null } | null): boolean {
  if (!access || !access.isActive) return false;
  if (access.accessType === 'lifetime') return true;
  if (!access.expiresAt) return false;
  return access.expiresAt > new Date();
}

async function awardEpisodeXp(prisma: any, memberId: string, courseId: string, episodeId: string, xpAmount: number) {
  try {
    // INSERT ... ON CONFLICT DO NOTHING prevents duplicate XP when the client retries
    // the progress POST (e.g. on network flicker). The unique index on
    // (member_id, episode_id) WHERE episode_id IS NOT NULL enforces this at DB level.
    // RETURNING id lets us immediately write the matching tbt_activity_log row so
    // the streak is visible without waiting for the lazy syncLegacyPointsToLedger
    // backfill that runs on the next /me request.
    const xpRows = (await prisma.$queryRawUnsafe(
      `INSERT INTO member_xp (id, member_id, course_id, episode_id, source, amount, earned_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 'episode_complete', $4, NOW())
       ON CONFLICT (member_id, episode_id) WHERE episode_id IS NOT NULL DO NOTHING
       RETURNING id`,
      memberId, courseId, episodeId, xpAmount,
    )) as Array<{ id: string }>;
    const xpRow = xpRows[0];

    // Write tbt_activity_log immediately (same row syncLegacyPointsToLedger would
    // create, so subsequent backfill calls hit ON CONFLICT and are no-ops).
    if (xpRow?.id) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO tbt_activity_log (member_id, points, source, reference_id, activity_date)
         VALUES ($1::uuid, $2, 'course_xp', $3::uuid, ${ACTIVITY_DATE_SQL})
         ON CONFLICT (member_id, source, reference_id) WHERE reference_id IS NOT NULL DO NOTHING`,
        memberId, xpAmount, xpRow.id,
      );
    }

    // Update course streak
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const streak = await prisma.courseStreak.findUnique({
      where: { memberId_courseId: { memberId, courseId } },
    });
    if (!streak) {
      await prisma.courseStreak.create({
        data: { memberId, courseId, currentStreak: 1, longestStreak: 1, lastActivityAt: now },
      });
    } else {
      const lastDay = new Date((streak.lastActivityAt as Date).getTime());
      lastDay.setHours(0, 0, 0, 0);
      const daysDiff = Math.floor((today.getTime() - lastDay.getTime()) / 86_400_000);
      let newStreak = streak.currentStreak;
      if (daysDiff === 1) newStreak += 1;
      else if (daysDiff > 1) newStreak = 1;
      await prisma.courseStreak.update({
        where: { memberId_courseId: { memberId, courseId } },
        data: { currentStreak: newStreak, longestStreak: Math.max(newStreak, streak.longestStreak), lastActivityAt: now },
      });
    }
  } catch { /* fire-and-forget */ }
}

// Streak Points — video side. Pays the episode's admin-configured streak_points
// into the existing points_ledger, once per member per episode. App-level
// pre-check is the fast path; the DB partial unique index
// points_ledger_episode_completion_dedup (prisma.ts) is the real backstop against
// a duplicate award if this ever races.
async function awardVideoStreakPoints(prisma: any, memberId: string, episodeId: string) {
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT streak_points FROM course_episodes WHERE id = $1::uuid`, episodeId,
    )) as { streak_points: number }[];
    const points = Number(rows[0]?.streak_points ?? 0);
    if (points <= 0) return;
    const already = await prisma.pointsLedger.findFirst({
      where: { memberId, referenceType: 'episode_completion', referenceId: episodeId },
      select: { id: true },
    });
    if (already) return;
    await prisma.pointsLedger.create({
      data: { memberId, points, reason: 'Video completed', referenceType: 'episode_completion', referenceId: episodeId },
    });
  } catch { /* fire-and-forget, matches awardEpisodeXp style */ }
}

// ─── Course quiz submission ───────────────────────────────────────────────────

export async function submitCourseQuizHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId, epId } = request.params as { id: string; epId: string };
  const { answers } = request.body as { answers: Record<string, string> };

  const accessRecord = await getCourseAccessRecord(request.server.prisma as any, request.memberId, courseId);
  if (!isAccessValid(accessRecord)) return fail(reply, 403, 'Access required for this course');
  if (!(await isCourseInMemberModules(request, courseId))) return fail(reply, 403, MODULE_NOT_SELECTED);

  const episode = await request.server.prisma.courseEpisode.findFirst({
    where: { id: epId, courseId },
    select: { id: true, title: true, quizData: true, courseId: true },
  });
  if (!episode) return fail(reply, 404, 'Episode not found in this course');

  const quizData = episode.quizData as any;
  if (!quizData?.questions?.length) return fail(reply, 400, 'This episode has no quiz');

  const questions: any[] = quizData.questions;
  let correct = 0;
  for (const q of questions) {
    const chosen = answers[q.id];
    const correctOpt = q.options?.find((o: any) => o.correct);
    if (correctOpt && chosen === correctOpt.id) correct++;
  }

  const score = Math.round((correct / questions.length) * 100);
  const course = await request.server.prisma.course.findUnique({
    where: { id: courseId },
    select: { passingScorePercent: true, xpPerEpisode: true },
  });
  const passing = (course as any)?.passingScorePercent ?? 70;
  const passed = score >= passing;

  const attempt = await (request.server.prisma as any).courseQuizAttempt.create({
    data: { memberId: request.memberId, episodeId: epId, answers, score, passed },
  });

  const xp = (course as any)?.xpPerEpisode ?? 10;
  if (passed) {
    void awardEpisodeXp(request.server.prisma as any, request.memberId, courseId, epId, xp);

    // 7.1 — quiz passed notification
    void notifyQuizPassed({
      prisma: request.server.prisma as any,
      io: request.server.io,
      memberId: request.memberId!,
      courseId,
      episodeId: epId,
      episodeTitle: (episode as any).title ?? 'Episode',
      score,
      xp,
    }).catch(() => {});
  }

  return ok(reply, { attemptId: attempt.id, score, passed, correct, total: questions.length });
}

// ─── Course reflections ───────────────────────────────────────────────────────

export async function upsertReflectionHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId, lessonId } = request.params as { courseId: string; lessonId: string };
  const { text } = request.body as { text: string };
  if (!text?.trim()) return fail(reply, 400, 'text is required');

  await request.server.prisma.$executeRawUnsafe(
    `INSERT INTO course_reflections (member_id, course_id, lesson_id, text, saved_at)
     VALUES ($1::uuid, $2, $3, $4, NOW())
     ON CONFLICT (member_id, course_id, lesson_id)
     DO UPDATE SET text = EXCLUDED.text, saved_at = NOW()`,
    request.memberId, courseId, lessonId, text.trim(),
  );
  return ok(reply, { saved: true });
}

export async function listReflectionsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId } = request.params as { courseId: string };

  const rows = await request.server.prisma.$queryRawUnsafe<
    Array<{ lesson_id: string; text: string; saved_at: Date }>
  >(
    `SELECT lesson_id, text, saved_at FROM course_reflections
     WHERE member_id = $1::uuid AND course_id = $2
     ORDER BY saved_at DESC`,
    request.memberId, courseId,
  );

  return ok(reply, rows.map((r) => ({
    lessonId: r.lesson_id,
    text: r.text,
    savedAt: r.saved_at,
  })));
}

// ─── Lesson feedback (1-10 rating + optional text, per lesson) ────────────────

export async function upsertLessonFeedbackHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId, lessonId } = request.params as { courseId: string; lessonId: string };
  const { rating, feedbackText, liked } = request.body as { rating: number; feedbackText?: string; liked?: boolean };

  const ratingNum = Number(rating);
  if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 10) {
    return fail(reply, 400, 'rating must be an integer between 1 and 10');
  }
  if (liked !== undefined && typeof liked !== 'boolean') {
    return fail(reply, 400, 'liked must be a boolean');
  }

  await request.server.prisma.$executeRawUnsafe(
    `INSERT INTO lesson_feedback (member_id, course_id, lesson_id, rating, feedback_text, liked, updated_at)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (member_id, course_id, lesson_id)
     DO UPDATE SET rating = EXCLUDED.rating, feedback_text = EXCLUDED.feedback_text, liked = EXCLUDED.liked, updated_at = NOW()`,
    request.memberId, courseId, lessonId, ratingNum, feedbackText?.trim() || null, liked ?? null,
  );
  return ok(reply, { saved: true });
}

export async function listLessonFeedbackHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId } = request.params as { courseId: string };

  const rows = await request.server.prisma.$queryRawUnsafe<
    Array<{ lesson_id: string; rating: number; feedback_text: string | null; liked: boolean | null; updated_at: Date }>
  >(
    `SELECT lesson_id, rating, feedback_text, liked, updated_at FROM lesson_feedback
     WHERE member_id = $1::uuid AND course_id = $2
     ORDER BY updated_at DESC`,
    request.memberId, courseId,
  );

  return ok(reply, rows.map((r) => ({
    lessonId: r.lesson_id,
    rating: Number(r.rating),
    feedbackText: r.feedback_text,
    liked: r.liked,
    updatedAt: r.updated_at,
  })));
}

// ─── Course XP & leaderboard ─────────────────────────────────────────────────

export async function getCourseXpHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };

  const accessRecord = await getCourseAccessRecord(request.server.prisma as any, request.memberId, courseId);
  if (!isAccessValid(accessRecord)) return fail(reply, 403, 'Access required for this course');

  try {
    const rows = await (request.server.prisma as any).memberXP.findMany({
      where: { memberId: request.memberId, courseId },
      select: { id: true, source: true, amount: true, earnedAt: true },
      orderBy: { earnedAt: 'desc' },
    });

    const total = (rows as any[]).reduce((sum: number, r: any) => sum + r.amount, 0);
    // Same streak as every other page (loadStreakSummary), not the per-course table.
    const streak = await loadStreakSummary(request.server.prisma, request.server.redis ?? null, request.memberId!).catch(() => null);

    return ok(reply, { totalXp: total, currentStreak: streak?.currentStreak ?? 0, longestStreak: streak?.longestStreak ?? 0, history: rows });
  } catch {
    return ok(reply, { totalXp: 0, currentStreak: 0, longestStreak: 0, history: [] });
  }
}

export async function getUserCourseLeaderboardHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const { limit = 20 } = request.query as any;

  try {
    const rows = await (request.server.prisma as any).memberXP.groupBy({
      by: ['memberId'],
      _sum: { amount: true },
      where: { courseId },
      orderBy: { _sum: { amount: 'desc' } },
      take: Number(limit),
    });

    const memberIds = (rows as any[]).map((r: any) => r.memberId);
    const members = await request.server.prisma.member.findMany({
      where: { id: { in: memberIds } },
      select: { id: true, firstName: true, lastName: true, profilePhotoUrl: true },
    });

    const memberMap = new Map(members.map((m) => [m.id, m]));
    const myEntry = (rows as any[]).find((r: any) => r.memberId === request.memberId);
    const myRank = myEntry ? (rows as any[]).indexOf(myEntry) + 1 : null;

    const data = (rows as any[]).map((r: any, i: number) => ({
      rank: i + 1,
      memberId: r.memberId,
      member: memberMap.get(r.memberId) ?? null,
      totalXp: r._sum?.amount ?? 0,
      isMe: r.memberId === request.memberId,
    }));

    return ok(reply, { leaderboard: data, myRank });
  } catch {
    return ok(reply, { leaderboard: [], myRank: null });
  }
}

export async function getUserBadgesHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const cacheKey = `user:badges:${request.memberId}`;
  const cached = await cacheGet<any[]>(redis, cacheKey);
  if (cached) return ok(reply, cached);

  const badges = await (request.server.prisma as any).memberCourseBadge.findMany({
    where: { memberId: request.memberId },
    include: { badge: true },
    orderBy: { earnedAt: 'desc' },
  });

  const data = (badges as any[]).map((b: any) => ({
    id: b.id,
    earnedAt: b.earnedAt,
    badge: b.badge,
  }));
  void cacheSet(redis, cacheKey, data, 120);
  return ok(reply, data);
}

// Streak Points history — reads the existing points_ledger for the two award
// paths that feed it (video: reference_type='episode_completion', written by
// awardVideoStreakPoints above; task: reference_type in ('task_submission',
// 'milestone') written by the pre-existing completionMode flow, scoped here to
// course-episode tasks via course_episode_id IS NOT NULL). points_ledger has no
// other reader anywhere in the backend today — this is the first.
export async function getMyStreakPointsHandler(request: FastifyRequest, reply: FastifyReply) {
  const rows = await request.server.prisma.$queryRawUnsafe<StreakPointsRow[]>(
    `SELECT pl.points, pl.reference_type, pl.created_at,
       CASE
         WHEN pl.reference_type = 'episode_completion' THEN ce.title
         WHEN pl.reference_type = 'task_submission' THEN t1.title
         WHEN pl.reference_type = 'milestone' THEN t2.title
       END AS title
     FROM points_ledger pl
     LEFT JOIN course_episodes ce ON pl.reference_type = 'episode_completion' AND ce.id = pl.reference_id
     LEFT JOIN task_submissions ts ON pl.reference_type = 'task_submission' AND ts.id = pl.reference_id
     LEFT JOIN tasks t1 ON t1.id = ts.task_id AND t1.course_episode_id IS NOT NULL
     LEFT JOIN tasks t2 ON pl.reference_type = 'milestone' AND t2.id = pl.reference_id AND t2.course_episode_id IS NOT NULL
     WHERE pl.member_id = $1::uuid
       AND (
         pl.reference_type = 'episode_completion'
         OR (pl.reference_type = 'task_submission' AND t1.id IS NOT NULL)
         OR (pl.reference_type = 'milestone' AND t2.id IS NOT NULL)
       )
     ORDER BY pl.created_at DESC`,
    request.memberId,
  ).catch(() => [] as StreakPointsRow[]);

  return ok(reply, computeStreakPointsSummary(rows));
}

// Header streak widget — same tbt_activity_log ledger + UTC day rule as the
// dashboard "Current Streak" stat (computeMemberStats), plus longest streak and
// a 7-day activity strip. Cached briefly because the navbar mounts on every page.
export async function getMyStreakHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const prisma = request.server.prisma;
  // Mentorship demo mode: the streak comes entirely from the demo history, so
  // the real computation (and its cache) is skipped for the demo member.
  if (await isMentorshipDemoRequest(request)) {
    markDemo(reply);
    return ok(reply, (await buildDemoOverlay(request)).streak);
  }
  const summary = await loadStreakSummary(prisma, request.server.redis ?? null, memberId);
  return ok(reply, summary);
}

/**
 * The member's streak — the ONE definition every page shows (navbar flame,
 * Dashboard, Profile, Mentorship, course "Your Stats"). Before, those read three
 * different stores (this ledger, members.current_streak and the per-course
 * course_streaks table) and disagreed (QA-06). Cached 60 s under `streak:<id>`.
 */
async function loadStreakSummary(prisma: any, redis: any, memberId: string) {
  return cacheGetOrCompute(redis, `streak:${memberId}`, 60, () => computeMemberStreak(prisma, memberId));
}

/** Uncached loadStreakSummary, for callers that cache their own result (mentorship stats). */
async function computeMemberStreak(prisma: any, memberId: string) {
  await syncLegacyPointsToLedger(prisma, memberId).catch(() => {});
  // Only qualifying activity marks a day (lib/activityDays.ts) — coin spends,
  // coin purchases, admin grants and bonuses are ledger bookkeeping, not activity.
  const rows = await prisma.$queryRawUnsafe(
    `SELECT activity_date, COALESCE(SUM(points), 0)::bigint AS points
     FROM tbt_activity_log
     WHERE member_id = $1::uuid AND source IN (${QUALIFYING_SOURCES_SQL})
     GROUP BY activity_date`,
    memberId,
  ).catch(() => [] as StreakActivityRow[]) as StreakActivityRow[];
  return computeStreakSummary(rows, programToday(new Date(), PROGRAM_TZ));
}

// Daily Time Spent heartbeat — sent about once a minute by the web app while
// the member is using it. The client only reports facts (tab visible, recent
// interaction, media playing); the server decides whether the minute counts
// and takes the minute from its own clock. Duplicate heartbeats in the same
// minute (retries, several tabs or devices) count once.
export async function activityHeartbeatHandler(request: FastifyRequest, reply: FastifyReply) {
  const { active, media } = isActiveHeartbeat(request.body);
  if (!active) return ok(reply, { recorded: false });
  try {
    await recordActiveMinute(request.server.prisma, request.memberId!, media);
    // Admin Insights > Usage: one active minute for the page section the member is on.
    const sec = pageSection((request.body as { path?: unknown } | undefined)?.path);
    if (sec) {
      await request.server.prisma.$executeRawUnsafe(
        `INSERT INTO member_section_minutes (member_id, activity_date, section, ref_id, minutes)
         VALUES ($1::uuid, (now() AT TIME ZONE '${ACTIVITY_TIMEZONE}')::date, $2, $3, 1)
         ON CONFLICT (member_id, activity_date, section, ref_id)
         DO UPDATE SET minutes = member_section_minutes.minutes + 1`,
        request.memberId!, sec.section, sec.refId,
      ).catch((err: unknown) => request.log.warn({ err }, 'section minute failed'));
    }
    return ok(reply, { recorded: true });
  } catch (err) {
    request.log.warn({ err }, 'activity heartbeat failed');
    return ok(reply, { recorded: false });
  }
}

// GET /api/user/activity/history — the member's own Daily Time Spent, date by
// date, from their onboarding date to today (Daily Time Spent popup). Same
// source as the dashboard card (member_daily_activity active minutes, program
// timezone); always scoped to req.memberId. Days before tracking went live are
// reported as untracked (trackedFrom), never as 0.
export async function activityHistoryHandler(request: FastifyRequest, reply: FastifyReply) {
  const prisma = request.server.prisma;
  const memberId = request.memberId!;
  try {
    const [m] = await prisma.$queryRawUnsafe<any[]>(
      `SELECT first_name AS "firstName", last_name AS "lastName",
              to_char((COALESCE(onboarding_reviewed_at, onboarding_submitted_at, created_at) AT TIME ZONE '${ACTIVITY_TIMEZONE}')::date, 'YYYY-MM-DD') AS "onboardingDate",
              CASE WHEN onboarding_reviewed_at IS NOT NULL THEN 'approved'
                   WHEN onboarding_submitted_at IS NOT NULL THEN 'submitted'
                   ELSE 'joined' END AS "onboardingSource"
         FROM members WHERE id = $1::uuid`,
      memberId,
    );
    if (!m) return reply.status(404).send({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Member not found' } });
    const today = await getActivityToday(prisma);
    const maxDays = 1095;
    const fromDate = new Date(Date.parse(`${today}T00:00:00Z`) - (maxDays - 1) * 86_400_000).toISOString().slice(0, 10);
    const [rows, trackingStartDate] = await Promise.all([
      getMemberDailyRows(prisma, memberId, fromDate),
      getTrackingStartDate(prisma),
    ]);
    const history = buildUsageHistory(rows, { today, onboardingDate: m.onboardingDate ?? null, trackingStartDate, maxDays });
    return ok(reply, {
      timezone: ACTIVITY_TIMEZONE,
      memberName: [m.firstName, m.lastName].filter(Boolean).join(' ').trim() || null,
      onboardingSource: m.onboardingSource,
      trackingStartDate,
      ...history,
    });
  } catch (err) {
    request.log.error({ err }, 'activity history failed');
    return reply.status(500).send({ success: false, data: null, error: { code: 'INTERNAL', message: 'Could not load your time spent history' } });
  }
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

export async function getDashboardStatsHandler(request: FastifyRequest, reply: FastifyReply) {
  const now = new Date();
  const redis = request.server.redis ?? null;
  const statsKey = `dash:stats:${request.memberId}`;
  const cachedStats = await cacheGet<Record<string, unknown>>(redis, statsKey);
  if (cachedStats) {
    return ok(reply, cachedStats);
  }

  // upcomingEvents is user-agnostic — cache it globally for 60 seconds
  const eventsKey = 'events:upcoming-count';
  let upcomingEvents = await cacheGet<number>(redis, eventsKey);
  if (upcomingEvents === null) {
    upcomingEvents = await request.server.prisma.event.count({
      where: { eventDate: { gt: now }, status: 'scheduled' },
    });
    await cacheSet(redis, eventsKey, upcomingEvents, 60);
  }

  // Merge the two enrollment counts into one raw query to halve the DB round-trips
  // under concurrent load (150 VUs × 4 queries → 150 VUs × 3 queries).
  const [enrollmentCounts, member, unreadNotifications, streak] = await Promise.all([
    request.server.prisma.$queryRawUnsafe<{ total: string; completed: string }[]>(
      `SELECT COUNT(*)::text AS total, COUNT(completed_at)::text AS completed
       FROM course_enrollments WHERE member_id = $1::uuid`,
      request.memberId
    ).catch(() => [{ total: '0', completed: '0' }] as { total: string; completed: string }[]),
    request.server.prisma.member.findUnique({
      where: { id: request.memberId },
      select: { totalPoints: true, currentStreak: true },
    }),
    request.server.prisma.notification.count({
      where: { memberId: request.memberId, isRead: false },
    }),
    loadStreakSummary(request.server.prisma, redis, request.memberId!).catch(() => null),
  ]);

  const totalCourses = parseInt(enrollmentCounts[0]?.total ?? '0', 10);
  const completedCourses = parseInt(enrollmentCounts[0]?.completed ?? '0', 10);

  const statsPayload = {
    totalCourses,
    completedCourses,
    inProgressCourses: totalCourses - completedCourses,
    totalPoints: member?.totalPoints ?? 0,
    currentStreak: streak?.currentStreak ?? member?.currentStreak ?? 0,
    upcomingEvents,
    unreadNotifications,
  };
  void cacheSet(redis, statsKey, statsPayload, 120);
  return ok(reply, statsPayload);
}

export async function getContinueLearningHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const clKey = `cont-learn:v3:${request.memberId}`;
  const data = await cacheGetOrCompute<unknown[]>(redis, clKey, 120, async () => {

  // Fetch recent activity across both types — no completion filter so recently-finished
  // items stay visible. Fetch more than needed so deduplication still yields up to 6.
  const [courseProgress, workshopProgress] = await Promise.all([
    request.server.prisma.courseEpisodeProgress.findMany({
      where: { memberId: request.memberId },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        episodeId: true,
        lastWatchedSecs: true,
        completed: true,
        updatedAt: true,
        episode: {
          select: {
            title: true,
            order: true,
            courseId: true,
            durationSeconds: true,
            course: {
              select: {
                title: true,
                thumbnailUrl: true,
                _count: { select: { courseEpisodes: true } },
              },
            },
          },
        },
      },
    }),
    request.server.prisma.memberEpisodeProgress.findMany({
      where: { memberId: request.memberId },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        episodeId: true,
        lastWatchedSecs: true,
        isCompleted: true,
        updatedAt: true,
        episode: {
          select: {
            title: true,
            order: true,
            durationSeconds: true,
            challenge: {
              select: {
                title: true,
                workshop: { select: { title: true, slug: true, thumbnailUrl: true } },
                _count: { select: { episodes: true } },
              },
            },
          },
        },
      },
    }),
  ]);

  // Progress % based on playhead position
  const pct = (lastWatched: number, duration: number | null | undefined) =>
    duration && duration > 0 ? Math.min(100, Math.round((lastWatched / duration) * 100)) : 0;

  // Deduplicate — keep only the most-recently-watched episode per course / workshop
  const seenCourseIds = new Set<string>();
  const dedupedCourses = courseProgress.filter(p => {
    const key = p.episode.courseId;
    if (seenCourseIds.has(key)) return false;
    seenCourseIds.add(key);
    return true;
  });

  const seenWorkshopSlugs = new Set<string>();
  const dedupedWorkshops = workshopProgress.filter(p => {
    const key = p.episode.challenge.workshop.slug;
    if (seenWorkshopSlugs.has(key)) return false;
    seenWorkshopSlugs.add(key);
    return true;
  });

  // Batch-fetch per-course completion counts and next uncompleted episodes.
  // Fixes two bugs: (a) progressPercent was episode-playhead %, not course %;
  // (b) isCompleted was episode-level — finishing lesson 3 hid the entire course
  // from Continue Learning even though lesson 4 hadn't been started yet.
  const clCompletedMap = new Map<string, number>();
  const clNextEpMap = new Map<string, { id: string; title: string; order: number; durationSeconds: number | null; lastWatchedSecs: number }>();
  const clDurMap = new Map<string, { durationDisplay: string | null; taskDurationDisplay: string | null }>();
  if (dedupedCourses.length > 0) {
    const courseIds = dedupedCourses.map(p => p.episode.courseId);
    const phs = courseIds.map((_, i) => `$${i + 2}::uuid`).join(', ');
    const durPhs = courseIds.map((_, i) => `$${i + 1}::uuid`).join(', ');
    const [clRows, nextRows, durRows] = await Promise.all([
      request.server.prisma.$queryRawUnsafe<Array<{ course_id: string; count: number }>>(
        `SELECT ce.course_id, COUNT(*)::int AS count
         FROM course_episode_progress cep
         JOIN course_episodes ce ON cep.episode_id = ce.id
         WHERE cep.member_id = $1::uuid AND cep.completed = true AND ce.course_id IN (${phs})
         GROUP BY ce.course_id`,
        request.memberId,
        ...courseIds,
      ),
      request.server.prisma.$queryRawUnsafe<Array<{
        course_id: string;
        next_episode_id: string;
        next_episode_title: string;
        next_episode_order: number;
        next_duration_seconds: number | null;
        next_watched_secs: number;
      }>>(
        `SELECT DISTINCT ON (ce.course_id) ce.course_id, ce.id AS next_episode_id,
                ce.title AS next_episode_title, ce."order" AS next_episode_order,
                ce.duration_seconds AS next_duration_seconds,
                COALESCE(partial.last_watched_secs, 0) AS next_watched_secs
         FROM course_episodes ce
         LEFT JOIN course_episode_progress completed_cep
           ON completed_cep.episode_id = ce.id AND completed_cep.member_id = $1::uuid AND completed_cep.completed = true
         LEFT JOIN course_episode_progress partial
           ON partial.episode_id = ce.id AND partial.member_id = $1::uuid
         WHERE ce.course_id IN (${phs}) AND completed_cep.episode_id IS NULL
         ORDER BY ce.course_id, ce."order" ASC`,
        request.memberId,
        ...courseIds,
      ),
      request.server.prisma.$queryRawUnsafe<Array<{
        course_id: string;
        total_secs: bigint;
        total_timer_secs: bigint;
        duration_hours: number | null;
      }>>(
        `SELECT ce.course_id,
                SUM(COALESCE(ce.duration_seconds, 0))::bigint AS total_secs,
                SUM(COALESCE(ce.timer_seconds, 0))::bigint AS total_timer_secs,
                c.duration_hours
         FROM course_episodes ce
         JOIN courses c ON c.id = ce.course_id
         WHERE ce.course_id IN (${durPhs}) AND ce.is_visible = true
         GROUP BY ce.course_id, c.duration_hours`,
        ...courseIds,
      ).catch(() => [] as any[]),
    ]);
    for (const r of clRows) clCompletedMap.set(r.course_id, Number(r.count));
    for (const r of nextRows) {
      clNextEpMap.set(r.course_id, {
        id: r.next_episode_id,
        title: r.next_episode_title,
        order: Number(r.next_episode_order),
        durationSeconds: r.next_duration_seconds != null ? Number(r.next_duration_seconds) : null,
        lastWatchedSecs: Number(r.next_watched_secs),
      });
    }
    for (const r of durRows) {
      const totalSecs = Number(r.total_secs);
      const totalTimerSecs = Number(r.total_timer_secs);
      const durationHours = r.duration_hours != null ? Number(r.duration_hours) : null;
      let durationDisplay: string | null = null;
      if (durationHours != null && durationHours > 0) {
        durationDisplay = durationHours >= 1
          ? `${durationHours}hr`
          : `${Math.round(durationHours * 60)}min`;
      } else if (totalSecs > 0) {
        const h = Math.floor(totalSecs / 3600);
        const m = Math.round((totalSecs % 3600) / 60);
        durationDisplay = h > 0 ? `${h}hr${m > 0 ? ` ${m}min` : ''}` : `${m}min`;
      }
      let taskDurationDisplay: string | null = null;
      if (totalTimerSecs > 0) {
        const h = Math.floor(totalTimerSecs / 3600);
        const m = Math.round((totalTimerSecs % 3600) / 60);
        taskDurationDisplay = h > 0 ? `${h}hr${m > 0 ? ` ${m}min` : ''}` : `${m}min`;
      }
      clDurMap.set(r.course_id, { durationDisplay, taskDurationDisplay });
    }
  }

  // Note: `_ms` is a private sort key stripped before the response goes over
  // the wire. `updatedAt` is returned as an ISO string so it matches the
  // Flutter WatchHistoryItem model (`String? updatedAt`) — earlier the raw
  // getTime() number caused a Dart TypeError at parse time in release mode,
  // which the dashboard surfaced as "Failed to load. Retry."
  const combined = [
    ...dedupedCourses.map(p => {
      const episodeCount = p.episode.course._count.courseEpisodes;
      const completedLessons = clCompletedMap.get(p.episode.courseId) ?? 0;
      const nextEp = clNextEpMap.get(p.episode.courseId);
      // Point to the next uncompleted episode; fall back to last-watched.
      const targetId    = nextEp?.id    ?? p.episodeId;
      const targetTitle = nextEp?.title ?? p.episode.title;
      const targetOrder = nextEp?.order ?? p.episode.order;
      const dur = clDurMap.get(p.episode.courseId);
      return {
        type: 'course' as const,
        id: p.episode.courseId,
        lessonId: targetId,
        title: p.episode.course.title,
        thumbnailUrl: p.episode.course.thumbnailUrl ?? null,
        lastLessonTitle: targetTitle,
        challengeTitle: null as string | null,
        lastWatchedSecs: nextEp != null ? nextEp.lastWatchedSecs : p.lastWatchedSecs,
        durationSeconds: nextEp != null ? nextEp.durationSeconds : (p.episode.durationSeconds ?? null),
        remainingSecs: Math.max(0, ((nextEp != null ? nextEp.durationSeconds : p.episode.durationSeconds) ?? 0) - (nextEp != null ? nextEp.lastWatchedSecs : p.lastWatchedSecs)),
        episodeOrder: targetOrder,
        episodeCount,
        completedLessons,
        progressPercent: episodeCount > 0 ? Math.round((completedLessons / episodeCount) * 100) : 0,
        isCompleted: episodeCount > 0 && completedLessons >= episodeCount,
        updatedAt: p.updatedAt.toISOString(),
        durationDisplay: dur?.durationDisplay ?? null,
        taskDurationDisplay: dur?.taskDurationDisplay ?? null,
        _ms: p.updatedAt.getTime(),
      };
    }),
    ...dedupedWorkshops.map(p => ({
      type: 'workshop' as const,
      id: p.episode.challenge.workshop.slug,
      lessonId: p.episodeId,
      title: p.episode.challenge.workshop.title,
      thumbnailUrl: p.episode.challenge.workshop.thumbnailUrl ?? null,
      lastLessonTitle: p.episode.title,
      challengeTitle: p.episode.challenge.title,
      lastWatchedSecs: p.lastWatchedSecs,
      durationSeconds: p.episode.durationSeconds ?? null,
      remainingSecs: Math.max(0, (p.episode.durationSeconds ?? 0) - p.lastWatchedSecs),
      episodeOrder: p.episode.order,
      episodeCount: p.episode.challenge._count.episodes,
      progressPercent: pct(p.lastWatchedSecs, p.episode.durationSeconds),
      isCompleted: p.isCompleted,
      updatedAt: p.updatedAt.toISOString(),
      _ms: p.updatedAt.getTime(),
    })),
  ]
    .sort((a, b) => b._ms - a._ms)
    .slice(0, 6)
    .map(({ _ms: _ignored, ...rest }) => rest);

    return combined;
  });
  return ok(reply, data);
}

// ─── Events ──────────────────────────────────────────────────────────────────

export async function listUserEventsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { page = 1, limit = 24, search } = request.query as {
    page?: number;
    limit?: number;
    search?: string;
  };

  const where: Record<string, unknown> = {};
  if (search?.trim()) {
    where.OR = [
      { title: { contains: search.trim(), mode: 'insensitive' } },
      { description: { contains: search.trim(), mode: 'insensitive' } },
    ];
  }

  const [events, total] = await Promise.all([
    request.server.prisma.event.findMany({
      where: where as any,
      orderBy: { eventDate: 'asc' },
      take: Number(limit),
      skip: (Number(page) - 1) * Number(limit),
    }),
    request.server.prisma.event.count({ where: where as any }),
  ]);

  return ok(reply, events, { total, page: Number(page), limit: Number(limit) });
}

export async function getUserEventHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const event = await request.server.prisma.event.findUnique({ where: { id } });
  if (!event) return fail(reply, 404, 'Event not found');
  return ok(reply, event);
}

export async function registerForEventHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: eventId } = request.params as { id: string };

  const event = await request.server.prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, status: true },
  });
  if (!event) return fail(reply, 404, 'Event not found');

  const existing = await request.server.prisma.eventRegistration.findFirst({
    where: { memberId: request.memberId, eventId },
  });
  if (existing) return ok(reply, { registered: true });

  await request.server.prisma.eventRegistration.create({
    data: { memberId: request.memberId, eventId },
  });

  return reply.status(201).send({ success: true, data: { registered: true }, error: null });
}

// ─── Programs ─────────────────────────────────────────────────────────────────

export async function listUserProgramsHandler(request: FastifyRequest, reply: FastifyReply) {
  const programs = await request.server.prisma.program.findMany({
    where: { status: 'active' },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      description: true,
      durationDays: true,
      incubationDays: true,
      status: true,
      createdAt: true,
    },
  });
  return ok(reply, programs);
}

export async function getUserProgramHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const [program, enrollmentCount] = await Promise.all([
    request.server.prisma.program.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        description: true,
        durationDays: true,
        incubationDays: true,
        status: true,
        createdAt: true,
        batches: {
          // `status` is a raw-SQL column — cast to bypass typecheck.
          where: { status: 'active' } as any,
          select: { id: true, name: true },
          take: 5,
        },
        tasks: {
          where: { batchId: null, isActive: true },
          orderBy: [{ dayNumber: 'asc' }, { sortOrder: 'asc' }],
          select: {
            id: true,
            title: true,
            description: true,
            dayNumber: true,
            estimatedMinutes: true,
            isMilestone: true,
            proofType: true,
            basePoints: true,
          },
        },
      },
    }),
    request.server.prisma.programEnrollment.count({
      where: { memberId: request.memberId!, programId: id },
    }),
  ]);
  if (!program) return fail(reply, 404, 'Program not found');
  return ok(reply, { ...program, isEnrolled: enrollmentCount > 0 });
}

export async function enrollInProgramHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const program = await request.server.prisma.program.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!program) return fail(reply, 404, 'Program not found');
  if (program.status !== 'active') return fail(reply, 400, 'Program is not currently active');
  await request.server.prisma.programEnrollment.upsert({
    where: { memberId_programId: { memberId: request.memberId!, programId: id } },
    create: { memberId: request.memberId!, programId: id },
    update: {},
  });
  return reply.status(201).send({ success: true, data: { enrolled: true }, error: null });
}

// ─── Webinars ─────────────────────────────────────────────────────────────────

export async function listUserWebinarsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { page = 1, limit = 24, status } = request.query as {
    page?: number;
    limit?: number;
    status?: string;
  };

  const where: Record<string, unknown> = {};
  if (status) where.status = status;

  const [webinars, total] = await Promise.all([
    request.server.prisma.webinar.findMany({
      where: where as any,
      include: {
        host: {
          select: { id: true, fullName: true, profilePhotoUrl: true, designation: true },
        },
      },
      orderBy: { scheduledAt: 'desc' },
      take: Number(limit),
      skip: (Number(page) - 1) * Number(limit),
    }),
    request.server.prisma.webinar.count({ where: where as any }),
  ]);

  const data = webinars.map((w) => ({
    id: w.id,
    title: w.title,
    description: w.description,
    scheduledAt: w.scheduledAt,
    durationMinutes: w.durationMinutes,
    status: w.status,
    streamUrl: w.meetingUrl ?? null,
    recordingUrl: w.recordingUrl ?? null,
    host: w.host ?? null,
  }));

  return ok(reply, data, { total, page: Number(page), limit: Number(limit) });
}

export async function getUserWebinarHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const webinar = await request.server.prisma.webinar.findUnique({
    where: { id },
    include: {
      host: {
        select: { id: true, fullName: true, profilePhotoUrl: true, designation: true },
      },
    },
  });
  if (!webinar) return fail(reply, 404, 'Webinar not found');

  return ok(reply, {
    id: webinar.id,
    title: webinar.title,
    description: webinar.description,
    scheduledAt: webinar.scheduledAt,
    durationMinutes: webinar.durationMinutes,
    status: webinar.status,
    streamUrl: webinar.meetingUrl ?? null,
    recordingUrl: webinar.recordingUrl ?? null,
    host: webinar.host ?? null,
  });
}

export async function getWebinarTokenHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: webinarId } = request.params as { id: string };

  const webinar = await request.server.prisma.webinar.findUnique({
    where: { id: webinarId },
    select: { id: true, meetingUrl: true },
  });
  if (!webinar) return fail(reply, 404, 'Webinar not found');

  await request.server.prisma.webinarRegistration.upsert({
    where: { memberId_webinarId: { memberId: request.memberId, webinarId } },
    create: { memberId: request.memberId, webinarId, attended: true, joinTime: new Date() },
    update: { attended: true, joinTime: new Date() },
  });

  return ok(reply, { meetingUrl: webinar.meetingUrl ?? '' });
}

// ─── Workshop Live Calls (LiveKit) ────────────────────────────────────────────

export async function getLiveCallStatusUserHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };

  const lc = await request.server.prisma.liveCall.findUnique({
    where: { id: liveCallId },
    select: { id: true, startedAt: true, endedAt: true },
  });
  if (!lc) return fail(reply, 404, 'Live call not found');

  let participantCount = 0;
  if (env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET && env.LIVEKIT_WS_URL && lc.startedAt && !lc.endedAt) {
    try {
      const { RoomServiceClient } = await import('livekit-server-sdk');
      const httpUrl = env.LIVEKIT_WS_URL.replace(/^wss?:\/\//, 'https://');
      const svc = new RoomServiceClient(httpUrl, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
      const participants = await svc.listParticipants(`workshop-live-${liveCallId}`);
      participantCount = participants.length;
    } catch {
      // Room not active yet
    }
  }

  const isLive = !!lc.startedAt && !lc.endedAt;
  return ok(reply, { isLive, participantCount, startedAt: lc.startedAt, endedAt: lc.endedAt });
}

export async function joinLiveCallHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };

  if (!env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET || !env.LIVEKIT_WS_URL) {
    return fail(reply, 503, 'Live call service not configured');
  }

  // Dedup rapid rejoin attempts (poor mobile signal → 5-20 join
  // clicks in 30 s). Each attempt would otherwise hit three DB
  // reads (liveCall + member + prereq progress) and re-sign a fresh
  // 4h JWT. Cache the FULL success response for 30 s per
  // (member, liveCall) — the returned token stays valid regardless
  // of how many callers get the same string. Only cache on the
  // 'joined' branch and only when there's no passcode (otherwise
  // the key would need to include the submitted passcode to stay
  // safe against replay with a wrong one).
  const redis = request.server.redis ?? null;
  const joinCacheKey = `livekit:token:${request.memberId}:${liveCallId}`;
  const cachedJoin = await cacheGet<Record<string, unknown>>(redis, joinCacheKey);
  if (cachedJoin) return ok(reply, cachedJoin);

  const liveCall = await request.server.prisma.liveCall.findUnique({
    where: { id: liveCallId },
    select: { id: true, title: true, scheduledAt: true, liveUrlUnlocksMinutesBefore: true, isWebinar: true, startedAt: true, isLocked: true, waitingRoomEnabled: true, passcode: true, prerequisiteChallengeId: true },
  });
  if (!liveCall) return fail(reply, 404, 'Live call not found');

  // Passcode check (if set and caller provides one)
  const { passcode: inputPasscode } = request.body as any ?? {};
  if (liveCall.passcode && liveCall.passcode !== inputPasscode) {
    return reply.status(403).send({ success: false, data: null, error: { code: 'PASSCODE_REQUIRED', message: 'Invalid passcode' } });
  }

  // Prerequisite challenge check — member must have completed it
  if (liveCall.prerequisiteChallengeId) {
    const progress = await request.server.prisma.memberChallengeProgress.findFirst({
      where: { challengeId: liveCall.prerequisiteChallengeId, memberId: request.memberId, status: 'completed' },
    });
    if (!progress) {
      return reply.status(403).send({ success: false, data: null, error: { code: 'PREREQ_REQUIRED', message: 'Complete the prerequisite challenge before joining this session.' } });
    }
  }

  // Waiting room — return waiting status; admin must admit via socket
  if (liveCall.waitingRoomEnabled && liveCall.isLocked) {
    return ok(reply, { status: 'waiting', liveCallId });
  }

  const member = await request.server.prisma.member.findUnique({
    where: { id: request.memberId },
    select: { firstName: true, lastName: true },
  });

  const { AccessToken } = await import('livekit-server-sdk');

  const roomName = `workshop-live-${liveCallId}`;
  const displayName = [member?.firstName, member?.lastName].filter(Boolean).join(' ') || 'Participant';

  const at = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    identity: request.memberId,
    name: displayName,
    ttl: '4h',
  });

  at.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish: !liveCall.isWebinar,
    canSubscribe: true,
    canPublishData: true,
  });

  const token = await at.toJwt();
  const joinResponse = { status: 'joined', token, wsUrl: env.LIVEKIT_WS_URL, roomName, startedAt: liveCall.startedAt, isWebinar: liveCall.isWebinar };
  // Cache only when no passcode gate — key doesn't include the
  // submitted passcode, so caching passcode-gated joins would let a
  // second call with a WRONG passcode reuse a valid token.
  if (!liveCall.passcode) {
    await cacheSet(redis, joinCacheKey, joinResponse, 30);
  }
  return ok(reply, joinResponse);
}

// ─── Pre-session resources (user) ─────────────────────────────────────────────

export async function getLiveCallResourcesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const lc = await request.server.prisma.liveCall.findUnique({
    where: { id: liveCallId },
    select: { endedAt: true, scheduledAt: true, liveUrlUnlocksMinutesBefore: true },
  });
  if (!lc) return fail(reply, 404, 'Live call not found');

  const isPast = !!lc.endedAt;
  const now = new Date();
  const unlockAt = lc.scheduledAt && lc.liveUrlUnlocksMinutesBefore
    ? new Date(new Date(lc.scheduledAt).getTime() - lc.liveUrlUnlocksMinutesBefore * 60 * 1000)
    : null;
  const isUnlocked = !lc.endedAt && (unlockAt ? now >= unlockAt : true);

  if (!isPast && !isUnlocked) {
    return ok(reply, []);
  }

  const resources = await request.server.prisma.liveCallResource.findMany({
    where: { liveCallId },
    orderBy: { order: 'asc' },
    select: { id: true, title: true, url: true, type: true, order: true },
  });
  return ok(reply, resources);
}

// ─── RSVP (user) ──────────────────────────────────────────────────────────────

export async function upsertRsvpHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const { status } = request.body as { status: 'confirmed' | 'declined' };
  if (!['confirmed', 'declined'].includes(status)) {
    return fail(reply, 400, 'status must be confirmed or declined');
  }
  const rsvp = await request.server.prisma.liveCallRsvp.upsert({
    where: { liveCallId_memberId: { liveCallId, memberId: request.memberId } },
    create: { liveCallId, memberId: request.memberId, status },
    update: { status, confirmedAt: new Date() },
  });
  // Notify admin room so badge updates live. Cache the pair with a
  // 15 s TTL and DO NOT invalidate on write — under a registration
  // storm (500 members RSVPing in 60 s) this converts 2×500 counts
  // into ~2×4 counts over the window. Admin numbers lag by up to
  // 15 s but move steadily; nobody watches these frequently enough
  // for the staleness to be noticeable.
  const redis = request.server.redis ?? null;
  const statsKey = `livecall:rsvp:stats:${liveCallId}`;
  let stats = await cacheGet<{ confirmed: number; declined: number }>(redis, statsKey);
  if (!stats) {
    const [confirmed, declined] = await Promise.all([
      request.server.prisma.liveCallRsvp.count({ where: { liveCallId, status: 'confirmed' } }),
      request.server.prisma.liveCallRsvp.count({ where: { liveCallId, status: 'declined' } }),
    ]);
    stats = { confirmed, declined };
    await cacheSet(redis, statsKey, stats, 15);
  }
  request.server.io.to('admin').emit('admin:live_rsvp', { liveCallId, ...stats });
  return ok(reply, rsvp);
}

export async function getRsvpStatusHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const rsvp = await request.server.prisma.liveCallRsvp.findUnique({
    where: { liveCallId_memberId: { liveCallId, memberId: request.memberId } },
  });
  return ok(reply, rsvp ?? null);
}

// ─── Recording Chapters (user) ────────────────────────────────────────────────

export async function getLiveCallChaptersHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const lc = await request.server.prisma.liveCall.findUnique({
    where: { id: liveCallId },
    select: { recordingUrl: true },
  });
  if (!lc?.recordingUrl) return ok(reply, []);
  const chapters = await request.server.prisma.recordingChapter.findMany({
    where: { liveCallId },
    orderBy: { order: 'asc' },
    select: { id: true, label: true, timestampSeconds: true, order: true },
  });
  return ok(reply, chapters);
}

// ─── Live Call Feedback (user) ────────────────────────────────────────────────

export async function postLiveCallFeedbackHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const { rating, comment } = request.body as { rating: number; comment?: string };
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return fail(reply, 400, 'rating must be 1–5');
  }
  const feedback = await request.server.prisma.liveCallFeedback.upsert({
    where: { liveCallId_memberId: { liveCallId, memberId: request.memberId } },
    create: { liveCallId, memberId: request.memberId, rating, comment: comment ?? null },
    update: { rating, comment: comment ?? null, submittedAt: new Date() },
  });
  return ok(reply, feedback);
}

export async function getMyLiveCallFeedbackHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const feedback = await request.server.prisma.liveCallFeedback.findUnique({
    where: { liveCallId_memberId: { liveCallId, memberId: request.memberId } },
  });
  return ok(reply, feedback ?? null);
}

export async function getMyLiveCallCertificateHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const cert = await request.server.prisma.liveCallCertificate.findUnique({
    where: { liveCallId_memberId: { liveCallId, memberId: request.memberId } },
    select: { certificateUrl: true, attendancePercent: true, issuedAt: true },
  });
  if (!cert) return fail(reply, 404, 'Certificate not found');
  return ok(reply, cert);
}

// ─── Live Call Q&A (user) ─────────────────────────────────────────────────────

export async function postLiveCallQuestionHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const { question } = request.body as { question: string };
  if (!question?.trim()) return fail(reply, 400, 'question is required');

  const member = await request.server.prisma.member.findUnique({
    where: { id: request.memberId },
    select: { firstName: true, lastName: true },
  });
  const memberName = [member?.firstName, member?.lastName].filter(Boolean).join(' ') || 'Member';

  const q = await request.server.prisma.liveCallQuestion.create({
    data: { liveCallId, memberId: request.memberId, question: question.trim() },
  });

  request.server.io.to('admin').emit('live_call:question_new', {
    liveCallId, questionId: q.id, question: q.question, memberName,
  });

  return ok(reply, q);
}

export async function getLiveCallQuestionsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const questions = await request.server.prisma.liveCallQuestion.findMany({
    where: { liveCallId, isHidden: false },
    include: { member: { select: { firstName: true, lastName: true } } },
    orderBy: [{ isAnswered: 'asc' }, { submittedAt: 'asc' }],
  });
  return ok(reply, questions.map(q => ({
    id: q.id,
    question: q.question,
    isAnswered: q.isAnswered,
    answeredAt: q.answeredAt,
    submittedAt: q.submittedAt,
    memberName: [q.member.firstName, q.member.lastName].filter(Boolean).join(' ') || 'Member',
    isOwn: q.memberId === request.memberId,
  })));
}

// ─── Polls (user) ─────────────────────────────────────────────────────────────

export async function getUserPollsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: liveCallId } = request.params as { id: string };
  const polls = await request.server.prisma.liveCallPoll.findMany({
    where: { liveCallId, isActive: true },
    orderBy: { createdAt: 'desc' },
    include: {
      options: {
        include: {
          _count: { select: { votes: true } },
          votes: { where: { memberId: request.memberId }, select: { id: true } },
        },
        orderBy: { order: 'asc' },
      },
    },
  });
  return ok(reply, polls);
}

export async function votePollHandler(request: FastifyRequest, reply: FastifyReply) {
  const { pollId } = request.params as { pollId: string };
  const { optionId } = request.body as { optionId: string };

  // Verify option belongs to a poll in a live call the member is enrolled in
  const option = await request.server.prisma.liveCallPollOption.findUnique({
    where: { id: optionId },
    include: { poll: { select: { id: true, isActive: true } } },
  });
  if (!option || option.pollId !== pollId) return fail(reply, 404, 'Option not found');
  if (!option.poll.isActive) return fail(reply, 409, 'Poll is closed');

  const vote = await request.server.prisma.liveCallPollVote.upsert({
    where: { optionId_identity: { optionId, identity: request.memberId } },
    update: {},
    create: { optionId, memberId: request.memberId, identity: request.memberId },
  });
  return ok(reply, vote);
}

// ─── Notifications ────────────────────────────────────────────────────────────

function notifIconType(type: string): string {
  const map: Record<string, string> = {
    video: 'video', course: 'video',
    episode_complete: 'video', quiz_pass: 'video', course_complete: 'video',
    course_access: 'video', course_enroll: 'video',
    assignment: 'assignment', helpdesk_reply: 'assignment',
    task_approved: 'assignment', task_rejected: 'assignment',
    live_call: 'live_call', webinar: 'live_call', onboarding_meeting: 'live_call',
    achievement: 'achievement', badge: 'achievement', badge_award: 'achievement',
    announcement: 'announcement',
    message: 'message', group_message: 'message', group_mention: 'message',
    system: 'system',
  };
  return map[type] ?? 'system';
}

export async function getNotificationUnreadCountHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const cacheKey = `notif:unread:${request.memberId}`;
  const cached = await cacheGet<{ count: number }>(redis, cacheKey);
  if (cached) return ok(reply, cached);

  const count = await request.server.prisma.appNotificationRecipient.count({
    where: { memberId: request.memberId, readAt: null },
  });
  await cacheSet(redis, cacheKey, { count }, 30);
  return ok(reply, { count });
}

export async function getUserNotificationsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { page = 1, limit = 50, unread } = request.query as {
    page?: number;
    limit?: number;
    unread?: string;
  };

  const redis = request.server.redis ?? null;
  const cacheKey = `notif:list:v1:${request.memberId}:${page}:${limit}:${unread ?? ''}`;
  const cachedResult = await cacheGet<{ data: any[]; total: number }>(redis, cacheKey);
  if (cachedResult) {
    return ok(reply, cachedResult.data, { total: cachedResult.total, page: Number(page), limit: Number(limit) });
  }

  const where: Record<string, unknown> = { memberId: request.memberId };
  if (unread === 'true') where.readAt = null;

  const [recipients, total] = await Promise.all([
    request.server.prisma.appNotificationRecipient.findMany({
      where: where as any,
      orderBy: { createdAt: 'desc' },
      take: Number(limit),
      skip: (Number(page) - 1) * Number(limit),
      include: {
        notification: {
          select: { title: true, message: true, type: true, actionUrl: true, mediaType: true, mediaUrl: true, createdAt: true },
        },
      },
    }),
    request.server.prisma.appNotificationRecipient.count({ where: where as any }),
  ]);

  const data = recipients.map((r) => ({
    id: r.id,
    title: r.notification.title,
    body: r.notification.message,
    type: r.notification.type,
    iconType: notifIconType(r.notification.type),
    actionUrl: r.notification.actionUrl ?? null,
    mediaType: r.notification.mediaType ?? null,
    mediaUrl: r.notification.mediaUrl ?? null,
    data: null as null,
    isRead: r.readAt !== null,
    createdAt: r.notification.createdAt,
  }));

  void cacheSet(redis, cacheKey, { data, total }, 120);
  return ok(reply, data, { total, page: Number(page), limit: Number(limit) });
}

export async function markNotificationReadHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };

  const recipient = await request.server.prisma.appNotificationRecipient.findFirst({
    where: { id, memberId: request.memberId },
  });
  if (!recipient) return fail(reply, 404, 'Notification not found');

  const updated = await request.server.prisma.appNotificationRecipient.update({
    where: { id },
    data: { readAt: new Date() },
    include: { notification: { select: { title: true, message: true, type: true, actionUrl: true, mediaType: true, mediaUrl: true, createdAt: true } } },
  });

  const redis = request.server.redis ?? null;
  void invalidateCache(redis, `notif:unread:${request.memberId}`);
  void invalidateCache(redis, `notif:list:v1:${request.memberId}:`);

  return ok(reply, {
    id: updated.id,
    title: updated.notification.title,
    body: updated.notification.message,
    type: updated.notification.type,
    iconType: notifIconType(updated.notification.type),
    actionUrl: updated.notification.actionUrl ?? null,
    mediaType: updated.notification.mediaType ?? null,
    mediaUrl: updated.notification.mediaUrl ?? null,
    isRead: true,
    createdAt: updated.notification.createdAt,
  });
}

export async function markAllNotificationsReadHandler(request: FastifyRequest, reply: FastifyReply) {
  const result = await request.server.prisma.appNotificationRecipient.updateMany({
    where: { memberId: request.memberId, readAt: null },
    data: { readAt: new Date() },
  });
  const redis = request.server.redis ?? null;
  void invalidateCache(redis, `notif:unread:${request.memberId}`);
  void invalidateCache(redis, `notif:list:v1:${request.memberId}:`);
  return ok(reply, { updated: result.count });
}

export async function dismissNotificationHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  await request.server.prisma.appNotificationRecipient.deleteMany({
    where: { id, memberId: request.memberId },
  });
  void invalidateCache(request.server.redis ?? null, `notif:unread:${request.memberId}`);
  return ok(reply, { dismissed: true });
}

export async function clearReadNotificationsHandler(request: FastifyRequest, reply: FastifyReply) {
  const result = await request.server.prisma.appNotificationRecipient.deleteMany({
    where: { memberId: request.memberId, readAt: { not: null } },
  });
  return ok(reply, { cleared: result.count });
}

// ─── Messages ────────────────────────────────────────────────────────────────

export async function getUserMessagesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { page = 1, limit = 20, unread } = request.query as {
    page?: number; limit?: number; unread?: boolean;
  };
  const skip = (Number(page) - 1) * Number(limit);
  const where = {
    memberId: request.memberId,
    ...(unread ? { isRead: false } : {}),
  };

  const [messages, total] = await Promise.all([
    request.server.prisma.directMessage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: Number(limit),
    }),
    request.server.prisma.directMessage.count({ where }),
  ]);

  // Batch-resolve admin senders to avoid N+1
  const adminIds = [...new Set(
    messages.filter(m => m.senderType === 'admin').map(m => m.senderId)
  )];
  const admins = adminIds.length > 0
    ? await request.server.prisma.admin.findMany({
        where: { id: { in: adminIds } },
        select: { id: true, fullName: true, profilePhotoUrl: true },
      })
    : [];
  const adminMap = Object.fromEntries(admins.map(a => [a.id, a]));

  const data = messages.map(m => {
    const sender = m.senderType === 'admin' ? adminMap[m.senderId] : null;
    return {
      id:              m.id,
      subject:         m.subject,
      body:            m.body,
      senderName:      sender?.fullName ?? 'TBT Team',
      senderAvatarUrl: sender?.profilePhotoUrl ?? null,
      isRead:          m.isRead,
      createdAt:       m.createdAt,
    };
  });

  return ok(reply, data, { total, page: Number(page), limit: Number(limit) });
}

export async function markMessageReadHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  await request.server.prisma.directMessage.updateMany({
    where: { id, memberId: request.memberId },
    data:  { isRead: true, readAt: new Date() },
  });
  return ok(reply, { id, isRead: true });
}

export async function markAllMessagesReadHandler(request: FastifyRequest, reply: FastifyReply) {
  const result = await request.server.prisma.directMessage.updateMany({
    where: { memberId: request.memberId, isRead: false },
    data:  { isRead: true, readAt: new Date() },
  });
  return ok(reply, { updated: result.count });
}

// ─── Home ─────────────────────────────────────────────────────────────────────

export async function getHomeHeroHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const CACHE_KEY = 'home:hero';
  const cached = await cacheGet<object>(redis, CACHE_KEY);
  if (cached) return ok(reply, cached);

  const [slides, siteConfig] = await Promise.all([
    request.server.prisma.heroSlide.findMany({
      where: { isActive: true },
      orderBy: { order: 'asc' },
    }),
    request.server.prisma.siteConfig.findFirst({
      select: { heroAutoPlayIntervalMs: true },
    }),
  ]);

  const data = {
    slides: slides.map((s) => ({
      id: s.id,
      order: s.order,
      title: s.title,
      description: s.description ?? null,
      bgVideoUrl: s.bgVideoUrl ?? null,
      bgImageUrl: s.bgImageUrl ?? null,
      bgMuteDefault: s.bgMuteDefault,
      ctaLabel: s.ctaLabel,
      ctaUrl: s.ctaUrl,
      ctaType: s.ctaType,
      badgeText: s.badgeText ?? null,
      isActive: s.isActive,
    })),
    autoPlayIntervalMs: siteConfig?.heroAutoPlayIntervalMs ?? 5000,
  };
  await cacheSet(redis, CACHE_KEY, data, 300);
  return ok(reply, data);
}

export async function getHomeSectionsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { memberTier } = request.query as { memberTier?: string };
  const tierNum = parseInt(memberTier || '1', 10);

  const redis = request.server.redis ?? null;
  const CACHE_KEY = 'home:sections:v1';
  let sections = await cacheGet<any[]>(redis, CACHE_KEY);

  if (!sections) {
    sections = await request.server.prisma.contentSection.findMany({
      where: { isVisible: true },
      orderBy: { order: 'asc' },
      include: {
        items: {
          where: { isVisible: true },
          orderBy: { order: 'asc' },
          include: {
            course: {
              select: {
                id: true,
                slug: true,
                _count: { select: { courseEpisodes: { where: { isVisible: true } } } },
                courseEpisodes: {
                  where: { isVisible: true },
                  orderBy: { order: 'asc' },
                  take: 20,
                  select: {
                    id: true,
                    order: true,
                    title: true,
                    thumbnailUrl: true,
                    durationSeconds: true,
                  },
                },
              },
            },
            workshop: {
              select: {
                id: true,
                slug: true,
                challenges: {
                  orderBy: { order: 'asc' },
                  select: {
                    episodes: {
                      orderBy: { order: 'asc' },
                      take: 20,
                      select: {
                        id: true,
                        order: true,
                        title: true,
                        durationSeconds: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    await cacheSet(redis, CACHE_KEY, sections, 60);
  }

  // Apply tier locks in memory (no DB round-trip)
  return ok(reply, {
    sections: sections.map((s: any) => ({
      id: s.id,
      title: s.title,
      slug: s.slug,
      order: s.order,
      isVisible: s.isVisible,
      requiredTier: s.requiredTier,
      isLocked: tierNum < s.requiredTier,
      lockLabel: tierNum < s.requiredTier ? (s.lockBadgeText ?? null) : null,
      items: s.items.map((item: any) => {
        const workshopEpisodes = (item.workshop?.challenges ?? []).flatMap(
          (ch: any) => ch.episodes ?? []
        );
        const resolvedPlayUrl = item.workshop
          ? `/workshop/${item.workshop.slug}`
          : item.course
            ? `/learning/${item.course.id}`
            : (item.playUrl ?? null);

        return {
          id: item.id,
          title: item.title,
          thumbnailUrl: item.thumbnailUrl ?? null,
          requiredTier: item.requiredTier,
          isLocked: tierNum < item.requiredTier,
          lockBadgeText: tierNum < item.requiredTier ? (item.lockBadgeText ?? null) : null,
          contentType: item.contentType,
          categoryTag: item.categoryTag ?? null,
          playUrl: resolvedPlayUrl,
          courseId: item.courseId ?? null,
          workshopId: item.workshopId ?? null,
          episodeCount: workshopEpisodes.length > 0
            ? workshopEpisodes.length
            : (item.course?._count?.courseEpisodes ?? null),
          episodes: workshopEpisodes.length > 0
            ? workshopEpisodes.map((ep: any) => ({
                id: ep.id,
                order: ep.order,
                title: ep.title,
                thumbnailUrl: null,
                durationSeconds: ep.durationSeconds ?? null,
              }))
            : (item.course?.courseEpisodes ?? []).map((ep: any) => ({
                id: ep.id,
                order: ep.order,
                title: ep.title,
                thumbnailUrl: ep.thumbnailUrl ?? null,
                durationSeconds: ep.durationSeconds,
              })),
        };
      }),
    })),
  });
}

// ─── Workshops (user-facing) ──────────────────────────────────────────────────

export async function listWorkshopsHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const data = await cacheGetOrCompute<unknown[]>(redis, `ws:list:v1:${request.memberId}`, 60, async () => {
    const [member, workshops, enrollments] = await Promise.all([
      request.server.prisma.member.findUnique({
        where: { id: request.memberId },
        select: { batchId: true },
      }),
      request.server.prisma.workshop.findMany({
        where: { isActive: true },
        select: {
          id: true,
          title: true,
          slug: true,
          description: true,
          thumbnailUrl: true,
          deliveryMode: true,
          requiredTier: true,
          batchIds: true,
          _count: { select: { challenges: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      request.server.prisma.workshopEnrollment.findMany({
        where: { memberId: request.memberId },
        select: { workshopId: true, status: true },
      }),
    ]);

    const memberBatchId = member?.batchId ?? null;
    const enrollmentMap = new Map(enrollments.map((e) => [e.workshopId, e.status]));

    return workshops.map((w) => {
      const enrollStatus = enrollmentMap.get(w.id) ?? null;
      const batchIds = w.batchIds as string[] | null;
      const locked = batchIds && batchIds.length > 0
        ? !memberBatchId || !batchIds.includes(memberBatchId)
        : false;
      return {
        id: w.id,
        title: w.title,
        slug: w.slug,
        description: w.description ?? null,
        thumbnailUrl: w.thumbnailUrl ?? null,
        deliveryMode: w.deliveryMode,
        deliveryModeLabel:
          w.deliveryMode === 'online' ? 'Online'
          : w.deliveryMode === 'offline' ? 'In-Person'
          : 'Hybrid',
        requiredTier: w.requiredTier,
        challengeCount: w._count.challenges,
        enrollmentStatus: enrollStatus,
        enrolledBadge: enrollStatus === 'active' ? { label: 'Enrolled', color: '#22c55e' } : null,
        completedBadgeIconType: enrollStatus === 'completed' ? 'checkmark' : null,
        locked,
      };
    });
  });

  return ok(reply, data);
}

export async function getMyWorkshopsHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const result = await cacheGetOrCompute<{ sections: unknown[] }>(redis, `ws:my:v1:${request.memberId}`, 60, async () => {
    const enrollments = await request.server.prisma.workshopEnrollment.findMany({
      where: { memberId: request.memberId },
      include: {
        workshop: {
          select: {
            id: true,
            title: true,
            slug: true,
            thumbnailUrl: true,
            deliveryMode: true,
            isActive: true,
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    });

    const active = enrollments.filter((e) => e.status === 'active');
    const completed = enrollments.filter((e) => e.status === 'completed');

    const mapItem = (e: (typeof enrollments)[0]) => ({
      id: e.workshop.id,
      title: e.workshop.title,
      thumbnailUrl: e.workshop.thumbnailUrl ?? null,
      slug: e.workshop.slug,
      enrollmentStatus: e.status,
      enrolledBadge: e.status === 'active' ? { label: 'Enrolled', color: '#22c55e' } : null,
      completedBadgeIconType: e.status === 'completed' ? 'checkmark' : null,
      deliveryMode: e.workshop.deliveryMode,
      deliveryModeLabel:
        e.workshop.deliveryMode === 'online'
          ? 'Online'
          : e.workshop.deliveryMode === 'offline'
            ? 'In-Person'
            : 'Hybrid',
    });

    return {
      sections: [
        ...(active.length > 0
          ? [{ id: 'active', label: 'Workshops', items: active.map(mapItem) }]
          : []),
        ...(completed.length > 0
          ? [{ id: 'completed', label: 'Completed Workshops', items: completed.map(mapItem) }]
          : []),
      ],
    };
  });

  return ok(reply, result);
}

export async function getWorkshopDetailHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };
  const redis = request.server.redis ?? null;
  const wsDetKey = `ws:detail:${request.memberId}:${slug}`;
  const cachedDet = await cacheGet<Record<string, unknown>>(redis, wsDetKey);
  if (cachedDet) return ok(reply, cachedDet);

  // Match by either slug or id — some workshops don't have a real slug set
  // (falls back to storing the UUID), and the Flutter app doesn't distinguish
  // between the two on the client. Same defensive pattern as the courseEpisode
  // fallback in getEpisodePlaybackHandler.
  const workshop = await request.server.prisma.workshop.findFirst({
    where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
    include: {
      enrollments: {
        where: { memberId: request.memberId },
        select: { status: true },
      },
      challenges: {
        select: { id: true, type: true, episodes: { select: { id: true } } },
        orderBy: { order: 'asc' },
      },
      liveCalls: {
        where: { scheduledAt: { gt: new Date() } },
        orderBy: { scheduledAt: 'asc' },
        take: 1,
        select: { id: true, scheduledAt: true },
      },
    },
  });

  if (!workshop) return fail(reply, 404, 'Workshop not found');

  const batchIds = (workshop as any).batchIds as string[] | null;
  if (batchIds && batchIds.length > 0) {
    const member = await request.server.prisma.member.findUnique({
      where: { id: request.memberId },
      select: { batchId: true },
    });
    const memberBatchId = member?.batchId ?? null;
    if (!memberBatchId || !batchIds.includes(memberBatchId)) {
      return fail(reply, 403, 'This workshop is not available for your batch');
    }
  }

  const enrollment = (workshop as any).enrollments?.[0];
  const enrollmentStatus = enrollment?.status ?? null;

  // Non-enrolled (null) or pending — return gate payload only; skip expensive progress queries
  if (!isEnrolled(enrollmentStatus)) {
    const gatePayload = {
      id: workshop.id,
      title: workshop.title,
      thumbnailUrl: workshop.thumbnailUrl ?? null,
      description: workshop.description ?? null,
      backLabel: workshop.backLabel,
      backUrl: workshop.backUrl,
      enrollmentStatus,
      sidebar: { tabs: [] },
      learningProgress: null,
      certificate: null,
      workshopFlowLabel: null,
      defaultMainAreaType: null,
    };
    void cacheSet(redis, wsDetKey, gatePayload, 15);
    return ok(reply, gatePayload);
  }

  // Only count challenges that are actually in the flow — keeps stats consistent with sidebar
  const flowChallengeRefs = await request.server.prisma.workshopFlowItem.findMany({
    where: { workshopId: workshop.id, type: 'challenge_start', challengeId: { not: null } },
    select: { challengeId: true },
  });
  const flowChallengeIdSet = new Set(flowChallengeRefs.map((fi: any) => fi.challengeId));
  const allChallenges: any[] = ((workshop as any).challenges ?? []).filter((c: any) => flowChallengeIdSet.has(c.id));
  const allEpisodes = allChallenges.flatMap((c: any) => c.episodes ?? []);

  const [episodeProgress, challengeProgressRows] = await Promise.all([
    request.server.prisma.memberEpisodeProgress.findMany({
      where: { memberId: request.memberId, episodeId: { in: allEpisodes.map((e: any) => e.id) } },
      select: { episodeId: true, isCompleted: true },
    }),
    (request.server.prisma as any).memberChallengeProgress.findMany({
      where: { memberId: request.memberId, challengeId: { in: allChallenges.map((c: any) => c.id) } },
      select: { challengeId: true, status: true },
    }),
  ]);

  const completedCount = episodeProgress.filter((p: any) => p.isCompleted).length;
  const totalCount = allEpisodes.length;

  // Count every non-live_call challenge toward learning progress.
  // Watch challenges (the default) complete when all their episodes are done.
  // Interactive challenges (quiz/written/etc) complete via memberChallengeProgress.
  const completableChallenges = allChallenges.filter((c: any) => c.type !== 'live_call');
  const challengeProgressMap = new Map(
    (challengeProgressRows as any[]).map((r: any) => [r.challengeId, r.status])
  );
  const completedEpIds = new Set(episodeProgress.filter((p: any) => p.isCompleted).map((p: any) => p.episodeId));

  let completedChallengeCount = 0;
  for (const ch of completableChallenges) {
    const progressStatus = challengeProgressMap.get(ch.id);
    const epIds: string[] = (ch.episodes ?? []).map((e: any) => e.id);
    const allEpsDone = epIds.length > 0 && epIds.every((id: string) => completedEpIds.has(id));
    const isWatch = !ch.type || ch.type === 'watch';
    if (progressStatus === 'completed') {
      completedChallengeCount++;
    } else if (isWatch && allEpsDone) {
      completedChallengeCount++;
    }
  }

  const totalChallenges = completableChallenges.length;
  const videosCompletedPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const challengesCompletedPct = totalChallenges > 0
    ? Math.round((completedChallengeCount / totalChallenges) * 100)
    : 100; // no challenges → challenges requirement trivially met

  const certEligible = videosCompletedPct === 100 && challengesCompletedPct === 100 && totalCount > 0;

  // Determine what the main area should show by default
  const hasUpcomingCall = ((workshop as any).liveCalls ?? []).length > 0;
  const defaultMainAreaType = hasUpcomingCall ? 'countdown' : null;

  const wsDetPayload = {
    id: workshop.id,
    title: workshop.title,
    thumbnailUrl: workshop.thumbnailUrl ?? null,
    description: workshop.description ?? null,
    backLabel: workshop.backLabel,
    backUrl: workshop.backUrl,
    sidebar: {
      tabs: [
        { id: 'challenges', label: workshop.tabChallengesLabel, order: 1 },
        { id: 'qa', label: workshop.tabQaLabel, order: 2 },
        { id: 'assignment', label: workshop.tabAssignmentLabel, order: 3 },
      ],
    },
    learningProgress: {
      label: workshop.progressWidgetLabel,
      percentage: challengesCompletedPct,
      completedCount: completedChallengeCount,
      totalCount: totalChallenges,
      milestones: Array.from({ length: workshop.progressMilestoneCount ?? 3 }, (_, i) => ({
        achieved: challengesCompletedPct >= Math.round(((i + 1) / (workshop.progressMilestoneCount ?? 3)) * 100),
      })),
    },
    certificate: {
      eligible: certEligible,
      videosCompletedPct,
      challengesCompletedPct,
      remainingVideos: totalCount - completedCount,
      remainingChallenges: totalChallenges - completedChallengeCount,
    },
    workshopFlowLabel: workshop.workshopFlowLabel,
    defaultMainAreaType,
    enrollmentStatus,
  };
  void cacheSet(redis, wsDetKey, wsDetPayload, 60);
  return ok(reply, wsDetPayload);
}

export async function getWorkshopCertificateHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };

  const workshop = await request.server.prisma.workshop.findFirst({
    where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
    include: {
      challenges: {
        select: { id: true, type: true, episodes: { select: { id: true } } },
      },
    },
  });
  if (!workshop) return fail(reply, 404, 'Workshop not found');

  const certEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
    where: { workshopId_memberId: { workshopId: workshop.id, memberId: request.memberId } },
    select: { status: true },
  });
  if (!isEnrolled(certEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');

  const member = await request.server.prisma.member.findUnique({
    where: { id: request.memberId },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  if (!member) return fail(reply, 404, 'Member not found');

  const allChallenges: any[] = (workshop as any).challenges ?? [];
  const allEpisodes = allChallenges.flatMap((c: any) => c.episodes ?? []);

  const [episodeProgress, challengeProgressRows] = await Promise.all([
    request.server.prisma.memberEpisodeProgress.findMany({
      where: { memberId: request.memberId, episodeId: { in: allEpisodes.map((e: any) => e.id) } },
      select: { episodeId: true, isCompleted: true, updatedAt: true },
    }),
    (request.server.prisma as any).memberChallengeProgress.findMany({
      where: { memberId: request.memberId, challengeId: { in: allChallenges.map((c: any) => c.id) } },
      select: { challengeId: true, status: true, completedAt: true },
    }),
  ]);

  const completableChallenges = allChallenges.filter((c: any) => c.type !== 'live_call');
  const challengeProgressMap = new Map(
    (challengeProgressRows as any[]).map((r: any) => [r.challengeId, r])
  );
  const completedEpIdSet = new Set(episodeProgress.filter((p: any) => p.isCompleted).map((p: any) => p.episodeId));

  let allEpisodesDone = allEpisodes.length > 0 &&
    allEpisodes.every((e: any) => completedEpIdSet.has(e.id));

  let allChallengesDone = completableChallenges.every((ch: any) => {
    if (challengeProgressMap.get(ch.id)?.status === 'completed') return true;
    if (!ch.type || ch.type === 'watch') {
      const epIds: string[] = (ch.episodes ?? []).map((e: any) => e.id);
      return epIds.length > 0 && epIds.every((id: string) => completedEpIdSet.has(id));
    }
    return false;
  });

  if (!allEpisodesDone || !allChallengesDone) {
    return fail(reply, 403, 'Certificate not yet earned — complete all videos and challenges first');
  }

  // Completion date = latest completion timestamp across episodes and challenges
  const episodeDates = episodeProgress.map((p: any) => p.updatedAt?.getTime?.() ?? 0);
  const challengeDates = (challengeProgressRows as any[]).map((r: any) => r.completedAt?.getTime?.() ?? 0);
  const latestMs = Math.max(0, ...episodeDates, ...challengeDates);
  const completedAt = latestMs > 0 ? new Date(latestMs).toISOString() : new Date().toISOString();

  // Deterministic certificate ID — stable for the same member+workshop pair
  const certId = Buffer.from(`${member.id}:${workshop.id}`).toString('base64url').slice(0, 16).toUpperCase();

  return ok(reply, {
    certificateId: certId,
    memberName: `${member.firstName}${member.lastName ? ' ' + member.lastName : ''}`,
    workshopTitle: workshop.title,
    completedAt,
    issuedAt: new Date().toISOString(),
  });
}

export async function getWorkshopFlowHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };
  const redis = request.server.redis ?? null;

  // Layer 1: workshop id (shared with QA handler — 300s TTL)
  const workshopMeta = await cacheGetOrCompute<{ id: string } | null>(
    redis, `ws:meta:${slug}`, 300,
    () => request.server.prisma.workshop.findFirst({
      where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
      select: { id: true },
    }).then((r) => r ?? null),
  );
  if (!workshopMeta) return fail(reply, 404, 'Workshop not found');

  // Layer 2: enrollment check (shared with QA handler — 60s TTL)
  const enrollStatus = await cacheGetOrCompute<string | null>(
    redis, `ws:enroll:${workshopMeta.id}:${request.memberId}`, 60,
    () => request.server.prisma.workshopEnrollment.findUnique({
      where: { workshopId_memberId: { workshopId: workshopMeta.id, memberId: request.memberId } },
      select: { status: true },
    }).then((r) => r?.status ?? null),
  );
  if (!isEnrolled(enrollStatus ?? undefined)) return fail(reply, 403, 'Enrollment required to access this workshop');

  // Layer 3: full flow data (per-member progress — 60s TTL)
  const wsFlowPayload = await cacheGetOrCompute<{ flowItems: unknown[] }>(
    redis, `ws:flow:${request.memberId}:${slug}`, 60,
    async () => {
      const workshop = await request.server.prisma.workshop.findFirst({
        where: { id: workshopMeta.id },
        include: {
          flowItems: {
            orderBy: { order: 'asc' },
            include: {
              challenge: { include: { episodes: { orderBy: { order: 'asc' } } } },
              liveCall: true,
            },
          },
        },
      });

      // Single flat query for all episode progress (no N+1)
      const allEpisodeIds = (workshop as any).flowItems.flatMap(
        (item: any) => (item.challenge?.episodes ?? []).map((e: any) => e.id)
      );
      const progressRows = allEpisodeIds.length > 0
        ? await request.server.prisma.memberEpisodeProgress.findMany({
            where: { memberId: request.memberId, episodeId: { in: allEpisodeIds } },
            select: { episodeId: true, isCompleted: true },
          })
        : [];
      const progressMap = new Map(progressRows.map((p) => [p.episodeId, p.isCompleted]));

      const flowItems = (workshop as any).flowItems.map((item: any) => {
        if (item.type === 'challenge' && item.challenge) {
          const ch = item.challenge;
          const totalEps = ch.episodes.length;
          const completedEps = ch.episodes.filter((e: any) => progressMap.get(e.id) === true).length;
          return {
            id: item.id, order: item.order, type: item.type,
            challengeNumber: ch.challengeNumber ?? null,
            numberLabel: ch.numberLabel ?? `Challenge ${String(ch.challengeNumber ?? '').padStart(2, '0')}:`,
            numberColor: ch.numberColor ?? '#00c4cc',
            title: ch.title, description: ch.description ?? null,
            progressPercent: totalEps > 0 ? Math.round((completedEps / totalEps) * 100) : 0,
            isExpanded: false,
            episodes: ch.episodes.map((ep: any) => ({
              id: ep.id, order: ep.order, title: ep.title,
              type: ep.type, typeLabel: ep.typeLabel,
              durationSeconds: ep.durationSeconds ?? null,
              durationLabel: ep.durationLabel ?? null,
              isCompleted: progressMap.get(ep.id) ?? false,
              isLocked: false,
              lockIconType: ep.lockIconType,
              completedIconType: ep.completedIconType,
            })),
          };
        }

        if ((item.type === 'live_call' || item.type === 'custom') && item.liveCall) {
          const lc = item.liveCall;
          const now = new Date();
          const scheduledAt = new Date(lc.scheduledAt);
          const status = lc.endedAt ? 'past' : 'upcoming';
          const unlockAt = lc.liveUrlUnlocksMinutesBefore
            ? new Date(scheduledAt.getTime() - lc.liveUrlUnlocksMinutesBefore * 60 * 1000)
            : null;
          const isUnlocked = !lc.endedAt && (unlockAt ? now >= unlockAt : true);
          return {
            id: item.id, order: item.order, type: 'live_call',
            liveCallId: lc.id, label: lc.label, labelColor: lc.labelColor, title: lc.title,
            scheduledAt: lc.scheduledAt, status, isUnlocked,
            recordingAvailable: status === 'past' && !!lc.recordingUrl,
            recordingLabel: lc.recordingUrl ? (lc.recordingLabel ?? 'Missed it? View the recording.') : null,
            prerequisiteNote: lc.prerequisiteNote ?? null,
            liveUrl: isUnlocked ? (lc.liveUrl ?? null) : null,
            liveUrlUnlocksMinutesBefore: lc.liveUrlUnlocksMinutesBefore ?? 30,
            facilitatorName: lc.facilitatorName ?? null,
            facilitatorTitle: lc.facilitatorTitle ?? null,
            facilitatorDescription: lc.facilitatorDescription ?? null,
            countdownConfig: status === 'upcoming'
              ? { stayTunedMessage: lc.stayTunedMessage, stayTunedColor: lc.stayTunedColor }
              : null,
            isCompleted: status === 'past',
            externalMeetingUrl: isUnlocked ? (lc.externalMeetingUrl ?? null) : null,
            externalMeetingProvider: lc.externalMeetingProvider ?? null,
            aiSummary: status === 'past' ? (lc.aiSummary ?? null) : null,
          };
        }

        return {
          id: item.id, order: item.order, type: item.type,
          label: item.label ?? null, description: item.description ?? null,
          isCompleted: item.isCompleted, isExpanded: false,
        };
      });

      return { flowItems };
    },
  );

  return ok(reply, wsFlowPayload);
}

export async function getWorkshopQaHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };
  const { page = 1, limit = 20 } = request.query as { page?: number; limit?: number };
  const redis = request.server.redis ?? null;

  // Layer 1: cache workshop slug → id (TTL 300s — workshop meta rarely changes)
  const workshop = await cacheGetOrCompute<{ id: string } | null>(
    redis, `ws:meta:${slug}`, 300,
    () => request.server.prisma.workshop.findFirst({
      where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
      select: { id: true },
    }).then((r) => r ?? null),
  );
  if (!workshop) return fail(reply, 404, 'Workshop not found');

  // Layer 2: cache enrollment check per member+workshop (TTL 60s — enrollment rarely changes)
  const enrollStatus = await cacheGetOrCompute<string | null>(
    redis, `ws:enroll:${workshop.id}:${request.memberId}`, 60,
    () => request.server.prisma.workshopEnrollment.findUnique({
      where: { workshopId_memberId: { workshopId: workshop.id, memberId: request.memberId! } },
      select: { status: true },
    }).then((r) => r?.status ?? null),
  );
  if (!isEnrolled(enrollStatus ?? undefined)) return fail(reply, 403, 'Enrollment required to access this workshop');

  // Layer 3: cache QA posts per workshop+page+limit (TTL 15s — polled every 15s by client)
  const qaKey = `ws:qa:${workshop.id}:${page}:${limit}`;
  const qa = await cacheGetOrCompute<{ posts: any[]; total: number }>(redis, qaKey, 15, async () => {
    const [rawPosts, total] = await Promise.all([
      request.server.prisma.qAPost.findMany({
        where: { workshopId: workshop.id },
        orderBy: { createdAt: 'desc' },
        take: Number(limit),
        skip: (Number(page) - 1) * Number(limit),
        include: {
          member: { select: { firstName: true, lastName: true, profilePhotoUrl: true } },
          replies: {
            include: {
              member: { select: { firstName: true, lastName: true, profilePhotoUrl: true } },
              admin: { select: { fullName: true, profilePhotoUrl: true } },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
      request.server.prisma.qAPost.count({ where: { workshopId: workshop.id } }),
    ]);
    return { posts: rawPosts, total };
  });
  const posts = qa.posts;
  const total = qa.total;

  const timeAgo = (d: Date | string) => {
    const diff = Date.now() - new Date(d).getTime();
    const h = Math.floor(diff / 3600000);
    if (h < 24) return `${h || 1}h`;
    const days = Math.floor(h / 24);
    return `${days}d`;
  };

  return ok(reply, {
    heading: 'Do you have any questions?',
    promptText: 'Got something on your mind? Post your question and let\'s explore it together!',
    inputPlaceholder: 'Type your Question here...',
    submitLabel: 'Ask Now',
    communityHeading: 'Others Asked questions',
    communityHeadingHighlight: 'questions',
    posts: posts.map((p) => ({
      id: p.id,
      author: {
        name: [p.member.firstName, p.member.lastName].filter(Boolean).join(' '),
        avatarUrl: p.member.profilePhotoUrl ?? null,
      },
      timeAgo: timeAgo(p.createdAt),
      questionText: p.questionText,
      replyLabel: 'Reply',
      replies: p.replies.map((r: any) => ({
        id: r.id,
        author: r.admin
          ? { name: r.admin.fullName, avatarUrl: r.admin.profilePhotoUrl ?? null }
          : {
              name: [r.member?.firstName, r.member?.lastName].filter(Boolean).join(' '),
              avatarUrl: r.member?.profilePhotoUrl ?? null,
            },
        timeAgo: timeAgo(r.createdAt),
        replyText: r.replyText,
      })),
    })),
    pagination: { total, page: Number(page), limit: Number(limit) },
  });
}

export async function postWorkshopQaHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };
  const { questionText } = request.body as { questionText: string };

  if (!questionText?.trim()) return fail(reply, 400, 'Question text is required');

  const workshop = await request.server.prisma.workshop.findFirst({
    where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
    select: { id: true },
  });
  if (!workshop) return fail(reply, 404, 'Workshop not found');

  const postQaEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
    where: { workshopId_memberId: { workshopId: workshop.id, memberId: request.memberId } },
    select: { status: true },
  });
  if (!isEnrolled(postQaEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');

  const post = await request.server.prisma.qAPost.create({
    data: { workshopId: workshop.id, memberId: request.memberId, questionText: questionText.trim() },
    select: { id: true, questionText: true, createdAt: true, member: { select: { firstName: true, lastName: true } } },
  });

  // Invalidate QA cache for this workshop so the new question is visible immediately
  void invalidateCache(request.server.redis ?? null, `ws:qa:${workshop.id}:*`);

  const memberName = [post.member.firstName, post.member.lastName].filter(Boolean).join(' ');
  request.server.io.to(`workshop:${slug}`).emit('qa:new_question', {
    id: post.id,
    questionText: post.questionText,
    memberName,
    createdAt: post.createdAt,
    replies: [],
  });

  return reply.status(201).send({ success: true, data: post, error: null });
}

export async function postQaReplyHandler(request: FastifyRequest, reply: FastifyReply) {
  const { postId } = request.params as { postId: string };
  const { replyText } = request.body as { replyText: string };

  if (!replyText?.trim()) return fail(reply, 400, 'Reply text is required');

  const post = await request.server.prisma.qAPost.findUnique({
    where: { id: postId },
    select: { id: true, workshopId: true, workshop: { select: { slug: true } } },
  });
  if (!post) return fail(reply, 404, 'Post not found');

  const r = await request.server.prisma.qAReply.create({
    data: { postId, memberId: request.memberId, replyText: replyText.trim() },
    select: { id: true, replyText: true, createdAt: true },
  });

  // Invalidate QA cache for this workshop so the new reply is visible immediately
  void invalidateCache(request.server.redis ?? null, `ws:qa:${post.workshopId}:*`);

  request.server.io.to(`workshop:${post.workshop.slug}`).emit('qa:new_reply', {
    postId,
    reply: {
      id: r.id,
      replyText: r.replyText,
      createdAt: r.createdAt,
    },
  });

  return reply.status(201).send({ success: true, data: r, error: null });
}

export async function getWorkshopAssignmentsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };

  const [workshop, uiStrings] = await Promise.all([
    request.server.prisma.workshop.findFirst({
      where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
      include: {
        challenges: {
          orderBy: { order: 'asc' },
          include: {
            assignments: {
              orderBy: { order: 'asc' },
              include: {
                submissions: {
                  where: { memberId: request.memberId },
                  select: {
                    id: true,
                    answerText: true,
                    imageUrl: true,
                    fileUrl: true,
                    videoId: true,
                    videoUrl: true,
                    submittedAt: true,
                    completedIconType: true,
                    yourAnswerLabel: true,
                    backLabel: true,
                  },
                },
              },
            },
          } as any,
        },
      },
    }),
    request.server.prisma.uiStrings.findFirst(),
  ]);

  if (!workshop) return fail(reply, 404, 'Workshop not found');

  const assignEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
    where: { workshopId_memberId: { workshopId: workshop.id, memberId: request.memberId } },
    select: { status: true },
  });
  if (!isEnrolled(assignEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');

  const ctaLabel = uiStrings?.assignmentCtaLabel ?? 'Answer';
  const submitLabel = uiStrings?.assignmentSubmitLabel ?? 'Submit';
  const cancelLabel = uiStrings?.assignmentCancelLabel ?? 'Cancel';

  return ok(reply, {
    groups: (workshop as any).challenges.map((ch: any) => ({
      challengeLabel: ch.numberLabel?.replace(':', '') ?? `Challenge ${String(ch.challengeNumber ?? '').padStart(2, '0')}`,
      challengeTitle: ch.title,
      assignments: ch.assignments.map((a: any) => {
        const sub = a.submissions?.[0] ?? null;
        const now = new Date();
        const canEdit = a.allowEdit && (!a.editDeadline || a.editDeadline > now);
        return {
          id: a.id,
          title: a.title,
          assignmentType: a.assignmentType ?? 'qa',
          questionText: a.questionText ?? null,
          typeLabel: a.typeLabel,
          iconType: a.iconType,
          canEdit,
          ctaLabel,
          submitLabel,
          cancelLabel,
          submission: sub
            ? {
                isSubmitted: true,
                submittedAt: sub.submittedAt,
                answerText: sub.answerText ?? null,
                imageUrl: sub.imageUrl ?? null,
                fileUrl: sub.fileUrl ?? null,
                videoId: sub.videoId ?? null,
                videoUrl: sub.videoUrl ?? null,
                completedIcon: sub.completedIconType,
                yourAnswerLabel: sub.yourAnswerLabel,
                backLabel: sub.backLabel,
              }
            : { isSubmitted: false },
        };
      }),
    })),
  });
}

export async function submitAssignmentHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: assignmentId } = request.params as { id: string };
  const { answerText, imageUrl, fileUrl, videoId, videoUrl } = request.body as {
    answerText?: string;
    imageUrl?: string;
    fileUrl?: string;
    videoId?: string;
    videoUrl?: string;
  };

  const assignment = await request.server.prisma.assignment.findUnique({
    where: { id: assignmentId },
    include: { challenge: { select: { workshopId: true } } },
  });
  if (!assignment) return fail(reply, 404, 'Assignment not found');

  const submitWorkshopId = (assignment as any).challenge?.workshopId as string | undefined;
  if (submitWorkshopId) {
    const submitEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
      where: { workshopId_memberId: { workshopId: submitWorkshopId, memberId: request.memberId } },
      select: { status: true },
    });
    if (!isEnrolled(submitEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');
  }

  const type = (assignment as any).assignmentType ?? 'qa';

  if (type === 'image_upload' && !imageUrl?.trim()) return fail(reply, 400, 'Image URL is required');
  if (type === 'file_upload' && !fileUrl?.trim()) return fail(reply, 400, 'File URL is required');
  if (type === 'video_upload' && !videoId?.trim()) return fail(reply, 400, 'Video ID is required');
  if (type === 'qa' && !answerText?.trim()) return fail(reply, 400, 'Answer text is required');

  const submissionData = {
    answerText: type === 'qa' ? answerText!.trim() : null,
    imageUrl: type === 'image_upload' ? imageUrl!.trim() : null,
    fileUrl: type === 'file_upload' ? fileUrl!.trim() : null,
    videoId: type === 'video_upload' ? videoId!.trim() : null,
    videoUrl: type === 'video_upload' ? (videoUrl?.trim() ?? null) : null,
  };

  const submission = await request.server.prisma.assignmentSubmission.upsert({
    where: { assignmentId_memberId: { assignmentId, memberId: request.memberId } },
    create: { assignmentId, memberId: request.memberId, ...submissionData },
    update: { ...submissionData, submittedAt: new Date() },
    select: { id: true, answerText: true, imageUrl: true, fileUrl: true, videoId: true, videoUrl: true, submittedAt: true },
  });

  void Promise.all([
    recalculateMemberStats(request.server.prisma, request.memberId!, request.server.redis),
    logActivity(request.server.prisma, request.memberId!, 'assignment_submitted', { assignmentId }),
  ]).catch(() => {});

  return ok(reply, submission);
}

// ─── Episodes ─────────────────────────────────────────────────────────────────

export async function getEpisodePlaybackHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };

  const [episode, uiStrings] = await Promise.all([
    request.server.prisma.workshopEpisode.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        description: true,
        videoUrl: true,
        bunnyVideoId: true,
        durationSeconds: true,
        challenge: { select: { workshopId: true } },
        progress: {
          where: { memberId: request.memberId },
          select: { lastWatchedSecs: true, isCompleted: true },
        },
      },
    }),
    request.server.prisma.uiStrings.findFirst(),
  ]);

  if (!episode) {
    // Fallback: look up a course episode so the Flutter lesson player can use
    // the same single endpoint for both workshop and course content.
    const COURSE_BUNNY_RE = /(?:iframe\.mediadelivery\.net\/embed|player\.mediadelivery\.net\/play)\/\d+\/([\w-]+)|(?:vz-[^.]+\.b-cdn\.net)\/([\w-]{8,})\//;
    const courseEp = await request.server.prisma.courseEpisode.findFirst({
      where: { id },
      select: {
        id: true,
        title: true,
        description: true,
        videoUrl: true,
        bunnyVideoId: true,
        durationSeconds: true,
        quizData: true,
        quizUnlockPercent: true,
        drmEnabled: true,
        bunnyDrmToken: true,
        courseId: true,
        progress: {
          where: { memberId: request.memberId! },
          select: { lastWatchedSecs: true, completed: true },
        },
      },
    });
    if (!courseEp) return fail(reply, 404, 'Episode not found');

    const courseAccessRecord = await getCourseAccessRecord(request.server.prisma as any, request.memberId, courseEp.courseId);
    if (!isAccessValid(courseAccessRecord)) return fail(reply, 403, 'Access required for this course');
    if (!(await isCourseInMemberModules(request, courseEp.courseId))) return fail(reply, 403, MODULE_NOT_SELECTED);
    if (await isWeeklyReportLocked(request.server.prisma as any, request.memberId)) return fail(reply, 403, WEEKLY_REPORT_REQUIRED);
    if (await courseSetupFormBlocks(request.server.prisma as any, request.memberId!, courseEp.courseId)) {
      return reply.status(403).send({ success: false, error: SETUP_FORM_REQUIRED, code: SETUP_FORM_CODE });
    }
    // Restrict Access: no URL for a lesson in a set not yet released to this member.
    if ((await loadSetLockedEpisodeIds(request.server.prisma as any, request.memberId!, courseEp.courseId)).has(courseEp.id)) {
      return fail(reply, 403, 'This lesson is not available yet.');
    }

    const cdn = env.BUNNY_CDN_URL
      ? (env.BUNNY_CDN_URL.startsWith('http') ? env.BUNNY_CDN_URL : `https://${env.BUNNY_CDN_URL}`).replace(/\/$/, '')
      : null;
    const courseUrlMatch = courseEp.videoUrl?.match(COURSE_BUNNY_RE);
    const courseBunnyId = courseEp.bunnyVideoId ?? courseUrlMatch?.[1] ?? courseUrlMatch?.[2] ?? null;
    const courseHlsUrl = !(courseEp as any).drmEnabled && courseBunnyId && cdn
      ? `${cdn}/${courseBunnyId}/playlist.m3u8`
      : null;

    const courseProg = courseEp.progress?.[0];
    const quizDataVal = courseEp.quizData as any;

    return ok(reply, {
      id: courseEp.id,
      title: courseEp.title,
      description: courseEp.description ?? null,
      videoUrl: courseEp.videoUrl,
      hlsUrl: courseHlsUrl,
      videoType: courseHlsUrl ? 'hls' : 'iframe',
      durationSeconds: courseEp.durationSeconds ?? null,
      resumeAtSeconds: courseProg?.lastWatchedSecs ?? 0,
      isCompleted: courseProg?.completed ?? false,
      hasQuiz: Array.isArray(quizDataVal?.questions) && quizDataVal.questions.length > 0,
      quizData: quizDataVal ?? null,
      quizUnlockPercent: courseEp.quizUnlockPercent ?? 80,
    });
  }

  const playbackWorkshopId = (episode as any).challenge?.workshopId as string | undefined;
  if (playbackWorkshopId) {
    const playbackEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
      where: { workshopId_memberId: { workshopId: playbackWorkshopId, memberId: request.memberId } },
      select: { status: true },
    });
    if (!isEnrolled(playbackEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');
  }

  let duration = episode.durationSeconds;

  // Hoist bunnyId — used for both Bunny API duration fetch and HLS URL construction
  const BUNNY_URL_RE = /(?:iframe\.mediadelivery\.net\/embed|player\.mediadelivery\.net\/play)\/\d+\/([\w-]+)|(?:vz-[^.]+\.b-cdn\.net)\/([\w-]{8,})\//;
  const _urlMatch = episode.videoUrl?.match(BUNNY_URL_RE);
  const bunnyId = episode.bunnyVideoId ?? _urlMatch?.[1] ?? _urlMatch?.[2] ?? null;

  // Always fetch authoritative duration from Bunny — stored value may be wrong/placeholder.
  if (env.BUNNY_STREAM_API_KEY && env.BUNNY_STREAM_LIBRARY_ID && bunnyId) {
    try {
      const bunnyRes = await fetch(
        `https://video.bunnycdn.com/library/${env.BUNNY_STREAM_LIBRARY_ID}/videos/${bunnyId}`,
        { headers: { AccessKey: env.BUNNY_STREAM_API_KEY, accept: 'application/json' } }
      );
      if (bunnyRes.ok) {
        const bunnyData = (await bunnyRes.json()) as any;
        const bunnyDuration = Number(bunnyData.length ?? bunnyData.duration ?? 0);
        if (bunnyDuration > 0) {
          duration = bunnyDuration;
          // Backfill DB async — don't block the response
          void request.server.prisma.workshopEpisode.update({
            where: { id: episode.id },
            data: {
              durationSeconds: bunnyDuration,
              ...(episode.bunnyVideoId ? {} : { bunnyVideoId: bunnyId }),
            },
          }).catch(() => {});
        }
      }
    } catch (err) {
      request.server.log.warn(`[bunny] duration fetch failed for episode ${episode.id}: ${err}`);
    }
  }

  const hlsUrl = (bunnyId && env.BUNNY_CDN_URL)
    ? `${(env.BUNNY_CDN_URL.startsWith('http') ? env.BUNNY_CDN_URL : `https://${env.BUNNY_CDN_URL}`).replace(/\/$/, '')}/${bunnyId}/playlist.m3u8`
    : null;

  const prog = (episode as any).progress?.[0];

  return ok(reply, {
    id: episode.id,
    title: episode.title,
    description: episode.description ?? null,
    videoUrl: episode.videoUrl ?? null,
    hlsUrl,
    videoType: hlsUrl ? 'hls' : 'iframe',
    durationSeconds: duration ?? null,
    resumeAtSeconds: prog?.lastWatchedSecs ?? 0,
    isCompleted: prog?.isCompleted ?? false,
    hasQuiz: false,
    quizData: null as any,
    quizUnlockPercent: 80,
    qualityOptions: ['auto'],
    defaultQuality: 'auto',
    speedOptions: ['0.5x', '0.75x', '1x', '1.25x', '1.5x', '2x'],
    defaultSpeed: '1x',
    playerLabels: {
      completeLabel: uiStrings?.episodeCompleteLabel ?? 'Mark Complete',
      backLabel: uiStrings?.watchBackLabel ?? 'Back',
      autoLabel: uiStrings?.playerAutoLabel ?? 'Auto',
      fullscreenLabel: 'Fullscreen',
    },
  });
}

export async function postEpisodeProgressHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId } = request.params as { id: string };
  const { watchedSeconds, deltaSeconds, reportedDuration, segments } = request.body as {
    watchedSeconds?: number;
    deltaSeconds?: number;
    reportedDuration?: number;
    segments?: number[];
  };

  const safeDelta = Math.min(deltaSeconds ?? 0, 30);
  const deviceId = request.headers['x-device-id'] as string | undefined;

  const episode = await request.server.prisma.workshopEpisode.findUnique({
    where: { id: episodeId },
    select: {
      durationSeconds: true,
      bunnyVideoId: true,
      challenge: { select: { workshopId: true, workshop: { select: { slug: true } } } },
    },
  });
  if (!episode) return fail(reply, 404, 'Episode not found');

  const progressWorkshopId = (episode as any).challenge?.workshopId as string | undefined;
  if (progressWorkshopId) {
    const progressEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
      where: { workshopId_memberId: { workshopId: progressWorkshopId, memberId: request.memberId } },
      select: { status: true },
    });
    if (!isEnrolled(progressEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');
  }

  // Daily Time Spent: a validated progress post with real watched seconds is a
  // server-side "watching" signal (covers iframe players and the mobile app).
  if (Number(deltaSeconds) > 0) trackActivity(request.server.prisma, request.memberId, true);

  const existingProgress = await request.server.prisma.memberEpisodeProgress.findUnique({
    where: { memberId_episodeId: { memberId: request.memberId, episodeId } },
    select: { lastWatchedSecs: true, actualWatchedSecs: true, isCompleted: true, updatedAt: true, watchedSegments: true }
  });

  // Wall-clock-based delta validation: cap credit to actual time elapsed since last heartbeat.
  // This prevents rapid-fire API spam from accumulating watch time faster than real-time.
  // +1s tolerance handles normal network/timer jitter; first-ever heartbeat trusts the claimed delta.
  const now = new Date();
  const wallClockElapsed = existingProgress?.updatedAt
    ? Math.floor((now.getTime() - existingProgress.updatedAt.getTime()) / 1000)
    : null;
  const trueDelta = wallClockElapsed !== null
    ? Math.min(safeDelta, Math.max(0, wallClockElapsed + 1))
    : safeDelta;

  // Log excessive skipping if the playhead jumped forward significantly without actual watch time
  const isLargeSkip =
    watchedSeconds !== undefined &&
    existingProgress?.lastWatchedSecs !== undefined &&
    watchedSeconds - existingProgress.lastWatchedSecs > (trueDelta + 300);

  if (isLargeSkip) {
    await request.server.prisma.securityLog.create({
      data: {
        memberId: request.memberId,
        eventType: 'EXCESSIVE_SKIPPING',
        metadata: {
          episodeId,
          type: 'workshop',
          fromSecs: existingProgress!.lastWatchedSecs,
          toSecs: watchedSeconds,
          reportedDelta: deltaSeconds,
          trueDelta,
          wallClockElapsed,
        }
      } as any
    }).catch(() => {});
  }

  // Update session last active time
  if (deviceId) {
    await request.server.prisma.memberSession.updateMany({
      where: { memberId: request.memberId, deviceId },
      data: { lastActiveAt: new Date() }
    }).catch(() => {});
  }

  // Always trust the player-reported duration — it comes from Bunny's own timeupdate event
  // and is more accurate than whatever the admin typed. Update DB whenever it differs by >5s.
  let duration = episode.durationSeconds;
  if (reportedDuration && reportedDuration > 0) {
    const stored = duration ?? 0;
    if (!stored || stored <= 0 || Math.abs(stored - reportedDuration) > 5) {
      duration = reportedDuration;
      void request.server.prisma.workshopEpisode.update({
        where: { id: episodeId },
        data: { durationSeconds: reportedDuration },
      }).catch(() => {});
    }
  }

  // Fetch duration from Bunny if still missing — fire-and-forget
  if ((!duration || duration <= 0) && episode.bunnyVideoId && env.BUNNY_STREAM_API_KEY && env.BUNNY_STREAM_LIBRARY_ID) {
    const bunnyApiKey = env.BUNNY_STREAM_API_KEY;
    const bunnyLibId = env.BUNNY_STREAM_LIBRARY_ID;
    const bunnyVidId = episode.bunnyVideoId;
    void (async () => {
      try {
        const bunnyRes = await fetch(
          `https://video.bunnycdn.com/library/${bunnyLibId}/videos/${bunnyVidId}`,
          { headers: { AccessKey: bunnyApiKey } }
        );
        if (bunnyRes.ok) {
          const bunnyData = (await bunnyRes.json()) as { length: number };
          if (bunnyData.length > 0) {
            await request.server.prisma.workshopEpisode.update({
              where: { id: episodeId },
              data: { durationSeconds: bunnyData.length }
            }).catch(() => {});
          }
        }
      } catch {}
    })();
  }

  // Merge incoming watched segments with stored ones (union of sorted unique indices)
  const existingSegs: number[] = existingProgress?.watchedSegments
    ? JSON.parse(existingProgress.watchedSegments)
    : [];
  const mergedSegs = segments && segments.length > 0
    ? [...new Set([...existingSegs, ...segments])].sort((a, b) => a - b)
    : existingSegs;
  const mergedSegsJson = mergedSegs.length > 0 ? JSON.stringify(mergedSegs) : undefined;

  // Backend decides completion based on 85% rule using wall-clock-validated delta.
  const newActualWatched = (existingProgress?.actualWatchedSecs ?? 0) + trueDelta;
  let isCompleted = existingProgress?.isCompleted ?? false;

  if (!isCompleted && duration && duration > 0) {
    if (newActualWatched >= duration * 0.85) {
      isCompleted = true;
    }
  }

  await request.server.prisma.memberEpisodeProgress.upsert({
    where: { memberId_episodeId: { memberId: request.memberId, episodeId } },
    create: {
      memberId: request.memberId,
      episodeId,
      lastWatchedSecs: watchedSeconds ?? 0,
      actualWatchedSecs: trueDelta,
      isCompleted: isCompleted,
      completedAt: isCompleted ? new Date() : null,
      ...(mergedSegsJson ? { watchedSegments: mergedSegsJson } : {}),
    },
    update: {
      lastWatchedSecs: watchedSeconds ?? undefined,
      actualWatchedSecs: { increment: trueDelta },
      isCompleted: isCompleted,
      completedAt: isCompleted && !existingProgress?.isCompleted ? new Date() : undefined,
      ...(mergedSegsJson ? { watchedSegments: mergedSegsJson } : {}),
    },
  });

  // Fire-and-forget anomaly detection (never blocks the response)
  void (async () => {
    const prisma = request.server.prisma;
    const mId = request.memberId!;

    // Detection: rapid episode switching — ≥5 distinct episodes updated in the last 5 minutes
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);
    const recentCount = await prisma.memberEpisodeProgress.count({
      where: { memberId: mId, updatedAt: { gt: fiveMinAgo } },
    }).catch(() => 0);
    if (recentCount >= 5) {
      await (prisma.securityLog.create as any)({
        data: {
          memberId: mId,
          eventType: 'RAPID_EPISODE_SWITCHING',
          metadata: { episodeCount: recentCount, windowMinutes: 5, episodeId, deviceId: deviceId ?? null },
        },
      }).catch(() => {});
    }

    // Detection: abnormal progress speed — claimed 15s credit but wall clock says <5s elapsed
    if (wallClockElapsed !== null && wallClockElapsed < 5 && safeDelta >= 15) {
      await (prisma.securityLog.create as any)({
        data: {
          memberId: mId,
          eventType: 'ABNORMAL_PROGRESS_SPEED',
          metadata: { episodeId, reportedDelta: deltaSeconds, safeDelta, trueDelta, wallClockElapsed, deviceId: deviceId ?? null },
        },
      }).catch(() => {});
    }
  })().catch(() => {});

  const wsSlug = (episode as any).challenge?.workshop?.slug;
  void Promise.all([
    recalculateMemberStats(request.server.prisma, request.memberId!, request.server.redis),
    logActivity(request.server.prisma, request.memberId!, isCompleted && !existingProgress?.isCompleted ? 'episode_completed' : 'episode_watched', { episodeId }),
    invalidateCache(request.server.redis ?? null, `cont-learn:v2:${request.memberId}`),
    ...(wsSlug ? [invalidateCache(request.server.redis ?? null, `ws:detail:${request.memberId}:${wsSlug}`)] : []),
  ]).catch(() => {});

  return ok(reply, { updated: true, isCompleted, actualWatchedSecs: newActualWatched });
}

// ─── Products & Resources ─────────────────────────────────────────────────────

export async function getUserProductsHandler(request: FastifyRequest, reply: FastifyReply) {
  const redis = request.server.redis ?? null;
  const cacheKey = 'user:products:v1';
  const cached = await cacheGet<any>(redis, cacheKey);
  if (cached) return ok(reply, cached);

  const [pageConfig, products] = await Promise.all([
    request.server.prisma.productsPageConfig.findFirst(),
    request.server.prisma.product.findMany({
      where: { isVisible: true },
      orderBy: { order: 'asc' },
      include: { ctas: { orderBy: { order: 'asc' } } },
    }),
  ]);

  const result = {
    pageTitle: pageConfig?.pageTitle ?? 'TBT Store',
    pageBg: pageConfig?.pageBg ?? '',
    products: products.map((p) => ({
      id: p.id,
      order: p.order,
      title: p.title,
      description: p.description ?? null,
      thumbnailUrl: p.thumbnailUrl ?? null,
      isVisible: p.isVisible,
      price: p.price ? Number(p.price) : null,
      currency: p.currency ?? 'INR',
      category: p.category ?? null,
      stockStatus: p.stockStatus ?? 'in_stock',
      ctas: p.ctas.map((c) => ({
        label: c.label,
        url: c.url,
        type: c.type,
        openInNewTab: c.openInNewTab,
      })),
    })),
  };
  void cacheSet(redis, cacheKey, result, 300);
  return ok(reply, result);
}

export async function getMyInquiredProductsHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const rows = await request.server.prisma.$queryRawUnsafe<
    { product_id: string; title: string; thumbnail_url: string | null; price: number | null; currency: string; category: string | null; status: string; created_at: Date }[]
  >(
    `SELECT pi.product_id, p.title, p.thumbnail_url, p.price::float AS price, COALESCE(p.currency,'INR') AS currency, p.category, pi.status, pi.created_at
     FROM product_inquiries pi
     JOIN products p ON p.id = pi.product_id
     WHERE pi.member_id = $1
     ORDER BY pi.created_at DESC`,
    memberId,
  );
  const data = rows.map((r) => ({
    id: r.product_id,
    title: r.title,
    thumbnailUrl: r.thumbnail_url ?? null,
    price: r.price ?? null,
    currency: r.currency,
    category: r.category ?? null,
    inquiryStatus: r.status,
    inquiredAt: r.created_at.toISOString(),
  }));
  return ok(reply, data);
}

export async function submitProductInquiryHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id: productId } = request.params as { id: string };
  const { message } = (request.body || {}) as { message?: string };

  const [product, member] = await Promise.all([
    request.server.prisma.product.findUnique({ where: { id: productId }, select: { id: true, title: true, isVisible: true } }),
    request.server.prisma.member.findUnique({ where: { id: memberId }, select: { firstName: true, lastName: true, phone: true, email: true } }),
  ]);

  if (!product || !product.isVisible) return fail(reply, 404, 'Product not found');

  const inquiry = await (request.server.prisma as any).productInquiry.create({
    data: { memberId, productId, message: message?.trim() || null, status: 'pending' },
  });

  const memberName = `${member?.firstName ?? ''} ${member?.lastName ?? ''}`.trim();
  request.server.io.to('admin').emit('admin:product_inquiry', {
    inquiryId: inquiry.id,
    productTitle: product.title,
    memberName,
    phone: member?.phone ?? '',
  });
  void createAdminNotification(request.server.prisma, {
    title: 'Product Inquiry',
    body: `${memberName} is interested in "${product.title}".`,
    type: 'product_inquiry',
    metadata: { inquiryId: inquiry.id, productTitle: product.title, memberName },
  });

  return reply.status(201).send({ success: true, data: { id: inquiry.id }, error: null });
}

export async function getUserEpisodeResourcesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId } = request.params as { id: string };
  const ep = await (request.server.prisma as any).courseEpisode.findUnique({
    where: { id: episodeId },
    select: { courseId: true },
  });
  if (!ep) return fail(reply, 404, 'Episode not found');
  if (!(await isCourseInMemberModules(request, ep.courseId))) return fail(reply, 403, MODULE_NOT_SELECTED);
  const resources = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, title, description, file_url AS "fileUrl", file_type AS "fileType",
            file_type_icon_url AS "fileTypeIconUrl", download_label AS "downloadLabel"
     FROM app_resources
     WHERE course_episode_id = $1::uuid AND is_visible = true
     ORDER BY "order" ASC`,
    episodeId,
  );
  return reply.send({ success: true, data: resources, error: null });
}

export async function getCourseAllEpisodeResourcesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { courseId } = request.params as { courseId: string };
  if (!(await isCourseInMemberModules(request, courseId))) return fail(reply, 403, MODULE_NOT_SELECTED);
  const resources = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT r.id, r.title, r.description, r.file_url AS "fileUrl", r.file_type AS "fileType",
            r.file_type_icon_url AS "fileTypeIconUrl", r.download_label AS "downloadLabel",
            r.course_episode_id AS "episodeId"
     FROM app_resources r
     INNER JOIN course_episodes e ON e.id = r.course_episode_id
     WHERE e.course_id = $1::uuid AND r.is_visible = true
     ORDER BY r."order" ASC`,
    courseId,
  );
  const grouped: Record<string, any[]> = {};
  for (const r of resources) {
    const eid = r.episodeId as string;
    if (!grouped[eid]) grouped[eid] = [];
    grouped[eid].push({ id: r.id, title: r.title, description: r.description, fileUrl: r.fileUrl, fileType: r.fileType, fileTypeIconUrl: r.fileTypeIconUrl, downloadLabel: r.downloadLabel });
  }
  return reply.send({ success: true, data: grouped, error: null });
}

export async function getUserEpisodeTasksHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId } = request.params as { id: string };
  const ep = await (request.server.prisma as any).courseEpisode.findUnique({
    where: { id: episodeId },
    select: { courseId: true },
  });
  if (!ep) return fail(reply, 404, 'Episode not found');
  if (!(await isCourseInMemberModules(request, ep.courseId))) return fail(reply, 403, MODULE_NOT_SELECTED);
  const tasks = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT t.id, t.title, t.description, t.deliverables,
            t.content_url AS "contentUrl",
            t.estimated_minutes AS "estimatedMinutes",
            t.base_points AS "basePoints",
            t.proof_type AS "proofType",
            t.completion_mode AS "completionMode",
            ts.id AS "submissionId",
            ts.status AS "submissionStatus",
            ts.feedback AS "submissionFeedback",
            ts.response_value AS "submissionResponseValue",
            ts.proof_url AS "submissionProofUrl",
            ts.proof_type AS "submissionProofType",
            ts.proof_items AS "submissionProofItems",
            ts.created_at AS "submissionCreatedAt",
            ts.updated_at AS "submissionUpdatedAt"
     FROM tasks t
     LEFT JOIN task_submissions ts
       ON ts.task_id = t.id AND ts.member_id = $2::uuid AND ts.batch_id IS NULL AND ts.day_number IS NULL
     WHERE t.course_episode_id = $1::uuid AND t.is_active = true
     ORDER BY t.sort_order ASC`,
    episodeId, request.memberId,
  ).catch(() => [] as any[]);
  const data = tasks.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    deliverables: t.deliverables,
    contentUrl: t.contentUrl ?? null,
    estimatedMinutes: t.estimatedMinutes,
    basePoints: t.basePoints,
    proofType: t.proofType,
    completionMode: t.completionMode ?? 'ADMIN_CHECK',
    submission: t.submissionId ? {
      id: t.submissionId,
      status: t.submissionStatus,
      feedback: t.submissionFeedback,
      responseValue: t.submissionResponseValue,
      proofUrl: t.submissionProofUrl,
      proofType: t.submissionProofType,
      // Every file and link the member attached (older submissions: their single proofUrl).
      proofItems: storedProofItems(t.submissionProofItems, t.submissionProofUrl, t.submissionProofType),
      createdAt: t.submissionCreatedAt,
      updatedAt: t.submissionUpdatedAt,
    } : null,
  }));
  return reply.send({ success: true, data, error: null });
}

// POST /api/user/episodes/:id/tasks/:taskId/submit — member submits (or resubmits) an
// episode task. SELF_ASSESSMENT tasks are approved immediately and award points on the
// spot; ADMIN_CHECK tasks land as 'pending' and only award points once an admin approves
// via reviewEpisodeTaskSubmissionHandler (courses/controller.ts).
export async function submitUserEpisodeTaskHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId, taskId } = request.params as { id: string; taskId: string };
  const { responseValue, proofUrl: rawProofUrl, proofType, proofItems: rawProofItems } = (request.body ?? {}) as {
    responseValue?: string; proofUrl?: string; proofType?: string; proofItems?: unknown;
  };
  const memberId = request.memberId!;
  // Any number of files and links (lib/taskProofItems.ts). Older clients send one proofUrl.
  const normalized = normalizeProofItems(rawProofItems);
  if (!normalized.ok) return fail(reply, 400, normalized.message);
  const proofItems = normalized.items;
  const proofUrl = proofItems.length ? proofItems[0].url : rawProofUrl;

  const ep = await (request.server.prisma as any).courseEpisode.findUnique({
    where: { id: episodeId },
    select: { courseId: true },
  });
  if (!ep) return fail(reply, 404, 'Episode not found');
  if (!(await isCourseInMemberModules(request, ep.courseId))) return fail(reply, 403, MODULE_NOT_SELECTED);

  // Task must actually belong to this episode — prevents a client from
  // submitting against an arbitrary task ID that lives on a different episode.
  const taskRows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, base_points AS "basePoints", bonus_points AS "bonusPoints",
            is_milestone AS "isMilestone", milestone_label AS "milestoneLabel",
            proof_type AS "proofType", completion_mode AS "completionMode", is_active AS "isActive"
     FROM tasks WHERE id = $1::uuid AND course_episode_id = $2::uuid`,
    taskId, episodeId,
  );
  const task = taskRows[0];
  if (!task || task.isActive === false) return fail(reply, 404, 'Task not found');

  const completionMode: 'SELF_ASSESSMENT' | 'ADMIN_CHECK' = task.completionMode === 'SELF_ASSESSMENT' ? 'SELF_ASSESSMENT' : 'ADMIN_CHECK';
  const resolvedProofType = proofType || task.proofType || 'text';

  const existing = await request.server.prisma.taskSubmission.findFirst({
    where: { memberId, taskId, batchId: null, dayNumber: null },
  });

  const hasContent = !!(responseValue && responseValue.trim()) || !!(proofUrl && proofUrl.trim()) || proofItems.length > 0;
  if (resolvedProofType !== 'watch' && !hasContent) return fail(reply, 400, 'Submission is empty');

  // Members may edit and resubmit at any time, approved tasks included. Points can't be
  // paid twice: the ledger is keyed on this same submission row (here and in the admin
  // review handler). An edited ADMIN_CHECK submission goes back to 'pending' so the
  // admin reviews the new content; SELF_ASSESSMENT stays approved.
  const nextStatus = completionMode === 'SELF_ASSESSMENT' ? 'approved' : 'pending';
  const now = new Date();
  const submission = existing
    ? await request.server.prisma.taskSubmission.update({
        where: { id: existing.id },
        data: {
          responseValue: responseValue ?? null,
          proofUrl: proofUrl ?? null,
          proofType: resolvedProofType,
          status: nextStatus as any,
          feedback: null,
          reviewedBy: completionMode === 'SELF_ASSESSMENT' ? null : existing.reviewedBy,
          reviewedAt: completionMode === 'SELF_ASSESSMENT' ? now : null,
        },
      })
    : await request.server.prisma.taskSubmission.create({
        data: {
          memberId,
          taskId,
          responseValue: responseValue ?? null,
          proofUrl: proofUrl ?? null,
          proofType: resolvedProofType,
          status: nextStatus as any,
          reviewedAt: completionMode === 'SELF_ASSESSMENT' ? now : null,
        },
      });

  // proof_items is a raw-SQL column (not in the Prisma model). A submission with a
  // single legacy proofUrl clears it, so an older list never outlives a new proof.
  await request.server.prisma.$executeRawUnsafe(
    `UPDATE task_submissions SET proof_items = $2::jsonb WHERE id = $1::uuid`,
    submission.id, proofItems.length ? JSON.stringify(proofItems) : null,
  );

  if (completionMode === 'SELF_ASSESSMENT') {
    // Dedup guard — this referenceId is unique per submission row, so even if
    // the client double-fires the request the ledger insert only lands once
    // (the submission row itself is find-or-create'd above, so a retry
    // reuses the same id and this check short-circuits).
    const alreadyAwarded = await request.server.prisma.pointsLedger.findFirst({
      where: { referenceType: 'task_submission', referenceId: submission.id },
      select: { id: true },
    });
    if (!alreadyAwarded) {
      if (task.basePoints > 0) {
        await request.server.prisma.pointsLedger.create({
          data: { memberId, points: task.basePoints, reason: 'Task approved', referenceType: 'task_submission', referenceId: submission.id },
        }).catch(() => {});
      }
      if (task.isMilestone && task.bonusPoints > 0) {
        await request.server.prisma.pointsLedger.create({
          data: { memberId, points: task.bonusPoints, reason: task.milestoneLabel ? `Milestone: ${task.milestoneLabel}` : 'Milestone bonus', referenceType: 'milestone', referenceId: taskId },
        }).catch(() => {});
      }
    }
  }

  // Daily streak: submitting a lesson task is a qualifying activity on the day the
  // member does it (for ADMIN_CHECK too — approval can come days later). 0 points:
  // tbt_activity_log's SUM is also the coin balance / leaderboard total, and task
  // points already live in points_ledger, so this row only marks the day active.
  // ON CONFLICT keeps resubmits of the same submission to one row; the same row
  // is backfilled by syncLegacyPointsToLedger ('course_task').
  await request.server.prisma.$executeRawUnsafe(
    `INSERT INTO tbt_activity_log (member_id, points, source, reference_id, activity_date)
     VALUES ($1::uuid, 0, 'course_task', $2::uuid, ${ACTIVITY_DATE_SQL})
     ON CONFLICT (member_id, source, reference_id) WHERE reference_id IS NOT NULL DO NOTHING`,
    memberId, submission.id,
  ).catch((err: unknown) => request.log.warn({ err }, 'course_task streak activity insert failed'));
  invalidateStreakCache(request.server.redis, memberId);

  if (completionMode !== 'SELF_ASSESSMENT') {
    void createAdminNotification(request.server.prisma, {
      title: 'Task Submitted for Review',
      body: 'A member submitted a course task that needs your review.',
      type: 'episode_task_submitted',
      metadata: { courseId: ep.courseId, episodeId, taskId, submissionId: submission.id },
    });
    request.server.io.to('admin').emit('admin:episode_task_submitted', {
      courseId: ep.courseId, episodeId, taskId, submissionId: submission.id,
    });
  }

  return reply.status(existing ? 200 : 201).send({
    success: true,
    data: { id: submission.id, status: submission.status, completionMode },
    error: null,
  });
}

// ── Episode Timer Session ──────────────────────────────────────────────────────
// POST /api/user/episodes/:id/timer/start  — start or reset a server-side timer session
export async function startEpisodeTimerHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId } = request.params as { id: string };
  const { durationSeconds } = request.body as { durationSeconds: number };
  const memberId = request.memberId!;
  if (!durationSeconds || durationSeconds <= 0) return fail(reply, 400, 'durationSeconds required');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + durationSeconds * 1000);
  await request.server.prisma.$executeRawUnsafe(
    `INSERT INTO lesson_timer_sessions (member_id, episode_id, status, duration_seconds, started_at, expires_at, last_heartbeat_at)
     VALUES ($1::uuid, $2::uuid, 'ACTIVE', $3, $4, $5, $4)
     ON CONFLICT (member_id, episode_id) DO UPDATE SET
       status = 'ACTIVE', duration_seconds = $3, started_at = $4,
       expires_at = $5, completed_at = NULL, last_heartbeat_at = $4
     WHERE lesson_timer_sessions.status != 'COMPLETED'`,
    memberId, episodeId, durationSeconds, now, expiresAt,
  );
  return reply.send({ success: true, data: { expiresAt, remainingSeconds: durationSeconds, status: 'ACTIVE' }, error: null });
}

// GET /api/user/episodes/:id/timer/session — fetch current timer state (survives refresh)
export async function getEpisodeTimerSessionHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId } = request.params as { id: string };
  const memberId = request.memberId!;
  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, status, duration_seconds AS "durationSeconds", started_at AS "startedAt",
            expires_at AS "expiresAt", completed_at AS "completedAt"
     FROM lesson_timer_sessions WHERE member_id = $1::uuid AND episode_id = $2::uuid`,
    memberId, episodeId,
  );
  const session = rows[0] ?? null;
  if (session && session.status === 'ACTIVE' && new Date(session.expiresAt) < new Date()) {
    // Auto-expire stale session
    await request.server.prisma.$executeRawUnsafe(
      `UPDATE lesson_timer_sessions SET status = 'EXPIRED' WHERE member_id = $1::uuid AND episode_id = $2::uuid`,
      memberId, episodeId,
    ).catch(() => {});
    session.status = 'EXPIRED';
  }
  const remainingSeconds = session?.status === 'ACTIVE'
    ? Math.max(0, Math.ceil((new Date(session.expiresAt).getTime() - Date.now()) / 1000))
    : 0;
  return reply.send({ success: true, data: session ? { ...session, remainingSeconds } : null, error: null });
}

// POST /api/user/episodes/:id/timer/heartbeat — keep session alive; also marks COMPLETED
export async function heartbeatEpisodeTimerHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId } = request.params as { id: string };
  const { completed } = request.body as { completed?: boolean };
  const memberId = request.memberId!;
  const now = new Date();
  if (completed) {
    await request.server.prisma.$executeRawUnsafe(
      `UPDATE lesson_timer_sessions SET status = 'COMPLETED', completed_at = $3, last_heartbeat_at = $3
       WHERE member_id = $1::uuid AND episode_id = $2::uuid AND status = 'ACTIVE'`,
      memberId, episodeId, now,
    ).catch(() => {});
    return reply.send({ success: true, data: { status: 'COMPLETED', remainingSeconds: 0 }, error: null });
  }
  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `UPDATE lesson_timer_sessions SET last_heartbeat_at = $3
     WHERE member_id = $1::uuid AND episode_id = $2::uuid AND status = 'ACTIVE'
     RETURNING expires_at AS "expiresAt", status`,
    memberId, episodeId, now,
  );
  const row = rows[0];
  if (!row) return reply.send({ success: true, data: null, error: null });
  const isExpired = new Date(row.expiresAt) < now;
  if (isExpired) {
    await request.server.prisma.$executeRawUnsafe(
      `UPDATE lesson_timer_sessions SET status = 'EXPIRED' WHERE member_id = $1::uuid AND episode_id = $2::uuid`,
      memberId, episodeId,
    ).catch(() => {});
    // Auto-consume 1 course lifeline when timer expires. Resolve course_id from episode.
    const epRows = await request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT course_id AS "courseId" FROM course_episodes WHERE id = $1::uuid`,
      episodeId,
    ).catch(() => [] as any[]);
    let lifelinesData: CourseLifelineState | null = null;
    if (epRows[0]?.courseId) {
      try {
        lifelinesData = await consumeCourseLifeline(request.server.prisma as any, memberId, epRows[0].courseId);
      } catch {
        // exhausted — still return EXPIRED; let client handle the 0-remaining state
        lifelinesData = await getCourseLifelines(request.server.prisma as any, memberId, epRows[0].courseId).catch(() => null);
      }
    }
    return reply.send({ success: true, data: { status: 'EXPIRED', remainingSeconds: 0, lifelines: lifelinesData }, error: null });
  }
  const remainingSeconds = Math.max(0, Math.ceil((new Date(row.expiresAt).getTime() - Date.now()) / 1000));
  return reply.send({ success: true, data: { status: 'ACTIVE', remainingSeconds }, error: null });
}

// ── Episode Lifelines ──────────────────────────────────────────────────────────
// GET /api/user/episodes/:id/lifelines — per-episode lifeline state + config
export async function getEpisodeLifelinesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId } = request.params as { id: string };
  const memberId = request.memberId!;
  const [configRows, stateRows] = await Promise.all([
    request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT lifeline_enabled AS "lifelineEnabled", lifeline_count AS "lifelineCount",
              lifeline_coin_cost AS "lifelineCoinCost", max_purchased_lifelines AS "maxPurchasedLifelines"
       FROM course_episodes WHERE id = $1::uuid`,
      episodeId,
    ),
    request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT free_used AS "freeUsed", purchased_used AS "purchasedUsed", total_used AS "totalUsed"
       FROM episode_lifeline_state WHERE member_id = $1::uuid AND episode_id = $2::uuid`,
      memberId, episodeId,
    ),
  ]);
  const cfgRaw = configRows[0] ?? { lifelineEnabled: true, lifelineCount: 3, lifelineCoinCost: 50, maxPurchasedLifelines: 5 };
  // Holding cap (lib/lifelineCap.ts): never more than 5 free lifelines per episode.
  const cfg = { ...cfgRaw, lifelineCount: clampLifelineCount(Number(cfgRaw.lifelineCount ?? 3)) };
  const state = stateRows[0] ?? { freeUsed: 0, purchasedUsed: 0, totalUsed: 0 };
  const freeRemaining = Math.max(0, cfg.lifelineCount - state.freeUsed);
  return reply.send({
    success: true,
    data: { ...cfg, ...state, freeRemaining },
    error: null,
  });
}

// POST /api/user/episodes/:id/lifelines/use — spend a lifeline on this episode
export async function useEpisodeLifelineHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: episodeId } = request.params as { id: string };
  const { type } = request.body as { type: 'free' | 'coin' };
  const memberId = request.memberId!;

  const [configRows, stateRows] = await Promise.all([
    request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT lifeline_enabled AS "lifelineEnabled", lifeline_count AS "lifelineCount",
              lifeline_coin_cost AS "lifelineCoinCost", max_purchased_lifelines AS "maxPurchasedLifelines"
       FROM course_episodes WHERE id = $1::uuid`,
      episodeId,
    ),
    request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT free_used AS "freeUsed", purchased_used AS "purchasedUsed", total_used AS "totalUsed"
       FROM episode_lifeline_state WHERE member_id = $1::uuid AND episode_id = $2::uuid`,
      memberId, episodeId,
    ),
  ]);
  const cfgRaw = configRows[0] ?? { lifelineEnabled: true, lifelineCount: 3, lifelineCoinCost: 50, maxPurchasedLifelines: 5 };
  // Holding cap (lib/lifelineCap.ts): never more than 5 free lifelines per episode.
  const cfg = { ...cfgRaw, lifelineCount: clampLifelineCount(Number(cfgRaw.lifelineCount ?? 3)) };
  const state = stateRows[0] ?? { freeUsed: 0, purchasedUsed: 0, totalUsed: 0 };
  if (!cfg.lifelineEnabled) return fail(reply, 403, 'Lifelines disabled for this episode');

  if (type === 'free') {
    const freeRemaining = Math.max(0, cfg.lifelineCount - state.freeUsed);
    if (freeRemaining <= 0) return fail(reply, 400, 'No free lifelines remaining');
    // WHERE guard makes the increment atomic — concurrent requests (double-click) can't
    // push free_used past lifeline_count.
    const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO episode_lifeline_state (member_id, episode_id, free_used, total_used, updated_at)
       VALUES ($1::uuid, $2::uuid, 1, 1, NOW())
       ON CONFLICT (member_id, episode_id) DO UPDATE SET
         free_used = episode_lifeline_state.free_used + 1,
         total_used = episode_lifeline_state.total_used + 1,
         updated_at = NOW()
       WHERE episode_lifeline_state.free_used < $3
       RETURNING free_used AS "freeUsed", total_used AS "totalUsed"`,
      memberId, episodeId, cfg.lifelineCount,
    );
    if (!rows[0]) return fail(reply, 400, 'No free lifelines remaining');
    return reply.send({
      success: true,
      data: { freeRemaining: Math.max(0, cfg.lifelineCount - Number(rows[0].freeUsed)), totalUsed: Number(rows[0].totalUsed) },
      error: null,
    });
  }

  if (type !== 'coin') return fail(reply, 400, 'type must be free or coin');

  // type === 'coin' — the wallet lock is taken first, then the purchase cap is
  // re-read, the coins debited and the lifeline granted in one transaction, so
  // parallel requests can neither overspend nor pass maxPurchasedLifelines.
  const coinCost = Number(cfg.lifelineCoinCost ?? 50);
  const result = await request.server.prisma.$transaction(async (tx) => {
    await lockCoinWallet(tx, memberId);
    const [cur] = await tx.$queryRawUnsafe<any[]>(
      `SELECT purchased_used AS "purchasedUsed" FROM episode_lifeline_state WHERE member_id = $1::uuid AND episode_id = $2::uuid`,
      memberId, episodeId,
    );
    if (Number(cur?.purchasedUsed ?? 0) >= cfg.maxPurchasedLifelines) return { error: 'Max purchased lifelines reached' as const };
    const debit = await debitCoins(tx, memberId, coinCost, 'lifeline_spend');
    if (!debit.ok) return { error: 'Insufficient TBT coins' as const };
    const [st] = await tx.$queryRawUnsafe<any[]>(
      `INSERT INTO episode_lifeline_state (member_id, episode_id, purchased_used, total_used, updated_at)
       VALUES ($1::uuid, $2::uuid, 1, 1, NOW())
       ON CONFLICT (member_id, episode_id) DO UPDATE SET
         purchased_used = episode_lifeline_state.purchased_used + 1,
         total_used = episode_lifeline_state.total_used + 1,
         updated_at = NOW()
       RETURNING free_used AS "freeUsed", total_used AS "totalUsed"`,
      memberId, episodeId,
    );
    return { state: st, balance: debit.balance, error: null };
  });
  if ('error' in result && result.error) return fail(reply, 400, result.error);
  void invalidateCache(request.server.redis ?? null, `me:${memberId}`);
  return reply.send({
    success: true,
    data: {
      freeRemaining: Math.max(0, cfg.lifelineCount - Number(result.state.freeUsed ?? 0)),
      totalUsed: Number(result.state.totalUsed),
      coinsDeducted: coinCost,
      remainingCoins: result.balance,
    },
    error: null,
  });
}

// ── Course Lifelines (unified pool) ──────────────────────────────────────────
// GET /api/user/courses/:id/lifelines
export async function getCourseLifelinesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;
  const data = await getCourseLifelines(request.server.prisma as any, memberId, courseId);
  return reply.send({ success: true, data, error: null });
}

// POST /api/user/courses/:id/lifelines/consume — manual consume (fallback; heartbeat auto-consumes)
export async function consumeCourseLifelineHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;
  try {
    const data = await consumeCourseLifeline(request.server.prisma as any, memberId, courseId);
    return reply.send({ success: true, data, error: null });
  } catch (err: any) {
    return fail(reply, 400, err.message ?? 'No lifelines remaining');
  }
}

// POST /api/user/courses/:id/lifelines/purchase — buy extra lifelines with TBT coins
export async function purchaseCourseLifelinesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const { quantity, expectedCoinCostEach } = request.body as { quantity: number; expectedCoinCostEach: number };
  const memberId = request.memberId!;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    return fail(reply, 400, 'quantity must be 1–10');
  }
  if (typeof expectedCoinCostEach !== 'number' || expectedCoinCostEach < 1) {
    return fail(reply, 400, 'expectedCoinCostEach is required');
  }
  try {
    const result = await request.server.prisma.$transaction(async (tx: any) => {
      return purchaseCourseLifelines(tx, memberId, courseId, quantity, expectedCoinCostEach);
    });
    void invalidateCache(request.server.redis ?? null, `me:${memberId}`);
    return reply.send({ success: true, data: result, error: null });
  } catch (err: any) {
    return fail(reply, 400, err.message ?? 'Purchase failed');
  }
}

export async function getUserResourcesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { search, view = 'list', page = 1, limit = 20 } = request.query as {
    search?: string;
    view?: string;
    page?: number;
    limit?: number;
  };

  const searchWhere = search?.trim()
    ? { title: { contains: search.trim(), mode: 'insensitive' as const } }
    : {};

  const [member, allResources, pageConfig] = await Promise.all([
    request.server.prisma.member.findUnique({
      where: { id: request.memberId },
      select: { batchId: true },
    }),
    request.server.prisma.appResource.findMany({
      where: { isVisible: true, ...searchWhere },
      orderBy: { order: 'asc' },
    }),
    request.server.prisma.resourcesPageConfig.findFirst(),
  ]);

  const memberBatchId = member?.batchId ?? null;
  const total = allResources.length;
  const paged = allResources.slice((Number(page) - 1) * Number(limit), Number(page) * Number(limit));

  return ok(reply, {
    pageTitle: pageConfig?.pageTitle ?? 'Resources',
    searchPlaceholder: pageConfig?.searchPlaceholder ?? 'Search resources...',
    totalCount: total,
    totalLabel: 'resources',
    viewOptions: ['list', 'grid'],
    resources: paged.map((r) => {
      const vis = r.visibility as { batchIds?: string[] } | null;
      const locked = vis?.batchIds && vis.batchIds.length > 0
        ? !memberBatchId || !vis.batchIds.includes(memberBatchId)
        : false;
      const isLink = r.fileType === LINK_RESOURCE_TYPE;
      return {
        id: r.id,
        title: r.title,
        author: r.author ?? null,
        date: r.date ? r.date.toISOString().split('T')[0] : null,
        // A link's address is the whole resource, so a locked one doesn't expose it.
        fileUrl: isLink && locked ? '' : r.fileUrl,
        previewUrl: isLink ? null : r.previewUrl ?? null,
        fileType: r.fileType,
        fileTypeIconUrl: r.fileTypeIconUrl ?? null,
        fileCount: r.fileCount,
        order: r.order,
        isVisible: r.isVisible,
        description: (r as any).description ?? null,
        locked,
        hoverActions: isLink
          ? [{ type: 'open', iconType: 'link', label: linkButtonLabel(r.downloadLabel) }]
          : [
              { type: 'preview', iconType: 'eye', label: r.previewLabel },
              { type: 'download', iconType: 'download', label: r.downloadLabel },
            ],
      };
    }),
    pagination: { total, page: Number(page), limit: Number(limit) },
  });
}

export async function getResourceDownloadHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };

  const [resource, member] = await Promise.all([
    request.server.prisma.appResource.findUnique({
      where: { id, isVisible: true },
      select: { fileUrl: true, title: true, visibility: true },
    }),
    request.server.prisma.member.findUnique({
      where: { id: request.memberId },
      select: { batchId: true },
    }),
  ]);

  if (!resource?.fileUrl) {
    return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Resource not found' } });
  }

  const vis = resource.visibility as { batchIds?: string[] } | null;
  if (vis?.batchIds && vis.batchIds.length > 0) {
    const memberBatchId = member?.batchId ?? null;
    if (!memberBatchId || !vis.batchIds.includes(memberBatchId)) {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'This resource is not available for your batch' } });
    }
  }

  let downloadUrl = resource.fileUrl;

  // If fileUrl is a private R2 endpoint URL, generate a presigned GET URL so it's accessible
  const r2PrivatePrefix = env.CLOUDFLARE_R2_ACCOUNT_ID && env.CLOUDFLARE_R2_BUCKET_NAME
    ? `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.CLOUDFLARE_R2_BUCKET_NAME}/`
    : null;

  if (
    r2PrivatePrefix &&
    resource.fileUrl.startsWith(r2PrivatePrefix) &&
    env.CLOUDFLARE_R2_ACCESS_KEY_ID &&
    env.CLOUDFLARE_R2_SECRET_ACCESS_KEY
  ) {
    const key = resource.fileUrl.slice(r2PrivatePrefix.length);
    try {
      const s3 = new S3Client({
        region: 'auto',
        endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID!,
          secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY!,
        },
      });
      const command = new GetObjectCommand({
        Bucket: env.CLOUDFLARE_R2_BUCKET_NAME,
        Key: key,
        ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(resource.title)}`,
      });
      downloadUrl = await getSignedUrl(s3, command, { expiresIn: 600 });
    } catch (err: any) {
      request.server.log.error(`R2 presign GET failed: ${err.message}`);
      // fall through — redirect to original URL
    }
  }

  // Content negotiation: Flutter (Dio) sends `Accept: application/json` and
  // wants the URL in a JSON body so it can drive its own download UI. The web
  // uses a plain `<a href>` so the browser sends `Accept: text/html,...` and
  // needs a real 302 redirect to trigger the download. Return whichever the
  // client asked for.
  const accept = (request.headers['accept'] as string | undefined) ?? '';
  const wantsJson = accept.includes('application/json') && !accept.includes('text/html');
  if (wantsJson) return ok(reply, { downloadUrl });
  return reply.redirect(302, downloadUrl);
}

// ─── Conversations (live chat) ────────────────────────────────────────────────

export async function startConversationHandler(request: FastifyRequest, reply: FastifyReply) {
  const { subject, body } = request.body as { subject: string; body: string };
  const memberId = request.memberId!;

  const conversation = await request.server.prisma.$transaction(async (tx) => {
    const convo = await tx.conversation.create({
      data: { memberId, subject, adminUnreadCount: 1, lastMessageAt: new Date() },
    });
    await tx.directMessage.create({
      data: { conversationId: convo.id, memberId, senderId: memberId, senderType: 'member', body },
    });
    return convo;
  });

  const member = await request.server.prisma.member.findUnique({
    where: { id: memberId },
    select: { firstName: true, lastName: true },
  });
  const memberName = `${member?.firstName ?? ''} ${member?.lastName ?? ''}`.trim() || 'A member';

  request.server.io.to('admin').emit('chat:conversation_new', {
    conversationId: conversation.id,
    memberName,
    subject,
  });

  return reply.status(201).send({ success: true, data: { id: conversation.id }, error: null });
}

export async function getConversationUnreadCountHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const redis = request.server.redis ?? null;
  const cacheKey = `conv:unread:${memberId}`;
  const cached = await cacheGet<{ count: number }>(redis, cacheKey);
  if (cached !== null) return ok(reply, cached);
  const count = await request.server.prisma.conversation.count({
    where: { memberId, memberUnreadCount: { gt: 0 }, memberHidden: false },
  });
  void cacheSet(redis, cacheKey, { count }, 30);
  return ok(reply, { count });
}

export async function listMemberConversationsHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;

  // Single query with LATERAL JOIN to avoid N+1 (one subquery per conversation for last message).
  const rows = await request.server.prisma.$queryRawUnsafe<Array<{
    id: string; subject: string | null; status: string;
    member_unread_count: number; last_message_at: Date | null;
    lm_body: string | null; lm_sender_type: string | null; lm_created_at: Date | null;
  }>>(
    `SELECT c.id, c.subject, c.status, c.member_unread_count, c.last_message_at,
            lm.body AS lm_body, lm.sender_type AS lm_sender_type, lm.created_at AS lm_created_at
       FROM conversations c
       LEFT JOIN LATERAL (
         SELECT body, sender_type, created_at
           FROM direct_messages
          WHERE conversation_id = c.id
          ORDER BY created_at DESC
          LIMIT 1
       ) lm ON true
      WHERE c.member_id = $1::uuid AND c.member_hidden = false
      ORDER BY c.last_message_at DESC`,
    memberId,
  );

  return ok(reply, rows.map((c) => ({
    id:                c.id,
    subject:           c.subject,
    status:            c.status,
    memberUnreadCount: Number(c.member_unread_count),
    lastMessageAt:     c.last_message_at,
    lastMessage:       c.lm_body != null || c.lm_sender_type != null
      ? { body: c.lm_body, senderType: c.lm_sender_type, createdAt: c.lm_created_at }
      : null,
  })));
}

export async function archiveConversationHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id } = request.params as { id: string };
  const { hidden } = request.body as { hidden: boolean };
  const convo = await request.server.prisma.conversation.findFirst({ where: { id, memberId } });
  if (!convo) return fail(reply, 404, 'Conversation not found');
  await request.server.prisma.conversation.update({ where: { id }, data: { memberHidden: hidden } });
  return ok(reply, { id, hidden });
}

export async function markConversationReadHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id } = request.params as { id: string };
  const convo = await request.server.prisma.conversation.findFirst({ where: { id, memberId } });
  if (!convo) return fail(reply, 404, 'Conversation not found');
  // Read receipts: the TBT team's messages the member is now looking at.
  const [, read] = await Promise.all([
    request.server.prisma.conversation.update({ where: { id }, data: { memberUnreadCount: 0 } }),
    request.server.prisma.directMessage.updateMany({
      where: { conversationId: id, senderType: 'admin', readByMemberAt: null },
      data: { readByMemberAt: new Date() },
    }),
  ]);
  void invalidateCache(request.server.redis ?? null, `conv:unread:${memberId}`);
  if (read.count > 0) {
    (request.server as any).io?.to(`conversation:${id}`).emit('chat:read', { conversationId: id, readerType: 'member' });
  }
  return ok(reply, { ok: true });
}

export async function getMemberConversationMessagesHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id } = request.params as { id: string };
  const { page = 1, limit = 50 } = request.query as { page?: number; limit?: number };

  const convo = await request.server.prisma.conversation.findFirst({ where: { id, memberId } });
  if (!convo) return fail(reply, 404, 'Conversation not found');

  // Messages the member deleted "for me" are hidden from them (the TBT team still sees them).
  const visibleWhere = { conversationId: id, NOT: { AND: [{ deletedAt: { not: null } }, { deletedForEveryone: false }] } };
  const [total, messages] = await Promise.all([
    request.server.prisma.directMessage.count({ where: visibleWhere }),
    request.server.prisma.directMessage.findMany({
      where: visibleWhere,
      orderBy: { createdAt: 'asc' },
      skip: (Number(page) - 1) * Number(limit),
      take: Number(limit),
    }),
  ]);

  const adminIds = [...new Set(messages.filter((m) => m.senderType === 'admin').map((m) => m.senderId))];
  const [admins, memberProfile] = await Promise.all([
    adminIds.length > 0
      ? request.server.prisma.admin.findMany({
          where: { id: { in: adminIds } },
          select: { id: true, fullName: true, profilePhotoUrl: true },
        })
      : Promise.resolve([]),
    request.server.prisma.member.findUnique({
      where: { id: memberId },
      select: { firstName: true, lastName: true, profilePhotoUrl: true },
    }),
  ]);
  const adminMap = Object.fromEntries(admins.map((a) => [a.id, a]));
  const memberName = `${memberProfile?.firstName ?? ''} ${memberProfile?.lastName ?? ''}`.trim() || 'You';

  // Reactions are best-effort: a reactions read failure must never hide the conversation.
  let reactionMap = new Map<string, DmReactionSummary[]>();
  if (messages.length > 0) {
    try {
      const reactionRows = await request.server.prisma.$queryRawUnsafe<Array<{ message_id: string; sender_type: string; sender_id: string; emoji: string }>>(
        `SELECT message_id::text AS message_id, sender_type, sender_id::text AS sender_id, emoji
           FROM direct_message_reactions WHERE message_id = ANY($1::uuid[]) ORDER BY created_at ASC`,
        messages.map((m) => m.id),
      );
      reactionMap = summarizeDmReactions(reactionRows, memberId);
    } catch (err) {
      request.log.warn({ err }, 'conversation reactions read failed');
    }
  }

  const locations = await loadDirectLocations(request.server.prisma, messages.map((m) => m.id)).catch((err) => {
    request.log.warn({ err }, 'conversation locations read failed');
    return new Map<string, ChatLocation>();
  });

  const data = messages.map((m) => {
    const admin = m.senderType === 'admin' ? adminMap[m.senderId] : null;
    return {
      id:              m.id,
      senderType:      m.senderType,
      senderId:        m.senderId,
      senderName:      m.senderType === 'member' ? memberName : (admin?.fullName ?? 'TBT Team'),
      senderAvatarUrl: m.senderType === 'member'
        ? (memberProfile?.profilePhotoUrl ?? null)
        : (admin?.profilePhotoUrl ?? null),
      body:               m.deletedForEveryone ? null : m.body,
      mediaUrl:           m.deletedForEveryone ? null : m.mediaUrl,
      mediaType:          m.deletedForEveryone ? null : m.mediaType,
      location:           m.deletedForEveryone || !locations.has(m.id) ? null : locationJson(locations.get(m.id)!, m.deletedAt),
      replyToId:          m.replyToId,
      editedAt:           m.editedAt,
      deletedAt:          m.deletedAt,
      deletedForEveryone: m.deletedForEveryone,
      forwarded:          !!m.forwardedFromMessageId,
      reactions:          m.deletedForEveryone ? [] : (reactionMap.get(m.id) ?? []),
      readByAdminAt:      m.readByAdminAt,
      readByMemberAt:     m.readByMemberAt,
      createdAt:          m.createdAt,
    };
  });

  return ok(reply, data, { conversationId: id, status: convo.status, subject: convo.subject, total: Number(total), page: Number(page), limit: Number(limit) });
}

export async function sendMemberChatMessageHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id } = request.params as { id: string };
  const { mediaUrl, mediaType, replyToId } = request.body as {
    mediaUrl?: string;
    mediaType?: string;
    replyToId?: string;
  };
  const { location, error: locationError } = locationFromBody(request.body as any);
  if (locationError) return fail(reply, 400, locationError);
  const body = location ? locationBody(location) : (request.body as { body?: string }).body;

  if (!body?.trim() && !mediaUrl) return fail(reply, 400, 'body or mediaUrl required');

  const convo = await request.server.prisma.conversation.findFirst({ where: { id, memberId } });
  if (!convo) return fail(reply, 404, 'Conversation not found');

  const wasReopened = convo.status === 'closed';

  const message = await request.server.prisma.$transaction(async (tx) => {
    const msg = await tx.directMessage.create({
      data: {
        conversationId: id,
        memberId,
        senderId:       memberId,
        senderType:     'member',
        body:           body ?? null,
        mediaUrl:       mediaUrl ?? null,
        mediaType:      mediaType ?? null,
        replyToId:      replyToId ?? null,
      },
    });
    if (location) await saveDirectLocation(tx, msg.id, location);
    await tx.conversation.update({
      where: { id },
      data: {
        lastMessageAt: new Date(),
        adminUnreadCount: { increment: 1 },
        ...(wasReopened && { status: 'open' }),
      },
    });
    return msg;
  });

  const member = await request.server.prisma.member.findUnique({
    where: { id: memberId },
    select: { firstName: true, lastName: true },
  });
  const memberName = `${member?.firstName ?? ''} ${member?.lastName ?? ''}`.trim() || 'Member';

  request.server.io.to(`conversation:${id}`).emit('chat:message', {
    conversationId: id,
    message: {
      id:         message.id,
      senderId:   memberId,
      senderType: 'member',
      senderName: memberName,
      body:       message.body,
      mediaUrl:   message.mediaUrl,
      mediaType:  message.mediaType,
      location:   location ? locationJson(location) : null,
      replyToId:  message.replyToId,
      createdAt:  message.createdAt,
    },
  });

  if (wasReopened) {
    request.server.io.to(`conversation:${id}`).emit('chat:conversation_reopened', { conversationId: id });
    request.server.io.to('admin').emit('chat:conversation_new', { conversationId: id, memberName, subject: convo.subject, reopened: true });
  }

  request.server.io.to('admin').emit('chat:unread_ping', { conversationId: id });

  return reply.status(201).send({ success: true, data: { id: message.id }, error: null });
}

// ─── Profile — Avatar + Device Revoke + Notification Prefs ───────────────────

export async function updateAvatarHandler(request: FastifyRequest, reply: FastifyReply) {
  const { avatarUrl } = request.body as { avatarUrl: string };
  if (!avatarUrl) return fail(reply, 400, 'avatarUrl is required');
  await request.server.prisma.member.update({
    where: { id: request.memberId },
    data: { profilePhotoUrl: avatarUrl },
  });
  // Without this, the cached /me payload (see getMeHandler's 60s cacheSet)
  // keeps serving the pre-upload avatarUrl until the TTL expires.
  void invalidateCache(request.server.redis ?? null, `me:${request.memberId}`);
  return ok(reply, { avatarUrl });
}

// POST /api/user/me/avatar/upload — the profile page sends the photo through the
// backend: R2's CORS rejects a direct browser PUT to the presigned URL from the
// user-web domain, so the avatar-presign flow never stored anything. Same
// storage as the onboarding photo (Bunny Storage first, R2 fallback), then the
// same save + cache refresh as PATCH /me/avatar.
export async function uploadAvatarHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { filename = 'photo' } = request.query as { filename?: string };

  const contentType = (request.headers['content-type'] ?? '').split(';')[0].trim();
  if (!contentType.startsWith('image/')) return fail(reply, 400, 'Please select an image file');
  const body = request.body as Buffer;
  if (!Buffer.isBuffer(body) || body.length === 0) return fail(reply, 400, 'No file received');

  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '-');
  const key = `members/${memberId}/${Date.now()}-${safeFilename}`;
  const cdnOrigin = bunnyCdnOrigin();
  let publicUrl: string | undefined;

  // Primary: Bunny Storage
  if (env.BUNNY_STORAGE_HOSTNAME && env.BUNNY_STORAGE_ZONE && env.BUNNY_STORAGE_ACCESS_KEY && cdnOrigin) {
    try {
      const res = await fetch(`https://${env.BUNNY_STORAGE_HOSTNAME}/${env.BUNNY_STORAGE_ZONE}/${key}`, {
        method: 'PUT',
        headers: { AccessKey: env.BUNNY_STORAGE_ACCESS_KEY, 'Content-Type': contentType },
        body: new Uint8Array(body),
      });
      if (res.ok) publicUrl = `${cdnOrigin}/${key}`;
      else request.log.warn(`Bunny avatar upload [${res.status}] – trying R2`);
    } catch (e: any) {
      request.log.warn(`Bunny avatar upload error – trying R2: ${e.message}`);
    }
  }

  // Fallback: R2
  if (!publicUrl && env.CLOUDFLARE_R2_ACCOUNT_ID && env.CLOUDFLARE_R2_ACCESS_KEY_ID && env.CLOUDFLARE_R2_SECRET_ACCESS_KEY && env.CLOUDFLARE_R2_BUCKET_NAME) {
    try {
      const s3 = new S3Client({
        region: 'auto',
        endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID, secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY },
      });
      await s3.send(new PutObjectCommand({ Bucket: env.CLOUDFLARE_R2_BUCKET_NAME, Key: key, Body: body, ContentType: contentType }));
      publicUrl = cdnOrigin
        ? `${cdnOrigin}/${key}`
        : `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.CLOUDFLARE_R2_BUCKET_NAME}/${key}`;
    } catch (e: any) {
      request.log.error(`R2 avatar upload failed: ${e.message}`);
    }
  }

  if (!publicUrl) return fail(reply, 502, 'Upload failed – no storage service available');

  await request.server.prisma.member.update({ where: { id: memberId }, data: { profilePhotoUrl: publicUrl } });
  void invalidateCache(request.server.redis ?? null, `me:${memberId}`);
  return ok(reply, { avatarUrl: publicUrl });
}

// Per-member presign quota: 50 upload URLs per hour across all three
// presign handlers (avatar, assignment image, assignment file). Each
// URL is valid for 3600 s and buys the caller the right to write one
// object to R2, so an unthrottled member could grind out thousands
// of write capacities and flood the bucket even before hitting an
// upload path. Legitimate flows are well under this cap.
async function checkPresignRateLimit(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const gate = await checkRateLimit(
    request.server.redis ?? null,
    `presigned:requests:${request.memberId}`,
    50,
    3600,
  );
  if (!gate.ok) {
    reply
      .status(429)
      .header('Retry-After', String(gate.retryAfterSeconds))
      .send({
        success: false,
        data: null,
        error: 'Too many upload requests. Try again later.',
        retryAfterSeconds: gate.retryAfterSeconds,
      });
    return false;
  }
  return true;
}

export async function avatarPresignHandler(request: FastifyRequest, reply: FastifyReply) {
  if (!(await checkPresignRateLimit(request, reply))) return;
  const { filename, contentType } = request.body as { filename: string; contentType: string };
  if (!filename || !contentType) return fail(reply, 400, 'filename and contentType are required');
  if (!contentType.startsWith('image/')) return fail(reply, 400, 'Only image uploads allowed');

  const key = `members/photos/${Date.now()}-${filename}`;

  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID!, secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY! },
  });
  const command = new PutObjectCommand({ Bucket: env.CLOUDFLARE_R2_BUCKET_NAME, Key: key, ContentType: contentType });
  const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 3600 });
  // BUNNY_CDN_URL is optional — R2 can be configured without a Bunny CDN in
  // front of it. Falling back to the raw R2 endpoint (same convention as
  // uploadBufferToR2 in lib/r2.ts) avoids emitting a publicUrl with an empty
  // host (`https:///members/photos/...`) when it's unset.
  const cdnOrigin = bunnyCdnOrigin();
  const publicUrl = cdnOrigin
    ? `${cdnOrigin}/${key}`
    : `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.CLOUDFLARE_R2_BUCKET_NAME}/${key}`;
  return ok(reply, { uploadUrl, publicUrl });
}

export async function assignmentImagePresignHandler(request: FastifyRequest, reply: FastifyReply) {
  if (!(await checkPresignRateLimit(request, reply))) return;
  const { filename, contentType } = request.body as { filename: string; contentType: string };
  if (!filename || !contentType) return fail(reply, 400, 'filename and contentType are required');
  if (!contentType.startsWith('image/')) return fail(reply, 400, 'Only image uploads allowed');

  const key = `assignment-submissions/${Date.now()}-${filename}`;

  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID!, secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY! },
  });
  const command = new PutObjectCommand({ Bucket: env.CLOUDFLARE_R2_BUCKET_NAME, Key: key, ContentType: contentType });
  const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 3600 });
  const publicUrl = `https://${env.BUNNY_CDN_URL}/${key}`;
  return ok(reply, { uploadUrl, publicUrl });
}

export async function assignmentFilePresignHandler(request: FastifyRequest, reply: FastifyReply) {
  if (!(await checkPresignRateLimit(request, reply))) return;
  const { filename, contentType } = request.body as { filename: string; contentType: string };
  if (!filename || !contentType) return fail(reply, 400, 'filename and contentType are required');

  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '-');
  const key = `assignment-files/${Date.now()}-${safeFilename}`;

  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID!, secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY! },
  });
  const command = new PutObjectCommand({ Bucket: env.CLOUDFLARE_R2_BUCKET_NAME, Key: key, ContentType: contentType });
  const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 3600 });
  const publicUrl = `https://${env.BUNNY_CDN_URL}/${key}`;
  return ok(reply, { uploadUrl, publicUrl });
}

export async function revokeDeviceHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const currentDeviceId = request.headers['x-device-id'] as string | undefined;
  const session = await (request.server.prisma.memberSession as any).findFirst({ where: { id, memberId: request.memberId } });
  if (!session) return fail(reply, 404, 'Device session not found');
  if (currentDeviceId && session.deviceId === currentDeviceId) return fail(reply, 400, 'Cannot revoke current device');
  // Also revoke the Redis refresh token so the device is kicked immediately
  if (session.tokenHash) {
    const { revokeRefreshTokenByHash } = await import('../../plugins/jwt.js');
    await revokeRefreshTokenByHash(request.server.redis ?? null, session.tokenHash).catch(() => {});
  }
  await (request.server.prisma.memberSession as any).delete({ where: { id } });
  return ok(reply, { revoked: true });
}

// ─── FCM device registration (multi-device push) ───────────────────────────
// Mobile already calls POST on login/permission-grant (core/constants/api.dart
// kUserFcmToken) — this was previously a 404. Upserts by fcmToken so the same
// physical device re-registering just bumps lastSeenAt instead of duplicating.
export async function registerFcmTokenHandler(request: FastifyRequest, reply: FastifyReply) {
  const { token, platform } = request.body as { token?: string; platform?: string };
  if (!token) return fail(reply, 400, 'token is required');

  const device = await request.server.prisma.notificationDevice.upsert({
    where: { fcmToken: token },
    create: { memberId: request.memberId!, fcmToken: token, platform: platform ?? null },
    update: { memberId: request.memberId!, platform: platform ?? undefined, lastSeenAt: new Date() },
  });
  // Keep the legacy single-token column in sync for any code still reading it directly.
  await request.server.prisma.member.update({
    where: { id: request.memberId! },
    data: { pushToken: token },
  }).catch(() => {});
  return ok(reply, { id: device.id });
}

export async function removeFcmTokenHandler(request: FastifyRequest, reply: FastifyReply) {
  const { token } = (request.body ?? {}) as { token?: string };
  if (token) {
    await request.server.prisma.notificationDevice
      .deleteMany({ where: { memberId: request.memberId!, fcmToken: token } });
    await request.server.prisma.member
      .updateMany({ where: { id: request.memberId!, pushToken: token }, data: { pushToken: null } })
      .catch(() => {});
  } else {
    // No token supplied (e.g. logout without knowing the current token) — clear all of this member's devices.
    await request.server.prisma.notificationDevice.deleteMany({ where: { memberId: request.memberId! } });
    await request.server.prisma.member.update({ where: { id: request.memberId! }, data: { pushToken: null } }).catch(() => {});
  }
  return ok(reply, { removed: true });
}

export async function getNotificationPrefsHandler(request: FastifyRequest, reply: FastifyReply) {
  const member = await request.server.prisma.member.findUnique({
    where: { id: request.memberId },
    select: { notificationPrefs: true },
  });
  const prefs = (member?.notificationPrefs as any) ?? { email: true, push: true, sms: true };
  return ok(reply, prefs);
}

export async function updateNotificationPrefsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { email, push, sms } = request.body as { email?: boolean; push?: boolean; sms?: boolean };
  const current = await request.server.prisma.member.findUnique({
    where: { id: request.memberId },
    select: { notificationPrefs: true },
  });
  const existing = (current?.notificationPrefs as any) ?? { email: true, push: true, sms: true };
  const prefs = { email: email ?? existing.email, push: push ?? existing.push, sms: sms ?? existing.sms };
  await request.server.prisma.member.update({ where: { id: request.memberId }, data: { notificationPrefs: prefs } });
  return ok(reply, prefs);
}

// ─── Workshop Access Request (user self-service) ──────────────────────────────

export async function requestWorkshopAccessHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };
  const prisma = request.server.prisma;

  const workshop = await prisma.workshop.findFirst({
    where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
    select: { id: true, title: true },
  });
  if (!workshop) return fail(reply, 404, 'Workshop not found');

  const existing = await prisma.workshopEnrollment.findUnique({
    where: { workshopId_memberId: { workshopId: workshop.id, memberId: request.memberId } },
    select: { status: true },
  });

  if (existing) {
    // Already enrolled or pending — return current status (idempotent)
    return ok(reply, { enrollmentStatus: existing.status });
  }

  await prisma.workshopEnrollment.create({
    data: { workshopId: workshop.id, memberId: request.memberId, status: 'pending' },
  });

  // Notify admin room so they can see the request in real time
  try {
    request.server.io?.to('admin').emit('admin:workshop_access_request', {
      memberId: request.memberId,
      workshopId: workshop.id,
      workshopTitle: workshop.title,
    });
    void createAdminNotification(request.server.prisma, {
      title: 'Workshop Access Request',
      body: `A member requested access to "${workshop.title}".`,
      type: 'workshop_access_request',
      metadata: { memberId: request.memberId, workshopId: workshop.id, workshopTitle: workshop.title },
    });
  } catch {}

  return ok(reply, { enrollmentStatus: 'pending' });
}

// ─── Workshop Challenges ──────────────────────────────────────────────────────

export async function getWorkshopChallengesHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };

  const workshop = await request.server.prisma.workshop.findFirst({
    where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
    select: { id: true },
  });
  if (!workshop) return fail(reply, 404, 'Workshop not found');

  const chalEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
    where: { workshopId_memberId: { workshopId: workshop.id, memberId: request.memberId } },
    select: { status: true },
  });
  if (!isEnrolled(chalEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');

  // Use flow item order so admin drag-and-drop reordering is respected,
  // and live calls are interleaved at the admin-configured position.
  const flowItems = await request.server.prisma.workshopFlowItem.findMany({
    where: { workshopId: workshop.id, type: { in: ['challenge_start', 'live_call'] } },
    orderBy: { order: 'asc' },
    include: {
      challenge: {
        include: {
          episodes: {
            orderBy: { order: 'asc' },
            include: {
              progress: { where: { memberId: request.memberId }, select: { isCompleted: true, lastWatchedSecs: true, actualWatchedSecs: true } },
            },
          },
          memberProgress: {
            where: { memberId: request.memberId },
            select: { status: true, completedAt: true, answersData: true },
          },
        },
      },
      liveCall: true,
    },
  });

  // Pre-compute statuses for challenge items only (live calls don't block progress)
  const challengeFlowItems = (flowItems as any[]).filter(fi => fi.type === 'challenge_start');
  const challengeStatuses: string[] = challengeFlowItems.map(fi => {
    const ch = fi.challenge;
    if (!ch) return 'not_started';
    if (!ch.type || ch.type === 'watch') {
      const total = ch.episodes.length;
      const done = ch.episodes.filter((e: any) => e.progress?.[0]?.isCompleted).length;
      if (total === 0) return 'not_started';
      if (done >= total) return 'completed';
      if (done > 0) return 'in_progress';
      return 'not_started';
    }
    return ch.memberProgress?.[0]?.status ?? 'not_started';
  });

  const now = new Date();
  let challengeIdx = 0;

  const result = (flowItems as any[]).map(fi => {
    if (fi.type === 'live_call') {
      const lc = fi.liveCall;
      if (!lc) return null;
      const scheduled = lc.scheduledAt ? new Date(lc.scheduledAt) : null;
      // "past" only once the admin explicitly ends the meeting
      const isPast = !!lc.endedAt;
      const unlockAt = scheduled && lc.liveUrlUnlocksMinutesBefore
        ? new Date(scheduled.getTime() - lc.liveUrlUnlocksMinutesBefore * 60 * 1000)
        : null;
      const isUnlocked = !isPast && (unlockAt ? now >= unlockAt : true);
      return {
        id: fi.id,
        type: 'live_call',
        liveCallId: lc.id,
        label: lc.label ?? 'LIVE CALL:',
        labelColor: lc.labelColor ?? '#ff3d8b',
        title: lc.title,
        scheduledAt: lc.scheduledAt?.toISOString() ?? null,
        liveUrl: isUnlocked ? lc.liveUrl : null,
        liveUrlUnlocksMinutesBefore: lc.liveUrlUnlocksMinutesBefore ?? 30,
        facilitatorName: lc.facilitatorName ?? null,
        facilitatorTitle: lc.facilitatorTitle ?? null,
        stayTunedMessage: lc.stayTunedMessage ?? null,
        stayTunedColor: lc.stayTunedColor ?? '#2dd4bf',
        status: isPast ? 'past' : 'upcoming',
        isUnlocked,
        isLocked: false,
        progressPercent: isPast ? 100 : 0,
        numberLabel: null,
        numberColor: null,
        description: null,
        quizData: null,
        episodes: [],
        submission: null,
        externalMeetingUrl: isUnlocked ? (lc.externalMeetingUrl ?? null) : null,
        externalMeetingProvider: lc.externalMeetingProvider ?? null,
        aiSummary: isPast ? (lc.aiSummary ?? null) : null,
      };
    }

    // challenge_start
    const ch = fi.challenge;
    if (!ch) return null;
    const idx = challengeIdx++;
    const allPrevCompleted = challengeStatuses.slice(0, idx).every(s => s === 'completed');
    const isLocked = idx > 0 && !allPrevCompleted;
    const rawStatus = challengeStatuses[idx];
    const status = isLocked ? 'locked' : rawStatus;
    const totalEps = ch.episodes.length;
    const doneEps = ch.episodes.filter((e: any) => e.progress?.[0]?.isCompleted).length;

    return {
      id: ch.id,
      order: ch.order,
      challengeNumber: ch.challengeNumber,
      numberLabel: ch.numberLabel,
      numberColor: ch.numberColor,
      title: ch.title,
      description: ch.description ?? null,
      type: ch.type ?? 'watch',
      quizData: ch.quizData ?? null,
      status,
      isLocked,
      progressPercent: (!ch.type || ch.type === 'watch')
        ? (totalEps > 0 ? Math.round((doneEps / totalEps) * 100) : 0)
        : rawStatus === 'completed' ? 100 : rawStatus === 'in_progress' ? 30 : 0,
      episodes: (!ch.type || ch.type === 'watch') ? ch.episodes.map((ep: any) => {
        const BUNNY_URL_RE = /(?:iframe\.mediadelivery\.net\/embed|player\.mediadelivery\.net\/play)\/\d+\/([\w-]+)|(?:vz-[^.]+\.b-cdn\.net)\/([\w-]{8,})\//;
        const urlMatch = ep.videoUrl?.match(BUNNY_URL_RE);
        const bunnyId = ep.bunnyVideoId ?? urlMatch?.[1] ?? urlMatch?.[2] ?? null;
        return ({
        id: ep.id,
        order: ep.order,
        title: ep.title,
        description: ep.description ?? null,
        typeLabel: ep.typeLabel,
        videoUrl: ep.videoUrl ?? null,
        hlsUrl: (bunnyId && env.BUNNY_CDN_URL)
          ? `${(env.BUNNY_CDN_URL.startsWith('http') ? env.BUNNY_CDN_URL : `https://${env.BUNNY_CDN_URL}`).replace(/\/$/, '')}/${bunnyId}/playlist.m3u8`
          : null,
        durationLabel: ep.durationLabel ?? null,
        durationSeconds: ep.durationSeconds ?? null,
        isCompleted: ep.progress?.[0]?.isCompleted ?? false,
        lastWatchedSecs: ep.progress?.[0]?.lastWatchedSecs ?? 0,
        actualWatchedSecs: ep.progress?.[0]?.actualWatchedSecs ?? 0,
      }); }) : [],
      submission: ch.memberProgress?.[0] ?? null,
    };
  }).filter(Boolean);

  return ok(reply, { challenges: result });
}

// Aggregated endpoint: returns detail + flow + challenges in a single round-trip.
export async function getWorkshopOverviewHandler(request: FastifyRequest, reply: FastifyReply) {
  const { slug } = request.params as { slug: string };

  // Fetch detail first — it includes enrollmentStatus which gates content delivery
  const detailResult = await getWorkshopDetailData(request, slug);
  if (!detailResult) return fail(reply, 404, 'Workshop not found');

  // Non-enrolled members get only the gate data; flow/challenges are withheld
  if (!isEnrolled(detailResult.enrollmentStatus)) {
    return ok(reply, {
      detail: detailResult,
      flow: { flowItems: [] },
      challenges: { challenges: [] },
    });
  }

  // Enrolled: fetch remaining data in parallel
  const [flowResult, challengesResult] = await Promise.all([
    getWorkshopFlowData(request, slug),
    getWorkshopChallengesData(request, slug),
  ]);

  return ok(reply, {
    detail: detailResult,
    flow: { flowItems: flowResult },
    challenges: { challenges: challengesResult },
  });
}

// ── Shared helpers for overview (extracted from individual handlers) ─────────

async function getWorkshopDetailData(request: FastifyRequest, slug: string) {
  const workshop = await request.server.prisma.workshop.findFirst({
    where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
    include: {
      enrollments: { where: { memberId: request.memberId }, select: { status: true } },
      challenges: { select: { id: true, type: true, episodes: { select: { id: true, durationSeconds: true } } }, orderBy: { order: 'asc' } },
      liveCalls: { where: { scheduledAt: { gt: new Date() } }, orderBy: { scheduledAt: 'asc' }, take: 1, select: { id: true, scheduledAt: true } },
    },
  });
  if (!workshop) return null;

  const enrollment = (workshop as any).enrollments?.[0];
  const enrollmentStatus = enrollment?.status ?? null;

  // Non-enrolled: return gate payload without expensive progress queries
  if (!isEnrolled(enrollmentStatus)) {
    return {
      id: workshop.id,
      title: workshop.title,
      thumbnailUrl: workshop.thumbnailUrl ?? null,
      description: workshop.description ?? null,
      backLabel: workshop.backLabel,
      backUrl: workshop.backUrl,
      enrollmentStatus,
      sidebar: { tabs: [] },
      learningProgress: null,
      certificate: null,
      workshopFlowLabel: null,
      defaultMainAreaType: null,
    };
  }
  const allChallenges: any[] = (workshop as any).challenges ?? [];
  const allEpisodes = allChallenges.flatMap((c: any) => c.episodes ?? []);

  const [episodeProgress, challengeProgressRows] = await Promise.all([
    request.server.prisma.memberEpisodeProgress.findMany({
      where: { memberId: request.memberId, episodeId: { in: allEpisodes.map((e: any) => e.id) } },
      select: { episodeId: true, isCompleted: true, actualWatchedSecs: true },
    }),
    (request.server.prisma as any).memberChallengeProgress.findMany({
      where: { memberId: request.memberId, challengeId: { in: allChallenges.map((c: any) => c.id) } },
      select: { challengeId: true, status: true },
    }),
  ]);

  const completedCount = episodeProgress.filter((p: any) => p.isCompleted).length;
  const totalCount = allEpisodes.length;
  const completableChallenges = allChallenges.filter((c: any) => c.type !== 'live_call');
  const challengeProgressMap = new Map((challengeProgressRows as any[]).map((r: any) => [r.challengeId, r.status]));
  const completedEpIds = new Set(episodeProgress.filter((p: any) => p.isCompleted).map((p: any) => p.episodeId));

  const progressWatchMap = new Map(episodeProgress.map((p: any) => [p.episodeId, p.actualWatchedSecs ?? 0]));
  const totalDurationSecs = allEpisodes.reduce((sum: number, e: any) => sum + (e.durationSeconds ?? 0), 0);
  const totalWatchedSecs = allEpisodes.reduce((sum: number, e: any) => sum + (progressWatchMap.get(e.id) ?? 0), 0);
  const videosWatchPct = totalDurationSecs > 0 ? Math.min(100, Math.round((totalWatchedSecs / totalDurationSecs) * 100)) : 0;

  let completedChallengeCount = 0;
  for (const ch of completableChallenges) {
    const progressStatus = challengeProgressMap.get(ch.id);
    const epIds: string[] = (ch.episodes ?? []).map((e: any) => e.id);
    const allEpsDone = epIds.length > 0 && epIds.every((id: string) => completedEpIds.has(id));
    const isWatch = !ch.type || ch.type === 'watch';
    if (progressStatus === 'completed' || (isWatch && allEpsDone)) completedChallengeCount++;
  }

  const totalChallenges = completableChallenges.length;
  const videosCompletedPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const challengesCompletedPct = totalChallenges > 0 ? Math.round((completedChallengeCount / totalChallenges) * 100) : 100;
  const certEligible = videosCompletedPct === 100 && challengesCompletedPct === 100 && totalCount > 0;
  const hasUpcomingCall = ((workshop as any).liveCalls ?? []).length > 0;

  return {
    id: workshop.id,
    title: workshop.title,
    thumbnailUrl: workshop.thumbnailUrl ?? null,
    description: workshop.description ?? null,
    backLabel: workshop.backLabel,
    backUrl: workshop.backUrl,
    sidebar: { tabs: [
      { id: 'challenges', label: workshop.tabChallengesLabel, order: 1 },
      { id: 'qa', label: workshop.tabQaLabel, order: 2 },
      { id: 'assignment', label: workshop.tabAssignmentLabel, order: 3 },
    ]},
    learningProgress: {
      label: workshop.progressWidgetLabel,
      percentage: challengesCompletedPct,
      completedCount: completedChallengeCount,
      totalCount: totalChallenges,
      milestones: Array.from({ length: workshop.progressMilestoneCount ?? 3 }, (_, i) => ({
        achieved: challengesCompletedPct >= Math.round(((i + 1) / (workshop.progressMilestoneCount ?? 3)) * 100),
      })),
    },
    certificate: { eligible: certEligible, videosCompletedPct, videosWatchPct, challengesCompletedPct, remainingVideos: totalCount - completedCount, remainingChallenges: totalChallenges - completedChallengeCount },
    workshopFlowLabel: workshop.workshopFlowLabel,
    defaultMainAreaType: hasUpcomingCall ? 'countdown' : null,
    enrollmentStatus,
  };
}

async function getWorkshopFlowData(request: FastifyRequest, slug: string): Promise<any[]> {
  const workshop = await request.server.prisma.workshop.findFirst({
    where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug },
    include: {
      flowItems: {
        orderBy: { order: 'asc' },
        include: {
          challenge: { include: { episodes: { orderBy: { order: 'asc' } } } },
          liveCall: true,
        },
      },
    },
  });
  if (!workshop) return [];

  // Single flat query — no N+1
  const allEpisodeIds = (workshop as any).flowItems.flatMap(
    (item: any) => (item.challenge?.episodes ?? []).map((e: any) => e.id)
  );
  const progressRows = allEpisodeIds.length > 0
    ? await request.server.prisma.memberEpisodeProgress.findMany({
        where: { memberId: request.memberId, episodeId: { in: allEpisodeIds } },
        select: { episodeId: true, isCompleted: true },
      })
    : [];
  const progressMap = new Map(progressRows.map((p) => [p.episodeId, p.isCompleted]));

  return (workshop as any).flowItems.map((item: any) => {
      if (item.type === 'challenge' && item.challenge) {
        const ch = item.challenge;
        const totalEps = ch.episodes.length;
        const completedEps = ch.episodes.filter((e: any) => progressMap.get(e.id) === true).length;
        return {
          id: item.id, order: item.order, type: item.type,
          challengeNumber: ch.challengeNumber ?? null,
          numberLabel: ch.numberLabel ?? `Challenge ${String(ch.challengeNumber ?? '').padStart(2, '0')}:`,
          numberColor: ch.numberColor ?? '#00c4cc', title: ch.title, description: ch.description ?? null,
          progressPercent: totalEps > 0 ? Math.round((completedEps / totalEps) * 100) : 0,
          isExpanded: false,
          episodes: ch.episodes.map((ep: any) => ({
            id: ep.id, order: ep.order, title: ep.title, type: ep.type, typeLabel: ep.typeLabel,
            durationSeconds: ep.durationSeconds ?? null, durationLabel: ep.durationLabel ?? null,
            isCompleted: progressMap.get(ep.id) ?? false, isLocked: false,
            lockIconType: ep.lockIconType, completedIconType: ep.completedIconType,
          })),
        };
      }
      if ((item.type === 'live_call' || item.type === 'custom') && item.liveCall) {
        const lc = item.liveCall;
        const now = new Date();
        const scheduledAt = new Date(lc.scheduledAt);
        // "past" only once the admin explicitly ends the meeting
        const status = lc.endedAt ? 'past' : 'upcoming';
        return {
          id: item.id, order: item.order, type: 'live_call',
          label: lc.label, labelColor: lc.labelColor, title: lc.title, scheduledAt: lc.scheduledAt, status,
          recordingAvailable: status === 'past' && !!lc.recordingUrl,
          recordingLabel: lc.recordingUrl ? (lc.recordingLabel ?? 'Missed it? View the recording.') : null,
          prerequisiteNote: lc.prerequisiteNote ?? null,
          liveUrl: status === 'upcoming' ? (lc.liveUrl ?? null) : null,
          liveUrlUnlocksMinutesBefore: lc.liveUrlUnlocksMinutesBefore ?? 30,
          facilitatorName: lc.facilitatorName ?? null, facilitatorTitle: lc.facilitatorTitle ?? null,
          facilitatorDescription: lc.facilitatorDescription ?? null,
          countdownConfig: status === 'upcoming' ? { stayTunedMessage: lc.stayTunedMessage, stayTunedColor: lc.stayTunedColor } : null,
          isCompleted: status === 'past',
          aiSummary: status === 'past' ? (lc.aiSummary ?? null) : null,
        };
      }
      return { id: item.id, order: item.order, type: item.type, label: item.label ?? null, description: item.description ?? null, isCompleted: item.isCompleted, isExpanded: false };
    });
}

async function getWorkshopChallengesData(request: FastifyRequest, slug: string): Promise<any[]> {
  const workshop = await request.server.prisma.workshop.findFirst({ where: UUID_RE.test(slug) ? { OR: [{ slug }, { id: slug }] } : { slug }, select: { id: true } });
  if (!workshop) return [];

  const flowItems = await request.server.prisma.workshopFlowItem.findMany({
    where: { workshopId: workshop.id, type: { in: ['challenge_start', 'live_call'] } },
    orderBy: { order: 'asc' },
    include: {
      challenge: {
        include: {
          episodes: { orderBy: { order: 'asc' }, select: { id: true, order: true, title: true, type: true, typeLabel: true, durationSeconds: true, durationLabel: true } },
          memberProgress: { where: { memberId: request.memberId }, select: { status: true, completedAt: true, answersData: true } },
        },
      },
      liveCall: true,
    },
  });

  // Single flat query for all episode progress
  const allEpIds = (flowItems as any[]).flatMap(fi => (fi.challenge?.episodes ?? []).map((e: any) => e.id));
  const epProgressRows = allEpIds.length > 0
    ? await request.server.prisma.memberEpisodeProgress.findMany({
        where: { memberId: request.memberId, episodeId: { in: allEpIds } },
        select: { episodeId: true, isCompleted: true, lastWatchedSecs: true, actualWatchedSecs: true },
      })
    : [];
  const epProgressMap = new Map(epProgressRows.map((p) => [p.episodeId, p]));

  const challengeFlowItems = (flowItems as any[]).filter(fi => fi.type === 'challenge_start');
  const challengeStatuses: string[] = challengeFlowItems.map(fi => {
    const ch = fi.challenge;
    if (!ch) return 'not_started';
    if (!ch.type || ch.type === 'watch') {
      const total = ch.episodes.length;
      const done = ch.episodes.filter((e: any) => epProgressMap.get(e.id)?.isCompleted === true).length;
      const started = ch.episodes.some((e: any) => (epProgressMap.get(e.id)?.actualWatchedSecs ?? 0) > 0);
      if (total === 0) return 'not_started';
      if (done >= total) return 'completed';
      if (done > 0 || started) return 'in_progress';
      return 'not_started';
    }
    return ch.memberProgress?.[0]?.status ?? 'not_started';
  });

  const now = new Date();
  let challengeIdx = 0;

  return (flowItems as any[]).map(fi => {
    if (fi.type === 'live_call') {
      const lc = fi.liveCall;
      if (!lc) return null;
      const scheduled = lc.scheduledAt ? new Date(lc.scheduledAt) : null;
      const isPast = !!lc.endedAt;
      const unlockAt = scheduled && lc.liveUrlUnlocksMinutesBefore ? new Date(scheduled.getTime() - lc.liveUrlUnlocksMinutesBefore * 60 * 1000) : null;
      const isUnlocked = !isPast && (unlockAt ? now >= unlockAt : !!lc.liveUrl);
      return {
        id: fi.id, type: 'live_call', liveCallId: lc.id,
        label: lc.label ?? 'LIVE CALL:', labelColor: lc.labelColor ?? '#ff3d8b', title: lc.title,
        scheduledAt: lc.scheduledAt?.toISOString() ?? null, liveUrl: isUnlocked ? lc.liveUrl : null,
        isUnlocked,
        liveUrlUnlocksMinutesBefore: lc.liveUrlUnlocksMinutesBefore ?? 30,
        facilitatorName: lc.facilitatorName ?? null, facilitatorTitle: lc.facilitatorTitle ?? null,
        facilitatorDescription: lc.facilitatorDescription ?? null,
        recordingUrl: isPast ? (lc.recordingUrl ?? null) : null,
        recordingLabel: isPast && lc.recordingUrl ? (lc.recordingLabel ?? 'Missed it? View the recording.') : null,
        stayTunedMessage: lc.stayTunedMessage ?? null, stayTunedColor: lc.stayTunedColor ?? '#2dd4bf',
        status: isPast ? 'past' : 'upcoming', isLocked: false,
        progressPercent: isPast ? 100 : 0, numberLabel: null,
      };
    }
    const ch = fi.challenge;
    if (!ch) return null;
    const idx = challengeIdx++;
    const allPrevCompleted = challengeStatuses.slice(0, idx).every(s => s === 'completed');
    const isLocked = idx > 0 && !allPrevCompleted;
    const rawStatus = challengeStatuses[idx];
    const status = isLocked ? 'locked' : rawStatus;
    const totalEps = ch.episodes.length;
    const doneEps = ch.episodes.filter((e: any) => epProgressMap.get(e.id)?.isCompleted === true).length;
    return {
      id: ch.id, order: ch.order, challengeNumber: ch.challengeNumber,
      numberLabel: ch.numberLabel, numberColor: ch.numberColor,
      title: ch.title, description: ch.description ?? null,
      type: ch.type ?? 'watch', quizData: ch.quizData ?? null,
      status, isLocked,
      progressPercent: (!ch.type || ch.type === 'watch') ? (totalEps > 0 ? Math.round((doneEps / totalEps) * 100) : 0) : rawStatus === 'completed' ? 100 : rawStatus === 'in_progress' ? 30 : 0,
      episodes: (!ch.type || ch.type === 'watch') ? ch.episodes.map((ep: any) => {
        const p = epProgressMap.get(ep.id);
        return {
          id: ep.id, order: ep.order, title: ep.title, type: ep.type, typeLabel: ep.typeLabel ?? null,
          durationSeconds: ep.durationSeconds ?? null, durationLabel: ep.durationLabel ?? null,
          isCompleted: p?.isCompleted ?? false,
          lastWatchedSecs: p?.lastWatchedSecs ?? 0,
          actualWatchedSecs: p?.actualWatchedSecs ?? 0,
        };
      }) : [],
      submission: ch.memberProgress?.[0] ?? null,
    };
  }).filter(Boolean);
}

export async function completeChallengeHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const { answersData } = (request.body as any) ?? {};

  const challenge = await request.server.prisma.challenge.findUnique({
    where: { id },
    select: { id: true, workshopId: true },
  });
  if (!challenge) return fail(reply, 404, 'Challenge not found');

  const complChalEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
    where: { workshopId_memberId: { workshopId: challenge.workshopId, memberId: request.memberId } },
    select: { status: true },
  });
  if (!isEnrolled(complChalEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');

  // Sequential lock check — use WorkshopFlowItem.order (the user-visible sequence)
  // rather than Challenge.order, which can diverge when the flow is manually reordered
  // or when live-call items sit between challenges.
  const currentFlowItem = await request.server.prisma.workshopFlowItem.findFirst({
    where: { challengeId: id },
    select: { order: true, workshopId: true },
  });

  if (currentFlowItem) {
    const prevFlowItems = await request.server.prisma.workshopFlowItem.findMany({
      where: {
        workshopId: currentFlowItem.workshopId,
        order: { lt: currentFlowItem.order },
        challengeId: { not: null },
      },
      select: { challengeId: true },
      orderBy: { order: 'asc' },
    });

    if (prevFlowItems.length > 0) {
      const prevChallengeIds = prevFlowItems.map(fi => fi.challengeId as string);

      // Bulk load everything in 3 queries instead of 2N serial queries
      const [prevChallenges, prevEpisodes, prevEpProgress, prevChallengeProgress] = await Promise.all([
        request.server.prisma.challenge.findMany({
          where: { id: { in: prevChallengeIds } },
          select: { id: true, type: true },
        }),
        request.server.prisma.workshopEpisode.findMany({
          where: { challengeId: { in: prevChallengeIds } },
          select: { id: true, challengeId: true },
        }),
        request.server.prisma.memberEpisodeProgress.findMany({
          where: { memberId: request.memberId, isCompleted: true },
          select: { episodeId: true },
        }),
        (request.server.prisma as any).memberChallengeProgress.findMany({
          where: { memberId: request.memberId, challengeId: { in: prevChallengeIds }, status: 'completed' },
          select: { challengeId: true },
        }),
      ]);

      const completedEpIds = new Set(prevEpProgress.map((p: any) => p.episodeId));
      const completedChallengeIds = new Set((prevChallengeProgress as any[]).map((p: any) => p.challengeId));
      const episodesByChallengeId = new Map<string, string[]>();
      for (const ep of prevEpisodes) {
        const list = episodesByChallengeId.get(ep.challengeId) ?? [];
        list.push(ep.id);
        episodesByChallengeId.set(ep.challengeId, list);
      }

      // Restore flow order (findMany result order is not guaranteed)
      const orderedPrev = prevFlowItems
        .map(fi => prevChallenges.find((c: any) => c.id === fi.challengeId))
        .filter(Boolean) as { id: string; type: string }[];

      for (const prev of orderedPrev) {
        if (!prev.type || prev.type === 'watch') {
          const epIds = episodesByChallengeId.get(prev.id) ?? [];
          const allDone = epIds.length > 0 && epIds.every(eid => completedEpIds.has(eid));
          if (!allDone) return fail(reply, 403, 'Complete previous challenges first');
        } else {
          if (!completedChallengeIds.has(prev.id)) return fail(reply, 403, 'Complete previous challenges first');
        }
      }
    }
  }

  const now = new Date();
  await (request.server.prisma as any).memberChallengeProgress.upsert({
    where: { memberId_challengeId: { memberId: request.memberId, challengeId: id } },
    create: { memberId: request.memberId, challengeId: id, status: 'completed', completedAt: now, answersData: answersData ?? null },
    update: { status: 'completed', completedAt: now, answersData: answersData ?? null },
  });

  void Promise.all([
    recalculateMemberStats(request.server.prisma, request.memberId!, request.server.redis),
    logActivity(request.server.prisma, request.memberId!, 'challenge_completed', { challengeId: id }),
  ]).catch(() => {});

  return ok(reply, { status: 'completed', completedAt: now.toISOString() });
}

export async function completeWorkshopEpisodeHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };

  const episode = await request.server.prisma.workshopEpisode.findUnique({
    where: { id },
    select: { id: true, durationSeconds: true, bunnyVideoId: true, challenge: { select: { workshopId: true } } },
  });
  if (!episode) return fail(reply, 404, 'Episode not found');

  const complEpWorkshopId = (episode as any).challenge?.workshopId as string | undefined;
  if (complEpWorkshopId) {
    const complEpEnrollment = await request.server.prisma.workshopEnrollment.findUnique({
      where: { workshopId_memberId: { workshopId: complEpWorkshopId, memberId: request.memberId } },
      select: { status: true },
    });
    if (!isEnrolled(complEpEnrollment?.status)) return fail(reply, 403, 'Enrollment required to access this workshop');
  }

  const progress = await request.server.prisma.memberEpisodeProgress.findUnique({
    where: { memberId_episodeId: { memberId: request.memberId, episodeId: id } },
    select: { lastWatchedSecs: true, actualWatchedSecs: true, isCompleted: true }
  });

  if (progress?.isCompleted) {
    return ok(reply, { episodeId: id, isCompleted: true });
  }

  const { reportedDuration } = (request.body ?? {}) as { reportedDuration?: number };

  let duration = episode.durationSeconds;

  // Correct stored duration when client reports the real value (same 2x threshold as progress handler)
  if (reportedDuration && reportedDuration > 0) {
    const storedIsWrong = !duration || duration <= 0 ||
      Math.max(duration, reportedDuration) / Math.min(duration, reportedDuration) > 2;
    if (storedIsWrong) {
      duration = reportedDuration;
      void request.server.prisma.workshopEpisode.update({
        where: { id: episode.id },
        data: { durationSeconds: reportedDuration },
      }).catch(() => {});
    }
  }

  // Fetch duration if still missing
  if ((!duration || duration <= 0) && episode.bunnyVideoId && env.BUNNY_STREAM_API_KEY && env.BUNNY_STREAM_LIBRARY_ID) {
    try {
      const bunnyRes = await fetch(
        `https://video.bunnycdn.com/library/${env.BUNNY_STREAM_LIBRARY_ID}/videos/${episode.bunnyVideoId}`,
        { headers: { AccessKey: env.BUNNY_STREAM_API_KEY } }
      );
      if (bunnyRes.ok) {
        const bunnyData = (await bunnyRes.json()) as { length: number };
        if (bunnyData.length > 0) {
          duration = bunnyData.length;
          await request.server.prisma.workshopEpisode.update({
            where: { id: episode.id },
            data: { durationSeconds: duration },
          }).catch(() => {});
        }
      }
    } catch {}
  }

  // Task 3: Backend decides completion based on 85% rule.
  // actualWatchedSecs = wall-clock seconds accumulated (anti-cheat).
  // lastWatchedSecs   = playhead position — covers fast playback speeds (2x) where
  //                     wall-clock elapsed is legitimately < 85% of duration.
  if (duration && duration > 0) {
    const actual = progress?.actualWatchedSecs ?? 0;
    const playhead = progress?.lastWatchedSecs ?? 0;
    const threshold = duration * 0.85;
    if (actual < threshold && playhead < threshold) {
      return fail(reply, 403, 'Watch at least 85% of the video to complete this lesson.');
    }
  }

  const now = new Date();
  await request.server.prisma.memberEpisodeProgress.upsert({
    where: { memberId_episodeId: { memberId: request.memberId, episodeId: id } },
    create: { memberId: request.memberId, episodeId: id, isCompleted: true, completedAt: now, lastWatchedSecs: 0 },
    update: { isCompleted: true, completedAt: now },
  });

  void Promise.all([
    recalculateMemberStats(request.server.prisma, request.memberId!, request.server.redis),
    logActivity(request.server.prisma, request.memberId!, 'episode_completed', { episodeId: id }),
    invalidateCache(request.server.redis ?? null, `cont-learn:v2:${request.memberId!}`),
  ]).catch(() => {});

  return ok(reply, { episodeId: id, isCompleted: true });
}

// ─── Watch History ────────────────────────────────────────────────────────────

export async function getWatchHistoryHandler(request: FastifyRequest, reply: FastifyReply) {
  const { page = 1, limit = 20, filter = 'all' } = request.query as {
    page?: number; limit?: number; filter?: 'all' | 'in_progress' | 'completed';
  };

  const take = Number(limit);
  const skip = (Number(page) - 1) * take;
  const redis = request.server.redis ?? null;
  // v2: raw items are cached; visibility filtering happens post-cache with fresh member data
  const cacheKey = `watch-hist:v2:${request.memberId}:${page}:${take}:${filter}`;
  const cached = await cacheGetOrCompute<{ items: any[]; total: number }>(redis, cacheKey, 60, async () => {

  const workshopWhere = {
    memberId: request.memberId,
    actualWatchedSecs: { gt: 0 },
    ...(filter === 'in_progress' ? { isCompleted: false } : {}),
    ...(filter === 'completed' ? { isCompleted: true } : {}),
  };

  const courseWhere = {
    memberId: request.memberId,
    OR: [{ actualWatchedSecs: { gt: 0 } }, { completed: true }],
    ...(filter === 'in_progress' ? { completed: false } : {}),
    ...(filter === 'completed' ? { completed: true } : {}),
  };

  const [workshopHistory, courseHistory] = await Promise.all([
    request.server.prisma.memberEpisodeProgress.findMany({
      where: workshopWhere,
      orderBy: { updatedAt: 'desc' },
      take: take + skip,
      select: {
        episodeId: true,
        lastWatchedSecs: true,
        actualWatchedSecs: true,
        isCompleted: true,
        completedAt: true,
        updatedAt: true,
        episode: {
          select: {
            title: true,
            order: true,
            durationSeconds: true,
            challenge: {
              select: {
                title: true,
                _count: { select: { episodes: true } },
                workshop: { select: { title: true, slug: true, thumbnailUrl: true } },
              },
            },
          },
        },
      },
    }),
    (request.server.prisma as any).courseEpisodeProgress.findMany({
      where: courseWhere,
      orderBy: { updatedAt: 'desc' },
      take: take + skip,
      select: {
        episodeId: true,
        lastWatchedSecs: true,
        actualWatchedSecs: true,
        completed: true,
        completedAt: true,
        updatedAt: true,
        episode: {
          select: {
            title: true,
            order: true,
            durationSeconds: true,
            courseId: true,
            course: {
              select: {
                title: true,
                thumbnailUrl: true,
                _count: { select: { courseEpisodes: true } },
              },
            },
          },
        },
      },
    }),
  ]);

  const pct = (actual: number, duration: number | null | undefined) =>
    duration && duration > 0 ? Math.min(100, Math.round((actual / duration) * 100)) : 0;

  const workshopItems = (workshopHistory as any[]).map((p: any) => ({
    type: 'workshop' as const,
    episodeId: p.episodeId,
    workshopSlug: p.episode.challenge.workshop.slug as string,
    workshopTitle: p.episode.challenge.workshop.title as string,
    challengeTitle: p.episode.challenge.title as string | null,
    episodeTitle: p.episode.title as string,
    thumbnailUrl: p.episode.challenge.workshop.thumbnailUrl ?? null,
    lastWatchedSecs: p.lastWatchedSecs,
    actualWatchedSecs: p.actualWatchedSecs,
    durationSeconds: p.episode.durationSeconds ?? 0,
    isCompleted: p.isCompleted as boolean,
    completedAt: p.completedAt?.toISOString() ?? null,
    updatedAt: p.updatedAt.toISOString(),
    progressPercent: pct(p.actualWatchedSecs, p.episode.durationSeconds),
    episodeOrder: p.episode.order,
    episodeCount: p.episode.challenge._count.episodes,
    _ms: p.updatedAt.getTime() as number,
  }));

  const courseItems = (courseHistory as any[]).map((p: any) => ({
    type: 'course' as const,
    episodeId: p.episodeId,
    courseId: p.episode.courseId as string,
    courseTitle: p.episode.course.title as string,
    challengeTitle: null as string | null,
    episodeTitle: p.episode.title as string,
    thumbnailUrl: p.episode.course.thumbnailUrl ?? null,
    lastWatchedSecs: p.lastWatchedSecs,
    actualWatchedSecs: p.actualWatchedSecs,
    durationSeconds: p.episode.durationSeconds ?? 0,
    isCompleted: p.completed as boolean,
    completedAt: p.completedAt?.toISOString() ?? null,
    updatedAt: p.updatedAt.toISOString(),
    progressPercent: pct(p.actualWatchedSecs, p.episode.durationSeconds),
    episodeOrder: p.episode.order,
    episodeCount: p.episode.course._count.courseEpisodes,
    _ms: p.updatedAt.getTime() as number,
  }));

    // Merge across types, sort by most recent, paginate
    const merged = [...workshopItems, ...courseItems].sort((a, b) => b._ms - a._ms);
    const total = merged.length;
    const items = merged.slice(skip, skip + take).map(({ _ms: _ignored, ...rest }) => rest);
    return { items, total };
  });

  // Apply CV-06 visibility gate to course items using fresh member data (post-cache so
  // category changes take effect immediately without needing cache invalidation)
  const memberVisRow = await request.server.prisma.$queryRawUnsafe<
    { business_categories: unknown; batch_id: string | null }[]
  >(
    `SELECT COALESCE(mbp.business_categories, '[]'::jsonb) AS business_categories, m.batch_id FROM members m LEFT JOIN member_business_profiles mbp ON mbp.member_id = m.id WHERE m.id = $1::uuid`,
    request.memberId,
  );
  const memberVis = {
    businessCategories: Array.isArray(memberVisRow[0]?.business_categories)
      ? (memberVisRow[0].business_categories as string[])
      : [],
    batchId: memberVisRow[0]?.batch_id ?? null,
  };

  const courseIds = cached.items
    .filter((i: any) => i.type === 'course' && i.courseId)
    .map((i: any) => i.courseId as string);

  const courseVisMap = new Map<string, { applicableBusinessTypes: string[]; batchVisibilityIds: string[] }>();
  if (courseIds.length > 0) {
    const visRows = await request.server.prisma.$queryRawUnsafe<
      { id: string; applicable_business_types: unknown; batch_visibility_ids: unknown }[]
    >(
      `SELECT id, applicable_business_types, batch_visibility_ids FROM courses WHERE id = ANY($1::uuid[])`,
      courseIds,
    );
    for (const r of visRows) {
      courseVisMap.set(r.id, {
        applicableBusinessTypes: Array.isArray(r.applicable_business_types)
          ? (r.applicable_business_types as string[])
          : [],
        batchVisibilityIds: Array.isArray(r.batch_visibility_ids)
          ? (r.batch_visibility_ids as string[])
          : [],
      });
    }
  }

  const visibleItems = cached.items.filter((item: any) => {
    if (item.type !== 'course') return true;
    const vis = courseVisMap.get(item.courseId);
    if (!vis) return true;
    return isCourseVisible(vis, memberVis);
  });

  return ok(reply, visibleItems, { total: cached.total, page: Number(page), limit: take });
}

export async function removeFromHistoryHandler(request: FastifyRequest, reply: FastifyReply) {
  const { episodeId } = request.params as { episodeId: string };
  await request.server.prisma.memberEpisodeProgress.deleteMany({
    where: { memberId: request.memberId, episodeId },
  });
  return ok(reply, { removed: true });
}

// ─── Saved Videos (Bookmarks) ─────────────────────────────────────────────────

export async function getSavedVideosHandler(request: FastifyRequest, reply: FastifyReply) {
  const { limit = 100 } = request.query as { limit?: number };
  const memberId = request.memberId!;
  const prisma = request.server.prisma;

  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT episode_id, episode_type, saved_at FROM saved_videos WHERE member_id = $1::uuid ORDER BY saved_at DESC LIMIT $2`,
    memberId, Number(limit),
  ).catch(() => []);

  if (rows.length === 0) return ok(reply, []);

  const courseIds = rows.filter(r => r.episode_type === 'course').map(r => r.episode_id);
  const workshopIds = rows.filter(r => r.episode_type === 'workshop').map(r => r.episode_id);

  const pct = (actual: number, dur: number) =>
    dur > 0 ? Math.min(100, Math.round((actual / dur) * 100)) : 0;

  const [courseRows, workshopRows] = await Promise.all([
    courseIds.length === 0 ? [] : prisma.$queryRawUnsafe<any[]>(
      `SELECT ce.id::text AS episode_id, ce.title AS episode_title, ce.order AS episode_order,
              COALESCE(ce.duration_seconds,0) AS duration_seconds, ce.thumbnail_url,
              c.id::text AS course_id, c.title AS course_title,
              (SELECT COUNT(*) FROM course_episodes WHERE course_id = c.id) AS episode_count,
              COALESCE(cep.last_watched_secs,0) AS last_watched_secs,
              COALESCE(cep.actual_watched_secs,0) AS actual_watched_secs,
              COALESCE(cep.completed,false) AS is_completed,
              cep.completed_at
       FROM course_episodes ce
       JOIN courses c ON c.id = ce.course_id
       LEFT JOIN course_episode_progress cep ON cep.episode_id = ce.id AND cep.member_id = $2::uuid
       WHERE ce.id::text = ANY($1::text[])`,
      courseIds, memberId,
    ).catch(() => []),

    workshopIds.length === 0 ? [] : prisma.$queryRawUnsafe<any[]>(
      `SELECT we.id::text AS episode_id, we.title AS episode_title, we.order AS episode_order,
              COALESCE(we.duration_seconds,0) AS duration_seconds, w.thumbnail_url,
              w.title AS workshop_title, w.slug AS workshop_slug, ch.title AS challenge_title,
              (SELECT COUNT(*) FROM workshop_episodes WHERE challenge_id = ch.id) AS episode_count,
              COALESCE(mep.last_watched_secs,0) AS last_watched_secs,
              COALESCE(mep.actual_watched_secs,0) AS actual_watched_secs,
              COALESCE(mep.is_completed,false) AS is_completed,
              mep.completed_at
       FROM workshop_episodes we
       JOIN challenges ch ON ch.id = we.challenge_id
       JOIN workshops w ON w.id = ch.workshop_id
       LEFT JOIN member_episode_progress mep ON mep.episode_id = we.id::text AND mep.member_id = $2
       WHERE we.id::text = ANY($1::text[])`,
      workshopIds, memberId,
    ).catch(() => []),
  ]);

  const courseMap = new Map(courseRows.map((r: any) => [r.episode_id, r]));
  const workshopMap = new Map(workshopRows.map((r: any) => [r.episode_id, r]));

  const items = rows.map(r => {
    if (r.episode_type === 'course') {
      const e = courseMap.get(r.episode_id);
      if (!e) return null;
      return {
        type: 'course' as const,
        episodeId: e.episode_id,
        courseId: e.course_id,
        courseTitle: e.course_title,
        challengeTitle: null as string | null,
        episodeTitle: e.episode_title,
        thumbnailUrl: e.thumbnail_url ?? null,
        lastWatchedSecs: Number(e.last_watched_secs),
        actualWatchedSecs: Number(e.actual_watched_secs),
        durationSeconds: Number(e.duration_seconds),
        isCompleted: Boolean(e.is_completed),
        completedAt: e.completed_at ? new Date(e.completed_at).toISOString() : null,
        updatedAt: new Date(r.saved_at).toISOString(),
        progressPercent: pct(Number(e.actual_watched_secs), Number(e.duration_seconds)),
        episodeOrder: Number(e.episode_order),
        episodeCount: Number(e.episode_count),
        savedAt: new Date(r.saved_at).toISOString(),
      };
    } else {
      const e = workshopMap.get(r.episode_id);
      if (!e) return null;
      return {
        type: 'workshop' as const,
        episodeId: e.episode_id,
        workshopSlug: e.workshop_slug,
        workshopTitle: e.workshop_title,
        challengeTitle: e.challenge_title as string | null,
        episodeTitle: e.episode_title,
        thumbnailUrl: e.thumbnail_url ?? null,
        lastWatchedSecs: Number(e.last_watched_secs),
        actualWatchedSecs: Number(e.actual_watched_secs),
        durationSeconds: Number(e.duration_seconds),
        isCompleted: Boolean(e.is_completed),
        completedAt: e.completed_at ? new Date(e.completed_at).toISOString() : null,
        updatedAt: new Date(r.saved_at).toISOString(),
        progressPercent: pct(Number(e.actual_watched_secs), Number(e.duration_seconds)),
        episodeOrder: Number(e.episode_order),
        episodeCount: Number(e.episode_count),
        savedAt: new Date(r.saved_at).toISOString(),
      };
    }
  }).filter(Boolean);

  return ok(reply, items);
}

export async function saveVideoHandler(request: FastifyRequest, reply: FastifyReply) {
  const { episodeId, episodeType = 'course' } = request.body as { episodeId: string; episodeType?: string };
  if (!episodeId?.trim()) return reply.status(400).send({ success: false, error: 'episodeId required' });
  const type = episodeType === 'workshop' ? 'workshop' : 'course';
  await request.server.prisma.$executeRawUnsafe(
    `INSERT INTO saved_videos (member_id, episode_id, episode_type) VALUES ($1::uuid, $2, $3) ON CONFLICT (member_id, episode_id) DO NOTHING`,
    request.memberId, episodeId.trim(), type,
  ).catch(() => {});
  return ok(reply, { saved: true });
}

export async function unsaveVideoHandler(request: FastifyRequest, reply: FastifyReply) {
  const { episodeId } = request.params as { episodeId: string };
  await request.server.prisma.$executeRawUnsafe(
    `DELETE FROM saved_videos WHERE member_id = $1::uuid AND episode_id = $2`,
    request.memberId, episodeId,
  ).catch(() => {});
  return ok(reply, { removed: true });
}

// ─── Device Tracking ──────────────────────────────────────────────────────────

export async function getMyDevicesHandler(request: FastifyRequest, reply: FastifyReply) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const currentDeviceId = request.headers['x-device-id'] as string | undefined;

  const sessions = await request.server.prisma.memberSession.findMany({
    where: { memberId: request.memberId, lastActiveAt: { gt: thirtyDaysAgo } },
    orderBy: { lastActiveAt: 'desc' },
    select: { id: true, deviceId: true, ipAddress: true, userAgent: true, lastActiveAt: true, startedAt: true },
  });

  const devices = sessions.map((s) => {
    const { browser, os, deviceType } = parseUserAgent(s.userAgent);
    return {
      id: s.id,
      deviceId: s.deviceId ?? null,
      browser,
      os,
      deviceType,
      ipAddress: s.ipAddress ?? null,
      lastActiveAt: s.lastActiveAt.toISOString(),
      startedAt: s.startedAt.toISOString(),
      isCurrent: !!currentDeviceId && s.deviceId === currentDeviceId,
    };
  });

  return ok(reply, devices);
}

// ── Global search ─────────────────────────────────────────────────────────────

export async function searchHandler(request: FastifyRequest, reply: FastifyReply) {
  const { q = '' } = request.query as { q?: string };
  const query = q.trim();
  if (!query) return ok(reply, { workshops: [], courses: [], episodes: [], resources: [] });

  const redis = request.server.redis ?? null;
  const cacheKey = `search:v1:${query.toLowerCase()}`;
  const cached = await cacheGet<any>(redis, cacheKey);
  if (cached) return ok(reply, cached);

  const like = { contains: query, mode: 'insensitive' as const };

  const [workshops, courses, episodes, resources] = await Promise.all([
    request.server.prisma.workshop.findMany({
      where: { isActive: true, OR: [{ title: like }, { description: like }] },
      select: { id: true, title: true, slug: true, thumbnailUrl: true },
      take: 10,
    }),
    (request.server.prisma.course.findMany as any)({
      where: { isPublished: true, OR: [{ title: like }, { description: like }] },
      select: { id: true, title: true, thumbnailUrl: true },
      take: 10,
    }) as Promise<{ id: string; title: string; thumbnailUrl: string | null }[]>,
    (request.server.prisma.courseEpisode.findMany as any)({
      where: { isVisible: true, title: like },
      select: { id: true, title: true, courseId: true },
      take: 10,
    }) as Promise<{ id: string; title: string; courseId: string }[]>,
    request.server.prisma.appResource.findMany({
      where: { OR: [{ title: like }, { description: like }] },
      select: { id: true, title: true, fileType: true },
      take: 10,
    }),
  ]);

  const result = {
    workshops: workshops.map((w) => ({ id: w.id, title: w.title, slug: w.slug, thumbnailUrl: w.thumbnailUrl ?? null })),
    courses: courses.map((c: any) => ({ id: c.id, title: c.title, thumbnailUrl: c.thumbnailUrl ?? null })),
    episodes: episodes.map((e: any) => ({ id: e.id, title: e.title, courseId: e.courseId })),
    resources: resources.map((r) => ({ id: r.id, title: r.title, fileType: r.fileType ?? null })),
  };
  void cacheSet(redis, cacheKey, result, 60);
  return ok(reply, result);
}

// ── Profile: connections + own posts ──────────────────────────────────────────

export async function getMyConnectionsHandler(request: FastifyRequest, reply: FastifyReply) {
  const rows = await request.server.prisma.memberConnection.findMany({
    where: { followerId: request.memberId! },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: {
      following: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          profilePhotoUrl: true,
          role: true,
          businessName: true,
        },
      },
    },
  });
  const items = rows.map((r) => ({
    id: r.following.id,
    name: [r.following.firstName, r.following.lastName].filter(Boolean).join(' '),
    avatarUrl: r.following.profilePhotoUrl ?? null,
    role: (r.following as any).role ?? null,
    businessName: r.following.businessName ?? null,
  }));
  return ok(reply, items);
}

export async function getMyPostsHandler(request: FastifyRequest, reply: FastifyReply) {
  const { limit = 20 } = request.query as { limit?: number };
  const posts = await request.server.prisma.post.findMany({
    where: { memberId: request.memberId! },
    orderBy: { createdAt: 'desc' },
    take: Number(limit),
    select: {
      id: true,
      content: true,
      mediaUrls: true,
      createdAt: true,
      isApproved: true,
      likesCount: true,
      commentsCount: true,
    },
  });
  const items = posts.map((p) => ({
    id: p.id,
    content: p.content,
    mediaUrls: p.mediaUrls ?? [],
    createdAt: p.createdAt.toISOString(),
    isApproved: p.isApproved,
    likeCount: p.likesCount,
    commentCount: p.commentsCount,
  }));
  return ok(reply, items);
}

// ── MG-01: Support Quota ──────────────────────────────────────────────────────

export async function getSupportQuotaHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;

  const member = await request.server.prisma.member.findUnique({
    where: { id: memberId },
    select: { membershipPlan: true, batchId: true },
  });

  const plan = (member?.membershipPlan as string | null) ?? 'free';

  const [entRows, usageRows, lifelineRows, purchasedRows, coinRows, coinPurchasedRows] = await Promise.all([
    request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT tech_support_days, ad_support_days, group_call_count, call_credit_count, one_to_one_enabled,
              COALESCE(sales_call_count, 0) AS sales_call_count, COALESCE(content_call_count, 0) AS content_call_count
       FROM plan_entitlements WHERE plan = $1`,
      plan,
    ),
    request.server.prisma.$queryRawUnsafe<any[]>(SUPPORT_USAGE_COUNTS_SQL, memberId),
    member?.batchId
      ? request.server.prisma.$queryRawUnsafe<any[]>(
          `SELECT lifelines_total, lifelines_used FROM member_batch_settings WHERE member_id = $1::uuid AND batch_id = $2::uuid LIMIT 1`,
          memberId, member.batchId,
        )
      : Promise.resolve([]),
    request.server.prisma.$queryRawUnsafe<any[]>(APPROVED_CREDIT_PURCHASES_SQL, memberId),
    request.server.prisma.$queryRawUnsafe<any[]>(COIN_UNLOCKED_BOOKINGS_SQL, memberId),
    request.server.prisma.$queryRawUnsafe<any[]>(COIN_PURCHASED_CALLS_SQL, memberId),
  ]);

  // Same pure computation as the admin member-quota view (lib/supportQuota.ts),
  // so purchased credits and legacy rows are handled identically in both.
  return ok(reply, computeSupportQuota(plan, entRows, usageRows, lifelineRows, purchasedRows, coinRows, coinPurchasedRows));
}

function coinPurchaseAvailable() {
  return !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

// GET /api/user/support-calls/summary — one row per call card: quota (incl.
// reservations and coin unlocks), the admin coin price, and the next action.
export async function getSupportCallsSummaryHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const db = request.server.prisma;
  const { plan } = await loadMemberPlanStatus(request);

  const [entRows, usageRows, purchasedRows, coinRows, coinPurchasedRows, reservedRows, coinCosts, balance] = await Promise.all([
    db.$queryRawUnsafe<any[]>(
      `SELECT tech_support_days, ad_support_days, group_call_count, call_credit_count, one_to_one_enabled,
              COALESCE(sales_call_count, 0) AS sales_call_count, COALESCE(content_call_count, 0) AS content_call_count
       FROM plan_entitlements WHERE plan = $1`,
      plan,
    ),
    db.$queryRawUnsafe<any[]>(SUPPORT_USAGE_COUNTS_SQL, memberId),
    db.$queryRawUnsafe<any[]>(APPROVED_CREDIT_PURCHASES_SQL, memberId),
    db.$queryRawUnsafe<any[]>(COIN_UNLOCKED_BOOKINGS_SQL, memberId),
    db.$queryRawUnsafe<any[]>(COIN_PURCHASED_CALLS_SQL, memberId),
    db.$queryRawUnsafe<any[]>(
      `SELECT s.category, COUNT(*)::int AS n FROM support_call_bookings b
       JOIN support_call_sessions s ON s.id = b.session_id
       WHERE b.member_id = $1::uuid AND b.status = 'booked' AND s.status = 'scheduled'
       GROUP BY s.category`,
      memberId,
    ),
    loadAllCallCoinCosts(db),
    loadCoinBalance(db, memberId),
  ]);

  const quota = computeSupportQuota(plan, entRows, usageRows, [], purchasedRows, coinRows, coinPurchasedRows);
  const reserved: Record<string, number> = {};
  for (const r of reservedRows) reserved[r.category] = Number(r.n) || 0;
  const purchaseAvailable = coinPurchaseAvailable();

  return ok(reply, {
    coinBalance: balance,
    coinPurchaseAvailable: purchaseAvailable,
    categories: SUPPORT_CALL_CATEGORIES.map((category) => {
      const q = categoryQuota(quotaBucketFor(quota, category), reserved[category] ?? 0);
      const coinCost = coinCosts[category] ?? null;
      return { category, quota: q, coinCost, ...callCardAction({ quota: q, coinCost, balance, coinPurchaseAvailable: purchaseAvailable }) };
    }),
  });
}

// ── Expert Support Call booking (SUPPORT_CALLS_SPECKIT.md) ───────────────────
// Member identity always comes from the JWT (request.memberId). Responses never
// include meeting_url (only the join endpoint returns it) or other members' data.

function ruleFail(reply: FastifyReply, r: { status: number; code: string; message: string }) {
  return reply.status(r.status).send({ success: false, data: null, error: { code: r.code, message: r.message } });
}

async function loadMemberPlanStatus(request: FastifyRequest) {
  const m = await request.server.prisma.member.findUnique({
    where: { id: request.memberId! },
    select: { membershipPlan: true, status: true },
  });
  return { plan: (m?.membershipPlan as string | null) ?? 'free', status: (m?.status as string | null) ?? null };
}

export async function listSupportCallsHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { category } = request.query as { category?: string };
  if (!isSupportCallCategory(category)) return fail(reply, 400, 'Unknown support call category');
  const db = request.server.prisma;
  const now = new Date();
  const { plan } = await loadMemberPlanStatus(request);

  const [quota, sessionRows, historyRows, coinCost, coinBalance] = await Promise.all([
    loadCategoryQuota(db, memberId, plan, category),
    // Upcoming + in-progress sessions (so Join is reachable during the call). This
    // feeds the booking calendar, so it covers every published slot, not a page.
    db.$queryRawUnsafe<any[]>(
      `SELECT ${SESSION_COLUMNS},
              (SELECT COUNT(*)::int FROM support_call_bookings x WHERE x.session_id = s.id AND x.status <> 'cancelled') AS active_count,
              mb.id AS my_booking_id, mb.status AS my_booking_status, mb.coin_cost AS my_booking_coin_cost
       FROM support_call_sessions s
       LEFT JOIN support_call_bookings mb
         ON mb.session_id = s.id AND mb.member_id = $1::uuid AND mb.status <> 'cancelled'
       WHERE s.category = $2 AND s.status = 'scheduled'
         AND s.starts_at + make_interval(mins => s.duration_minutes) > $3
       ORDER BY s.starts_at ASC
       LIMIT 500`,
      memberId, category, now,
    ),
    db.$queryRawUnsafe<any[]>(
      `SELECT b.id, b.status, b.booked_at, b.coin_cost, s.title, s.starts_at, s.duration_minutes, s.status AS session_status
       FROM support_call_bookings b
       JOIN support_call_sessions s ON s.id = b.session_id
       WHERE b.member_id = $1::uuid AND s.category = $2
       ORDER BY s.starts_at DESC
       LIMIT 20`,
      memberId, category,
    ),
    loadCallCoinCost(db, category),
    loadCoinBalance(db, memberId),
  ]);
  const purchaseAvailable = coinPurchaseAvailable();

  const inAppAudio = isSupportCallAudioConfigured(env);
  const sessions = sessionRows
    .filter((r) => memberSeesSlot(mapSession(r), !!r.my_booking_id))
    .map((r) => {
    const s = mapSession(r);
    const myBooking = r.my_booking_id
      ? {
          id: r.my_booking_id as string,
          status: r.my_booking_status as string,
          coinCost: r.my_booking_coin_cost == null ? null : Number(r.my_booking_coin_cost),
        }
      : null;
    const join = myBooking
      ? joinState({ bookingStatus: myBooking.status, session: s, hasMeetingUrl: s.hasMeetingUrl, inAppAudio, now })
      : null;
    return {
      id: s.id,
      title: s.title,
      description: s.description,
      // The person the slot is assigned to: members pick who to talk to by it.
      hostAdminId: s.hostAdminId,
      hostName: s.hostName,
      // Members see an Admin who also holds the Account Manager role as their Account Manager.
      hostRoleLabel: s.hostIsAccountManager ? 'Account Manager' : hostRoleLabel(s.hostRole),
      startsAt: s.startsAt.toISOString(),
      durationMinutes: s.durationMinutes,
      capacity: s.capacity,
      seatsLeft: Math.max(0, s.capacity - Number(r.active_count ?? 0)),
      myBooking: myBooking
        ? {
            ...myBooking,
            canCancel: canCancelBooking({ bookingStatus: myBooking.status, session: s, now }).ok,
            canJoin: !!join?.ok,
            joinMessage: join && !join.ok ? join.message : null,
            // 'audio' = the in-app voice call (no link); 'link' = the host's meeting link.
            callMode: s.hasMeetingUrl ? 'link' : 'audio',
          }
        : null,
    };
  });

  return ok(reply, {
    category,
    quota,
    coin: {
      cost: coinCost,
      balance: coinBalance,
      purchaseAvailable,
      ...callCardAction({ quota, coinCost, balance: coinBalance, coinPurchaseAvailable: purchaseAvailable }),
    },
    sessions,
    history: historyRows.map((r) => ({
      bookingId: r.id as string,
      title: r.title as string,
      startsAt: new Date(r.starts_at).toISOString(),
      durationMinutes: Number(r.duration_minutes),
      status: r.session_status === 'cancelled' && r.status === 'cancelled' ? 'session_cancelled' : (r.status as string),
      coinCost: r.coin_cost == null ? null : Number(r.coin_cost),
    })),
  });
}

export async function bookSupportCallHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id: sessionId } = request.params as { id: string };
  if (!UUID_RE.test(sessionId)) return fail(reply, 404, 'Session not found');
  // Coins are only ever spent when the member explicitly asks for it and
  // confirms the price they were shown (expectedCoinCost).
  // expectedStartsAt = the slot time the member saw; a slot moved since is refused.
  const body = (request.body ?? {}) as { payWithCoins?: unknown; expectedCoinCost?: unknown; expectedStartsAt?: unknown };
  const payWithCoins = body.payWithCoins === true;
  const { plan, status } = await loadMemberPlanStatus(request);

  try {
    const result = await request.server.prisma.$transaction(async (tx) => {
      // Lock the session row so concurrent bookings can't exceed capacity.
      const rows = await tx.$queryRawUnsafe<any[]>(
        `SELECT ${SESSION_COLUMNS} FROM support_call_sessions s WHERE s.id = $1::uuid FOR UPDATE`, sessionId,
      );
      if (!rows[0]) return { error: { status: 404, code: 'not_found', message: 'Session not found' } };
      const s = mapSession(rows[0]);
      if (!isSupportCallCategory(s.category)) return { error: { status: 404, code: 'not_found', message: 'Session not found' } };
      if (!canHostCategory(s.hostRole, s.category, s.hostIsAccountManager)) {
        return { error: { status: 409, code: 'not_bookable', message: 'This slot is not with an Account Manager. Please pick an Account Manager and one of their slots.' } };
      }
      if (!slotTimeMatches(body.expectedStartsAt, s.startsAt)) {
        return { error: { status: 409, code: 'slot_changed', message: 'The time of this slot was just changed. Please pick a time again.' } };
      }
      // Serialise this member's bookings in this category so parallel requests
      // on different sessions can't spend the same remaining call twice.
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, `support_call:${memberId}:${s.category}`);

      const [countRows, mineRows] = await Promise.all([
        tx.$queryRawUnsafe<any[]>(
          `SELECT COUNT(*)::int AS n FROM support_call_bookings WHERE session_id = $1::uuid AND status <> 'cancelled'`, sessionId,
        ),
        tx.$queryRawUnsafe<any[]>(
          `SELECT id FROM support_call_bookings WHERE session_id = $1::uuid AND member_id = $2::uuid AND status <> 'cancelled' LIMIT 1`,
          sessionId, memberId,
        ),
      ]);
      const quota = await loadCategoryQuota(tx, memberId, plan, s.category);
      const base = {
        session: s,
        now: new Date(),
        activeBookingCount: countRows[0]?.n ?? 0,
        alreadyBooked: mineRows.length > 0,
        memberStatus: status,
        quota,
      };

      if (!payWithCoins) {
        const rule = canBook(base);
        if (!rule.ok) return { error: rule };
        const inserted = await tx.$queryRawUnsafe<any[]>(
          `INSERT INTO support_call_bookings (session_id, member_id) VALUES ($1::uuid, $2::uuid)
           RETURNING id, status, booked_at, coin_cost`,
          sessionId, memberId,
        );
        return { booking: inserted[0], session: s, coinBalance: null as number | null };
      }

      // Coin-paid extra call: the wallet lock, balance check, debit and booking
      // all happen in this transaction, so the coins and the booking commit
      // together or not at all, and parallel requests can't overspend.
      await lockCoinWallet(tx, memberId);
      const [coinCost, balance] = await Promise.all([loadCallCoinCost(tx, s.category), loadCoinBalance(tx, memberId)]);
      const rule = canBookWithCoins({ ...base, coinCost, expectedCoinCost: body.expectedCoinCost, balance });
      if (!rule.ok) return { error: rule };
      const cost = coinCost as number;
      const inserted = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO support_call_bookings (session_id, member_id, coin_cost) VALUES ($1::uuid, $2::uuid, $3)
         RETURNING id, status, booked_at, coin_cost`,
        sessionId, memberId, cost,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO tbt_activity_log (member_id, points, source, reference_id, activity_date)
         VALUES ($1::uuid, $2, '${COIN_CALL_SPEND_SOURCE}', $3::uuid, NOW()::DATE)`,
        memberId, -cost, inserted[0].id,
      );
      return { booking: inserted[0], session: s, coinBalance: balance - cost };
    });

    if ('error' in result && result.error) return ruleFail(reply, result.error as any);
    const b = (result as any).booking;
    const sess = (result as any).session;
    // Other members' calendars refetch so a now-full slot stops being offered.
    request.server.io?.emit('support_calls:changed', { category: sess.category });
    const coinsSpent = b.coin_cost == null ? 0 : Number(b.coin_cost);
    if (coinsSpent > 0) void invalidateCache(request.server.redis ?? null, `me:${memberId}`);

    // Non-blocking: notify admin that a member booked a support call.
    void (async () => {
      try {
        const m = await request.server.prisma.member.findUnique({
          where: { id: memberId },
          select: { firstName: true, lastName: true },
        });
        const memberName = `${m?.firstName ?? ''} ${m?.lastName ?? ''}`.trim() || 'Member';
        const callType = sess.category === 'one_to_one' ? 'Account Manager' : 'group';
        const paidNote = coinsSpent > 0 ? ` (unlocked with ${coinsSpent} TBT coins)` : '';
        const notifPayload = {
          sessionId,
          bookingId: b.id,
          category: sess.category as string,
          title: sess.title as string,
          startsAt: sess.startsAt.toISOString(),
          memberName,
          hostAdminId: (sess.hostAdminId ?? null) as string | null,
        };
        request.server.io?.to('admin').emit('admin:support_call_booked', notifPayload);
        void createAdminNotification(request.server.prisma, {
          title: 'Support Call Booked',
          body: `${memberName} booked a ${callType} support call: "${sess.title}"${paidNote}.`,
          type: 'support_call_booked',
          metadata: notifPayload,
        });
      } catch { /* notification failure is non-fatal */ }
    })();

    // The confirmation the member sees is built from the committed booking row.
    return reply.status(201).send({
      success: true,
      data: {
        id: b.id,
        sessionId,
        status: b.status,
        bookedAt: new Date(b.booked_at).toISOString(),
        category: sess.category,
        title: sess.title,
        startsAt: sess.startsAt.toISOString(),
        durationMinutes: sess.durationMinutes,
        hostName: sess.hostName,
        paidWithCoins: coinsSpent > 0,
        coinsSpent,
        coinBalance: (result as any).coinBalance,
      },
      error: null,
    });
  } catch (err: any) {
    // Unique index backstop for a duplicate that slipped past the checks.
    if (String(err?.message ?? '').includes('uq_support_call_bookings_active') || err?.meta?.code === '23505') {
      return ruleFail(reply, { status: 409, code: 'already_booked', message: 'You have already booked this session.' });
    }
    throw err;
  }
}

export async function cancelSupportCallBookingHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id } = request.params as { id: string };
  if (!UUID_RE.test(id)) return fail(reply, 404, 'Booking not found');

  const result = await request.server.prisma.$transaction(async (tx) => {
    // Scoped to the caller: another member's booking id behaves as not found.
    const rows = await tx.$queryRawUnsafe<any[]>(
      `SELECT b.id, b.status AS booking_status, b.coin_cost, ${SESSION_COLUMNS}
       FROM support_call_bookings b JOIN support_call_sessions s ON s.id = b.session_id
       WHERE b.id = $1::uuid AND b.member_id = $2::uuid
       FOR UPDATE OF b`,
      id, memberId,
    );
    if (!rows[0]) return { error: { status: 404, code: 'not_found', message: 'Booking not found' } };
    const rule = canCancelBooking({ bookingStatus: rows[0].booking_status, session: mapSession(rows[0]), now: new Date() });
    if (!rule.ok) return { error: rule };
    await tx.$executeRawUnsafe(
      `UPDATE support_call_bookings SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE id = $1::uuid`, id,
    );
    // A coin-paid booking gets its coins back in the same transaction.
    const paid = rows[0].coin_cost == null ? null : Number(rows[0].coin_cost);
    const coinsRefunded = await refundCallCoins(tx, memberId, id, coinRefundFor(paid));
    return { ok: true, coinsRefunded, category: rows[0].category as string };
  });

  if ('error' in result && result.error) return ruleFail(reply, result.error as any);
  const coinsRefunded = (result as any).coinsRefunded ?? 0;
  if (coinsRefunded > 0) void invalidateCache(request.server.redis ?? null, `me:${memberId}`);
  // The freed seat shows up again on other members' calendars.
  request.server.io?.emit('support_calls:changed', { category: (result as any).category });
  return ok(reply, { id, status: 'cancelled', coinsRefunded });
}

export async function joinSupportCallHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id } = request.params as { id: string };
  if (!UUID_RE.test(id)) return fail(reply, 404, 'Booking not found');

  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT b.status AS booking_status, s.meeting_url, ${SESSION_COLUMNS}
     FROM support_call_bookings b JOIN support_call_sessions s ON s.id = b.session_id
     WHERE b.id = $1::uuid AND b.member_id = $2::uuid`,
    id, memberId,
  );
  if (!rows[0]) return fail(reply, 404, 'Booking not found');
  const s = mapSession(rows[0]);
  const now = new Date();
  const inAppAudio = isSupportCallAudioConfigured(env);
  const state = joinState({ bookingStatus: rows[0].booking_status, session: s, hasMeetingUrl: s.hasMeetingUrl, inAppAudio, now });
  if (!state.ok) return ruleFail(reply, { status: 403, code: state.reason, message: state.message });
  if (s.hasMeetingUrl) return ok(reply, { mode: 'link', meetingUrl: String(rows[0].meeting_url).trim() });

  // No meeting link: the call happens inside the app (audio only, like a WhatsApp call).
  const member = await request.server.prisma.member.findUnique({
    where: { id: memberId },
    select: { firstName: true, lastName: true },
  });
  const memberName = [member?.firstName, member?.lastName].filter(Boolean).join(' ') || 'Member';
  const audio = await mintSupportCallAudioToken(env as any, {
    sessionId: s.id,
    identity: supportCallIdentity('member', memberId),
    name: memberName,
    role: 'member',
    ttlSeconds: (sessionEndsAt(s).getTime() - now.getTime()) / 1000 + 30 * 60,
  });

  // Call history: one leg per join. Never blocks the call if it fails.
  let legId: string | null = null;
  try {
    legId = await openLeg(request.server.prisma as any, { sessionId: s.id, kind: 'member', personId: memberId, name: memberName });
  } catch (err) {
    request.log.warn({ err, sessionId: s.id }, 'support call leg open failed');
  }

  // Ring the host: the admin panel shows "<member> is waiting on the call".
  try {
    request.server.io?.to('admin').emit('admin:support_call_waiting', {
      sessionId: s.id,
      bookingId: id,
      memberName,
      title: s.title,
      hostAdminId: s.hostAdminId ?? null,
    });
  } catch { /* non-fatal */ }

  return ok(reply, {
    ...audio,
    legId,
    bookingId: id,
    sessionId: s.id,
    title: s.title,
    hostName: s.hostName ?? null,
    startsAt: s.startsAt.toISOString(),
    endsAt: sessionEndsAt(s).toISOString(),
  });
}

// POST /api/user/support-calls/legs/:legId/end — the member hung up (call history).
export async function endSupportCallLegHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { legId } = request.params as { legId: string };
  if (!UUID_RE.test(legId)) return fail(reply, 404, 'Call not found');
  const reason = String((request.body as any)?.reason ?? 'hangup');
  const closed = await closeLeg(request.server.prisma as any, { legId, kind: 'member', personId: memberId, reason });
  if (closed) void maybeSendUsageAlert(request.server);
  // Stop the call ringing in admin panels.
  notifyIncomingCallsChanged(request.server.io as any, { reason: 'member_left' }, { recheckAfterMs: INCOMING_CALLS_RECHECK_MS });
  return ok(reply, { closed });
}

// POST /api/user/support-calls/bookings/:id/missed — the member has rung for a
// minute and nobody picked up: alert the team once and tell the member.
export async function reportMissedSupportCallHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id } = request.params as { id: string };
  if (!UUID_RE.test(id)) return fail(reply, 404, 'Booking not found');
  const db = request.server.prisma;

  const rows = await db.$queryRawUnsafe<any[]>(
    `SELECT b.status AS booking_status, ${SESSION_COLUMNS}
     FROM support_call_bookings b JOIN support_call_sessions s ON s.id = b.session_id
     WHERE b.id = $1::uuid AND b.member_id = $2::uuid`,
    id, memberId,
  );
  if (!rows[0]) return fail(reply, 404, 'Booking not found');
  const s = mapSession(rows[0]);
  const now = new Date();
  const state = joinState({ bookingStatus: rows[0].booking_status, session: s, hasMeetingUrl: false, inAppAudio: true, now });
  if (!state.ok) return ruleFail(reply, { status: 403, code: state.reason, message: state.message });

  const legs = await openLegs(db as any, s.id);
  const mine = legs.filter((l) => l.kind === 'member' && l.person_id === memberId);
  const memberJoinedAt = mine.length ? new Date(Math.min(...mine.map((l) => new Date(l.joined_at).getTime()))) : null;
  const hostOnCall = legs.some((l) => l.kind === 'host');
  if (!canRaiseMissedCall({ memberJoinedAt, hostOnCall, now })) {
    return ok(reply, { alerted: false, reason: hostOnCall ? 'host_on_call' : 'too_early' });
  }

  const member = await db.member.findUnique({ where: { id: memberId }, select: { firstName: true, lastName: true } });
  const memberName = [member?.firstName, member?.lastName].filter(Boolean).join(' ') || 'Member';
  const alerted = await raiseMissedCall(request.server, {
    sessionId: s.id,
    memberId,
    memberName,
    title: s.title,
    category: s.category,
    startsAt: s.startsAt,
    hostAdminId: s.hostAdminId ?? null,
    waitedSeconds: (now.getTime() - memberJoinedAt!.getTime()) / 1000,
  });
  return ok(reply, { alerted: true, alreadyAlerted: !alerted });
}

// POST /api/user/support-calls/buy — pre-purchase N extra call slots with TBT coins.
// Coins are deducted immediately; the purchased quantity is added to the member's
// allocated count so they can book any published slot with no per-slot coin payment.
export async function buyExtraSupportCallsHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const body = (request.body ?? {}) as { category?: unknown; quantity?: unknown; expectedCoinCostEach?: unknown };

  if (!isSupportCallCategory(body.category as string)) return fail(reply, 400, 'Unknown support call category');
  const category = body.category as string;

  const qty = Number(body.quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 10) return fail(reply, 400, 'Quantity must be between 1 and 10');

  const { plan, status } = await loadMemberPlanStatus(request);
  if (status !== 'active') return fail(reply, 403, 'Your membership must be active to purchase extra calls');

  const db = request.server.prisma;

  // Check that the plan includes this category (same guard as canBook and canBookWithCoins).
  const entRows = await db.$queryRawUnsafe<any[]>(
    `SELECT tech_support_days, ad_support_days, group_call_count, call_credit_count, one_to_one_enabled,
            COALESCE(sales_call_count, 0) AS sales_call_count, COALESCE(content_call_count, 0) AS content_call_count
     FROM plan_entitlements WHERE plan = $1`, plan,
  );
  const computedQuota = computeSupportQuota(plan, entRows, [], [], [], [], []);
  const bucket = quotaBucketFor(computedQuota, category as any);
  if ((bucket as any).included <= 0) return fail(reply, 403, 'This call type is not included in your plan');

  // Validate the admin-set coin price for this category.
  const coinCost = await loadCallCoinCost(db, category);
  if (!isValidCoinCost(coinCost)) return fail(reply, 403, 'Extra calls in this category cannot be purchased with TBT coins right now');
  if (body.expectedCoinCostEach !== coinCost) {
    return fail(reply, 409, `The price has changed to ${coinCost} coins per call. Please review and try again.`);
  }

  const totalCoins = qty * coinCost;

  const result = await db.$transaction(async (tx: any) => {
    const debit = await debitCoins(tx, memberId, totalCoins, 'support_call_purchase', null);
    if (!debit.ok) return { ok: false as const, balance: debit.balance };
    await tx.$executeRawUnsafe(
      `INSERT INTO support_call_coin_purchases (member_id, category, quantity, coins_each) VALUES ($1::uuid, $2, $3, $4)`,
      memberId, category, qty, coinCost,
    );
    return { ok: true as const, balance: debit.balance };
  });

  if (!result.ok) {
    return fail(reply, 402, `You need ${totalCoins} TBT coins but only have ${Math.max(0, result.balance)}`);
  }

  void invalidateCache(request.server.redis ?? null, `me:${memberId}`);
  return ok(reply, { purchased: qty, coinsSpent: totalCoins, newBalance: result.balance });
}

// ── Psychometric Assessment ───────────────────────────────────────────────────

const SCORE_LABEL = (pct: number): string => {
  if (pct >= 81) return 'Expert';
  if (pct >= 66) return 'Proficient';
  if (pct >= 41) return 'Growing';
  return 'Developing';
};

const CATEGORY_RECOMMENDATION: Record<string, string> = {
  Vision:     'Focus on defining your long-term goals and creating a clear written roadmap for your business.',
  Execution:  'Build consistent habits and follow-through systems to complete what you start.',
  Leadership: 'Invest in developing your communication and team-building skills to inspire those around you.',
  Innovation: 'Practice regular experimentation and stay curious about new approaches and industry trends.',
  Resilience: 'Build stress management practices and embrace a growth mindset when facing setbacks.',
};

export async function getPsychometricQuestionsHandler(req: FastifyRequest, reply: FastifyReply) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, question_text, category, options, sort_order
     FROM psychometric_questions
     WHERE is_active = true
     ORDER BY sort_order ASC, created_at ASC`
  );
  return ok(reply, rows.map((r) => ({
    id: r.id,
    questionText: r.question_text,
    category: r.category,
    options: r.options,
  })));
}

export async function submitPsychometricHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const { answers } = req.body as { answers: Record<string, string> };

  if (!answers || typeof answers !== 'object') {
    return reply.status(400).send({ success: false, data: null, error: { message: 'answers object required' } });
  }

  // Fetch all active questions
  const questions = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, category, options FROM psychometric_questions WHERE is_active = true`
  );

  // Compute category scores
  const catScores: Record<string, { sum: number; max: number }> = {};
  for (const q of questions) {
    const optionId = answers[q.id];
    const opts: Array<{ id: string; score: number }> = Array.isArray(q.options) ? q.options : [];
    const chosen = opts.find((o) => o.id === optionId);
    const maxScore = opts.reduce((m, o) => Math.max(m, o.score), 0);
    if (!catScores[q.category]) catScores[q.category] = { sum: 0, max: 0 };
    catScores[q.category].sum += chosen?.score ?? 0;
    catScores[q.category].max += maxScore;
  }

  const categories = Object.entries(catScores).map(([name, { sum, max }]) => {
    const pct = max > 0 ? Math.round((sum / max) * 100) : 0;
    return { name, score: sum, max, percentage: pct, label: SCORE_LABEL(pct) };
  });

  const totalPct = categories.length > 0
    ? Math.round(categories.reduce((s, c) => s + c.percentage, 0) / categories.length)
    : 0;

  // Weakest category drives primary recommendation
  const weakest = categories.slice().sort((a, b) => a.percentage - b.percentage)[0];
  const recommendation = weakest ? (CATEGORY_RECOMMENDATION[weakest.name] ?? '') : '';

  const results = { categories, overallPercentage: totalPct, overallLabel: SCORE_LABEL(totalPct), recommendation };

  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO psychometric_responses (member_id, answers, results)
     VALUES ($1::uuid, $2::jsonb, $3::jsonb)
     RETURNING id, created_at`,
    memberId, JSON.stringify(answers), JSON.stringify(results)
  );

  return ok(reply, { id: row.id, results, createdAt: row.created_at });
}

export async function getMyPsychometricResultHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, results, answers, created_at
     FROM psychometric_responses
     WHERE member_id = $1::uuid
     ORDER BY created_at DESC
     LIMIT 1`,
    memberId
  );
  if (!row) return ok(reply, null);
  return ok(reply, { id: row.id, results: row.results, createdAt: row.created_at });
}

// ── Razorpay Course Payments ──────────────────────────────────────────────────

// POST /api/user/courses/:id/razorpay/create-order
export async function createRazorpayOrderHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;
  const redis = (request.server as any).redis ?? null;

  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return fail(reply, 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  const course = await request.server.prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, title: true, isPublished: true },
  });
  if (!course || !course.isPublished) return fail(reply, 404, 'Course not found');

  // Fetch raw SQL columns not in Prisma schema
  const [priceRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT price, access_duration_days FROM courses WHERE id = $1::uuid`, courseId,
  );
  const price = priceRow?.price != null ? Number(priceRow.price) : null;
  const accessDurationDays = priceRow?.access_duration_days != null ? Number(priceRow.access_duration_days) : null;

  if (price == null || price <= 0) return fail(reply, 400, 'COURSE_IS_FREE');

  const existingAccess = await getCourseAccessRecord(request.server.prisma as any, memberId, courseId);
  if (isAccessValid(existingAccess)) return fail(reply, 409, 'ALREADY_HAS_ACCESS');

  // Lazily expire stale pending Razorpay orders for this member+course.
  // Razorpay orders expire at 15 min; records older than that can never
  // capture, so marking them 'expired' unblocks future retry attempts.
  await request.server.prisma.$executeRawUnsafe(
    `UPDATE course_payments SET status='expired', updated_at=NOW()
     WHERE member_id = $1::uuid AND course_id = $2::uuid
       AND status = 'pending' AND method = 'razorpay'
       AND created_at < NOW() - INTERVAL '15 minutes'`,
    memberId, courseId,
  ).catch(() => {});

  // Idempotency: reuse existing pending razorpay order if not yet expired
  const existingPending = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, razorpay_order_id FROM course_payments
     WHERE member_id = $1::uuid AND course_id = $2::uuid AND status = 'pending' AND method = 'razorpay'
     AND created_at > NOW() - INTERVAL '14 minutes'
     ORDER BY created_at DESC LIMIT 1`,
    memberId, courseId,
  ).catch(() => [] as any[]);

  if (existingPending[0]?.razorpay_order_id) {
    return ok(reply, {
      orderId: existingPending[0].razorpay_order_id,
      amount: Math.round(price * 100),
      currency: 'INR',
      keyId: env.RAZORPAY_KEY_ID,
      paymentRecordId: existingPending[0].id,
    });
  }

  let rzpOrder: any;
  try {
    rzpOrder = await getRazorpay().orders.create({
      amount: Math.round(price * 100),
      currency: 'INR',
      receipt: `tbt-${courseId.slice(0, 8)}-${Date.now()}`,
      notes: { courseId, memberId },
    });
  } catch (e: any) {
    return fail(reply, 500, 'ORDER_CREATE_FAILED');
  }

  const [paymentRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO course_payments (id, member_id, course_id, amount, currency, method, status, razorpay_order_id)
     VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, 'INR', 'razorpay', 'pending', $4)
     RETURNING id`,
    memberId, courseId, price, rzpOrder.id,
  );

  return ok(reply, {
    orderId: rzpOrder.id,
    amount: Math.round(price * 100),
    currency: 'INR',
    keyId: env.RAZORPAY_KEY_ID,
    paymentRecordId: paymentRow.id,
  });
}

// POST /api/user/courses/:id/razorpay/verify
export async function verifyRazorpayPaymentHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature, paymentRecordId } =
    request.body as any;
  const redis = (request.server as any).redis ?? null;

  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return fail(reply, 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  const [paymentRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, status, razorpay_order_id FROM course_payments WHERE id = $1::uuid AND member_id = $2::uuid AND course_id = $3::uuid`,
    paymentRecordId, memberId, courseId,
  ).catch(() => [] as any[]);

  if (!paymentRow) return fail(reply, 404, 'Payment record not found');

  // Idempotent — already granted
  if (paymentRow.status === 'completed') return ok(reply, { accessGranted: true, courseId });

  // The receipt must be for this record's own order (priced by the server at
  // create-order), never another, cheaper order the member paid.
  const mismatch = receiptMismatch(paymentRow, { razorpayOrderId, razorpayPaymentId, razorpaySignature });
  if (mismatch) {
    if (mismatch === 'ORDER_MISMATCH') request.log.warn({ memberId, paymentRecordId }, 'course verify: receipt for a different order refused');
    return fail(reply, 400, mismatch);
  }
  if (!verifyPaymentSignature(razorpayOrderId, razorpayPaymentId, razorpaySignature)) {
    return fail(reply, 400, 'SIGNATURE_INVALID');
  }
  if (await paymentUsedElsewhere(request.server.prisma, razorpayPaymentId, paymentRecordId)) {
    request.log.warn({ memberId, paymentRecordId }, 'course verify: payment id already used for another purchase');
    return fail(reply, 409, 'PAYMENT_ALREADY_USED');
  }

  const [courseRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT access_duration_days FROM courses WHERE id = $1::uuid`, courseId,
  ).catch(() => [] as any[]);

  await grantCourseAccessAfterPayment({
    prisma: request.server.prisma,
    io: (request.server as any).io ?? null,
    redis,
    paymentRecordId,
    razorpayPaymentId,
    razorpaySignature,
    memberId,
    courseId,
    accessDurationDays: courseRow?.access_duration_days != null ? Number(courseRow.access_duration_days) : null,
  });

  return ok(reply, { accessGranted: true, courseId });
}

// POST /api/user/courses/:id/razorpay/bundle-order
export async function createBundleOrderHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;
  const redis = (request.server as any).redis ?? null;

  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return fail(reply, 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  const course = await request.server.prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, title: true, isPublished: true },
  });
  if (!course || !course.isPublished) return fail(reply, 404, 'Course not found');

  const [priceRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT bundle_price, bundle_course_ids, access_duration_days FROM courses WHERE id = $1::uuid`, courseId,
  );
  const bundlePrice = priceRow?.bundle_price != null ? Number(priceRow.bundle_price) : null;
  if (bundlePrice == null || bundlePrice <= 0) return fail(reply, 400, 'BUNDLE_PRICE_NOT_CONFIGURED');

  const bundleCourseIds: string[] = (() => {
    const raw = priceRow?.bundle_course_ids;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try { return JSON.parse(raw); } catch { return []; }
  })();
  const allCourseIds = [...new Set([courseId, ...bundleCourseIds])];

  // Expire stale pending bundle orders
  await request.server.prisma.$executeRawUnsafe(
    `UPDATE course_payments SET status='expired', updated_at=NOW()
     WHERE member_id = $1::uuid AND course_id = $2::uuid
       AND status = 'pending' AND method = 'razorpay' AND payment_type = 'bundle'
       AND created_at < NOW() - INTERVAL '15 minutes'`,
    memberId, courseId,
  ).catch(() => {});

  const existingPending = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, razorpay_order_id FROM course_payments
     WHERE member_id = $1::uuid AND course_id = $2::uuid AND status = 'pending'
       AND method = 'razorpay' AND payment_type = 'bundle'
       AND created_at > NOW() - INTERVAL '14 minutes'
     ORDER BY created_at DESC LIMIT 1`,
    memberId, courseId,
  ).catch(() => [] as any[]);

  if (existingPending[0]?.razorpay_order_id) {
    return ok(reply, {
      orderId: existingPending[0].razorpay_order_id,
      amount: Math.round(bundlePrice * 100),
      currency: 'INR',
      keyId: env.RAZORPAY_KEY_ID,
      paymentRecordId: existingPending[0].id,
    });
  }

  let rzpOrder: any;
  try {
    rzpOrder = await getRazorpay().orders.create({
      amount: Math.round(bundlePrice * 100),
      currency: 'INR',
      receipt: `tbt-bundle-${courseId.slice(0, 8)}-${Date.now()}`,
      notes: { courseId, memberId, paymentType: 'bundle' },
    });
  } catch {
    return fail(reply, 500, 'ORDER_CREATE_FAILED');
  }

  const [paymentRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO course_payments (id, member_id, course_id, amount, currency, method, status, razorpay_order_id, payment_type, bundle_data)
     VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, 'INR', 'razorpay', 'pending', $4, 'bundle', $5::jsonb)
     RETURNING id`,
    memberId, courseId, bundlePrice, rzpOrder.id, JSON.stringify({ courseIds: allCourseIds }),
  );

  return ok(reply, {
    orderId: rzpOrder.id,
    amount: Math.round(bundlePrice * 100),
    currency: 'INR',
    keyId: env.RAZORPAY_KEY_ID,
    paymentRecordId: paymentRow.id,
  });
}

// POST /api/user/courses/:id/razorpay/bundle-verify
export async function verifyBundlePaymentHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature, paymentRecordId } = request.body as any;
  const redis = (request.server as any).redis ?? null;

  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return fail(reply, 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  const [paymentRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, status, bundle_data, razorpay_order_id FROM course_payments WHERE id = $1::uuid AND member_id = $2::uuid AND course_id = $3::uuid`,
    paymentRecordId, memberId, courseId,
  ).catch(() => [] as any[]);

  if (!paymentRow) return fail(reply, 404, 'Payment record not found');
  return completePackagePayment(request, reply, {
    paymentRecordId, courseId, razorpayOrderId, razorpayPaymentId, razorpaySignature,
    alreadyCompleted: paymentRow.status === 'completed', redis, recordOrderId: paymentRow.razorpay_order_id ?? null,
  });
}

/**
 * "All Packages" price for a mini course: its own all_access_price override if set,
 * otherwise the global site_configs.all_packages_price. null = All Packages not on sale.
 */
async function resolveAllPackagesPrice(prisma: any, courseOverride: unknown): Promise<number | null> {
  if (courseOverride != null && Number(courseOverride) > 0) return Number(courseOverride);
  const rows = await prisma.$queryRawUnsafe(
    `SELECT all_packages_price FROM site_configs ORDER BY created_at ASC LIMIT 1`,
  ).catch(() => []) as { all_packages_price: unknown }[];
  const global = rows[0]?.all_packages_price;
  return global != null && Number(global) > 0 ? Number(global) : null;
}

// POST /api/user/courses/:id/razorpay/all-access-order
export async function createAllAccessOrderHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;

  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return fail(reply, 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  const [priceRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT all_access_price, COALESCE(course_type, 'mentorship') AS course_type FROM courses WHERE id = $1::uuid`, courseId,
  );
  // Same price the course page shows: the course's own override, else the global price (mini courses).
  const allAccessPrice = priceRow?.course_type === 'mini_course'
    ? await resolveAllPackagesPrice(request.server.prisma, priceRow?.all_access_price)
    : (priceRow?.all_access_price != null ? Number(priceRow.all_access_price) : null);
  if (allAccessPrice == null || allAccessPrice <= 0) return fail(reply, 400, 'ALL_ACCESS_PRICE_NOT_CONFIGURED');

  // Expire stale pending all-access orders
  await request.server.prisma.$executeRawUnsafe(
    `UPDATE course_payments SET status='expired', updated_at=NOW()
     WHERE member_id = $1::uuid AND course_id = $2::uuid
       AND status = 'pending' AND method = 'razorpay' AND payment_type = 'all_access'
       AND created_at < NOW() - INTERVAL '15 minutes'`,
    memberId, courseId,
  ).catch(() => {});

  const existingPending = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, razorpay_order_id FROM course_payments
     WHERE member_id = $1::uuid AND course_id = $2::uuid AND status = 'pending'
       AND method = 'razorpay' AND payment_type = 'all_access'
       AND created_at > NOW() - INTERVAL '14 minutes'
     ORDER BY created_at DESC LIMIT 1`,
    memberId, courseId,
  ).catch(() => [] as any[]);

  if (existingPending[0]?.razorpay_order_id) {
    return ok(reply, {
      orderId: existingPending[0].razorpay_order_id,
      amount: Math.round(allAccessPrice * 100),
      currency: 'INR',
      keyId: env.RAZORPAY_KEY_ID,
      paymentRecordId: existingPending[0].id,
    });
  }

  let rzpOrder: any;
  try {
    rzpOrder = await getRazorpay().orders.create({
      amount: Math.round(allAccessPrice * 100),
      currency: 'INR',
      receipt: `tbt-all-${courseId.slice(0, 8)}-${Date.now()}`,
      notes: { courseId, memberId, paymentType: 'all_access' },
    });
  } catch {
    return fail(reply, 500, 'ORDER_CREATE_FAILED');
  }

  const [paymentRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO course_payments (id, member_id, course_id, amount, currency, method, status, razorpay_order_id, payment_type)
     VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, 'INR', 'razorpay', 'pending', $4, 'all_access')
     RETURNING id`,
    memberId, courseId, allAccessPrice, rzpOrder.id,
  );

  return ok(reply, {
    orderId: rzpOrder.id,
    amount: Math.round(allAccessPrice * 100),
    currency: 'INR',
    keyId: env.RAZORPAY_KEY_ID,
    paymentRecordId: paymentRow.id,
  });
}

// POST /api/user/courses/:id/razorpay/all-access-verify
export async function verifyAllAccessPaymentHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id: courseId } = request.params as { id: string };
  const memberId = request.memberId!;
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature, paymentRecordId } = request.body as any;
  const redis = (request.server as any).redis ?? null;

  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return fail(reply, 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  const [paymentRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, status, razorpay_order_id FROM course_payments WHERE id = $1::uuid AND member_id = $2::uuid AND course_id = $3::uuid`,
    paymentRecordId, memberId, courseId,
  ).catch(() => [] as any[]);

  if (!paymentRow) return fail(reply, 404, 'Payment record not found');
  return completePackagePayment(request, reply, {
    paymentRecordId, courseId, razorpayOrderId, razorpayPaymentId, razorpaySignature,
    alreadyCompleted: paymentRow.status === 'completed', redis, recordOrderId: paymentRow.razorpay_order_id ?? null,
  });
}

/**
 * Shared tail of the Bundle / All Packages /verify handlers. Grants every course
 * the payment covers via grantPaymentAccess. If the Razorpay webhook already
 * completed the payment, this repairs any course it missed instead of returning
 * early (the webhook used to grant only the anchor course).
 */
async function completePackagePayment(
  request: FastifyRequest,
  reply: FastifyReply,
  p: {
    paymentRecordId: string; courseId: string;
    razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string;
    alreadyCompleted: boolean; redis: any; recordOrderId: string | null;
  },
) {
  if (!p.alreadyCompleted) {
    // Same receipt rules as the single-course verify: this record's own order only.
    const mismatch = receiptMismatch({ razorpay_order_id: p.recordOrderId }, p);
    if (mismatch) {
      if (mismatch === 'ORDER_MISMATCH') request.log.warn({ paymentRecordId: p.paymentRecordId }, 'package verify: receipt for a different order refused');
      return fail(reply, 400, mismatch);
    }
    if (!verifyPaymentSignature(p.razorpayOrderId, p.razorpayPaymentId, p.razorpaySignature)) {
      return fail(reply, 400, 'SIGNATURE_INVALID');
    }
    if (await paymentUsedElsewhere(request.server.prisma, p.razorpayPaymentId, p.paymentRecordId)) {
      request.log.warn({ paymentRecordId: p.paymentRecordId }, 'package verify: payment id already used for another purchase');
      return fail(reply, 409, 'PAYMENT_ALREADY_USED');
    }
  }
  const payment = await loadPaymentForGrant(request.server.prisma, p.paymentRecordId);
  if (!payment) return fail(reply, 404, 'Payment record not found');

  const result = await grantPaymentAccess({
    prisma: request.server.prisma,
    io: (request.server as any).io ?? null,
    redis: p.redis,
    payment,
    razorpayPaymentId: p.alreadyCompleted ? undefined : p.razorpayPaymentId,
    razorpaySignature: p.alreadyCompleted ? undefined : p.razorpaySignature,
    mode: p.alreadyCompleted ? 'repair' : 'complete',
    log: request.log,
  });
  if (result.failed.length) {
    return fail(reply, 500, 'Payment received but some course access could not be granted. Please contact support.');
  }
  return ok(reply, { accessGranted: true, courseId: p.courseId, courseIds: result.courseIds });
}

// POST /api/user/courses/razorpay/webhook — unauthenticated, raw body required
export async function razorpayWebhookHandler(request: FastifyRequest, reply: FastifyReply) {
  // If webhook secret isn't configured, acknowledge without processing so
  // Razorpay doesn't retry endlessly. The client-side /verify path is the
  // primary grant mechanism; webhook is the edge-case fallback.
  if (!env.RAZORPAY_WEBHOOK_SECRET) {
    return reply.send({ ok: true });
  }

  const signature = (request.headers as any)['x-razorpay-signature'] as string | undefined;
  if (!signature) return reply.status(400).send({ ok: false });

  const rawBody = (request as any).rawBody as string | undefined;
  if (!rawBody) return reply.status(400).send({ ok: false });

  if (!verifyWebhookSignature(rawBody, signature)) {
    return reply.status(400).send({ ok: false });
  }

  let body: any;
  try { body = JSON.parse(rawBody); } catch { return reply.status(400).send({ ok: false }); }

  // Extra Lifeline orders are handled first (lifelinePurchase.ts) — they never
  // exist in course_payments; anything else falls through to the course logic below.
  const lifeline = await handleLifelineWebhookEvent(request.server.prisma, body, request.log);
  if (lifeline) return reply.status(lifeline.status).send(lifeline.payload);

  // AI credit orders (lib/aiCredits.ts) — also never in course_payments.
  const aiCredit = await handleAiCreditWebhookEvent(request.server.prisma as any, body, request.log);
  if (aiCredit) return reply.status(aiCredit.status).send(aiCredit.payload);

  if (body.event === 'payment.failed') {
    const failedOrderId: string | undefined = body?.payload?.payment?.entity?.order_id;
    if (failedOrderId) {
      // A failed coin payment never credits coins; a later successful attempt on
      // the same order can still be captured and credited.
      await request.server.prisma.$executeRawUnsafe(
        `UPDATE coin_orders SET status = 'failed', failure_reason = $2
         WHERE razorpay_order_id = $1 AND status = 'created'`,
        failedOrderId, String(body?.payload?.payment?.entity?.error_description ?? 'payment.failed').slice(0, 500),
      ).catch(() => {});
      await request.server.prisma.$executeRawUnsafe(
        `UPDATE course_payments SET status='failed', updated_at=NOW()
         WHERE razorpay_order_id = $1 AND method = 'razorpay' AND status = 'pending'`,
        failedOrderId,
      ).catch(() => {});
    }
    return reply.send({ ok: true });
  }

  // RZ-03 — refund.processed: store Razorpay refund ID + amount on the payment row
  if (body.event === 'refund.processed') {
    const entity = body?.payload?.refund?.entity ?? body?.payload?.payment?.entity ?? {};
    const rzpRefundId: string | undefined = entity.id;
    const rzpPaymentId: string | undefined = entity.payment_id ?? body?.payload?.payment?.entity?.id;
    const refundAmountPaise: number | undefined = entity.amount;
    if (rzpRefundId && rzpPaymentId) {
      await request.server.prisma.$executeRawUnsafe(
        `UPDATE course_payments
         SET status='refunded', razorpay_refund_id=$1,
             refunded_amount=COALESCE($2::numeric / 100, amount), updated_at=NOW()
         WHERE razorpay_payment_id = $3 AND method = 'razorpay'`,
        rzpRefundId,
        refundAmountPaise != null ? String(refundAmountPaise) : null,
        rzpPaymentId,
      ).catch(() => {});
    }
    return reply.send({ ok: true });
  }

  // RZ-03 — refund.failed: notify admins so they can retry
  if (body.event === 'refund.failed') {
    const entity = body?.payload?.refund?.entity ?? {};
    void createAdminNotification(request.server.prisma, {
      title: 'Razorpay Refund Failed',
      body: `Refund for payment ${entity?.payment_id ?? 'unknown'} failed on Razorpay. Check the Razorpay dashboard.`,
      type: 'course_access_request',
      metadata: { paymentId: entity?.payment_id, refundId: entity?.id },
    }).catch(() => {});
    return reply.send({ ok: true });
  }

  if (body.event !== 'payment.captured') return reply.send({ ok: true });

  const rzpOrderId: string | undefined = body?.payload?.payment?.entity?.order_id;
  if (!rzpOrderId) return reply.send({ ok: true });

  // TBT coin order — credited once even if /verify also ran (or never ran).
  const coinResult = await creditCoinOrder(request.server.prisma as any, {
    razorpayOrderId: rzpOrderId,
    razorpayPaymentId: String(body?.payload?.payment?.entity?.id ?? ''),
    amountPaise: Number(body?.payload?.payment?.entity?.amount),
  }).catch((err) => {
    request.log.error({ err, rzpOrderId }, 'coin order webhook credit failed');
    return { status: 'error' as const };
  });
  if (coinResult.status === 'amount_mismatch') {
    request.log.error({ rzpOrderId }, 'coin order webhook amount mismatch — not credited');
  }
  if (coinResult.status === 'credited') {
    void invalidateCache((request.server as any).redis ?? null, `me:${coinResult.memberId}`);
  }
  // A database error is answered 500 so Razorpay retries the event later.
  if (coinResult.status === 'error') return reply.status(500).send({ ok: false });
  if (coinResult.status !== 'not_found') return reply.send({ ok: true });

  // Calendar add-on orders (lib/plannerData.ts) — never in course_payments.
  const plannerPaid = await handlePlannerWebhookEvent(request.server, body);
  if (plannerPaid) return reply.status(plannerPaid.status).send(plannerPaid.payload);

  const [paymentRow] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT cp.id, cp.status, cp.member_id, cp.course_id
     FROM course_payments cp
     WHERE cp.razorpay_order_id = $1 AND cp.method = 'razorpay'
     LIMIT 1`,
    rzpOrderId,
  ).catch(() => [] as any[]);

  if (!paymentRow) return reply.send({ ok: true });

  // Grant everything the payment covers — a Bundle / All Packages order unlocks
  // more than its anchor course. Already completed (verify ran first) → repair only.
  const payment = await loadPaymentForGrant(request.server.prisma, paymentRow.id).catch(() => null);
  if (!payment) return reply.send({ ok: true });
  const rzpPaymentId: string = body?.payload?.payment?.entity?.id ?? '';
  const result = await grantPaymentAccess({
    prisma: request.server.prisma,
    io: (request.server as any).io ?? null,
    redis: (request.server as any).redis ?? null,
    payment,
    razorpayPaymentId: rzpPaymentId || undefined,
    mode: paymentRow.status === 'completed' ? 'repair' : 'complete',
    log: request.log,
  }).catch((err) => {
    request.log.error({ err, paymentId: paymentRow.id }, 'webhook course grant failed');
    return null;
  });
  // A failed grant is answered 500 so Razorpay retries the event later.
  if (!result || result.failed.length) return reply.status(500).send({ ok: false });

  return reply.send({ ok: true });
}

// ── TBT Coin Purchase via Razorpay ────────────────────────────────────────────

async function loadActiveCoinPackages(request: FastifyRequest): Promise<CoinPackage[]> {
  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, label, coins, price_inr FROM coin_packages WHERE is_active = TRUE ORDER BY sort_order ASC, price_inr ASC`,
  );
  return rows.map(mapCoinPackage);
}

// GET /api/user/coins/balance — the member's spendable TBT coins: the same
// ledger sum (loadCoinBalance) every coin spend checks against. Own record only.
export async function getCoinBalanceHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    return ok(reply, { balance: await loadCoinBalance(request.server.prisma, request.memberId!) });
  } catch (err) {
    request.log.error({ err }, 'coin balance read failed');
    return fail(reply, 503, 'Could not load your coin balance');
  }
}

// GET /api/user/coins/packages — admin packages, or the original package when none are set up.
export async function listCoinPackagesHandler(request: FastifyRequest, reply: FastifyReply) {
  const packages = await loadActiveCoinPackages(request);
  return ok(reply, {
    packages: packages.length ? packages : [legacyCoinPackage()],
    purchaseAvailable: coinPurchaseAvailable(),
  });
}

// POST /api/user/coins/razorpay/create-order — body { packageId? }; no packageId = the original package.
export async function createCoinOrderHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return fail(reply, 503, 'RAZORPAY_NOT_CONFIGURED');
  }
  const { packageId } = (request.body ?? {}) as { packageId?: unknown };
  let pkg: CoinPackage = legacyCoinPackage();
  if (packageId != null) {
    if (typeof packageId !== 'string' || !UUID_RE.test(packageId)) return fail(reply, 404, 'PACKAGE_NOT_FOUND');
    const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, label, coins, price_inr FROM coin_packages WHERE id = $1::uuid AND is_active = TRUE`, packageId,
    );
    if (!rows[0]) return fail(reply, 404, 'PACKAGE_NOT_FOUND');
    pkg = mapCoinPackage(rows[0]);
  }
  const amountPaise = rupeesToPaise(pkg.priceInr);

  let rzpOrder: any;
  try {
    rzpOrder = await getRazorpay().orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: `tbt-coins-${memberId.slice(0, 8)}-${Date.now()}`,
      notes: { memberId, type: 'coin_purchase', coins: String(pkg.coins), packageId: pkg.id ?? '' },
    });
  } catch {
    return fail(reply, 500, 'ORDER_CREATE_FAILED');
  }
  // The coins and amount are fixed here; /verify and the webhook read them back from this row.
  try {
    await request.server.prisma.$executeRawUnsafe(
      `INSERT INTO coin_orders (member_id, razorpay_order_id, package_id, coins, amount_paise, currency)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5, 'INR')`,
      memberId, rzpOrder.id, pkg.id, pkg.coins, amountPaise,
    );
  } catch (err) {
    request.log.error({ err }, 'coin order record failed');
    return fail(reply, 500, 'ORDER_CREATE_FAILED');
  }
  return ok(reply, {
    orderId: rzpOrder.id,
    amount: amountPaise,
    currency: 'INR',
    keyId: env.RAZORPAY_KEY_ID,
    coins: pkg.coins,
    packageId: pkg.id,
  });
}

// POST /api/user/coins/razorpay/verify
export async function verifyCoinPaymentHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = (request.body ?? {}) as any;
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return fail(reply, 503, 'RAZORPAY_NOT_CONFIGURED');
  }
  if (
    typeof razorpayOrderId !== 'string' || typeof razorpayPaymentId !== 'string' || typeof razorpaySignature !== 'string' ||
    !verifyPaymentSignature(razorpayOrderId, razorpayPaymentId, razorpaySignature)
  ) {
    return fail(reply, 400, 'SIGNATURE_INVALID');
  }

  const prisma = request.server.prisma as any;
  let result = await creditCoinOrder(prisma, { razorpayOrderId, razorpayPaymentId, memberId });
  if (result.status === 'not_found') {
    // An order created before coin_orders existed: accept it only if Razorpay's
    // record says it is this member's coin order at the original price.
    let rzpOrder: any = null;
    try { rzpOrder = await getRazorpay().orders.fetch(razorpayOrderId); } catch { rzpOrder = null; }
    if (isLegacyCoinOrderFor(rzpOrder, memberId)) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO coin_orders (member_id, razorpay_order_id, coins, amount_paise, currency)
         VALUES ($1::uuid, $2, $3, $4, 'INR') ON CONFLICT (razorpay_order_id) DO NOTHING`,
        memberId, razorpayOrderId, LEGACY_COIN_PACKAGE.coins, rupeesToPaise(LEGACY_COIN_PACKAGE.priceInr),
      );
      result = await creditCoinOrder(prisma, { razorpayOrderId, razorpayPaymentId, memberId });
    }
  }
  if (result.status === 'not_found') return fail(reply, 404, 'ORDER_NOT_FOUND');
  if (result.status === 'amount_mismatch') return fail(reply, 409, 'AMOUNT_MISMATCH');

  const credited = result.status === 'credited';
  if (credited) await invalidateCache((request.server as any).redis ?? null, `me:${memberId}`);
  const balance = await loadCoinBalance(request.server.prisma, memberId);
  return ok(reply, {
    coinsAdded: credited ? result.coins : 0,
    totalCoins: balance,
    alreadyProcessed: !credited,
  });
}

// ── MP-03/04: Mentorship Dashboard ───────────────────────────────────────────

/** ISO week + year for a given UTC Date (IST offset +5:30). */
function isoWeekPartsForDate(utcNow: Date): { isoWeek: number; isoYear: number } {
  // Shift to IST
  const ist = new Date(utcNow.getTime() + 5.5 * 60 * 60 * 1000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
  const dayNum = (d.getUTCDay() + 6) % 7; // Mon=0
  d.setUTCDate(d.getUTCDate() - dayNum + 3); // nearest Thursday
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const firstThursdayDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstThursdayDay + 3);
  const isoWeek = 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 86400 * 1000));
  return { isoWeek, isoYear: d.getUTCFullYear() };
}

// ── Mentorship module selection ──────────────────────────────────────────────
// GET/PUT /api/user/mentorship/modules — the member's own onboarding choice of
// mentorship modules (lib/mentorshipModules.ts). Always scoped to
// request.memberId; there is no member-id parameter to tamper with.

async function buildMentorshipModulesPayload(request: FastifyRequest) {
  const redis = request.server.redis ?? null;
  const [access, options] = await Promise.all([
    loadMemberModuleAccess(request.server.prisma, redis, request.memberId!),
    loadActiveModuleOptions(request.server.prisma, redis),
  ]);
  return {
    selection: access.selection,
    effective: access.effective,
    selectionRequired: access.selectionRequired,
    options: options.filter((o) => access.selectable.includes(o.moduleName)),
  };
}

export async function getMentorshipModulesHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    return ok(reply, await buildMentorshipModulesPayload(request));
  } catch (err) {
    request.log.error({ err }, 'mentorship modules read failed');
    return fail(reply, 503, 'Could not load your mentorship modules');
  }
}

export async function updateMentorshipModulesHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const redis = request.server.redis ?? null;
  const { modules } = (request.body ?? {}) as { modules?: unknown };

  let selectable: string[];
  try {
    selectable = (await loadMemberModuleAccess(request.server.prisma, redis, memberId)).selectable;
  } catch (err) {
    request.log.error({ err }, 'mentorship modules lookup failed');
    return fail(reply, 503, 'Could not load your mentorship modules');
  }

  const result = validateModuleSelection(modules, selectable);
  if (!result.ok) return fail(reply, 400, result.error);

  // A database failure must not surface as a bare 500 ("Internal Server Error"
  // at onboarding step 2): log the real cause, tell the member to retry. Their
  // selection stays on screen; saving again is idempotent.
  const SAVE_FAILED = "We couldn't save your mentorship selection right now. Please try again in a moment.";
  try {
    await saveMemberModuleSelection(request.server.prisma, memberId, result.modules);
  } catch (err) {
    request.log.error({ err, memberId }, 'mentorship modules save failed');
    return fail(reply, 503, SAVE_FAILED);
  }
  await invalidateMemberModuleAccess(redis, memberId).catch(() => {});
  void invalidateCache(redis, `me:${memberId}`);

  try {
    return ok(reply, await buildMentorshipModulesPayload(request));
  } catch (err) {
    request.log.error({ err, memberId }, 'mentorship modules reload after save failed');
    return fail(reply, 503, SAVE_FAILED);
  }
}

export async function getMentorshipStatsHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const redis = (request.server as any).redis ?? null;

  const result = await cacheGetOrCompute(
    redis,
    `mentorship:stats:${memberId}`,
    60,
    async () => {
      const prisma = request.server.prisma;

      // Resolve member's batch
      const member = await prisma.member.findUnique({
        where: { id: memberId },
        select: { batchId: true },
      });

      const batchId = member?.batchId ?? null;

      // Core queries in parallel
      const [
        timeRows,
        episodeCountRows,
        completedEpRows,
        taskRows,
        rankRows,
        streakRow,
        batchData,
        settingsRows,
        weeklyFbRows,
      ] = await Promise.all([
        // Q1: today's active minutes from the heartbeat-based bitset tracker.
        // member_daily_activity stores a 1440-bit string (one bit per minute of the
        // day); counting set bits gives accurate on-platform time, not cumulative
        // video-watched seconds.
        prisma.$queryRawUnsafe<any[]>(
          `SELECT COALESCE(length(replace(active_bits::text, '0', ''))::int, 0) AS active_minutes
           FROM member_daily_activity
           WHERE member_id = $1::uuid AND activity_date = ${ACTIVITY_DATE_SQL}`,
          memberId,
        ).catch(() => [{ active_minutes: 0 }]),

        // Q2: total enrolled episodes across all enrolled courses
        prisma.$queryRawUnsafe<any[]>(
          `SELECT COUNT(ce.id)::int AS cnt
           FROM course_episodes ce
           JOIN course_enrollments enr ON enr.course_id = ce.course_id
           WHERE enr.member_id = $1::uuid`,
          memberId,
        ).catch(() => [{ cnt: 0 }]),

        // Q3: completed episodes
        prisma.$queryRawUnsafe<any[]>(
          `SELECT COUNT(*)::int AS cnt FROM member_episode_progress
           WHERE member_id = $1::uuid AND is_completed = true`,
          memberId,
        ).catch(() => [{ cnt: 0 }]),

        // Q4: task stats — batch-inline tasks + program tasks for the batch's program.
        // Uses a JOIN to pick up program_id without a separate query.
        batchId
          ? prisma.$queryRawUnsafe<any[]>(
              `SELECT
                 COUNT(DISTINCT t.id)::int AS total_tasks,
                 COUNT(DISTINCT ts.task_id) FILTER (WHERE ts.status = 'approved')::int AS completed_tasks
               FROM tasks t
               LEFT JOIN task_submissions ts ON ts.task_id = t.id AND ts.member_id = $1::uuid
               LEFT JOIN batches b ON b.id = $2::uuid
               WHERE (
                 t.batch_id = $2::uuid
                 OR (t.program_id = b.program_id AND t.batch_id IS NULL AND b.program_id IS NOT NULL)
               ) AND t.is_active = true`,
              memberId, batchId,
            ).catch(() => [{ total_tasks: 0, completed_tasks: 0 }])
          : Promise.resolve([{ total_tasks: 0, completed_tasks: 0 }]),

        // Q5: leaderboard rank (best-effort — timeout guard via catch)
        prisma.$queryRawUnsafe<any[]>(
          `WITH ranked AS (
             SELECT member_id, RANK() OVER (ORDER BY SUM(points) DESC) AS rk
             FROM tbt_activity_log GROUP BY member_id
           ) SELECT rk::int AS rk FROM ranked WHERE member_id = $1::uuid LIMIT 1`,
          memberId,
        ).catch(() => []),

        // Q6: the member's streak — same definition as the navbar (loadStreakSummary)
        // (uncached: this whole result is already cached under mentorship:stats:)
        computeMemberStreak(prisma, memberId).catch(() => null),

        // Q7: batch details (name, startedAt, totalDays)
        batchId
          ? prisma.batch.findUnique({
              where: { id: batchId },
              select: { name: true, startsAt: true, snapshotDays: true, program: { select: { name: true, durationDays: true } } },
            }).catch(() => null)
          : Promise.resolve(null),

        // Q8: extended days from member_batch_settings
        batchId
          ? prisma.$queryRawUnsafe<any[]>(
              `SELECT extended_days FROM member_batch_settings WHERE batch_id=$1::uuid AND member_id=$2::uuid LIMIT 1`,
              batchId, memberId,
            ).catch(() => [])
          : Promise.resolve([]),

        // Q9: weekly report submitted for current ISO week
        // (week_number is weeks-since-enrollment, not the ISO week, so match on submit time
        // in the current IST week — the same rule as the mandatory-report gate.)
        prisma.$queryRawUnsafe<any[]>(
          `SELECT id FROM course_weekly_feedback WHERE member_id = $1::uuid AND submitted_at >= $2 LIMIT 1`,
          memberId, istWeekStart(new Date()),
        ).catch(() => []),
      ]);

      const dailyTimeSpentHrs = Number(timeRows[0]?.active_minutes ?? 0) / 60;
      const totalEpisodes = Number(episodeCountRows[0]?.cnt ?? 0);
      const completedEpisodes = Number(completedEpRows[0]?.cnt ?? 0);
      const tasksTotal = Number(taskRows[0]?.total_tasks ?? 0);
      const tasksCompleted = Number(taskRows[0]?.completed_tasks ?? 0);
      const leaderboardRank = rankRows[0]?.rk ? Number(rankRows[0].rk) : null;
      const streakDays = Number((streakRow as any)?.currentStreak ?? 0);
      const weeklyReportSubmitted = weeklyFbRows.length > 0;

      // Days elapsed — compare IST date strings so midnight rollover is always correct.
      let daysElapsed = 0;
      if (batchData && (batchData as any).startsAt) {
        const startDay = localDayKey(new Date((batchData as any).startsAt), PROGRAM_TZ);
        const todayDay = localDayKey(new Date(), PROGRAM_TZ);
        daysElapsed = Math.max(0, Math.floor(
          (new Date(`${todayDay}T00:00:00Z`).getTime() - new Date(`${startDay}T00:00:00Z`).getTime()) / (86400 * 1000)
        ));
      }

      const baseDays = (batchData as any)?.snapshotDays ?? (batchData as any)?.program?.durationDays ?? 90;
      const extendedDays = (settingsRows[0] as any)?.extended_days ?? 0;
      const totalDays = baseDays + extendedDays;
      const programName = (batchData as any)?.program?.name ?? (batchData as any)?.name ?? null;

      // Tier Access = distinct qualifying activity days inside the program window
      // [batch start, start + totalDays) on the program calendar, capped at
      // totalDays (lib/activityDays.ts). Same ledger + sources as the navbar streak,
      // so both move together; days with no ledger row are never inferred.
      let activeDays = 0;
      if (batchData && (batchData as any).startsAt) {
        await syncLegacyPointsToLedger(prisma, memberId).catch(() => {});
        const dayRows = await prisma.$queryRawUnsafe<{ activity_date: Date }[]>(
          `SELECT DISTINCT activity_date FROM tbt_activity_log
           WHERE member_id = $1::uuid AND source IN (${QUALIFYING_SOURCES_SQL})`,
          memberId,
        ).catch(() => [] as { activity_date: Date }[]);
        activeDays = computeTierActiveDays({
          activityDays: dayRows.map((r) => r.activity_date),
          programStartDay: localDayKey(new Date((batchData as any).startsAt), PROGRAM_TZ),
          totalDays,
        });
      }

      // Required program videos (lib/programVideoProgress.ts) — gates the Extra
      // Lifeline "+"; null when it can't be determined (the website then hides it).
      const programVideos = await loadProgramVideoProgress(prisma, redis, memberId, batchId);

      return {
        dailyTimeSpentHrs: Math.round(dailyTimeSpentHrs * 100) / 100,
        dailyTimeGoalHrs: 2.0,
        weeklyReportSubmitted,
        streakDays,
        totalEpisodes,
        completedEpisodes,
        tasksCompleted,
        tasksTotal,
        leaderboardRank,
        daysElapsed,
        activeDays,
        totalDays,
        programName,
        programVideos,
      };
    },
  );

  // Demo overlay after the cache (cached value stays real): streak, Tier Access
  // and task counters from the same demo history as the navbar and the graph.
  if (await isMentorshipDemoRequest(request)) {
    markDemo(reply);
    return ok(reply, demoStats(result as any, await buildDemoOverlay(request)));
  }
  return ok(reply, result);
}

export async function getMentorshipRevenueHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { isoWeek, isoYear } = isoWeekPartsForDate(new Date());

  if (await isMentorshipDemoRequest(request)) {
    markDemo(reply);
    return ok(reply, demoRevenue({ isoWeek, isoYear }));
  }

  const [rows, totalRows] = await Promise.all([
    request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM member_revenue_reports
       WHERE member_id = $1::uuid AND week_number = $2 AND year = $3 LIMIT 1`,
      memberId, isoWeek, isoYear,
    ).catch(() => []),
    request.server.prisma.$queryRawUnsafe<{ total: string | null }[]>(
      `SELECT SUM(revenue_generated)::text AS total FROM member_revenue_reports WHERE member_id = $1::uuid`,
      memberId,
    ).catch(() => [{ total: null }]),
  ]);

  const totalAllTime = totalRows[0]?.total != null ? Number(totalRows[0].total) : null;

  if (!rows.length) return ok(reply, {
    weekNumber:        isoWeek,
    year:              isoYear,
    totalAllTime,
    revenueGenerated:  null,
    revenuePrev:       null,
    numberOfOrders:    null,
    ordersPrev:        null,
    adBudgetSpent:     null,
    roas:              null,
    customerAcqCost:   null,
    organicLeads:      null,
    leadsPrev:         null,
    avgOrderValue:     null,
    rtoReturnsPercent: null,
    conversionRate:    null,
    platformBadge:     null,
    dailyRevenue:      null,
    dailyOrders:       null,
    updatedAt:         null,
  });

  const r = rows[0];
  return ok(reply, {
    weekNumber:          isoWeek,
    year:                isoYear,
    totalAllTime,
    revenueGenerated:    r.revenue_generated != null ? Number(r.revenue_generated) : null,
    revenuePrev:         r.revenue_prev != null ? Number(r.revenue_prev) : null,
    numberOfOrders:      r.number_of_orders != null ? Number(r.number_of_orders) : null,
    ordersPrev:          r.orders_prev != null ? Number(r.orders_prev) : null,
    adBudgetSpent:       r.ad_budget_spent != null ? Number(r.ad_budget_spent) : null,
    roas:                r.roas != null ? Number(r.roas) : null,
    customerAcqCost:     r.customer_acq_cost != null ? Number(r.customer_acq_cost) : null,
    organicLeads:        r.organic_leads != null ? Number(r.organic_leads) : null,
    leadsPrev:           r.leads_prev != null ? Number(r.leads_prev) : null,
    avgOrderValue:       r.avg_order_value != null ? Number(r.avg_order_value) : null,
    rtoReturnsPercent:   r.rto_returns_percent != null ? Number(r.rto_returns_percent) : null,
    conversionRate:      r.conversion_rate != null ? Number(r.conversion_rate) : null,
    platformBadge:       r.platform_badge ?? null,
    dailyRevenue:        r.daily_revenue ?? null,
    dailyOrders:         r.daily_orders ?? null,
    updatedAt:           r.updated_at ? new Date(r.updated_at).toISOString() : null,
  });
}

// GET /api/user/mentorship/revenue/history — read-only: every week the member
// saved (oldest first), for the dashboard chart's Weekly / Monthly / Yearly /
// Overall views. Same table and figures as GET /mentorship/revenue.
export async function getMentorshipRevenueHistoryHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { isoWeek, isoYear } = isoWeekPartsForDate(new Date());
  const currentWeek = { weekNumber: isoWeek, year: isoYear };

  if (await isMentorshipDemoRequest(request)) {
    markDemo(reply);
    const d = demoRevenue({ isoWeek, isoYear });
    return ok(reply, { currentWeek, weeks: [{
      weekNumber: d.weekNumber, year: d.year, revenueGenerated: d.revenueGenerated, numberOfOrders: d.numberOfOrders,
      dailyRevenue: d.dailyRevenue, dailyOrders: d.dailyOrders,
    }] });
  }

  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT week_number, year, revenue_generated, number_of_orders, daily_revenue, daily_orders
     FROM member_revenue_reports WHERE member_id = $1::uuid
     ORDER BY year ASC, week_number ASC`,
    memberId,
  );
  return ok(reply, {
    currentWeek,
    weeks: rows.map((r) => ({
      weekNumber:       Number(r.week_number),
      year:             Number(r.year),
      revenueGenerated: r.revenue_generated != null ? Number(r.revenue_generated) : null,
      numberOfOrders:   r.number_of_orders != null ? Number(r.number_of_orders) : null,
      dailyRevenue:     r.daily_revenue ?? null,
      dailyOrders:      r.daily_orders ?? null,
    })),
  });
}

export async function upsertMentorshipRevenueHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { isoWeek, isoYear } = isoWeekPartsForDate(new Date());
  const body = request.body as Record<string, any>;

  // Demo mode never writes — the member's real revenue rows stay untouched.
  if (await isMentorshipDemoRequest(request)) {
    markDemo(reply);
    return ok(reply, demoRevenue({ isoWeek, isoYear }));
  }

  const dailyRevenue = Array.isArray(body.dailyRevenue) ? JSON.stringify(body.dailyRevenue) : null;
  const dailyOrders  = Array.isArray(body.dailyOrders)  ? JSON.stringify(body.dailyOrders)  : null;

  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO member_revenue_reports
       (member_id, week_number, year,
        revenue_generated, revenue_prev, number_of_orders, orders_prev,
        ad_budget_spent, roas, customer_acq_cost, organic_leads, leads_prev, avg_order_value,
        rto_returns_percent, conversion_rate, platform_badge, daily_revenue, daily_orders,
        updated_at)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb, $18::jsonb, now())
     ON CONFLICT (member_id, week_number, year) DO UPDATE SET
       revenue_generated   = EXCLUDED.revenue_generated,
       revenue_prev        = EXCLUDED.revenue_prev,
       number_of_orders    = EXCLUDED.number_of_orders,
       orders_prev         = EXCLUDED.orders_prev,
       ad_budget_spent     = EXCLUDED.ad_budget_spent,
       roas                = EXCLUDED.roas,
       customer_acq_cost   = EXCLUDED.customer_acq_cost,
       organic_leads       = EXCLUDED.organic_leads,
       leads_prev          = EXCLUDED.leads_prev,
       avg_order_value     = EXCLUDED.avg_order_value,
       rto_returns_percent = EXCLUDED.rto_returns_percent,
       conversion_rate     = EXCLUDED.conversion_rate,
       platform_badge      = EXCLUDED.platform_badge,
       daily_revenue       = EXCLUDED.daily_revenue,
       daily_orders        = EXCLUDED.daily_orders,
       updated_at          = now()
     RETURNING *`,
    memberId, isoWeek, isoYear,
    body.revenueGenerated ?? null,
    body.revenuePrev ?? null,
    body.numberOfOrders ?? null,
    body.ordersPrev ?? null,
    body.adBudgetSpent ?? null,
    body.roas ?? null,
    body.customerAcqCost ?? null,
    body.organicLeads ?? null,
    body.leadsPrev ?? null,
    body.avgOrderValue ?? null,
    body.rtoReturnsPercent ?? null,
    body.conversionRate ?? null,
    body.platformBadge ?? null,
    dailyRevenue,
    dailyOrders,
  );

  // Revenue milestones on the Weekly Activity Graph are computed from these
  // figures: refresh this member's graph on their other open tabs/devices.
  void notifyWeeklyGraphChanged(request.server, { memberIds: [memberId] }, 'revenue_updated');

  const r = rows[0];
  return ok(reply, {
    weekNumber:          isoWeek,
    year:                isoYear,
    revenueGenerated:    r.revenue_generated != null ? Number(r.revenue_generated) : null,
    revenuePrev:         r.revenue_prev != null ? Number(r.revenue_prev) : null,
    numberOfOrders:      r.number_of_orders != null ? Number(r.number_of_orders) : null,
    ordersPrev:          r.orders_prev != null ? Number(r.orders_prev) : null,
    adBudgetSpent:       r.ad_budget_spent != null ? Number(r.ad_budget_spent) : null,
    roas:                r.roas != null ? Number(r.roas) : null,
    customerAcqCost:     r.customer_acq_cost != null ? Number(r.customer_acq_cost) : null,
    organicLeads:        r.organic_leads != null ? Number(r.organic_leads) : null,
    leadsPrev:           r.leads_prev != null ? Number(r.leads_prev) : null,
    avgOrderValue:       r.avg_order_value != null ? Number(r.avg_order_value) : null,
    rtoReturnsPercent:   r.rto_returns_percent != null ? Number(r.rto_returns_percent) : null,
    conversionRate:      r.conversion_rate != null ? Number(r.conversion_rate) : null,
    platformBadge:       r.platform_badge ?? null,
    dailyRevenue:        r.daily_revenue ?? null,
    dailyOrders:         r.daily_orders ?? null,
    updatedAt:           r.updated_at ? new Date(r.updated_at).toISOString() : null,
  });
}

export async function getMentorshipSocialHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { isoWeek, isoYear } = isoWeekPartsForDate(new Date());

  if (await isMentorshipDemoRequest(request)) {
    markDemo(reply);
    return ok(reply, demoSocial({ isoWeek, isoYear }));
  }

  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT * FROM member_social_reports WHERE member_id = $1::uuid AND week_number = $2 AND year = $3 LIMIT 1`,
    memberId, isoWeek, isoYear,
  ).catch(() => []);

  if (!rows.length) return ok(reply, null);

  const r = rows[0];
  return ok(reply, {
    weekNumber:           isoWeek,
    year:                 isoYear,
    totalFollowers:       r.total_followers != null ? Number(r.total_followers) : null,
    followersPrev:        r.followers_prev != null ? Number(r.followers_prev) : null,
    videoViews:           r.video_views != null ? Number(r.video_views) : null,
    videoViewsPrev:       r.video_views_prev != null ? Number(r.video_views_prev) : null,
    contentUploads:       r.content_uploads != null ? Number(r.content_uploads) : null,
    contentUploadTarget:  r.content_upload_target != null ? Number(r.content_upload_target) : 7,
    interactions:         r.interactions != null ? Number(r.interactions) : null,
    interactionsPrev:     r.interactions_prev != null ? Number(r.interactions_prev) : null,
    dmLeads:              r.dm_leads != null ? Number(r.dm_leads) : null,
    bioLinkClicks:        r.bio_link_clicks != null ? Number(r.bio_link_clicks) : null,
    bioLinkClicksPrev:    r.bio_link_clicks_prev != null ? Number(r.bio_link_clicks_prev) : null,
    updatedAt:            r.updated_at ? new Date(r.updated_at).toISOString() : null,
    instagramAutoSync:    r.instagram_auto_sync === true,
  });
}

export async function upsertMentorshipSocialHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { isoWeek, isoYear } = isoWeekPartsForDate(new Date());
  const body = request.body as Record<string, number | null>;

  // Demo mode never writes — the member's real social rows stay untouched.
  if (await isMentorshipDemoRequest(request)) {
    markDemo(reply);
    return ok(reply, demoSocial({ isoWeek, isoYear }));
  }

  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO member_social_reports
       (member_id, week_number, year,
        total_followers, followers_prev, video_views, video_views_prev,
        content_uploads, content_upload_target, interactions, interactions_prev,
        dm_leads, bio_link_clicks, bio_link_clicks_prev, updated_at)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now())
     ON CONFLICT (member_id, week_number, year) DO UPDATE SET
       total_followers       = EXCLUDED.total_followers,
       followers_prev        = EXCLUDED.followers_prev,
       video_views           = EXCLUDED.video_views,
       video_views_prev      = EXCLUDED.video_views_prev,
       content_uploads       = EXCLUDED.content_uploads,
       content_upload_target = EXCLUDED.content_upload_target,
       interactions          = EXCLUDED.interactions,
       interactions_prev     = EXCLUDED.interactions_prev,
       dm_leads              = EXCLUDED.dm_leads,
       bio_link_clicks       = EXCLUDED.bio_link_clicks,
       bio_link_clicks_prev  = EXCLUDED.bio_link_clicks_prev,
       updated_at            = now()
     RETURNING *`,
    memberId, isoWeek, isoYear,
    body.totalFollowers ?? null,
    body.followersPrev ?? null,
    body.videoViews ?? null,
    body.videoViewsPrev ?? null,
    body.contentUploads ?? null,
    body.contentUploadTarget ?? 7,
    body.interactions ?? null,
    body.interactionsPrev ?? null,
    body.dmLeads ?? null,
    body.bioLinkClicks ?? null,
    body.bioLinkClicksPrev ?? null,
  );

  const r = rows[0];
  return ok(reply, {
    weekNumber:           isoWeek,
    year:                 isoYear,
    totalFollowers:       r.total_followers != null ? Number(r.total_followers) : null,
    followersPrev:        r.followers_prev != null ? Number(r.followers_prev) : null,
    videoViews:           r.video_views != null ? Number(r.video_views) : null,
    videoViewsPrev:       r.video_views_prev != null ? Number(r.video_views_prev) : null,
    contentUploads:       r.content_uploads != null ? Number(r.content_uploads) : null,
    contentUploadTarget:  r.content_upload_target != null ? Number(r.content_upload_target) : 7,
    interactions:         r.interactions != null ? Number(r.interactions) : null,
    interactionsPrev:     r.interactions_prev != null ? Number(r.interactions_prev) : null,
    dmLeads:              r.dm_leads != null ? Number(r.dm_leads) : null,
    bioLinkClicks:        r.bio_link_clicks != null ? Number(r.bio_link_clicks) : null,
    bioLinkClicksPrev:    r.bio_link_clicks_prev != null ? Number(r.bio_link_clicks_prev) : null,
    updatedAt:            r.updated_at ? new Date(r.updated_at).toISOString() : null,
  });
}

// ── Episode Form Submissions (member-facing) ──────────────────────────────────

export async function submitEpisodeFormHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id: episodeId } = request.params as any;
  const body = request.body as any;

  // Validate episode exists and belongs to a course the member has access to
  const epRows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT e.id, e.course_id, e.episode_form_config FROM course_episodes e WHERE e.id = $1::uuid`, episodeId,
  );
  if (!epRows[0]) return fail(reply, 404, 'Episode not found');
  const formCfg = epRows[0].episode_form_config;
  if (!formCfg?.enabled) return fail(reply, 400, 'This episode does not have a form');

  const courseId = epRows[0].course_id;
  const allowMultiple = formCfg.allowMultiple ?? false;

  if (!allowMultiple) {
    const existing = await request.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT id FROM episode_form_submissions WHERE episode_id = $1::uuid AND member_id = $2::uuid LIMIT 1`,
      episodeId, memberId,
    );
    if (existing.length > 0) return fail(reply, 409, 'You have already submitted this form');
  }

  const submissionData = typeof body.data === 'object' && body.data !== null ? body.data : {};
  const [row] = await request.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO episode_form_submissions (episode_id, member_id, course_id, data)
     VALUES ($1::uuid, $2::uuid, $3, $4::jsonb)
     RETURNING id, submitted_at`,
    episodeId, memberId, courseId, JSON.stringify(submissionData),
  );
  return reply.status(201).send({ success: true, data: { id: row.id, submittedAt: row.submitted_at }, error: null });
}

export async function getMyEpisodeFormSubmissionHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const { id: episodeId } = request.params as any;
  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, data, submitted_at FROM episode_form_submissions
     WHERE episode_id = $1::uuid AND member_id = $2::uuid
     ORDER BY submitted_at DESC LIMIT 1`,
    episodeId, memberId,
  );
  return reply.send({ success: true, data: rows[0] ? { id: rows[0].id, data: rows[0].data, submittedAt: rows[0].submitted_at } : null, error: null });
}

// ── Instagram OAuth ───────────────────────────────────────────────────────────

export async function getInstagramAuthUrlHandler(request: FastifyRequest, reply: FastifyReply) {
  if (!isInstagramConfigured()) {
    return reply.status(503).send({ success: false, error: 'Instagram integration not configured', data: null });
  }
  const memberId = request.memberId!;
  const stateJwt = (request.server as any).jwt.sign({ memberId, purpose: 'ig_oauth' }, { expiresIn: '10m' });
  const url = buildInstagramOAuthUrl(stateJwt);
  return reply.send({ success: true, data: { url }, error: null });
}

/** Unauthenticated — Meta redirects here after user authorises the app. */
export async function handleInstagramCallbackHandler(request: FastifyRequest, reply: FastifyReply) {
  const { code, state, error: oauthError } = request.query as Record<string, string>;
  const userWebUrl = (env as any).USER_WEB_URL ?? 'https://app.tamilbusinesstribe.com';

  if (oauthError) {
    return reply.redirect(`${userWebUrl}/courses?instagram=error&reason=${encodeURIComponent(oauthError)}`);
  }

  if (!code || !state) {
    return reply.redirect(`${userWebUrl}/courses?instagram=error&reason=missing_params`);
  }

  let memberId: string;
  try {
    const payload = (request.server as any).jwt.verify(state) as { memberId: string; purpose: string };
    if (payload.purpose !== 'ig_oauth') throw new Error('invalid_purpose');
    memberId = payload.memberId;
  } catch {
    return reply.redirect(`${userWebUrl}/courses?instagram=error&reason=invalid_state`);
  }

  try {
    const { token, expiresAt } = await exchangeCodeForLongLivedToken(code);
    const userInfo = await getInstagramUserInfo(token);

    await request.server.prisma.$executeRawUnsafe(
      `UPDATE members SET
         instagram_user_id = $1,
         instagram_username = $2,
         instagram_access_token = $3,
         instagram_token_expires_at = $4,
         instagram_synced_at = now()
       WHERE id = $5::uuid`,
      userInfo.igUserId,
      userInfo.username,
      token,
      expiresAt.toISOString(),
      memberId,
    );

    // Immediately sync current week's insights
    await syncInstagramInsightsForMember(request.server.prisma, memberId, userInfo.igUserId, token);

    return reply.redirect(`${userWebUrl}/courses?instagram=connected`);
  } catch (err: any) {
    const reason = encodeURIComponent(err?.message ?? 'sync_failed');
    return reply.redirect(`${userWebUrl}/courses?instagram=error&reason=${reason}`);
  }
}

export async function getInstagramStatusHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT instagram_user_id, instagram_username, instagram_access_token,
            instagram_token_expires_at, instagram_synced_at
     FROM members WHERE id = $1::uuid LIMIT 1`,
    memberId,
  );
  const r = rows[0];
  if (!r?.instagram_user_id) {
    return reply.send({ success: true, data: { connected: false, enabled: isInstagramConfigured() }, error: null });
  }
  return reply.send({
    success: true,
    data: {
      connected:  true,
      username:   r.instagram_username,
      syncedAt:   r.instagram_synced_at ? new Date(r.instagram_synced_at).toISOString() : null,
      expiresAt:  r.instagram_token_expires_at ? new Date(r.instagram_token_expires_at).toISOString() : null,
      enabled:    isInstagramConfigured(),
    },
    error: null,
  });
}

export async function disconnectInstagramHandler(request: FastifyRequest, reply: FastifyReply) {
  const memberId = request.memberId!;
  await request.server.prisma.$executeRawUnsafe(
    `UPDATE members SET
       instagram_user_id = NULL,
       instagram_username = NULL,
       instagram_access_token = NULL,
       instagram_token_expires_at = NULL,
       instagram_synced_at = NULL
     WHERE id = $1::uuid`,
    memberId,
  );
  return reply.send({ success: true, data: { disconnected: true }, error: null });
}

export async function syncInstagramNowHandler(request: FastifyRequest, reply: FastifyReply) {
  if (!isInstagramConfigured()) {
    return reply.status(503).send({ success: false, error: 'Instagram integration not configured', data: null });
  }
  const memberId = request.memberId!;
  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT instagram_user_id, instagram_access_token, instagram_token_expires_at
     FROM members WHERE id = $1::uuid LIMIT 1`,
    memberId,
  );
  const r = rows[0];
  if (!r?.instagram_user_id || !r.instagram_access_token) {
    return reply.status(400).send({ success: false, error: 'Instagram not connected', data: null });
  }

  // Refresh token if expiring within 7 days
  let token = r.instagram_access_token as string;
  if (r.instagram_token_expires_at) {
    const msUntilExpiry = new Date(r.instagram_token_expires_at).getTime() - Date.now();
    if (msUntilExpiry < 7 * 24 * 60 * 60 * 1000) {
      try {
        const refreshed = await refreshLongLivedToken(token);
        token = refreshed.token;
        await request.server.prisma.$executeRawUnsafe(
          `UPDATE members SET instagram_access_token = $1, instagram_token_expires_at = $2 WHERE id = $3::uuid`,
          refreshed.token, refreshed.expiresAt.toISOString(), memberId,
        );
      } catch {
        // Token refresh failed; proceed with existing token
      }
    }
  }

  try {
    await syncInstagramInsightsForMember(request.server.prisma, memberId, r.instagram_user_id as string, token);
    await request.server.prisma.$executeRawUnsafe(
      `UPDATE members SET instagram_synced_at = now() WHERE id = $1::uuid`, memberId,
    );
    return reply.send({ success: true, data: { synced: true }, error: null });
  } catch (err: any) {
    return reply.status(502).send({ success: false, error: err?.message ?? 'Instagram sync failed', data: null });
  }
}

/** Fetch Instagram insights and upsert into member_social_reports for the current ISO week. */
async function syncInstagramInsightsForMember(
  prisma: any,
  memberId: string,
  igUserId: string,
  accessToken: string,
): Promise<void> {
  const { isoWeek, isoYear } = isoWeekPartsForDate(new Date());
  const insights = await getInstagramInsights(igUserId, accessToken);

  // Read previous week to use as "prev" baseline
  const { isoWeek: prevWeek, isoYear: prevYear } = isoWeekPartsForDate(
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
  );
  const prevRows: any[] = await prisma.$queryRawUnsafe(
    `SELECT total_followers, video_views, interactions, bio_link_clicks
     FROM member_social_reports WHERE member_id = $1::uuid AND week_number = $2 AND year = $3 LIMIT 1`,
    memberId, prevWeek, prevYear,
  ).catch(() => []);
  const prev = prevRows[0];

  await prisma.$executeRawUnsafe(
    `INSERT INTO member_social_reports
       (member_id, week_number, year,
        total_followers, followers_prev,
        video_views, video_views_prev,
        content_uploads,
        interactions, interactions_prev,
        bio_link_clicks, bio_link_clicks_prev,
        instagram_auto_sync, updated_at)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, now())
     ON CONFLICT (member_id, week_number, year) DO UPDATE SET
       total_followers       = EXCLUDED.total_followers,
       followers_prev        = EXCLUDED.followers_prev,
       video_views           = EXCLUDED.video_views,
       video_views_prev      = EXCLUDED.video_views_prev,
       content_uploads       = EXCLUDED.content_uploads,
       interactions          = EXCLUDED.interactions,
       interactions_prev     = EXCLUDED.interactions_prev,
       bio_link_clicks       = EXCLUDED.bio_link_clicks,
       bio_link_clicks_prev  = EXCLUDED.bio_link_clicks_prev,
       instagram_auto_sync   = true,
       updated_at            = now()`,
    memberId, isoWeek, isoYear,
    insights.followersCount,
    prev?.total_followers != null ? Number(prev.total_followers) : null,
    insights.videoViews,
    prev?.video_views != null ? Number(prev.video_views) : null,
    insights.contentUploads,
    insights.interactions,
    prev?.interactions != null ? Number(prev.interactions) : null,
    insights.bioLinkClicks,
    prev?.bio_link_clicks != null ? Number(prev.bio_link_clicks) : null,
  );
}
