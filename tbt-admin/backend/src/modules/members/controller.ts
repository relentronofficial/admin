import { buildMemberSearchWhere } from '../../lib/memberSearch.js';
import { whereForAudience } from '../../lib/memberAudience.js';
import type { FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcrypt';
import { createMemberSchema, updateMemberSchema } from './schema.js';
import { invalidateCache } from '../../lib/cache.js';
import { forgetUnlockAllMember } from '../../lib/unlockAllVideos.js';
import { invalidateMemberModuleAccess, saveMemberAdminOverride } from '../../lib/memberModuleAccess.js';
import { parseModuleList } from '../../lib/mentorshipModules.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import { normalizeMasterName } from '../masters/controller.js';
import { canApproveMember, canReviewOnboarding, approvalMissingProfilePhoto, approvalKeepsOnboardingOpen } from '../../lib/onboardingLogic.js';
import { sendWhatsappMessage } from '../../lib/whatsapp.js';
import { notifyMembers } from '../../lib/notifications.js';
import { revokeAllForMember } from '../../plugins/jwt.js';
import {
  ACTIVITY_TIMEZONE,
  getActivityToday,
  getTrackingStartDate,
  getMemberDailyRows,
  getMemberLastActiveAt,
} from '../../lib/memberActivity.js';
import { isOnlineNow, lastSeenOf, onlineCutoff } from '../../lib/onlinePresence.js';
import { summarizeDailyActivity, clampDays, isoWeekLabel } from '../../lib/memberActivityLogic.js';
import { QUALIFYING_ACTIVITY_SOURCES, localDayKey, dayKeyOf } from '../../lib/activityDays.js';
import { computeMemberStats } from '../../lib/tbtStats.js';
import { buildSkillRatingsQuery, mergeSkillRatings, profileExtrasSelect, writeProfileExtras, type ProfileExtrasInput } from '../../lib/memberProfileExtras.js';
import { memberJoinedRange } from '../../lib/memberJoinedRange.js';
import { notifyWeeklyGraphChanged } from '../../lib/weeklyGraphNotify.js';

import { istWeekStart } from '../../lib/weeklyReportGate.js';
import { buildMemberAnalyticsCountQuery, buildMemberAnalyticsQuery, parseMemberAnalyticsFilters } from '../../lib/memberAnalyticsQuery.js';
import { grantFreeCoursesToApprovedMembers } from '../../lib/approvedMemberCourses.js';
import { claimTrymZrmFor } from '../pub/trymZrm.js';
import { deleteClerkUsers, freeClerkEmail, phoneDataDeletes, releaseFromRemovedMembers } from '../../lib/memberIdentityRelease.js';
import { decideAdminMemberCreate, type ExistingHolder } from '../../lib/adminMemberCreate.js';
import { phoneLookupVariants } from '../../lib/phoneNumber.js';

// ── Daily Time Spent (admin view) ─────────────────────────────────────────────
// GET /api/members/:id/daily-activity?days=30  (Clerk admin auth via route hook)
// Days before tracking went live are returned with tracked=false — they are
// "unknown", never reported as zero activity.
export async function getMemberDailyActivityHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const days = clampDays((req.query as { days?: string }).days, 30, 366);
  const prisma = req.server.prisma;

  const member = await prisma.member.findUnique({ where: { id }, select: { id: true, lastSeenAt: true } }).catch(() => null);
  if (!member) {
    return reply.status(404).send({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Member not found' } });
  }

  try {
    const today = await getActivityToday(prisma);
    const fromDate = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const [rows, trackingStartDate, lastActiveAt] = await Promise.all([
      getMemberDailyRows(prisma, id, fromDate),
      getTrackingStartDate(prisma),
      getMemberLastActiveAt(prisma, id),
    ]);
    const summary = summarizeDailyActivity(rows, { today, days, trackingStartDate });
    return reply.send({
      success: true,
      data: {
        timezone: ACTIVITY_TIMEZONE,
        todayDate: today,
        trackingStartDate,
        lastActiveAt,
        // Socket presence timestamp (connect/disconnect) — a separate, coarser signal.
        lastSeenAt: member.lastSeenAt ? member.lastSeenAt.toISOString() : null,
        ...summary,
      },
      error: null,
    });
  } catch (err: any) {
    req.log.error({ err }, 'daily activity query failed');
    return reply.status(500).send({ success: false, data: null, error: { code: 'ACTIVITY_UNAVAILABLE', message: 'Activity data is unavailable' } });
  }
}

/**
 * Ensure a member-supplied city / state / businessType value is present
 * in the corresponding master table. Called from create + update so
 * every new value the admin types shows up in the autocomplete
 * dropdown for future members without a separate "add to masters"
 * click.
 *
 * The value stored on the member row is the RAW value the admin typed
 * (which the controller has already normalized via normalizeMasterName
 * before this point). The master row uses the same normalized string
 * as a canonical form, deduplicated case-insensitively at the DB
 * unique-index level.
 *
 * Failure is non-fatal — a hiccup writing to the master shouldn't
 * block the primary member save, because the master is a mirror for
 * autocomplete, not part of the referential integrity of the member.
 */
async function ensureMasterEntry(
  prisma: any,
  kind: 'city' | 'state' | 'businessType',
  value: string,
): Promise<void> {
  const normalized = normalizeMasterName(value);
  if (!normalized) return;
  const delegate =
    kind === 'city' ? prisma.city :
    kind === 'state' ? prisma.state :
    prisma.businessType;
  try {
    const existing = await delegate.findFirst({
      where: { name: { equals: normalized, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!existing) {
      await delegate.create({ data: { name: normalized } }).catch(() => {
        // Concurrent create raced — swallow. The unique index has
        // already made the other request win; nothing to do here.
      });
    }
  } catch (err) {
    // Silently degrade. Log at debug so infra teams can see it during
    // a real incident but users don't get their save blocked.
    // (We already have Sentry catching thrown errors globally.)
    console.warn('[members] ensureMasterEntry failed', kind, err);
  }
}

// Skills / growth fields live in member_profile_extras (members is at the
// column limit), so they are saved through lib/memberProfileExtras.ts.
async function writeSkillFields(prisma: any, memberId: string, fields: ProfileExtrasInput) {
  await writeProfileExtras(prisma, memberId, fields);
}

/**
 * Compose a Prisma `where` clause from the members-list query params.
 *
 * Shared by [listMembersHandler] and [exportMembersHandler] so the two
 * endpoints can never diverge on what "the current filter" means. Every
 * dimension is optional and combinable — the intent is a
 * multi-dimensional filter panel where users tick as many facets as
 * they need and the query narrows accordingly.
 *
 * All multi-value dimensions accept either a repeated query param
 * (`?batchId=a&batchId=b`) or a comma-separated string (`?batchId=a,b`).
 * Both are normalised via [toArray] so the caller doesn't have to
 * hand-parse them.
 */
function toArray(v: unknown): string[] {
  if (v == null || v === '') return [];
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  return String(v).split(',').map((s) => s.trim()).filter(Boolean);
}

function toBool(v: unknown): boolean | undefined {
  if (v === undefined || v === '' || v === null) return undefined;
  if (v === true || v === 'true' || v === '1') return true;
  if (v === false || v === 'false' || v === '0') return false;
  return undefined;
}

export function buildMembersWhereClause(query: any): any {
  const {
    search,
    status,           // single value (kept for backwards-compat with the tab bar)
    batchId,          // multi
    membershipPlan,   // multi
    verificationStatus, // multi
    gender,           // multi
    state,            // multi
    businessStage,    // multi
    churnRisk,        // multi
    currentTier,      // multi (numeric)
    sector,           // multi
    industry,         // multi
    joinedFrom,       // ISO date
    joinedTo,         // ISO date
    hasMarketingTeam, // boolean
    hasVideoEditing,  // boolean
  } = query;

  // Delete is permanent now; this still hides legacy rows soft-deleted by the
  // old archive flow before it was removed.
  const where: any = { deletedAt: null };

  // Status tab (single-select at the top of the page) takes priority
  // over any multi-select status filter to keep the tab UX intuitive.
  if (status) where.status = status;

  // Text search: name (incl. full name), email, phone (any formatting), member id,
  // business name — rules in lib/memberSearch.ts.
  const searchWhere = buildMemberSearchWhere(search);
  if (searchWhere) where.OR = searchWhere.OR;

  // Multi-select facets. Each dimension only narrows further — an empty
  // list means "any value" for that facet.
  const batchIds = toArray(batchId);
  if (batchIds.length) where.batchId = { in: batchIds };

  const plans = toArray(membershipPlan);
  if (plans.length) where.membershipPlan = { in: plans };

  const verifications = toArray(verificationStatus);
  if (verifications.length) where.verificationStatus = { in: verifications };

  const genders = toArray(gender);
  if (genders.length) where.gender = { in: genders };

  const states = toArray(state);
  if (states.length) where.state = { in: states };

  const businessStages = toArray(businessStage);
  if (businessStages.length) where.businessStage = { in: businessStages };

  const churnRisks = toArray(churnRisk);
  if (churnRisks.length) where.churnRisk = { in: churnRisks };

  const sectors = toArray(sector);
  if (sectors.length) where.sector = { in: sectors };

  const industries = toArray(industry);
  if (industries.length) where.industry = { in: industries };

  // 2026-07-16 businessType + city facets. Prisma's `in` filter is
  // case-sensitive, but historical rows may have different casing
  // ("chennai" vs "Chennai") — the master table normalizes going
  // forward, but old rows can miss. Build an OR of case-insensitive
  // equals so both new and old rows match reliably. The OR is
  // composed via AND with any existing search-OR so the two don't
  // clobber each other.
  const orGroups: any[] = [];
  const businessTypes = toArray((query as any).businessType);
  if (businessTypes.length) {
    orGroups.push({
      OR: businessTypes.map((v) => ({
        businessType: { equals: v, mode: 'insensitive' as const },
      })),
    });
  }
  const cities = toArray((query as any).city);
  if (cities.length) {
    orGroups.push({
      OR: cities.map((v) => ({
        city: { equals: v, mode: 'insensitive' as const },
      })),
    });
  }
  if (orGroups.length) {
    // If there's already a top-level OR (from search), fold it into
    // the AND array so all facets combine correctly.
    const existingOr = where.OR;
    delete where.OR;
    where.AND = [
      ...(where.AND ?? []),
      ...(existingOr ? [{ OR: existingOr }] : []),
      ...orGroups,
    ];
  }

  const tiers = toArray(currentTier)
    .map((t) => Number(t))
    .filter((n) => Number.isFinite(n));
  if (tiers.length) where.currentTier = { in: tiers };

  // Join date range: a plain date is a whole IST calendar day (see
  // memberJoinedRange). Either bound may be set alone.
  const joined = memberJoinedRange(joinedFrom, joinedTo);
  if (Object.keys(joined).length) where.createdAt = joined;

  const marketingTeam = toBool(hasMarketingTeam);
  if (marketingTeam !== undefined) where.hasMarketingTeam = marketingTeam;

  const videoEditing = toBool(hasVideoEditing);
  if (videoEditing !== undefined) where.hasVideoEditing = videoEditing;

  return where;
}

export async function listMembersHandler(request: FastifyRequest, reply: FastifyReply) {
  const { page = 1, limit = 10 } = request.query as any;
  const skip = (page - 1) * limit;
  const presenceNow = new Date();

  // ?audience=members|users splits /home users from members (lib/memberAudience.ts).
  const baseWhere = buildMembersWhereClause(request.query);
  // ?online=true: only members active in the last few minutes (lib/onlinePresence.ts).
  if ((request.query as any).online === 'true') baseWhere.lastActiveAt = { gte: onlineCutoff(presenceNow) };
  const where = await whereForAudience(request.server.prisma as any, baseWhere, (request.query as any).audience);

  const [members, total] = await Promise.all([
    request.server.prisma.member.findMany({
      where: where as any,
      skip,
      take: Number(limit),
      orderBy: { createdAt: 'desc' },
      include: {
        accountManager: {
          select: {
            id: true,
            fullName: true,
            email: true
          }
        },
        creator: {
          select: {
            id: true,
            fullName: true
          }
        },
        batch: true
      }
    }),
    request.server.prisma.member.count({ where: where as any }),
  ]);

  // CP-14: augment with module settings (raw SQL side table; no row = both null)
  if (members.length > 0) {
    const ids = members.map(m => m.id);
    const modRows = await request.server.prisma.$queryRawUnsafe<Array<{ id: string; allowed_modules: any; mentorship_modules: any }>>(
      `SELECT member_id::text AS id, allowed_modules, mentorship_modules FROM member_module_settings WHERE member_id = ANY($1::uuid[])`,
      ids,
    ).catch((err: unknown) => {
      request.log.error({ err }, 'member module settings lookup failed');
      return [];
    });
    const modMap = new Map(modRows.map(r => [r.id, r.allowed_modules]));
    const selMap = new Map(modRows.map(r => [r.id, r.mentorship_modules]));
    for (const m of members as any[]) {
      const raw = modMap.get(m.id);
      m.allowedModules = raw === undefined || raw === null ? null
        : Array.isArray(raw) ? raw : JSON.parse(raw);
      // Member-chosen mentorship modules (read-only for admins; null = not chosen yet)
      m.mentorshipModules = parseModuleList(selMap.get(m.id));
    }

    // Skill ratings live in member_profile_extras. The edit modal is filled from
    // these rows, so without them it showed 1/10 and saving overwrote the
    // member's real ratings.
    const skillRows = await request.server.prisma.$queryRawUnsafe<any[]>(buildSkillRatingsQuery(), ids)
      .catch((err: unknown) => {
        request.log.error({ err }, 'member skill ratings lookup failed');
        return null;
      });
    if (skillRows) mergeSkillRatings(members as any[], skillRows);
  }

  // Presence for the admin list's green dot / "last seen".
  for (const m of members as any[]) {
    m.onlineNow = isOnlineNow(m.lastActiveAt, presenceNow);
    m.presenceLastSeenAt = lastSeenOf(m.lastActiveAt, m.lastSeenAt);
  }

  return reply.send({ success: true, data: members, meta: { total, page, limit }, error: null });
}

/**
 * GET /api/members/export
 *
 * Streams a CSV of every member matching the same filter set the list
 * endpoint would return, unpaginated. Called by the Export button in
 * the admin panel with the current filter query params.
 */
export async function exportMembersHandler(request: FastifyRequest, reply: FastifyReply) {
  const where = await whereForAudience(request.server.prisma as any, buildMembersWhereClause(request.query), (request.query as any).audience);

  const members = await request.server.prisma.member.findMany({
    where: where as any,
    orderBy: { createdAt: 'desc' },
    include: {
      batch: { select: { name: true } },
      accountManager: { select: { fullName: true } },
    },
  }) as any[];

  // Header + rows. Escaping rules: wrap every cell in double-quotes,
  // double any embedded double-quotes. Comma / newline safe.
  const escape = (v: unknown): string => {
    if (v == null) return '';
    const s = String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = [
    'Member ID', 'First Name', 'Last Name', 'Email', 'Phone', 'Status',
    'Membership Plan', 'Verification', 'Batch', 'Business Coach',
    'Business Name', 'Business Type', 'City', 'State', 'Sector', 'Industry',
    'Business Stage', 'Churn Risk', 'Health Score', 'Current Tier',
    'Total Points', 'Joined', 'Last Active',
  ];
  const rows = members.map((m) => [
    m.memberId, m.firstName, m.lastName ?? '', m.email, m.phone, m.status,
    m.membershipPlan, m.verificationStatus,
    m.batch?.name ?? '',
    m.accountManager?.fullName ?? '',
    m.businessName ?? '', (m as any).businessType ?? '',
    m.city ?? '', m.state ?? '',
    m.sector ?? '', m.industry ?? '', m.businessStage ?? '',
    m.churnRisk, m.healthScore, m.currentTier, m.totalPoints,
    m.createdAt?.toISOString?.() ?? '',
    m.lastActiveAt?.toISOString?.() ?? '',
  ]);

  const csv = [header, ...rows]
    .map((row) => row.map(escape).join(','))
    .join('\r\n');

  const filename = `members-${new Date().toISOString().slice(0, 10)}.csv`;
  reply
    .header('Content-Type', 'text/csv; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="${filename}"`);
  return reply.send(csv);
}

/**
 * Deletes a leftover Clerk user with this email that no admin or member is
 * linked to (for example one whose delete failed when its member was deleted),
 * so Clerk accepts the email again. Returns a message when the email belongs to
 * someone else, or null to go ahead. A failed Clerk lookup goes ahead: Clerk's
 * own create error is shown then.
 */
async function clearStaleClerkEmail(request: FastifyRequest, email: string): Promise<string | null> {
  if (!request.server.clerk) return null;
  try {
    const check = await freeClerkEmail(request.server.prisma as any, request.server.clerk.users as any, email);
    if (check.ok) {
      if (check.deleted) request.log.info({ deleted: check.deleted }, 'deleted unlinked Clerk user(s) holding a member email');
      return null;
    }
    return check.reason === 'admin'
      ? 'This email address is used by an admin account.'
      : 'This email address is already registered.';
  } catch (err) {
    request.log.warn({ err }, 'Clerk email check failed; creating anyway');
    return null;
  }
}

/**
 * The live (not removed) accounts holding this phone, in any stored format, and
 * this email, in any letter case. `exceptId` leaves out the account being edited.
 */
async function liveHoldersOf(
  prisma: any, phone: string | null | undefined, email: string | null | undefined, exceptId: string | null = null,
): Promise<{ byPhone: (ExistingHolder & { clerkId: string | null }) | null; byEmail: (ExistingHolder & { clerkId: string | null }) | null }> {
  const cols = `id::text AS id, first_name AS "firstName", last_name AS "lastName", member_id AS "memberId",
    signup_source AS "signupSource", batch_id::text AS "batchId", status::text AS status,
    onboarding_submitted_at AS "onboardingSubmittedAt", verification_status::text AS "verificationStatus",
    clerk_id AS "clerkId"`;
  const phones = phone ? phoneLookupVariants(phone) : [];
  const mail = (email ?? '').trim().toLowerCase();
  const [p, e] = await Promise.all([
    phones.length
      ? prisma.$queryRawUnsafe(
          `SELECT ${cols} FROM members WHERE deleted_at IS NULL AND phone = ANY($1::text[])
             AND ($2::uuid IS NULL OR id <> $2::uuid) ORDER BY created_at LIMIT 1`, phones, exceptId)
      : [],
    mail
      ? prisma.$queryRawUnsafe(
          `SELECT ${cols} FROM members WHERE deleted_at IS NULL AND LOWER(email) = $1
             AND ($2::uuid IS NULL OR id <> $2::uuid) ORDER BY created_at LIMIT 1`, mail, exceptId)
      : [],
  ]);
  return { byPhone: (p as any[])[0] ?? null, byEmail: (e as any[])[0] ?? null };
}

export async function createMemberHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const body = createMemberSchema.parse(request.body);

    // One person, one account (lib/adminMemberCreate.ts). A live account with
    // this phone (any format) or email (any case) blocks a second one; when it is
    // a /home user, that same account is upgraded to a member instead. Checked
    // before touching Clerk so no rollback is needed. A removed (soft-deleted)
    // member still holds them in the unique indexes, so it gives them up below.
    const holders = await liveHoldersOf(request.server.prisma, body.phone, body.email);
    const decision = decideAdminMemberCreate(holders);
    if (decision.action === 'conflict') {
      return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: decision.message } });
    }
    const upgrade = decision.action === 'upgrade'
      ? (holders.byPhone?.id === decision.id ? holders.byPhone : holders.byEmail)!
      : null;

    const freed = await releaseFromRemovedMembers(request.server.prisma as any, { email: body.email, phone: body.phone });
    if (freed.released) {
      request.log.info({ released: freed.released }, 'freed email/phone held by removed members');
      if (request.server.clerk) await deleteClerkUsers(request.server.clerk.users as any, freed.clerkIds);
    }

    const {
      dob,
      businessEstablishedOn,
      accountManagerId,
      batchId,
      createdBy,
      password,
      hasWebsite,
      weeklyWebsiteOrders,
      skillBusinessFoundation,
      skillContent,
      skillFunnels,
      skillAds,
      skillSales,
      skillOverallMarketing,
      weeklyLearningHours,
      teamSize,
      businessStartedFrom,
      instagramStats,
      facebookStats,
      websiteUrl,
      revenueGoalAfterTbt,
      ...restBody
    } = body;

    // Create Clerk user and hash password for user-web login if a password was provided
    let clerkId: string | undefined;
    let passwordHash: string | undefined;
    if (password && upgrade?.clerkId) {
      passwordHash = await bcrypt.hash(password, 12);
    } else if (password) {
      const clerkClash = await clearStaleClerkEmail(request, body.email);
      if (clerkClash) return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: clerkClash } });
      try {
        const baseUsername = body.email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_');
        const suffix = Math.floor(100 + Math.random() * 900);
        const username = `${baseUsername}_${suffix}`;
        const clerkUser = await request.server.clerk.users.createUser({
          emailAddress: [body.email],
          password,
          username,
          firstName: body.firstName,
          lastName: body.lastName || undefined,
        });
        clerkId = clerkUser.id;
        passwordHash = await bcrypt.hash(password, 12);
      } catch (clerkErr: any) {
        const msg = clerkErr.errors?.[0]?.longMessage || clerkErr.message || 'Failed to create auth account';
        return reply.status(400).send({ success: false, error: { code: 'AUTH_FAILED', message: msg } });
      }
    }

    const data: any = {
      ...restBody,
      dob: dob ? new Date(dob) : null,
      businessEstablishedOn: businessEstablishedOn ? new Date(businessEstablishedOn) : null,
      marketingChannels: body.marketingChannels || [],
      currentChallenges: body.currentChallenges || [],
      ...(clerkId && { clerkId }),
      ...(passwordHash && { passwordHash }),
    };

    if (accountManagerId) {
      data.accountManager = { connect: { id: accountManagerId } };
    }

    if (batchId) {
      data.batch = { connect: { id: batchId } };
    }

    if (createdBy) {
      data.creator = { connect: { id: createdBy } };
    }

    const givenMemberCode = data.memberId;
    // Auto-generate if not provided from frontend.
    if (!data.memberId) {
      data.memberId = `TBT-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    let member;
    try {
      if (upgrade) {
        // The /home user becomes this member: same account, same login phone
        // (the /home sign-in and its history stay attached), admin's details.
        const { memberId: _generated, phone: _phone, ...changes } = data;
        if (!dob) delete changes.dob;
        if (!businessEstablishedOn) delete changes.businessEstablishedOn;
        if (givenMemberCode) changes.memberId = givenMemberCode;
        changes.status = body.status ?? 'active'; // as for a new admin-added member
        member = await request.server.prisma.member.update({ where: { id: upgrade.id }, data: changes });
        // No longer a /home sign-up: a full member, like any admin-added one.
        await request.server.prisma.$executeRawUnsafe(
          `UPDATE members SET signup_source = 'admin' WHERE id = $1::uuid`, upgrade.id,
        );
        void invalidateCache(request.server.redis ?? null, `me:${upgrade.id}`);
        void invalidateMemberModuleAccess(request.server.redis ?? null, upgrade.id);
        request.log.info({ memberId: upgrade.id }, 'admin add member: existing /home user upgraded to member');
      } else {
        member = await request.server.prisma.member.create({ data });
      }
    } catch (prismaErr: any) {
      // Roll back the Clerk user on any DB failure
      if (clerkId) {
        await request.server.clerk.users.deleteUser(clerkId).catch(() => {});
      }
      // Handle unique constraint violations with a user-friendly message
      if (prismaErr?.code === 'P2002') {
        const target: string[] = prismaErr.meta?.target ?? [];
        if (target.includes('phone')) {
          return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: 'This phone number is already registered.' } });
        }
        if (target.includes('email')) {
          return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: 'This email address is already registered.' } });
        }
        return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: 'A member with these details already exists.' } });
      }
      throw prismaErr;
    }

    // Write raw SQL skill/growth fields
    await writeSkillFields(request.server.prisma, member.id, {
      hasWebsite, weeklyWebsiteOrders,
      skillBusinessFoundation, skillContent, skillFunnels, skillAds, skillSales, skillOverallMarketing,
      weeklyLearningHours,
      teamSize, businessStartedFrom, instagramStats, facebookStats, websiteUrl, revenueGoalAfterTbt,
    });

    // Mirror the location/business values into their master tables so
    // the next admin opening the dropdowns sees this member's values
    // as autocomplete suggestions. Fire-and-forget — a failure here
    // does not block the member save.
    void Promise.all([
      member.city ? ensureMasterEntry(request.server.prisma, 'city', member.city) : null,
      member.state ? ensureMasterEntry(request.server.prisma, 'state', member.state) : null,
      (member as any).businessType
        ? ensureMasterEntry(request.server.prisma, 'businessType', (member as any).businessType)
        : null,
    ]).catch(() => { /* logged inside ensureMasterEntry */ });

    const joinedFullName = member.firstName + ' ' + (member.lastName ?? '');
    request.server.io.to('admin').emit('admin:member_joined', {
      memberId: member.id,
      fullName: joinedFullName,
      createdAt: member.createdAt,
    });
    void createAdminNotification(request.server.prisma, {
      title: upgrade ? 'User Upgraded to Member' : 'New Member Added',
      body: upgrade
        ? `${joinedFullName} already had a /home sign-up; that account is now a member (no duplicate created).`
        : `${joinedFullName} was added as a new member.`,
      type: 'member_joined',
      metadata: { memberId: member.id },
    });

    // Admin-created members skip the onboarding form → free courses unlock now.
    void grantFreeCoursesToApprovedMembers(request.server.prisma, { memberId: member.id })
      .catch((err) => request.log.error({ err, memberId: member.id }, 'free course grant on create failed'));
    // A ZRM course already paid on Trym with this email/phone unlocks now.
    void claimTrymZrmFor(request.server, member.id);

    if (upgrade) return reply.status(200).send({ success: true, data: { ...member, upgradedFromUser: true }, error: null });
    return reply.status(201).send({ success: true, data: member, error: null });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return reply.status(400).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Validation failed', fields: err.flatten().fieldErrors }
      });
    }
    // Safety net: P2002 that escaped the inner catch (e.g. memberId collision)
    if (err?.code === 'P2002') {
      const target: string[] = err.meta?.target ?? [];
      if (target.includes('phone')) {
        return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: 'This phone number is already registered.' } });
      }
      if (target.includes('email')) {
        return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: 'This email address is already registered.' } });
      }
      return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: 'A member with these details already exists.' } });
    }
    request.server.log.error({ err }, 'Failed to create member');
    return reply.status(500).send({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: err.message || 'Something went wrong' } });
  }
}

export async function getMemberHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { id } = request.params as { id: string };
    const [member, skillRows, coinRows] = await Promise.all([
      request.server.prisma.member.findUnique({
        where: { id },
        include: {
          accountManager: true,
          creator: true,
          batch: true,
          courseEnrollments: { include: { course: true } },
          kycDocuments: { orderBy: { createdAt: 'asc' } },
        },
      }),
      request.server.prisma.$queryRawUnsafe<any[]>(
        `SELECT m.team_size AS "teamSize", ${profileExtrasSelect('x')}, COALESCE(mbp.business_categories, '[]'::jsonb) AS "businessCategories" FROM members m LEFT JOIN member_profile_extras x ON x.member_id = m.id LEFT JOIN member_business_profiles mbp ON mbp.member_id = m.id WHERE m.id = $1::uuid`,
        id,
      ),
      request.server.prisma.$queryRawUnsafe<Array<{ total: bigint }>>(
        `SELECT COALESCE(SUM(points), 0) AS total FROM tbt_activity_log WHERE member_id = $1::uuid`,
        id,
      ),
    ]);
    if (!member || (member as any).deletedAt) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
    const coinBalance = Number(coinRows[0]?.total ?? 0);
    return reply.send({ success: true, data: { ...member, ...(skillRows[0] ?? {}), coinBalance }, error: null });
  } catch (err: any) {
    request.server.log.error({ err, memberId: (request.params as any)?.id }, 'getMemberHandler failed');
    return reply.status(500).send({ success: false, data: null, error: err?.message || 'Failed to load member' });
  }
}

export async function updateMemberHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { id } = request.params as { id: string };
    const body = updateMemberSchema.parse(request.body);

    const {
      dob,
      businessEstablishedOn,
      accountManagerId,
      batchId,
      createdBy,
      password,
      subscriptionEndsAt,
      hasWebsite,
      weeklyWebsiteOrders,
      skillBusinessFoundation,
      skillContent,
      skillFunnels,
      skillAds,
      skillSales,
      skillOverallMarketing,
      weeklyLearningHours,
      teamSize,
      businessStartedFrom,
      instagramStats,
      facebookStats,
      websiteUrl,
      revenueGoalAfterTbt,
      overrideModules,
      allowedModules,
      businessCategories,
      ...restBody
    } = body as any;

    // Editing must not give this account another live account's phone (any
    // format) or email (any case): that would make two accounts for one person.
    if (restBody.phone || restBody.email) {
      const clash = await liveHoldersOf(request.server.prisma, restBody.phone, restBody.email, id);
      const other = clash.byPhone ?? clash.byEmail;
      if (other) {
        const who = [other.firstName, other.lastName].filter(Boolean).join(' ') || 'another account';
        const what = clash.byPhone ? 'phone number' : 'email address';
        return reply.status(409).send({
          success: false,
          error: { code: 'CONFLICT', message: `This ${what} is already registered to ${who}${other.memberId ? ` (${other.memberId})` : ''}.` },
        });
      }
    }

    // Handle password update — sync to both Clerk and passwordHash (user-web login)
    let newPasswordHash: string | undefined;
    if (password && password.trim() !== '') {
      const currentMember = await request.server.prisma.member.findUnique({
        where: { id },
        select: { email: true, firstName: true, lastName: true, clerkId: true }
      });
      if (!currentMember) {
        return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Member not found' } });
      }

      if ((currentMember as any).clerkId) {
        try {
          await request.server.clerk.users.updateUser((currentMember as any).clerkId, { password });
        } catch (clerkErr: any) {
          const msg = clerkErr.errors?.[0]?.longMessage || clerkErr.message || 'Failed to update auth account';
          return reply.status(400).send({ success: false, error: { code: 'AUTH_FAILED', message: msg } });
        }
      } else {
        // Member has no Clerk account yet — create one and link it
        const clerkClash = await clearStaleClerkEmail(request, currentMember.email);
        if (clerkClash) return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: clerkClash } });
        try {
          const baseUsername = currentMember.email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_');
          const suffix = Math.floor(100 + Math.random() * 900);
          const username = `${baseUsername}_${suffix}`;
          const clerkUser = await request.server.clerk.users.createUser({
            emailAddress: [currentMember.email],
            password,
            username,
            firstName: currentMember.firstName,
            lastName: currentMember.lastName || undefined,
          });
          restBody.clerkId = clerkUser.id;
        } catch (clerkErr: any) {
          const msg = clerkErr.errors?.[0]?.longMessage || clerkErr.message || 'Failed to create auth account';
          return reply.status(400).send({ success: false, error: { code: 'AUTH_FAILED', message: msg } });
        }
      }

      // Always sync to passwordHash so the user-web login works with the same password
      newPasswordHash = await bcrypt.hash(password, 12);
    }

    const data: any = {};

    if (newPasswordHash) data.passwordHash = newPasswordHash;

    // Only assign non-empty strings and valid fields from restBody
    for (const key in restBody) {
        if (restBody[key] !== "" && restBody[key] !== undefined) {
            data[key] = restBody[key];
        }
    }

    if (dob) {
      data.dob = new Date(dob as string);
    } else if (dob === "") {
      data.dob = null;
    }

    if (businessEstablishedOn) {
      data.businessEstablishedOn = new Date(businessEstablishedOn as string);
    } else if (businessEstablishedOn === "") {
      data.businessEstablishedOn = null;
    }

    if (accountManagerId !== undefined) {
      if (accountManagerId && accountManagerId.trim() !== '') {
        data.accountManager = { connect: { id: accountManagerId } };
      } else {
        data.accountManager = { disconnect: true };
      }
    }

    let previousBatchProgressDays = 0;
    if (batchId !== undefined) {
      if (batchId && batchId.trim() !== '') {
        const prev = await request.server.prisma.member.findUnique({
          where: { id },
          select: { batchId: true },
        });
        if (prev?.batchId && prev.batchId !== batchId) {
          // Preserve old progress — do NOT delete; count detached days for the response
          previousBatchProgressDays = await request.server.prisma.memberDayProgress.count({
            where: { batchId: prev.batchId, memberId: id },
          });
        }
        data.batch = { connect: { id: batchId } };
      } else {
        data.batch = { disconnect: true };
      }
    }
    
    if (createdBy !== undefined) {
      if (createdBy && createdBy.trim() !== '') {
        data.creator = { connect: { id: createdBy } };
      } else {
        data.creator = { disconnect: true };
      }
    }

    const member = await request.server.prisma.member.update({
      where: { id },
      data
    });

    await writeSkillFields(request.server.prisma, id, {
      hasWebsite, weeklyWebsiteOrders,
      skillBusinessFoundation, skillContent, skillFunnels, skillAds, skillSales, skillOverallMarketing,
      weeklyLearningHours,
      teamSize, businessStartedFrom, instagramStats, facebookStats, websiteUrl, revenueGoalAfterTbt,
    });

    // CP-14: per-member course module override
    if (overrideModules !== undefined || allowedModules !== undefined) {
      // false removes the override — fall back to the program default
      await saveMemberAdminOverride(
        request.server.prisma,
        id,
        overrideModules === false ? null : (Array.isArray(allowedModules) ? allowedModules : []),
      );
    }
    // CV-06: persist admin-assigned business category visibility gate
    if (businessCategories !== undefined) {
      await request.server.prisma.$executeRawUnsafe(
        `INSERT INTO member_business_profiles (member_id, business_categories)
         VALUES ($1::uuid, $2::jsonb)
         ON CONFLICT (member_id) DO UPDATE SET business_categories = EXCLUDED.business_categories`,
        id,
        JSON.stringify(Array.isArray(businessCategories) ? businessCategories : []),
      );
      void invalidateCache(request.server.redis ?? null, `courses:personalization:v3:${id}`);
    }

    // Override and batch (program ceiling) both feed the mentorship module verdict.
    void invalidateMemberModuleAccess(request.server.redis ?? null, id);

    // Same master-mirror as createMember. Only fires when the field
    // was actually included in the update payload — untouched fields
    // stay out of the master too.
    void Promise.all([
      (data as any).city ? ensureMasterEntry(request.server.prisma, 'city', (data as any).city) : null,
      (data as any).state ? ensureMasterEntry(request.server.prisma, 'state', (data as any).state) : null,
      (data as any).businessType
        ? ensureMasterEntry(request.server.prisma, 'businessType', (data as any).businessType)
        : null,
    ]).catch(() => { /* logged inside ensureMasterEntry */ });

    // If a paid plan + end date are provided, deactivate old subscriptions and create a new one
    const effectivePlan = data.membershipPlan;
    if (subscriptionEndsAt && subscriptionEndsAt.trim() !== '' && effectivePlan && effectivePlan !== 'free') {
      await request.server.prisma.subscription.updateMany({
        where: { memberId: id, status: 'active' },
        data: { status: 'inactive' },
      });
      await request.server.prisma.subscription.create({
        data: {
          memberId: id,
          plan: effectivePlan as any,
          startsAt: new Date(),
          endsAt: new Date(subscriptionEndsAt),
          amount: 0,
          status: 'active',
        },
      });
    }

    const responseExtra: Record<string, unknown> = {};
    if (businessCategories !== undefined) {
      responseExtra.businessCategories = Array.isArray(businessCategories) ? businessCategories : [];
    }
    // A member made active again (or otherwise now eligible) → free courses unlock.
    void grantFreeCoursesToApprovedMembers(request.server.prisma, { memberId: id })
      .catch((err) => request.log.error({ err, memberId: id }, 'free course grant on update failed'));
    void claimTrymZrmFor(request.server, id);

    return reply.send({ success: true, data: { ...member, ...responseExtra }, meta: { previousBatchProgressDays }, error: null });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return reply.status(400).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Validation failed', fields: err.flatten().fieldErrors }
      });
    }
    request.server.log.error({ err }, 'Failed to update member');
    return reply.status(500).send({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: err.message || 'Something went wrong' } });
  }
}

export async function deleteMemberHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const prisma = request.server.prisma;
  const member = await prisma.member.findUnique({
    where: { id },
    select: { id: true, clerkId: true, phone: true },
  });
  if (!member) {
    return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  }

  // Permanent delete. Every Prisma relation and raw-SQL table that references
  // members(id) is ON DELETE CASCADE or SET NULL, so deleting the row removes
  // (or detaches) all related records. The four tables below store member_id
  // without a foreign key, so they are handled explicitly in the same
  // transaction: ad frequency caps are per-member and go; ad analytics rows and
  // support-thread replies are kept but detached, matching how helpdesk_tickets
  // already SET NULL.
  try {
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`DELETE FROM ad_user_frequency WHERE member_id = $1::uuid`, id),
      prisma.$executeRawUnsafe(`UPDATE ad_impressions SET member_id = NULL WHERE member_id = $1::uuid`, id),
      prisma.$executeRawUnsafe(`UPDATE ad_events SET member_id = NULL WHERE member_id = $1::uuid`, id),
      prisma.$executeRawUnsafe(`UPDATE helpdesk_ticket_replies SET member_id = NULL WHERE member_id = $1::uuid`, id),
      // /home sign-up, /home sign-ins and ZRM progress are kept by mobile number;
      // without this the number signs back in as the old person, not a new user.
      ...phoneDataDeletes(id, member.phone).map((d) => prisma.$executeRawUnsafe(d.sql, ...d.params)),
      prisma.member.delete({ where: { id } }),
    ]);
  } catch (err: any) {
    request.log.error({ err, memberId: id }, 'member hard delete failed');
    return reply.status(500).send({ success: false, data: null, error: 'Failed to delete member' });
  }

  // Kill every refresh token now; the access-token check then 401s
  // ("Account not found") once the per-instance status cache expires.
  await revokeAllForMember(request.server.redis ?? null, id).catch(() => 0);
  void invalidateCache(request.server.redis ?? null, `me:${id}`);

  // Clerk account — best-effort after the DB delete (the DB is the source of
  // truth; member login is JWT-cookie based, not Clerk). A 404 means it's
  // already gone.
  let clerkDeleted = true;
  if (member.clerkId && request.server.clerk) {
    try {
      await request.server.clerk.users.deleteUser(member.clerkId);
    } catch (err: any) {
      if (err?.status !== 404) {
        clerkDeleted = false;
        request.log.error({ err, memberId: id, clerkId: member.clerkId }, 'Clerk user delete failed after member delete');
      }
    }
  }

  return reply.send({ success: true, data: { id, clerkDeleted }, error: null });
}

export async function getManagersHandler(request: FastifyRequest, reply: FastifyReply) {
  const managers = await request.server.prisma.admin.findMany({
    where: { status: 'active' },
    orderBy: { fullName: 'asc' },
    select: { id: true, fullName: true, email: true, designation: true, role: true, profilePhotoUrl: true },
  });
  return reply.send({ success: true, data: managers, error: null });
}

export async function createManagerHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { fullName, email, phone, designation } = request.body as {
      fullName: string;
      email: string;
      phone?: string;
      designation?: string;
    };

    if (!fullName?.trim() || fullName.trim().length < 2) {
      return reply.status(400).send({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Full name is required (min 2 characters)' } });
    }
    if (!email?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply.status(400).send({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Valid email is required' } });
    }

    const existingEmail = await request.server.prisma.admin.findUnique({ where: { email: email.trim() } });
    if (existingEmail) {
      return reply.status(409).send({ success: false, error: { code: 'CONFLICT', message: 'An admin with this email already exists' } });
    }

    // Auto-generate username and password
    const baseUsername = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_');
    const suffix = Math.floor(100 + Math.random() * 900);
    const username = `${baseUsername}_${suffix}`;
    const tempPassword = `Tbt@${Math.random().toString(36).slice(-6)}${suffix}`;

    let clerkUserId = '';
    try {
      const clerkUser = await request.server.clerk.users.createUser({
        emailAddress: [email.trim()],
        password: tempPassword,
        username,
        firstName: fullName.trim().split(' ')[0],
        lastName: fullName.trim().split(' ').slice(1).join(' ') || undefined,
      });
      clerkUserId = clerkUser.id;
    } catch (clerkErr: any) {
      const msg = clerkErr.errors?.[0]?.longMessage || clerkErr.message || 'Failed to create auth account';
      return reply.status(400).send({ success: false, error: { code: 'AUTH_FAILED', message: msg } });
    }

    try {
      const sequence = await request.server.prisma.adminIdSequence.create({ data: {} });
      const employeeId = `TBT-ADMIN-${new Date().getFullYear()}-${String(sequence.id).padStart(4, '0')}`;

      const admin = await request.server.prisma.admin.create({
        data: {
          clerkId: clerkUserId,
          employeeId,
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone?.trim() || undefined,
          designation: designation?.trim() || undefined,
          username,
          role: 'account_manager',
          isAccountManager: true,
          status: 'active',
          country: 'India',
        },
        select: { id: true, fullName: true, email: true, designation: true, role: true, employeeId: true },
      });

      return reply.status(201).send({ success: true, data: admin, error: null });
    } catch (prismaErr: any) {
      await request.server.clerk.users.deleteUser(clerkUserId).catch(() => {});
      throw prismaErr;
    }
  } catch (err: any) {
    request.server.log.error(err);
    return reply.status(500).send({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: err.message || 'Something went wrong' } });
  }
}


export async function getMemberProgressHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as any;
  const [enrollments, courseEnrollments] = await Promise.all([
    req.server.prisma.workshopEnrollment.findMany({
      where: { memberId: id },
      include: {
        workshop: {
          include: {
            challenges: {
              orderBy: { order: 'asc' },
              include: {
                episodes: { include: { progress: { where: { memberId: id } } } },
                assignments: { include: { submissions: { where: { memberId: id } } } },
              },
            },
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    }),
    (req.server.prisma as any).courseEnrollment.findMany({
      where: { memberId: id },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            slug: true,
            courseEpisodes: {
              where: { isVisible: true },
              orderBy: { order: 'asc' },
              select: {
                id: true,
                title: true,
                durationSeconds: true,
                progress: { where: { memberId: id }, select: { completed: true, actualWatchedSecs: true, updatedAt: true } },
              },
            },
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    }),
  ]);

  const workshops = enrollments.map(e => {
    const challenges = e.workshop.challenges.map(c => {
      const total = c.episodes.length;
      const completed = c.episodes.filter(ep => ep.progress[0]?.isCompleted).length;
      return {
        title: c.title,
        completedCount: completed,
        totalCount: total,
        percent: total > 0 ? Math.round((completed / total) * 100) : 0,
      };
    });
    const totalEp = challenges.reduce((s, c) => s + c.totalCount, 0);
    const completedEp = challenges.reduce((s, c) => s + c.completedCount, 0);
    const lastActivity = e.workshop.challenges.flatMap(c =>
      c.episodes.flatMap(ep => ep.progress.map(p => p.updatedAt))
    ).sort((a, b) => (b as any) - (a as any))[0] || null;

    return {
      workshopId: e.workshopId,
      workshopTitle: e.workshop.title,
      status: e.status,
      overallPercent: totalEp > 0 ? Math.round((completedEp / totalEp) * 100) : 0,
      completedCount: completedEp,
      totalCount: totalEp,
      challenges,
      assignments: e.workshop.challenges.flatMap(c =>
        c.assignments.map(a => ({
          title: a.title,
          isSubmitted: a.submissions.length > 0,
          submittedAt: a.submissions[0]?.submittedAt || null,
        }))
      ),
      lastActiveAt: lastActivity,
    };
  });

  const courses = (courseEnrollments as any[]).map(e => {
    const episodes = (e.course.courseEpisodes as any[]) ?? [];
    const total = episodes.length;
    const completed = episodes.filter(ep => ep.progress[0]?.completed).length;
    const lastActivity = episodes
      .flatMap(ep => (ep.progress as any[]).map(p => p.updatedAt))
      .sort((a, b) => (b as any) - (a as any))[0] || null;
    return {
      courseId: e.courseId,
      courseTitle: e.course.title,
      status: e.completedAt ? 'completed' : 'active',
      overallPercent: total > 0 ? Math.round((completed / total) * 100) : (e.progressPercentage ?? 0),
      completedCount: completed,
      totalCount: total,
      episodes: episodes.map(ep => ({
        title: ep.title,
        isCompleted: !!ep.progress[0]?.completed,
        watchedSeconds: ep.progress[0]?.actualWatchedSecs ?? 0,
        durationSeconds: ep.durationSeconds ?? 0,
      })),
      lastActiveAt: lastActivity,
    };
  });

  return reply.send({ success: true, data: { workshops, courses }, error: null });
}

// ── MEMBER BADGES ─────────────────────────────────────────────────────

export async function listMemberBadgesHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as any;
  const badges = await req.server.prisma.memberBadge.findMany({
    where: { memberId: id },
    include: { badge: { select: { id: true, name: true, description: true, iconUrl: true } } },
    orderBy: { earnedAt: 'asc' },
  });
  return reply.send({ success: true, data: badges, error: null });
}

export async function listAllBadgesHandler(_req: FastifyRequest, reply: FastifyReply) {
  const badges = await _req.server.prisma.badge.findMany({ orderBy: { name: 'asc' } });
  return reply.send({ success: true, data: badges, error: null });
}

export async function assignBadgeHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as any;
  const { badgeId } = req.body as any;
  const existing = await req.server.prisma.memberBadge.findFirst({ where: { memberId: id, badgeId } });
  if (existing) return reply.send({ success: true, data: existing, error: null });
  const mb = await req.server.prisma.memberBadge.create({ data: { memberId: id, badgeId } });
  return reply.status(201).send({ success: true, data: mb, error: null });
}

export async function removeBadgeHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id, badgeId } = req.params as any;
  await req.server.prisma.memberBadge.deleteMany({ where: { memberId: id, badgeId } });
  return reply.send({ success: true, data: null, error: null });
}

// ── MEMBER ENROLLMENTS ────────────────────────────────────────────────

export async function listMemberEnrollmentsHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as any;
  const enrollments = await req.server.prisma.workshopEnrollment.findMany({
    where: { memberId: id },
    include: {
      workshop: { select: { id: true, title: true, thumbnailUrl: true, isActive: true, slug: true } },
    },
    orderBy: { enrolledAt: 'desc' },
  });
  return reply.send({ success: true, data: enrollments, error: null });
}

export async function enrollMemberInWorkshopHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as any;
  const { workshopId } = req.body as any;
  if (!workshopId) {
    return reply.status(400).send({ success: false, error: { code: 'VALIDATION_ERROR', message: 'workshopId is required' } });
  }
  const workshop = await req.server.prisma.workshop.findUnique({ where: { id: workshopId } });
  if (!workshop) {
    return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Workshop not found' } });
  }
  const enrollment = await req.server.prisma.workshopEnrollment.upsert({
    where: { workshopId_memberId: { workshopId, memberId: id } },
    update: { status: 'active' },
    create: { workshopId, memberId: id, status: 'active' },
  });
  return reply.status(201).send({ success: true, data: enrollment, error: null });
}

export async function removeMemberEnrollmentHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id, workshopId } = req.params as any;
  try {
    await req.server.prisma.workshopEnrollment.delete({
      where: { workshopId_memberId: { workshopId, memberId: id } },
    });
  } catch {
    return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Enrollment not found' } });
  }
  return reply.send({ success: true, data: null, error: null });
}

// ── MEMBER WATCH ANALYTICS ────────────────────────────────────────────

function parseUASimple(ua: string | null | undefined): { browser: string; os: string } {
  if (!ua) return { browser: 'Unknown', os: 'Unknown' };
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
  return { browser, os };
}

export async function getMemberWatchAnalyticsHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const { page = 1, limit = 25 } = req.query as { page?: number; limit?: number };
  // Workshop and course history are merged by date, so each source must supply every row up to
  // the end of the requested page; the merged list is then sliced to that page.
  const historyEnd = Math.min(5000, Math.max(1, Number(page)) * Number(limit));

  const member = await req.server.prisma.member.findUnique({ where: { id }, select: { id: true } });
  if (!member) {
    return reply.status(404).send({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Member not found' } });
  }

  const [workshopHistory, workshopHistoryTotal, workshopSummary, courseHistory, courseHistoryTotal, courseSummary, devices, securityEvents] = await Promise.all([
    // Paginated episode-level history (workshops)
    req.server.prisma.memberEpisodeProgress.findMany({
      where: { memberId: id },
      orderBy: { updatedAt: 'desc' },
      take: historyEnd,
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
            durationSeconds: true,
            challenge: {
              select: {
                workshop: { select: { id: true, title: true, slug: true } },
              },
            },
          },
        },
      },
    }),

    // Total count for pagination (workshops)
    req.server.prisma.memberEpisodeProgress.count({ where: { memberId: id } }),

    // Aggregate stats — workshops (all rows, minimal fields)
    req.server.prisma.memberEpisodeProgress.findMany({
      where: { memberId: id },
      select: { actualWatchedSecs: true, isCompleted: true },
    }),

    // Paginated episode-level history (courses)
    (req.server.prisma as any).courseEpisodeProgress.findMany({
      where: { memberId: id },
      orderBy: { updatedAt: 'desc' },
      take: historyEnd,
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
            durationSeconds: true,
            course: { select: { id: true, title: true, slug: true } },
          },
        },
      },
    }),

    // Total count for pagination (courses)
    (req.server.prisma as any).courseEpisodeProgress.count({ where: { memberId: id } }),

    // Aggregate stats — courses
    (req.server.prisma as any).courseEpisodeProgress.findMany({
      where: { memberId: id },
      select: { actualWatchedSecs: true, completed: true },
    }),

    // Active devices (last 30 days)
    req.server.prisma.memberSession.findMany({
      where: { memberId: id, lastActiveAt: { gt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
      orderBy: { lastActiveAt: 'desc' },
      select: { id: true, deviceId: true, ipAddress: true, userAgent: true, lastActiveAt: true, startedAt: true },
    }),

    // Security events for this member
    req.server.prisma.securityLog.findMany({
      where: { memberId: id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, eventType: true, metadata: true, createdAt: true },
    }),
  ]);

  // Aggregate stats — union of workshop + course progress rows
  const allSummary = [
    ...workshopSummary.map((p: any) => ({ actualWatchedSecs: p.actualWatchedSecs, isCompleted: p.isCompleted })),
    ...(courseSummary as any[]).map((p: any) => ({ actualWatchedSecs: p.actualWatchedSecs, isCompleted: p.completed })),
  ];
  const totalWatchSeconds = allSummary.reduce((s, p) => s + (p.actualWatchedSecs ?? 0), 0);
  const completedCount    = allSummary.filter(p => p.isCompleted).length;
  const inProgressCount   = allSummary.filter(p => !p.isCompleted && (p.actualWatchedSecs ?? 0) > 0).length;
  const completionRate    = allSummary.length > 0 ? Math.round((completedCount / allSummary.length) * 100) : 0;
  const historyTotal      = workshopHistoryTotal + Number(courseHistoryTotal);

  // Merge workshop + course watch history, sort by updatedAt desc, cap at page size
  const workshopHistoryItems = workshopHistory.map(p => {
    const dur = p.episode.durationSeconds ?? 0;
    const pct = dur > 0 ? Math.min(100, Math.round((p.actualWatchedSecs / dur) * 100)) : 0;
    return {
      type:             'workshop' as const,
      episodeId:        p.episodeId,
      episodeTitle:     p.episode.title,
      parentTitle:      p.episode.challenge.workshop.title,
      parentSlug:       p.episode.challenge.workshop.slug,
      // legacy field names kept for existing UI
      workshopTitle:    p.episode.challenge.workshop.title,
      workshopSlug:     p.episode.challenge.workshop.slug,
      durationSeconds:  dur,
      watchedSeconds:   p.actualWatchedSecs,
      lastPositionSecs: p.lastWatchedSecs,
      progressPct:      pct,
      isCompleted:      p.isCompleted,
      completedAt:      p.completedAt?.toISOString() ?? null,
      lastWatchedAt:    p.updatedAt.toISOString(),
    };
  });
  const courseHistoryItems = (courseHistory as any[]).map((p: any) => {
    const dur = p.episode.durationSeconds ?? 0;
    const pct = dur > 0 ? Math.min(100, Math.round((p.actualWatchedSecs / dur) * 100)) : 0;
    return {
      type:             'course' as const,
      episodeId:        p.episodeId,
      episodeTitle:     p.episode.title,
      parentTitle:      p.episode.course.title,
      parentSlug:       p.episode.course.slug,
      // legacy field name reused so existing UI column keeps working
      workshopTitle:    p.episode.course.title,
      workshopSlug:     p.episode.course.slug,
      durationSeconds:  dur,
      watchedSeconds:   p.actualWatchedSecs,
      lastPositionSecs: p.lastWatchedSecs,
      progressPct:      pct,
      isCompleted:      p.completed,
      completedAt:      p.completedAt?.toISOString() ?? null,
      lastWatchedAt:    p.updatedAt.toISOString(),
    };
  });
  const historyItems = [...workshopHistoryItems, ...courseHistoryItems]
    .sort((a, b) => (b.lastWatchedAt > a.lastWatchedAt ? 1 : -1))
    .slice(historyEnd - Number(limit), historyEnd);

  const deviceItems = devices.map(d => {
    const { browser, os } = parseUASimple(d.userAgent);
    return {
      id:           d.id,
      deviceId:     d.deviceId ?? null,
      browser,
      os,
      ipAddress:    d.ipAddress ?? null,
      lastActiveAt: d.lastActiveAt.toISOString(),
      startedAt:    d.startedAt.toISOString(),
    };
  });

  return reply.send({
    success: true,
    data: {
      stats: {
        totalWatchSeconds,
        totalEpisodes:    allSummary.length,
        completedEpisodes: completedCount,
        inProgressEpisodes: inProgressCount,
        completionRate,
        securityFlagCount: securityEvents.length,
      },
      history:       historyItems,
      historyTotal,
      devices:       deviceItems,
      securityEvents: securityEvents.map(e => ({
        id:        e.id,
        eventType: e.eventType,
        metadata:  e.metadata ?? {},
        createdAt: e.createdAt.toISOString(),
      })),
    },
    error: null,
  });
}

export async function getMemberActivityTimelineHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const { page = 1, limit = 30 } = req.query as { page?: number; limit?: number };

  const member = await req.server.prisma.member.findUnique({ where: { id }, select: { id: true } });
  if (!member) return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Member not found' } });

  const [activities, total] = await Promise.all([
    (req.server.prisma as any).activityLog.findMany({
      where: { userId: id, userType: 'member' },
      orderBy: { createdAt: 'desc' },
      take: Number(limit),
      skip: (Number(page) - 1) * Number(limit),
    }),
    (req.server.prisma as any).activityLog.count({ where: { userId: id, userType: 'member' } }),
  ]);

  return reply.send({ success: true, data: activities, meta: { total, page: Number(page), limit: Number(limit) }, error: null });
}

// ── Admin analytics ──────────────────────────────────────────────────────────
// Sources (2026-11-21 audit): members.last_active_at is written on every recorded
// activity minute (web heartbeat, app API calls, video progress — lib/memberActivity.ts);
// member_daily_activity holds the per-minute maps; lessons/watch time come from both
// course_episode_progress and member_episode_progress (workshops). The old
// health_score / total_points / current_streak columns are never written, so the
// health score here is computed: active days in the last 14 days, as a percentage.

const HEALTH_SQL = `(SELECT COUNT(*) FROM member_daily_activity d
                      WHERE d.member_id = m.id
                        AND d.activity_date > (now() AT TIME ZONE '${ACTIVITY_TIMEZONE}')::date - 14)`;
const BITS = (col: string) => `length(replace(${col}::text, '0', ''))`;

export async function getAnalyticsOverviewHandler(req: FastifyRequest, reply: FastifyReply) {
  const db = req.server.prisma;
  const tz = ACTIVITY_TIMEZONE;
  const today = `(now() AT TIME ZONE '${tz}')::date`;
  const weekStart = istWeekStart(new Date());

  const [members, learning, activity, tasks, reports, health, daily, legacy, trackingSince] = await Promise.all([
    db.$queryRawUnsafe<any[]>(`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS new7d,
             COUNT(*) FILTER (WHERE (last_active_at AT TIME ZONE '${tz}')::date = ${today})::int AS active_today,
             COUNT(*) FILTER (WHERE last_active_at >= now() - interval '7 days')::int AS active7d,
             COUNT(*) FILTER (WHERE last_active_at >= now() - interval '30 days')::int AS active30d,
             COUNT(*) FILTER (WHERE last_active_at IS NULL)::int AS never_active
        FROM members WHERE deleted_at IS NULL`),
    db.$queryRawUnsafe<any[]>(`
      SELECT (SELECT COUNT(*) FROM course_enrollments)::int   AS course_enrollments,
             (SELECT COUNT(*) FROM workshop_enrollments)::int AS workshop_enrollments,
             (SELECT COUNT(*) FROM course_episode_progress WHERE completed)::int    AS course_lessons,
             (SELECT COUNT(*) FROM member_episode_progress WHERE is_completed)::int AS workshop_episodes,
             ((SELECT COUNT(*) FROM course_episode_progress WHERE completed AND completed_at >= now() - interval '30 days')
            + (SELECT COUNT(*) FROM member_episode_progress WHERE is_completed AND completed_at >= now() - interval '30 days'))::int AS lessons30d,
             (COALESCE((SELECT SUM(actual_watched_secs) FROM course_episode_progress), 0)
            + COALESCE((SELECT SUM(actual_watched_secs) FROM member_episode_progress), 0))::bigint AS watch_secs,
             (SELECT COUNT(*) FROM course_enrollments WHERE completed_at IS NOT NULL)::int AS courses_completed`),
    db.$queryRawUnsafe<any[]>(`
      SELECT COALESCE(SUM(${BITS('active_bits')}), 0)::int AS active_minutes,
             COALESCE(SUM(${BITS('media_bits')}), 0)::int  AS video_minutes,
             COUNT(DISTINCT member_id)::int AS members
        FROM member_daily_activity WHERE activity_date > ${today} - 30`),
    db.$queryRawUnsafe<any[]>(`
      SELECT COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS submitted30d,
             COUNT(*) FILTER (WHERE status = 'pending')::int AS pending
        FROM task_submissions`),
    db.$queryRawUnsafe<any[]>(`
      SELECT (SELECT COUNT(DISTINCT member_id) FROM course_weekly_feedback WHERE submitted_at >= $1)::int AS submitted,
             (SELECT COUNT(DISTINCT ce.member_id) FROM course_enrollments ce
                JOIN members m ON m.id = ce.member_id
               WHERE m.deleted_at IS NULL AND m.status = 'active')::int AS required`, weekStart),
    db.$queryRawUnsafe<any[]>(`
      SELECT COALESCE(ROUND(AVG(${HEALTH_SQL}) * 100.0 / 14, 1), 0)::float AS avg
        FROM members m WHERE m.deleted_at IS NULL AND m.status = 'active'`),
    db.$queryRawUnsafe<any[]>(`
      SELECT to_char(g.day, 'YYYY-MM-DD') AS date,
             COUNT(d.member_id)::int AS members,
             COALESCE(SUM(${BITS('d.active_bits')}), 0)::int AS minutes,
             COALESCE(SUM(${BITS('d.media_bits')}), 0)::int  AS "videoMinutes"
        FROM generate_series(${today} - 29, ${today}, interval '1 day') AS g(day)
        LEFT JOIN member_daily_activity d ON d.activity_date = g.day::date
       GROUP BY g.day ORDER BY g.day`),
    Promise.all([
      db.memberChallengeProgress.count({ where: { status: 'completed' } }),
      db.assignmentSubmission.count(),
    ]),
    getTrackingStartDate(db as any),
  ]);

  const m = members[0], l = learning[0], a = activity[0], t = tasks[0], r = reports[0];
  return reply.send({
    success: true,
    data: {
      // keys the dashboard already reads
      totalMembers: m.total,
      newMembersLast7d: m.new7d,
      activeMembers30d: m.active30d,
      totalEnrollments: l.course_enrollments + l.workshop_enrollments,
      completedEpisodes: l.course_lessons + l.workshop_episodes,
      completedChallenges: legacy[0],
      submittedAssignments: legacy[1],
      avgHealthScore: Number(health[0]?.avg ?? 0),
      // accurate activity
      activeToday: m.active_today,
      activeMembers7d: m.active7d,
      neverActive: m.never_active,
      courseEnrollments: l.course_enrollments,
      workshopEnrollments: l.workshop_enrollments,
      coursesCompleted: l.courses_completed,
      courseLessonsCompleted: l.course_lessons,
      workshopEpisodesCompleted: l.workshop_episodes,
      lessonsCompleted30d: l.lessons30d,
      totalWatchHours: Math.round(Number(l.watch_secs) / 360) / 10,
      activeMinutes30d: a.active_minutes,
      videoMinutes30d: a.video_minutes,
      avgActiveMinutesPerMember30d: a.members ? Math.round(a.active_minutes / a.members) : 0,
      tasksSubmitted30d: t.submitted30d,
      tasksPendingReview: t.pending,
      weeklyReports: { submitted: r.submitted, required: r.required, weekStart: weekStart.toISOString() },
      dailyActive: daily,
      trackingSince,
      timeZone: tz,
    },
    error: null,
  });
}

export async function getAtRiskMembersHandler(req: FastifyRequest, reply: FastifyReply) {
  const q = req.query as { inactiveDays?: string; completionThreshold?: string; page?: string; limit?: string };
  const inactiveDays = Math.max(1, Math.min(365, Math.floor(Number(q.inactiveDays) || 7)));
  const threshold = Math.max(0, Math.min(100, Number(q.completionThreshold) || 50));
  const limit = Math.max(1, Math.min(500, Math.floor(Number(q.limit) || 20)));
  const page = Math.max(1, Math.floor(Number(q.page) || 1));

  // Active members who are enrolled in something but have gone quiet.
  const where = `
    FROM members m
   WHERE m.deleted_at IS NULL AND m.status = 'active'
     AND (m.last_active_at IS NULL OR m.last_active_at < now() - make_interval(days => $1::int))
     AND (EXISTS (SELECT 1 FROM course_enrollments ce WHERE ce.member_id = m.id)
       OR EXISTS (SELECT 1 FROM workshop_enrollments we WHERE we.member_id = m.id))
     AND ${HEALTH_SQL} * 100.0 / 14 < $2::numeric`;

  const [rows, count] = await Promise.all([
    req.server.prisma.$queryRawUnsafe<any[]>(`
      SELECT m.id, m.first_name AS "firstName", m.last_name AS "lastName", m.email, m.phone,
             m.last_active_at AS "lastActiveAt",
             ROUND(${HEALTH_SQL} * 100.0 / 14)::int AS "healthScore",
             (SELECT COUNT(*) FROM course_enrollments ce WHERE ce.member_id = m.id)::int AS "courseEnrollments",
             (SELECT COUNT(*) FROM workshop_enrollments we WHERE we.member_id = m.id)::int AS "workshopEnrollments"
      ${where}
      ORDER BY m.last_active_at DESC NULLS LAST, m.created_at ASC
      LIMIT $3 OFFSET $4`, inactiveDays, threshold, limit, (page - 1) * limit),
    req.server.prisma.$queryRawUnsafe<{ total: number }[]>(`SELECT COUNT(*)::int AS total ${where}`, inactiveDays, threshold),
  ]);

  const data = rows.map((r) => ({ ...r, _count: { workshopEnrollments: r.workshopEnrollments, courseEnrollments: r.courseEnrollments } }));
  return reply.send({ success: true, data, meta: { total: count[0]?.total ?? 0, page, limit, inactiveDays }, error: null });
}

/** GET /api/members/analytics/members — searchable, filterable member activity table. */
export async function getMemberActivityAnalyticsHandler(req: FastifyRequest, reply: FastifyReply) {
  const f = parseMemberAnalyticsFilters(req.query as Record<string, unknown>);
  const weekStart = istWeekStart(new Date());
  const list = buildMemberAnalyticsQuery(f, ACTIVITY_TIMEZONE, weekStart);
  const count = buildMemberAnalyticsCountQuery(f, ACTIVITY_TIMEZONE, weekStart);
  const [rows, totalRows] = await Promise.all([
    req.server.prisma.$queryRawUnsafe<any[]>(list.sql, ...list.params),
    req.server.prisma.$queryRawUnsafe<{ total: number }[]>(count.sql, ...count.params),
  ]);
  const data = rows.map((r) => ({
    id: r.id,
    memberId: r.member_id,
    name: [r.first_name, r.last_name].filter(Boolean).join(' '),
    email: r.email,
    phone: r.phone,
    status: r.status,
    plan: r.plan,
    batchName: r.batch_name,
    accountManagerName: r.account_manager_name,
    joinedAt: r.created_at,
    lastActiveAt: r.last_active_at,
    activeDays: r.active_days,
    activeMinutes: r.active_minutes,
    videoMinutes: r.video_minutes,
    lessonsCompleted: r.lessons_range,
    lessonsCompletedTotal: r.lessons_total,
    watchMinutesTotal: Math.round(Number(r.watch_secs) / 60),
    coursesEnrolled: r.courses,
    tasksSubmitted: r.tasks_range,
    weeklyReportSubmitted: r.weekly_report,
  }));
  return reply.send({
    success: true,
    data,
    meta: { total: totalRows[0]?.total ?? 0, page: f.page, limit: f.limit, rangeDays: f.rangeDays },
    error: null,
  });
}

export async function getCompletionMatrixHandler(req: FastifyRequest, reply: FastifyReply) {
  const { workshopId } = req.params as { workshopId: string };
  const { page = 1, limit = 50 } = req.query as { page?: number; limit?: number };

  const workshop = await req.server.prisma.workshop.findUnique({
    where: { id: workshopId },
    select: { id: true, title: true },
  });
  if (!workshop) return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Workshop not found' } });

  // 1. Get challenges ordered by WorkshopFlowItem.order (user-visible sequence)
  const [flowItems, allChallenges] = await Promise.all([
    req.server.prisma.workshopFlowItem.findMany({
      where: { workshopId, challengeId: { not: null } },
      select: { challengeId: true, order: true },
      orderBy: { order: 'asc' },
    }),
    req.server.prisma.challenge.findMany({
      where: { workshopId },
      select: { id: true, title: true, numberLabel: true, type: true },
    }),
  ]);

  const flowOrderMap = new Map<string, number>();
  for (const fi of flowItems) {
    if (fi.challengeId) flowOrderMap.set(fi.challengeId, fi.order);
  }
  const challenges = allChallenges.sort((a, b) =>
    (flowOrderMap.get(a.id) ?? 9999) - (flowOrderMap.get(b.id) ?? 9999)
  );

  // 2. Paginated enrollments
  const [enrollments, enrollmentTotal] = await Promise.all([
    req.server.prisma.workshopEnrollment.findMany({
      where: { workshopId },
      include: { member: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: { enrolledAt: 'desc' },
      take: Number(limit),
      skip: (Number(page) - 1) * Number(limit),
    }),
    req.server.prisma.workshopEnrollment.count({ where: { workshopId } }),
  ]);

  const memberIds = enrollments.map(e => e.memberId);
  const watchChallengeIds   = challenges.filter(c => c.type === 'watch').map(c => c.id);
  const nonWatchChallengeIds = challenges.filter(c => c.type !== 'watch').map(c => c.id);

  // 3. Non-watch: MemberChallengeProgress
  // 4. Watch: check all episodes completed via MemberEpisodeProgress
  const [challengeProgressRows, watchEpisodes] = await Promise.all([
    nonWatchChallengeIds.length > 0
      ? req.server.prisma.memberChallengeProgress.findMany({
          where: { memberId: { in: memberIds }, challengeId: { in: nonWatchChallengeIds }, status: 'completed' },
          select: { memberId: true, challengeId: true },
        })
      : Promise.resolve([]),
    watchChallengeIds.length > 0
      ? req.server.prisma.workshopEpisode.findMany({
          where: { challengeId: { in: watchChallengeIds } },
          select: { id: true, challengeId: true },
        })
      : Promise.resolve([]),
  ]);

  // memberId → Set<challengeId> for non-watch challenges
  const challengeProgressMap = new Map<string, Set<string>>();
  for (const p of challengeProgressRows) {
    if (!challengeProgressMap.has(p.memberId)) challengeProgressMap.set(p.memberId, new Set());
    challengeProgressMap.get(p.memberId)!.add(p.challengeId);
  }

  // challengeId → episodeId[] for watch challenges
  const episodesByChallengeId = new Map<string, string[]>();
  for (const ep of watchEpisodes) {
    if (!episodesByChallengeId.has(ep.challengeId)) episodesByChallengeId.set(ep.challengeId, []);
    episodesByChallengeId.get(ep.challengeId)!.push(ep.id);
  }

  const allEpisodeIds = watchEpisodes.map(e => e.id);
  const completedEpisodeRows = allEpisodeIds.length > 0 && memberIds.length > 0
    ? await req.server.prisma.memberEpisodeProgress.findMany({
        where: { memberId: { in: memberIds }, episodeId: { in: allEpisodeIds }, isCompleted: true },
        select: { memberId: true, episodeId: true },
      })
    : [];

  // memberId → Set<episodeId> for completed watch episodes
  const completedEpisodeMap = new Map<string, Set<string>>();
  for (const ep of completedEpisodeRows) {
    if (!completedEpisodeMap.has(ep.memberId)) completedEpisodeMap.set(ep.memberId, new Set());
    completedEpisodeMap.get(ep.memberId)!.add(ep.episodeId);
  }

  function isChallengeCompleted(memberId: string, challenge: { id: string; type: string }): boolean {
    if (challenge.type !== 'watch') {
      return challengeProgressMap.get(memberId)?.has(challenge.id) ?? false;
    }
    const epIds = episodesByChallengeId.get(challenge.id) ?? [];
    if (epIds.length === 0) return false;
    const memberEps = completedEpisodeMap.get(memberId) ?? new Set<string>();
    return epIds.every(eid => memberEps.has(eid));
  }

  const rows = enrollments.map(e => ({
    member: e.member,
    enrolledAt: e.enrolledAt,
    status: e.status,
    challenges: challenges.map(c => ({
      challengeId: c.id,
      type: c.type,
      completed: isChallengeCompleted(e.memberId, c),
    })),
    completedCount: challenges.filter(c => isChallengeCompleted(e.memberId, c)).length,
    totalCount: challenges.length,
  }));

  return reply.send({
    success: true,
    data: {
      workshopId,
      workshopTitle: workshop.title,
      challenges: challenges.map(c => ({ id: c.id, title: c.title, numberLabel: c.numberLabel, type: c.type })),
      rows,
      enrollmentTotal,
    },
    error: null,
    meta: { total: enrollmentTotal, page: Number(page), limit: Number(limit) },
  });
}

export async function reviewAssignmentHandler(req: FastifyRequest, reply: FastifyReply) {
  const { submissionId } = req.params as { submissionId: string };
  const { reviewNote } = req.body as { reviewNote?: string };

  const submission = await req.server.prisma.assignmentSubmission.findUnique({ where: { id: submissionId } });
  if (!submission) return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Submission not found' } });
  if (submission.reviewedAt) return reply.status(409).send({ success: false, error: { code: 'ALREADY_REVIEWED', message: 'This submission has already been reviewed' } });

  const admin = await req.server.prisma.admin.findFirst({
    where: { clerkId: req.user as string },
    select: { fullName: true },
  });
  const reviewedBy = admin?.fullName ?? (req.user as string);

  const updated = await req.server.prisma.assignmentSubmission.update({
    where: { id: submissionId },
    data: { reviewNote: reviewNote ?? null, reviewedBy, reviewedAt: new Date() },
    select: { id: true, reviewNote: true, reviewedBy: true, reviewedAt: true, submittedAt: true, answerText: true },
  });

  return reply.send({ success: true, data: updated, error: null });
}

export async function listAllAssignmentSubmissionsHandler(req: FastifyRequest, reply: FastifyReply) {
  const { page = 1, limit = 20, reviewed, workshopId } = req.query as {
    page?: number; limit?: number; reviewed?: string; workshopId?: string;
  };

  const where: any = {};
  if (reviewed === 'true')  where.reviewedAt = { not: null };
  if (reviewed === 'false') where.reviewedAt = null;
  if (workshopId) {
    where.assignment = { challenge: { workshopId } };
  }

  const [submissions, total] = await Promise.all([
    req.server.prisma.assignmentSubmission.findMany({
      where,
      orderBy: { submittedAt: 'desc' },
      take: Number(limit),
      skip: (Number(page) - 1) * Number(limit),
      include: {
        member: { select: { id: true, firstName: true, lastName: true, email: true } },
        assignment: {
          select: {
            id: true,
            title: true,
            challenge: {
              select: {
                id: true,
                title: true,
                workshop: { select: { id: true, title: true } },
              },
            },
          },
        },
      },
    }),
    req.server.prisma.assignmentSubmission.count({ where }),
  ]);

  return reply.send({ success: true, data: submissions, meta: { total, page: Number(page), limit: Number(limit) }, error: null });
}

// POST /api/members/:id/approve  (admin only — approve a self-registered pending member)
export async function approveMemberHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as Record<string, any>;

    const existing = await request.server.prisma.member.findUnique({
      where: { id },
      select: { id: true, status: true, createdBy: true, verificationStatus: true, profilePhotoUrl: true } as any,
    });
    if (!existing) return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Member not found' } });
    // Admin-direct-created members (createdBy set) skip self-onboarding entirely and
    // remain immediately approvable, exactly as before. Self-signed-up members
    // (createdBy null) must have actually submitted the onboarding wizard
    // (verificationStatus === 'under_review') first. See SELF_ONBOARDING_SPECKIT.md §5.5.
    if (!canApproveMember({
      status: (existing as any).status,
      createdBy: (existing as any).createdBy,
      verificationStatus: (existing as any).verificationStatus,
    })) {
      return reply.status(400).send({ success: false, error: { code: 'BAD_REQUEST', message: 'Member is not eligible for approval yet' } });
    }
    // Never submitted the form: activate, but leave onboarding open (the photo
    // is then asked for when they submit it).
    const keepOnboardingOpen = approvalKeepsOnboardingOpen({
      createdBy: (existing as any).createdBy,
      verificationStatus: (existing as any).verificationStatus,
    });
    // Approval completes onboarding, which requires a profile photo for a
    // self-registered member (the saved one, or one uploaded with this approval).
    if (!keepOnboardingOpen && approvalMissingProfilePhoto({
      createdBy: (existing as any).createdBy,
      profilePhotoUrl: (existing as any).profilePhotoUrl,
      suppliedPhotoUrl: body.profilePhotoUrl,
    })) {
      return reply.status(400).send({ success: false, error: { code: 'PROFILE_PHOTO_REQUIRED', message: 'Profile photo is required. Ask the member to upload their photo (Request changes), or upload one here, before approving.' } });
    }

    const {
      password, dob, businessEstablishedOn, accountManagerId, batchId, subscriptionEndsAt,
      status: _ignoredStatus, verificationStatus: _ignoredVerificationStatus,
      onboardingCompleted: _ignoredOnboardingCompleted, onboardingReviewedAt: _ignoredOnboardingReviewedAt,
      onboardingReviewedBy: _ignoredOnboardingReviewedBy,
      // Raw SQL columns — not in Prisma schema; written separately via writeSkillFields / saveMemberAdminOverride
      hasWebsite, weeklyWebsiteOrders,
      skillBusinessFoundation, skillContent, skillFunnels, skillAds, skillSales, skillOverallMarketing,
      weeklyLearningHours, teamSize, businessStartedFrom, instagramStats, facebookStats,
      websiteUrl, revenueGoalAfterTbt,
      overrideModules, allowedModules, businessCategories,
      ...rest
    } = body;

    const admin = await request.server.prisma.admin.findFirst({ where: { clerkId: request.user }, select: { id: true } });
    const adminId = admin?.id ?? null;

    // Filter out empty strings — enum fields (gender, preferredSessionMode, etc.) reject "" in Prisma
    const data: any = keepOnboardingOpen
      ? { status: 'active' }
      : {
          status: 'active',
          verificationStatus: 'verified',
          onboardingCompleted: true,
          onboardingReviewedAt: new Date(),
          onboardingReviewedBy: adminId,
        };
    for (const key in rest) {
      if ((rest as any)[key] !== '' && (rest as any)[key] !== undefined) {
        data[key] = (rest as any)[key];
      }
    }

    if (dob) data.dob = new Date(dob);
    if (businessEstablishedOn) data.businessEstablishedOn = new Date(businessEstablishedOn);
    if (accountManagerId) data.accountManager = { connect: { id: accountManagerId } };
    if (batchId) data.batch = { connect: { id: batchId } };

    if (password && password.trim() !== '') {
      const bcrypt = await import('bcrypt');
      data.passwordHash = await bcrypt.hash(password, 12);
      try {
        const member = await request.server.prisma.member.findUnique({ where: { id }, select: { email: true, firstName: true, lastName: true, clerkId: true } });
        if (member) {
          if ((member as any).clerkId) {
            await request.server.clerk.users.updateUser((member as any).clerkId, { password });
          } else {
            const baseUsername = (member.email).split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_');
            const clerkUser = await request.server.clerk.users.createUser({
              emailAddress: [member.email], password,
              username: `${baseUsername}_${Math.floor(100 + Math.random() * 900)}`,
              firstName: member.firstName, lastName: member.lastName || undefined,
            });
            data.clerkId = clerkUser.id;
          }
        }
      } catch (_) {}
    }

    const updated = await request.server.prisma.member.update({ where: { id }, data });

    // Write raw SQL skill/growth fields (not in Prisma schema)
    await writeSkillFields(request.server.prisma, id, {
      hasWebsite, weeklyWebsiteOrders,
      skillBusinessFoundation, skillContent, skillFunnels, skillAds, skillSales, skillOverallMarketing,
      weeklyLearningHours, teamSize, businessStartedFrom, instagramStats, facebookStats,
      websiteUrl, revenueGoalAfterTbt,
    });

    // CP-14: per-member course module override
    if (overrideModules !== undefined || allowedModules !== undefined) {
      await saveMemberAdminOverride(
        request.server.prisma,
        id,
        overrideModules === false ? null : (Array.isArray(allowedModules) ? allowedModules : []),
      );
      void invalidateMemberModuleAccess(request.server.redis ?? null, id);
    }

    // CV-06: persist admin-assigned business category visibility gate
    if (businessCategories !== undefined) {
      await request.server.prisma.$executeRawUnsafe(
        `INSERT INTO member_business_profiles (member_id, business_categories)
         VALUES ($1::uuid, $2::jsonb)
         ON CONFLICT (member_id) DO UPDATE SET business_categories = EXCLUDED.business_categories`,
        id,
        JSON.stringify(Array.isArray(businessCategories) ? businessCategories : []),
      );
      void invalidateCache(request.server.redis ?? null, `courses:personalization:v3:${id}`);
    }

    // Create subscription if a paid plan + end date are provided
    const approvedPlan = data.membershipPlan;
    if (subscriptionEndsAt && subscriptionEndsAt.trim() !== '' && approvedPlan && approvedPlan !== 'free') {
      await request.server.prisma.subscription.create({
        data: {
          memberId: id,
          plan: approvedPlan as any,
          startsAt: new Date(),
          endsAt: new Date(subscriptionEndsAt),
          amount: 0,
          status: 'active',
        },
      });
    }

    // Approved after onboarding → courses marked "free for approved members"
    // (Canva, CapCut, Google My Business …) unlock without payment.
    await grantFreeCoursesToApprovedMembers(request.server.prisma, { memberId: id })
      .then(() => invalidateCache(request.server.redis ?? null, `courses:personalization:v3:${id}`))
      .catch((err) => request.log.error({ err, memberId: id }, 'free course grant on approval failed'));

    void invalidateCache(request.server.redis ?? null, `me:${id}`);
    request.server.io.to('admin').emit('admin:member_approved', { memberId: id });

    // Notify the member — in-app inbox row (with a real destination), live
    // socket push, and FCM in one call. See lib/notifications.ts.
    void notifyMembers(request.server, {
      memberIds: [id],
      title: 'Account Approved 🎉',
      body: keepOnboardingOpen
        ? 'Your TBT account has been approved. Please complete your onboarding form so our team has your details.'
        : 'Your TBT account has been approved. Welcome to the community!',
      type: 'member_approved',
      actionUrl: keepOnboardingOpen ? '/onboarding' : '/dashboard',
    });

    return reply.send({ success: true, data: { ...(updated as any), onboardingOpen: keepOnboardingOpen }, error: null });
  } catch (err: any) {
    request.server.log.error({ err }, 'Failed to approve member');
    return reply.status(500).send({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: err.message } });
  }
}

// POST /api/members/:id/reject  (admin only — reject a submitted onboarding application)
export async function rejectMemberHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { id } = request.params as { id: string };
    const { reason } = (request.body || {}) as { reason?: string };
    if (!reason || !reason.trim()) {
      return reply.status(400).send({ success: false, error: { code: 'BAD_REQUEST', message: 'A reason is required to reject an application' } });
    }

    const existing = await request.server.prisma.member.findUnique({
      where: { id },
      select: { verificationStatus: true } as any,
    });
    if (!existing) return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Member not found' } });
    if (!canReviewOnboarding((existing as any).verificationStatus)) {
      return reply.status(400).send({ success: false, error: { code: 'BAD_REQUEST', message: 'Application is not awaiting review' } });
    }

    const admin = await request.server.prisma.admin.findFirst({ where: { clerkId: request.user }, select: { id: true } });
    const adminId = admin?.id ?? null;
    const updated = await request.server.prisma.member.update({
      where: { id },
      data: {
        verificationStatus: 'rejected',
        onboardingReviewedAt: new Date(),
        onboardingReviewedBy: adminId,
        onboardingReviewNote: reason.trim(),
      } as any,
    });

    void invalidateCache(request.server.redis ?? null, `me:${id}`);
    request.server.io.to('admin').emit('admin:member_rejected', { memberId: id });
    // Deep-links to /onboarding, which renders RejectedView with this exact
    // reason (member.onboardingReviewNote) and a WhatsApp support CTA.
    void notifyMembers(request.server, {
      memberIds: [id],
      title: 'Onboarding Not Approved',
      body: reason.trim(),
      type: 'member_rejected',
      actionUrl: '/onboarding',
    });

    return reply.send({ success: true, data: updated, error: null });
  } catch (err: any) {
    request.server.log.error({ err }, 'Failed to reject member onboarding');
    return reply.status(500).send({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: err.message } });
  }
}

// POST /api/members/:id/request-changes  (admin only — send a submitted application back for corrections)
export async function requestMemberChangesHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { id } = request.params as { id: string };
    const { note } = (request.body || {}) as { note?: string };
    if (!note || !note.trim()) {
      return reply.status(400).send({ success: false, error: { code: 'BAD_REQUEST', message: 'A note is required to request changes' } });
    }

    const existing = await request.server.prisma.member.findUnique({
      where: { id },
      select: { verificationStatus: true } as any,
    });
    if (!existing) return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Member not found' } });
    if (!canReviewOnboarding((existing as any).verificationStatus)) {
      return reply.status(400).send({ success: false, error: { code: 'BAD_REQUEST', message: 'Application is not awaiting review' } });
    }

    const admin = await request.server.prisma.admin.findFirst({ where: { clerkId: request.user }, select: { id: true } });
    const adminId = admin?.id ?? null;
    const updated = await request.server.prisma.member.update({
      where: { id },
      data: {
        verificationStatus: 'changes_requested',
        onboardingReviewedAt: new Date(),
        onboardingReviewedBy: adminId,
        onboardingReviewNote: note.trim(),
      } as any,
    });

    void invalidateCache(request.server.redis ?? null, `me:${id}`);
    request.server.io.to('admin').emit('admin:member_changes_requested', { memberId: id });
    // Deep-links to /onboarding, which renders the wizard pre-filled with
    // this note (member.onboardingReviewNote) for the member to act on.
    void notifyMembers(request.server, {
      memberIds: [id],
      title: 'Action Required',
      body: note.trim(),
      type: 'member_changes_requested',
      actionUrl: '/onboarding',
    });

    void request.server.prisma.member.findUnique({ where: { id }, select: { phone: true } as any })
      .then((m: any) => {
        if (m?.phone) {
          void sendWhatsappMessage(
            m.phone,
            `Your TBT onboarding application requires some changes.\n\n${note.trim()}\n\nPlease log in to the TBT app to update your details and resubmit.`,
          ).catch(() => {});
        }
      }).catch(() => {});

    return reply.send({ success: true, data: updated, error: null });
  } catch (err: any) {
    request.server.log.error({ err }, 'Failed to request onboarding changes');
    return reply.status(500).send({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: err.message } });
  }
}

// POST /api/members/coins/grant — bulk or batch coin grant
export async function grantCoinsHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { amount, reason, scope, batchId, skipExisting } =
      request.body as { amount: number; reason?: string; scope: 'bulk' | 'batch'; batchId?: string; skipExisting?: boolean };

    if (!amount || !Number.isInteger(amount) || amount <= 0 || amount > 100000) {
      return reply.status(400).send({ success: false, data: null, error: 'amount must be a positive integer ≤ 100,000' });
    }
    if (scope === 'batch' && !batchId) {
      return reply.status(400).send({ success: false, data: null, error: 'batchId is required for batch scope' });
    }

    // Resolve target member IDs
    let memberIds: string[];
    if (scope === 'batch') {
      const rows = await request.server.prisma.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT id FROM members WHERE batch_id = $1::uuid AND status = 'active'`,
        batchId,
      );
      memberIds = rows.map(r => r.id);
    } else {
      const rows = await request.server.prisma.member.findMany({
        where: { status: 'active' },
        select: { id: true },
      });
      memberIds = rows.map(r => r.id);
    }

    if (memberIds.length === 0) {
      return reply.send({ success: true, data: { granted: 0, skipped: 0, memberIds: [] }, error: null });
    }

    // Optionally skip members who already have any coins
    let targets = memberIds;
    let skipped = 0;
    if (skipExisting !== false) { // default: skip members who already have coins
      const existing = await request.server.prisma.$queryRawUnsafe<Array<{ member_id: string }>>(
        `SELECT DISTINCT member_id FROM tbt_activity_log WHERE member_id = ANY($1::uuid[])`,
        memberIds,
      );
      const existingSet = new Set(existing.map(r => r.member_id));
      targets = memberIds.filter(id => !existingSet.has(id));
      skipped = memberIds.length - targets.length;
    }

    if (targets.length === 0) {
      return reply.send({ success: true, data: { granted: 0, skipped, memberIds: [] }, error: null });
    }

    const note = reason?.trim() || 'admin_grant';
    const values = targets.map((_, i) => `(gen_random_uuid(), $${i * 3 + 1}::uuid, $${i * 3 + 2}, $${i * 3 + 3}, NOW())`).join(', ');
    const params = targets.flatMap(id => [id, note, amount]);
    await request.server.prisma.$executeRawUnsafe(
      `INSERT INTO tbt_activity_log (id, member_id, source, points, created_at) VALUES ${values}`,
      ...params,
    );

    return reply.send({ success: true, data: { granted: targets.length, skipped, memberIds: targets }, error: null });
  } catch (err: any) {
    request.server.log.error({ err }, 'Failed to grant coins');
    return reply.status(500).send({ success: false, data: null, error: err.message });
  }
}

export async function addMemberCoinsHandler(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { id } = request.params as { id: string };
    const { amount, reason } = request.body as { amount: number; reason?: string };

    if (!amount || !Number.isInteger(amount) || amount <= 0 || amount > 100000) {
      return reply.status(400).send({ success: false, error: { code: 'INVALID_AMOUNT', message: 'amount must be a positive integer ≤ 100,000' } });
    }

    const member = await request.server.prisma.member.findUnique({ where: { id }, select: { id: true } });
    if (!member) return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Member not found' } });

    const note = reason?.trim() || 'admin_grant';
    await request.server.prisma.$executeRawUnsafe(
      `INSERT INTO tbt_activity_log (id, member_id, source, points, created_at) VALUES (gen_random_uuid(), $1::uuid, $2, $3, NOW())`,
      id, note, amount,
    );

    const rows = await request.server.prisma.$queryRawUnsafe<Array<{ total: bigint }>>(
      `SELECT COALESCE(SUM(points), 0) AS total FROM tbt_activity_log WHERE member_id = $1::uuid`,
      id,
    );
    const newBalance = Number(rows[0]?.total ?? 0);

    void invalidateCache(request.server.redis ?? null, `me:${id}`);
    return reply.send({ success: true, data: { added: amount, newBalance }, error: null });
  } catch (err: any) {
    request.server.log.error({ err }, 'Failed to add coins to member');
    return reply.status(500).send({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: err.message } });
  }
}

// ─── ARM-01: Admin Revenue Management ─────────────────────────────────────────

function isoWeekAdminHelper(utcNow: Date): { isoWeek: number; isoYear: number } {
  const ist = new Date(utcNow.getTime() + 5.5 * 60 * 60 * 1000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const isoWeek = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { isoWeek, isoYear: d.getUTCFullYear() };
}

function mapAdminRevenueRow(r: any, weekNumber: number, year: number) {
  return {
    weekNumber, year,
    revenueGenerated:   r.revenue_generated   != null ? Number(r.revenue_generated) : null,
    revenuePrev:        r.revenue_prev        != null ? Number(r.revenue_prev) : null,
    numberOfOrders:     r.number_of_orders    != null ? Number(r.number_of_orders) : null,
    ordersPrev:         r.orders_prev         != null ? Number(r.orders_prev) : null,
    adBudgetSpent:      r.ad_budget_spent     != null ? Number(r.ad_budget_spent) : null,
    roas:               r.roas               != null ? Number(r.roas) : null,
    customerAcqCost:    r.customer_acq_cost   != null ? Number(r.customer_acq_cost) : null,
    organicLeads:       r.organic_leads       != null ? Number(r.organic_leads) : null,
    leadsPrev:          r.leads_prev          != null ? Number(r.leads_prev) : null,
    avgOrderValue:      r.avg_order_value     != null ? Number(r.avg_order_value) : null,
    rtoReturnsPercent:  r.rto_returns_percent != null ? Number(r.rto_returns_percent) : null,
    conversionRate:     r.conversion_rate     != null ? Number(r.conversion_rate) : null,
    platformBadge:      r.platform_badge      ?? null,
    dailyRevenue:       r.daily_revenue       ?? null,
    dailyOrders:        r.daily_orders        ?? null,
    updatedAt:          r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

export async function getMemberRevenueAdminHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const q = request.query as { week?: string; year?: string };
  const { isoWeek: curWeek, isoYear: curYear } = isoWeekAdminHelper(new Date());
  const weekNumber = q.week ? parseInt(q.week, 10) : curWeek;
  const year       = q.year ? parseInt(q.year, 10) : curYear;

  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT * FROM member_revenue_reports WHERE member_id = $1::uuid AND week_number = $2 AND year = $3 LIMIT 1`,
    id, weekNumber, year,
  ).catch(() => []);

  return reply.send({ success: true, data: rows.length ? mapAdminRevenueRow(rows[0], weekNumber, year) : null, error: null });
}

export async function getMemberRevenueHistoryAdminHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };

  const rows = await request.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT * FROM member_revenue_reports WHERE member_id = $1::uuid ORDER BY year DESC, week_number DESC LIMIT 8`,
    id,
  ).catch(() => []);

  const weeks = rows.map(r => mapAdminRevenueRow(r, Number(r.week_number), Number(r.year)));
  return reply.send({ success: true, data: { weeks }, error: null });
}

export async function upsertMemberRevenueAdminHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const body = request.body as Record<string, any>;
  const { isoWeek: curWeek, isoYear: curYear } = isoWeekAdminHelper(new Date());
  const weekNumber = body.weekNumber ?? curWeek;
  const year       = body.year       ?? curYear;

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
    id, weekNumber, year,
    body.revenueGenerated ?? null, body.revenuePrev ?? null,
    body.numberOfOrders   ?? null, body.ordersPrev  ?? null,
    body.adBudgetSpent    ?? null, body.roas        ?? null,
    body.customerAcqCost  ?? null, body.organicLeads ?? null,
    body.leadsPrev        ?? null, body.avgOrderValue ?? null,
    body.rtoReturnsPercent ?? null, body.conversionRate ?? null,
    body.platformBadge ?? null, dailyRevenue, dailyOrders,
  );

  const r = rows[0];
  // Same refresh the member's own revenue save sends: their open dashboard refetches
  // the graph and the revenue figures (socket batch:graph_updated to user:<id>).
  void notifyWeeklyGraphChanged(request.server, { memberIds: [id] }, 'revenue_updated');
  return reply.send({ success: true, data: mapAdminRevenueRow(r, weekNumber, year), error: null });
}

// ── AL-01 Points & Activity Log ───────────────────────────────────────────────
// GET /api/members/:id/tbt-activity-log?view=daily&from=YYYY-MM-DD&to=YYYY-MM-DD&sourceGroup=all
const LEARNING_SOURCES_SQL = QUALIFYING_ACTIVITY_SOURCES.map((s) => `'${s}'`).join(', ');
const COIN_SOURCES_LIST = ['coin_purchase', 'admin_grant', 'early_completion', 'lifeline_spend', 'support_call_unlock', 'support_call_purchase'];
const COIN_SOURCES_SQL = COIN_SOURCES_LIST.map((s) => `'${s}'`).join(', ');

const IST_TZ = 'Asia/Kolkata';

function fmtDateLabel(d: string): string {
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${d}T00:00:00Z`),
  );
}

export async function getMemberTbtActivityLogHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const {
    view = 'daily',
    from: fromParam,
    to: toParam,
    sourceGroup = 'all',
  } = req.query as { view?: string; from?: string; to?: string; sourceGroup?: string };

  const prisma = req.server.prisma;
  const member = await prisma.member.findUnique({ where: { id }, select: { id: true } }).catch(() => null);
  if (!member) {
    return reply.status(404).send({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Member not found' } });
  }

  // Date range clamped to 366 days; default last 30 days in IST
  const todayIST = localDayKey(new Date(), IST_TZ);
  const toDate = toParam && /^\d{4}-\d{2}-\d{2}$/.test(toParam) ? toParam : todayIST;
  const defaultFrom = new Date(Date.parse(`${toDate}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  let fromDate = fromParam && /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : defaultFrom;

  const toMs = Date.parse(`${toDate}T00:00:00Z`);
  const fromMs = Date.parse(`${fromDate}T00:00:00Z`);
  if (toMs - fromMs > 366 * 86_400_000) {
    fromDate = new Date(toMs - 366 * 86_400_000).toISOString().slice(0, 10);
  }
  const effectiveFrom = fromDate <= toDate ? fromDate : toDate;
  const effectiveTo   = fromDate <= toDate ? toDate : fromDate;

  // Backfill legacy rows and get current streak
  const stats = await computeMemberStats(prisma, id);

  // Source group filter
  const sourceFilter =
    sourceGroup === 'learning' ? `AND source IN (${LEARNING_SOURCES_SQL})`
    : sourceGroup === 'coins'  ? `AND source IN (${COIN_SOURCES_SQL})`
    : '';

  type LogRow = { id: string; points: bigint; source: string; activity_date: Date | string };
  const rawRows = await prisma.$queryRawUnsafe<LogRow[]>(
    `SELECT id, points, source, activity_date
     FROM tbt_activity_log
     WHERE member_id = $1::uuid
       AND activity_date >= $2::date
       AND activity_date <= $3::date
       ${sourceFilter}
     ORDER BY activity_date DESC, created_at DESC`,
    id, effectiveFrom, effectiveTo,
  );

  // Summary totals
  let totalEarned = 0, totalSpent = 0;
  const activeDaySet = new Set<string>();
  for (const row of rawRows) {
    const pts = Number(row.points);
    if (pts > 0) totalEarned += pts;
    else if (pts < 0) totalSpent += Math.abs(pts);
    if ((QUALIFYING_ACTIVITY_SOURCES as readonly string[]).includes(row.source)) {
      activeDaySet.add(dayKeyOf(row.activity_date));
    }
  }

  const summary = {
    totalPoints: totalEarned - totalSpent,
    totalEarned,
    totalSpent,
    activeDays: activeDaySet.size,
    currentStreak: stats.currentStreak,
    rangeLabel: `${fmtDateLabel(effectiveFrom)} – ${fmtDateLabel(effectiveTo)}`,
  };

  // Period bucketing
  interface Bucket {
    periodKey: string;
    label: string;
    earned: number;
    spent: number;
    activeLearningEvents: number;
    sourceCounts: Map<string, number>;
  }
  const bucketsMap = new Map<string, Bucket>();

  const getBucketInfo = (dateStr: string): { key: string; label: string } => {
    if (view === 'weekly') {
      const { label, monday } = isoWeekLabel(dateStr);
      const mondayStr = new Date(monday * 86_400_000).toISOString().slice(0, 10);
      const sundayStr = new Date((monday + 6) * 86_400_000).toISOString().slice(0, 10);
      return { key: label, label: `${fmtDateLabel(mondayStr)} – ${fmtDateLabel(sundayStr)}` };
    }
    if (view === 'monthly') {
      const [y, m] = dateStr.split('-').map(Number);
      const names = ['January','February','March','April','May','June','July','August','September','October','November','December'];
      return { key: `${y}-${String(m).padStart(2, '0')}`, label: `${names[m - 1]} ${y}` };
    }
    // daily
    const dt = new Date(`${dateStr}T00:00:00Z`);
    const dayLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(dt);
    return { key: dateStr, label: dayLabel };
  };

  for (const row of rawRows) {
    const dateStr = dayKeyOf(row.activity_date);
    const { key, label } = getBucketInfo(dateStr);
    let bucket = bucketsMap.get(key);
    if (!bucket) {
      bucket = { periodKey: key, label, earned: 0, spent: 0, activeLearningEvents: 0, sourceCounts: new Map() };
      bucketsMap.set(key, bucket);
    }
    const pts = Number(row.points);
    if (pts > 0) bucket.earned += pts;
    else if (pts < 0) bucket.spent += Math.abs(pts);
    if ((QUALIFYING_ACTIVITY_SOURCES as readonly string[]).includes(row.source)) bucket.activeLearningEvents++;
    bucket.sourceCounts.set(row.source, (bucket.sourceCounts.get(row.source) ?? 0) + 1);
  }

  const periodRows = [...bucketsMap.values()].map((b) => ({
    periodKey: b.periodKey,
    label: b.label,
    earned: b.earned,
    spent: b.spent,
    net: b.earned - b.spent,
    activeLearningEvents: b.activeLearningEvents,
    topSources: [...b.sourceCounts.entries()].sort((a, z) => z[1] - a[1]).slice(0, 3).map(([s]) => s),
  }));

  // Source breakdown
  const sourceMap = new Map<string, { events: number; points: number }>();
  for (const row of rawRows) {
    let entry = sourceMap.get(row.source);
    if (!entry) { entry = { events: 0, points: 0 }; sourceMap.set(row.source, entry); }
    entry.events++;
    entry.points += Number(row.points);
  }
  const sources = [...sourceMap.entries()]
    .map(([source, { events, points }]) => ({
      source,
      events,
      points,
      isLearning: (QUALIFYING_ACTIVITY_SOURCES as readonly string[]).includes(source),
    }))
    .sort((a, b) => Math.abs(b.points) - Math.abs(a.points));

  return reply.send({ success: true, data: { summary, rows: periodRows, sources }, error: null });
}


// ── Unlock all videos (test accounts) ─────────────────────────────────
const UNLOCK_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/members/:id/unlock-all-videos
export async function getUnlockAllVideosHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  if (!UNLOCK_UUID.test(id)) return reply.status(400).send({ success: false, data: null, error: 'Invalid member id' });
  const rows = await request.server.prisma.$queryRawUnsafe<{ on: boolean }[]>(
    `SELECT unlock_all_videos AS on FROM members WHERE id = $1::uuid`, id,
  );
  if (!rows[0]) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  return reply.send({ success: true, data: { unlockAllVideos: rows[0].on === true }, error: null });
}

// PUT /api/members/:id/unlock-all-videos { on: boolean }
export async function setUnlockAllVideosHandler(request: FastifyRequest, reply: FastifyReply) {
  const { id } = request.params as { id: string };
  const on = (request.body as { on?: unknown } | undefined)?.on;
  if (!UNLOCK_UUID.test(id)) return reply.status(400).send({ success: false, data: null, error: 'Invalid member id' });
  if (typeof on !== 'boolean') return reply.status(400).send({ success: false, data: null, error: 'on must be true or false' });
  const n = await request.server.prisma.$executeRawUnsafe(`UPDATE members SET unlock_all_videos = $1 WHERE id = $2::uuid`, on, id);
  if (!n) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  forgetUnlockAllMember(id);
  const redis = request.server.redis ?? null;
  void invalidateCache(redis, `courses:access:${id}`);
  void invalidateCache(redis, `me:${id}`);
  request.log.info({ memberId: id, on, admin: request.user }, 'unlock-all-videos changed');
  return reply.send({ success: true, data: { unlockAllVideos: on }, error: null });
}
