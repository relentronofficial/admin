import type { FastifyRequest, FastifyReply } from 'fastify';
import { verifyToken } from '@clerk/backend';
import { env } from '../../config/env.js';
import { cacheGet, cacheSet, cacheGetOrCompute } from '../../lib/cache.js';
import { sendWhatsappMessage } from '../../lib/whatsapp.js';
import { publicFaqList, type FaqRow } from '../../lib/moduleFaqLogic.js';
import { getLoginVerdict } from '../../plugins/jwt.js';

export async function pubSiteConfigHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');

  const redis = req.server.redis ?? null;
  const CACHE_KEY = 'pub:site-config:v3';
  const cached = await cacheGet<object>(redis, CACHE_KEY);
  if (cached) return reply.send({ success: true, data: cached, error: null });

  let config = await req.server.prisma.siteConfig.findFirst();
  if (!config) {
    config = await req.server.prisma.siteConfig.create({
      data: { siteName: 'TBT', footerText: '© TBT' },
    });
  }

  const extraRows = await req.server.prisma.$queryRawUnsafe<Array<{ task_timer_seconds: number; free_lifelines_per_session: number; early_completion_bonus_xp: number; courses_banner_url: string | null; theme_mode: string | null }>>(
    'SELECT task_timer_seconds, free_lifelines_per_session, early_completion_bonus_xp, courses_banner_url, theme_mode FROM site_configs WHERE id = $1::uuid', config.id
  ).catch((err) => {
    req.log.error({ err }, '[pub/site-config] extra site_configs columns query failed');
    return null;
  });
  const extrasFailed = extraRows === null;

  const data = {
    siteName: config.siteName,
    themeMode: extraRows?.[0]?.theme_mode === 'dark' ? 'dark' : 'light',
    logoUrl: config.logoUrl ?? null,
    faviconUrl: config.faviconUrl ?? null,
    footerText: config.footerText,
    theme: {
      accentColor: config.accentColor,
      alertColor: config.alertColor,
      successColor: config.successColor,
      bgPrimary: config.bgPrimary,
      bgSurface: config.bgSurface,
    },
    splashLogoUrl: config.splashLogoUrl ?? null,
    splashDurationMs: config.splashDurationMs,
    loginBgUrl: config.loginBgUrl ?? null,
    loginBgMobileUrl: config.loginBgMobileUrl ?? null,
    loginBgImages: Array.isArray(config.loginBgImages) ? config.loginBgImages as string[] : null,
    taskTimerSeconds: extraRows?.[0]?.task_timer_seconds ?? 300,
    freeLifelinesPerSession: extraRows?.[0]?.free_lifelines_per_session ?? 5,
    earlyCompletionBonusXp: extraRows?.[0]?.early_completion_bonus_xp ?? 5,
    coursesBannerUrl: extraRows?.[0]?.courses_banner_url ?? null,
  };
  // Never cache a degraded (defaulted) response — it would hide the real
  // values for the full TTL once the underlying query recovers.
  if (!extrasFailed) await cacheSet(redis, CACHE_KEY, data, 300);
  return reply.send({ success: true, data, error: null });
}

export async function pubNavItemsHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');

  const redis = req.server.redis ?? null;
  const CACHE_KEY = 'pub:nav';
  const data = await cacheGetOrCompute<object>(redis, CACHE_KEY, 300, async () => {
    const [allItems, config] = await Promise.all([
      req.server.prisma.navItem.findMany({ orderBy: { order: 'asc' } }),
      req.server.prisma.siteConfig.findFirst(),
    ]);
    // `items` stays visible-only (web + mobile render it as-is). `hiddenHrefs` lists the
    // paths of admin-disabled items so clients can block direct visits to those pages.
    const items = allItems.filter((i) => i.isVisible);
    const hiddenHrefs = allItems.filter((i) => !i.isVisible).map((i) => i.href);
    const rawCols = config
      ? await req.server.prisma.$queryRawUnsafe<Array<{ hidden_menu_keys: unknown; nav_order: unknown }>>(
          'SELECT hidden_menu_keys, nav_order FROM site_configs WHERE id = $1::uuid', config.id
        ).catch(() => [])
      : [];
    return {
      items,
      rightIcons: {
        notifications: config?.navShowNotifications ?? true,
        messages: config?.navShowMessages ?? true,
        profile: config?.navShowProfile ?? true,
      },
      hiddenMenuKeys: (Array.isArray(rawCols[0]?.hidden_menu_keys) ? rawCols[0].hidden_menu_keys : []) as string[],
      hiddenHrefs,
      navOrder: Array.isArray(rawCols[0]?.nav_order) ? (rawCols[0].nav_order as string[]) : null,
    };
  });
  return reply.send({ success: true, data, error: null });
}

export async function pubUiStringsHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');

  const redis = req.server.redis ?? null;
  const CACHE_KEY = 'pub:ui-strings';
  const cached = await cacheGet<object>(redis, CACHE_KEY);
  if (cached) return reply.send({ success: true, data: cached, error: null });

  let strings = await req.server.prisma.uiStrings.findFirst();
  if (!strings) {
    strings = await req.server.prisma.uiStrings.create({ data: {} });
  }
  await cacheSet(redis, CACHE_KEY, strings, 600);
  return reply.send({ success: true, data: strings, error: null });
}

// ── POST /api/pub/auth/sync ───────────────────────────────────────────────────
// RETIRED: members sign in with phone + OTP (commit 0288655a); no client calls
// this any more. Left open it let anyone with a Clerk account (Clerk sign-up is
// public) create a member with a free 1-year premium subscription.
export async function pubMemberSyncHandler(_req: FastifyRequest, reply: FastifyReply) {
  return reply.status(410).send({ success: false, data: null, error: 'Gone: members sign in with phone and OTP' });
}

/** The retired Clerk member sync, kept for reference only — not routed. */
export async function legacyPubMemberSyncHandler(req: FastifyRequest, reply: FastifyReply) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return reply.status(401).send({ success: false, data: null, error: 'No token' });
  }

  let clerkId: string;
  try {
    const verified = await verifyToken(authHeader.slice(7), {
      secretKey: env.CLERK_SECRET_KEY,
      jwtKey: env.CLERK_JWT_PUBLIC_KEY || undefined,
    });
    if (!verified?.sub) throw new Error('Missing sub');
    clerkId = verified.sub;
  } catch (err: any) {
    return reply.status(401).send({ success: false, data: null, error: `Unauthorized: ${err.message}` });
  }

  // Return early if member already exists (or proceed to create)
  let member = await req.server.prisma.member.findFirst({ where: { clerkId } as any });
  
  if (!member) {
    // Fetch Clerk user profile for name/email/phone
    let clerkUser: any = null;
    try {
      clerkUser = await req.server.clerk.users.getUser(clerkId);
    } catch {
      // Non-fatal — fall back to clerkId-derived values
    }

    const email      = clerkUser?.emailAddresses?.[0]?.emailAddress ?? `${clerkId}@unknown.tbt`;
    const firstName  = clerkUser?.firstName ?? email.split('@')[0] ?? 'Member';
    const lastName   = clerkUser?.lastName ?? '';
    const phone      = clerkUser?.phoneNumbers?.[0]?.phoneNumber || `clerk:${clerkId}`;
    const memberId   = `TBT-${Math.floor(1000 + Math.random() * 9000)}`;

    member = await req.server.prisma.member.create({
      data: { clerkId, memberId, firstName, lastName, email, phone } as any,
    });

    // Give new members a 1-year active subscription
    await req.server.prisma.subscription.create({
      data: {
        memberId: member.id,
        plan: 'premium',
        status: 'active',
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        amount: 0,
      } as any,
    }).catch(() => { /* non-fatal */ });
  }

  // ── Device Tracking & Telemetry ──
  const deviceId = req.headers['x-device-id'] as string | undefined;
  const userAgent = req.headers['user-agent'] as string | undefined;
  const ipAddress = req.ip;

  if (deviceId) {
    const existingSession = await req.server.prisma.memberSession.findFirst({
      where: { memberId: member.id, deviceId },
    });

    if (existingSession) {
      await req.server.prisma.memberSession.update({
        where: { id: existingSession.id },
        data: { lastActiveAt: new Date(), ipAddress, userAgent }
      });
    } else {
      await req.server.prisma.memberSession.create({
        data: { memberId: member.id, deviceId, ipAddress, userAgent } as any
      });
    }

    // Check for concurrent devices in the last 1 hour
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const recentSessions = await req.server.prisma.memberSession.findMany({
      where: { memberId: member.id, lastActiveAt: { gt: oneHourAgo } },
      select: { deviceId: true }
    });

    const uniqueDevices = new Set(recentSessions.map(s => s.deviceId).filter(Boolean));
    if (uniqueDevices.size > 2) {
      // Log suspicious activity if more than 2 distinct devices are active in an hour
      await req.server.prisma.securityLog.create({
        data: {
          memberId: member.id,
          eventType: 'MULTIPLE_DEVICES',
          metadata: { deviceCount: uniqueDevices.size, devices: Array.from(uniqueDevices), ipAddress }
        } as any
      }).catch(() => {});
    }
  }

  return reply.send({ success: true, data: { memberId: member.id, status: (member as any).status }, error: null });
}

// ── POST /api/pub/workshops/livekit/webhook ────────────────────────────────────
// LiveKit calls this without a session; its signature is the only proof of the
// sender, so nothing in the body is used until that has been checked.
export async function livekitWebhookHandler(req: FastifyRequest, reply: FastifyReply) {
  // The signature covers the exact bytes sent: the application/webhook+json
  // parser keeps them as the body, the application/json one as rawBody.
  const rawBody: string = (req as any).rawBody ?? (typeof req.body === 'string' ? req.body : '');

  if (!env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) {
    req.log.warn('[livekit-webhook] refused: LiveKit is not configured');
    return reply.status(503).send({ success: false });
  }
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    req.log.warn('[livekit-webhook] refused: no authorization header');
    return reply.status(401).send({ success: false });
  }

  let event: any;
  try {
    const { WebhookReceiver } = await import('livekit-server-sdk');
    event = await new WebhookReceiver(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET).receive(rawBody, authHeader);
  } catch (err: any) {
    // The SDK reads the body only after the signature passed, so these two mean
    // a signed but unreadable body; anything else is a failed check.
    const reason = String(err?.message ?? err);
    const malformed = err instanceof SyntaxError || reason.startsWith('cannot decode');
    req.log.warn({ reason }, '[livekit-webhook] refused');
    return reply.status(malformed ? 400 : 401).send({ success: false });
  }

  try {
    return await handleLiveKitEvent(req, reply, event);
  } catch (err) {
    req.log.error({ err, event: event?.event }, '[livekit-webhook] processing failed');
    return reply.status(500).send({ success: false });
  }
}

/** The call, meeting or member no longer exists, or the id is not one of ours: sending the event again can't help. */
function ignoreUnknownRecord(err: any): null {
  if (['P2003', 'P2023', 'P2025'].includes(err?.code)) return null;
  throw err;
}

/** Acts on an event whose signature has been verified. */
async function handleLiveKitEvent(req: FastifyRequest, reply: FastifyReply, event: any) {
  const roomName: string = event?.room?.name ?? '';

  const { meetingIdFromRoomName } = await import('../../lib/onboardingLiveKit.js');
  const onboardingMeetingId = meetingIdFromRoomName(roomName);
  if (onboardingMeetingId) {
    return handleOnboardingMeetingWebhookEvent(req, reply, onboardingMeetingId, event);
  }

  // Support-call rooms: someone joined or left, so the admin panels' incoming-call
  // list may have changed. The list itself is read live from LiveKit.
  const { supportCallSessionIdFromRoom, notifyIncomingCallsChanged } = await import('../../lib/supportCallAudio.js');
  const supportSessionId = supportCallSessionIdFromRoom(roomName);
  if (supportSessionId) {
    if (event.event === 'participant_joined' || event.event === 'participant_left' || event.event === 'room_finished') {
      notifyIncomingCallsChanged((req.server as any).io, { sessionId: supportSessionId, reason: String(event.event) });
    }
    return reply.send({ success: true });
  }

  const prefix = 'workshop-live-';
  if (!roomName.startsWith(prefix)) return reply.send({ success: true });

  const liveCallId = roomName.slice(prefix.length);

  if (event.event === 'egress_ended') {
    const fileResults: any[] = event?.egressInfo?.fileResults ?? [];
    const downloadUrl: string | undefined = fileResults[0]?.downloadUrl;
    if (downloadUrl && liveCallId) {
      await req.server.prisma.liveCall.update({
        where: { id: liveCallId },
        data: { recordingUrl: downloadUrl, egressId: null },
      }).catch(ignoreUnknownRecord);
    }
    if (liveCallId && env.ANTHROPIC_API_KEY) {
      const { generateLiveCallSummary } = await import('../workshops/controller.js');
      generateLiveCallSummary(req.server.prisma, liveCallId)
        .catch((err) => req.log.warn({ err }, '[livekit-webhook] call summary failed'));
    }
  }

  if (event.event === 'participant_joined') {
    const identity: string = event?.participant?.identity ?? '';
    if (identity && liveCallId) {
      // Resolve memberId from identity (members use their DB UUID as identity)
      const isHost = identity.startsWith('user_'); // Clerk admin ID
      const memberId = isHost ? null : identity;
      await req.server.prisma.liveCallAttendance.create({
        data: { liveCallId, memberId, identity, joinedAt: new Date() },
      }).catch(ignoreUnknownRecord);
    }
  }

  if (event.event === 'participant_left') {
    const identity: string = event?.participant?.identity ?? '';
    if (identity && liveCallId) {
      // Find the latest open attendance record for this identity
      const record = await req.server.prisma.liveCallAttendance.findFirst({
        where: { liveCallId, identity, leftAt: null },
        orderBy: { joinedAt: 'desc' },
      }).catch(ignoreUnknownRecord);
      if (record) {
        const durationSec = Math.round((Date.now() - record.joinedAt.getTime()) / 1000);
        await req.server.prisma.liveCallAttendance.update({
          where: { id: record.id },
          data: { leftAt: new Date(), durationSec },
        }).catch(ignoreUnknownRecord);
      }
    }
  }

  return reply.send({ success: true });
}

// Onboarding-meeting branch of the shared LiveKit webhook — tracks
// join/leave against OnboardingMeetingParticipant rows (identity was
// stamped on each row at token-mint time by the onboarding-meetings
// controller). No egress/recording handling — onboarding meetings don't
// expose a "start recording" action, so egress_ended never fires for them.
async function handleOnboardingMeetingWebhookEvent(req: FastifyRequest, reply: FastifyReply, meetingId: string, event: any) {
  if (event.event === 'participant_joined') {
    const identity: string = event?.participant?.identity ?? '';
    if (identity) {
      await req.server.prisma.onboardingMeetingParticipant.updateMany({
        where: { meetingId, identity },
        data: { status: 'joined', joinedAt: new Date() },
      }).catch(ignoreUnknownRecord);
    }
  }

  if (event.event === 'participant_left') {
    const identity: string = event?.participant?.identity ?? '';
    if (identity) {
      const record = await req.server.prisma.onboardingMeetingParticipant.findFirst({
        where: { meetingId, identity, status: 'joined' },
        orderBy: { joinedAt: 'desc' },
      }).catch(ignoreUnknownRecord);
      if (record?.joinedAt) {
        const durationSec = Math.round((Date.now() - record.joinedAt.getTime()) / 1000);
        await req.server.prisma.onboardingMeetingParticipant.update({
          where: { id: record.id },
          data: { status: 'left', leftAt: new Date(), durationSec },
        }).catch(ignoreUnknownRecord);
      }
    }
  }

  return reply.send({ success: true });
}

// ── Public home endpoints (SSR-safe — no auth required) ───────────────────────

export async function pubHomeHeroHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'public, max-age=120, stale-while-revalidate=60');
  const redis = req.server.redis ?? null;
  const CACHE_KEY = 'home:hero:v2';
  const cached = await cacheGet<object>(redis, CACHE_KEY);
  if (cached) return reply.send({ success: true, data: cached, error: null });

  const [slides, siteConfig] = await Promise.all([
    req.server.prisma.heroSlide.findMany({ where: { isActive: true }, orderBy: { order: 'asc' } }),
    req.server.prisma.siteConfig.findFirst({ select: { heroAutoPlayIntervalMs: true } }),
  ]);

  const data = {
    slides: slides.map((s) => ({
      id: s.id, order: s.order, title: s.title, description: s.description ?? null,
      bgVideoUrl: s.bgVideoUrl ?? null, bgImageUrl: s.bgImageUrl ?? null,
      bgMobileImageUrl: (s as any).bgMobileImageUrl ?? null,
      bgMuteDefault: s.bgMuteDefault, ctaLabel: s.ctaLabel, ctaUrl: s.ctaUrl,
      ctaType: s.ctaType, badgeText: s.badgeText ?? null, isActive: s.isActive,
    })),
    autoPlayIntervalMs: siteConfig?.heroAutoPlayIntervalMs ?? 5000,
  };
  await cacheSet(redis, CACHE_KEY, data, 120);
  return reply.send({ success: true, data, error: null });
}

export async function pubHomeSectionsHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
  const { memberTier } = req.query as { memberTier?: string };
  const tierNum = parseInt(memberTier || '1', 10);

  const redis = req.server.redis ?? null;
  const CACHE_KEY = 'home:sections:v1';
  let sections = await cacheGet<any[]>(redis, CACHE_KEY);

  if (!sections) {
    sections = await req.server.prisma.contentSection.findMany({
      where: { isVisible: true },
      orderBy: { order: 'asc' },
      include: {
        items: {
          where: { isVisible: true },
          orderBy: { order: 'asc' },
          include: {
            course: {
              select: {
                id: true, slug: true,
                _count: { select: { courseEpisodes: { where: { isVisible: true } } } },
                courseEpisodes: {
                  where: { isVisible: true }, orderBy: { order: 'asc' }, take: 20,
                  select: { id: true, order: true, title: true, thumbnailUrl: true, durationSeconds: true },
                },
              },
            },
            workshop: {
              select: {
                id: true, slug: true,
                challenges: {
                  orderBy: { order: 'asc' },
                  select: { episodes: { orderBy: { order: 'asc' }, take: 20, select: { id: true, order: true, title: true, durationSeconds: true } } },
                },
              },
            },
          },
        },
      },
    }) as any[];
    await cacheSet(redis, CACHE_KEY, sections, 300);
  }

  // Apply tier locks in memory
  const mapped = (sections as any[]).map((s: any) => {
    const isLocked = tierNum < s.requiredTier;
    return {
      id: s.id, title: s.title, slug: s.slug, order: s.order,
      isVisible: s.isVisible, requiredTier: s.requiredTier,
      isLocked, lockLabel: isLocked ? (s.lockBadgeText ?? null) : null,
      items: s.items.map((item: any) => {
        const workshopEpisodes = (item.workshop?.challenges ?? []).flatMap((ch: any) => ch.episodes ?? []);
        const resolvedPlayUrl = item.workshop
          ? `/workshop/${item.workshop.slug}`
          : item.course
          ? `/learning/${item.course.slug}`
          : (item.externalUrl ?? null);
        return {
          id: item.id, title: item.title, thumbnailUrl: item.thumbnailUrl ?? null,
          categoryTag: item.categoryTag ?? null, isLocked: isLocked || item.isLocked,
          lockBadgeText: item.lockBadgeText ?? null,
          episodeCount: item.workshop
            ? workshopEpisodes.length || null
            : item.course
            ? (item.course._count?.courseEpisodes ?? null)
            : null,
          playUrl: isLocked ? null : resolvedPlayUrl,
          contentType: item.contentType ?? null,
        };
      }),
    };
  });

  return reply.send({ success: true, data: { sections: mapped }, error: null });
}

// GET /api/pub/session-check
// Always returns 200 — never 401. Used by the login page to check if the user
// already has a valid session (avoids a 401 console error on every login page load).
export async function pubSessionCheckHandler(req: FastifyRequest, reply: FastifyReply) {
  const cookies = req.headers.cookie ?? '';
  const match = cookies.match(/(?:^|;\s*)tbt_access=([^;]+)/);
  const token = match?.[1] ?? null;
  if (!token) return reply.send({ success: true, data: { loggedIn: false } });

  try {
    const decoded = await (req.server as any).jwt.verify(token) as { memberId?: string; loginId?: string };
    // Same single-session check as authenticateUser. Without it, a cookie from
    // a session replaced by a newer login was reported as "logged in": /login
    // sent the member into the app, the app got SESSION_REVOKED and sent them
    // back to /login — a loop until the 15-min access cookie expired.
    if (decoded?.memberId) {
      const verdict = await getLoginVerdict(req.server.redis ?? null, decoded.memberId, decoded.loginId);
      if (verdict === 'revoked') return reply.send({ success: true, data: { loggedIn: false } });
    }
    return reply.send({ success: true, data: { loggedIn: true } });
  } catch {
    return reply.send({ success: true, data: { loggedIn: false } });
  }
}

// ── Certificate verification (public) ─────────────────────────────────────────

export async function pubCourseCertVerifyHandler(req: FastifyRequest, reply: FastifyReply) {
  const { certId } = req.params as { certId: string };

  let memberId: string;
  let courseId: string;
  try {
    const decoded = Buffer.from(certId, 'base64url').toString('utf8');
    const colon = decoded.indexOf(':');
    if (colon === -1) throw new Error('bad format');
    memberId = decoded.slice(0, colon);
    courseId = decoded.slice(colon + 1);
    if (!memberId || !courseId) throw new Error('empty parts');
  } catch {
    return reply.status(400).send({ success: false, data: null, error: 'Invalid certificate ID' });
  }

  const [enrollment, course, member] = await Promise.all([
    req.server.prisma.courseEnrollment.findUnique({
      where: { memberId_courseId: { memberId, courseId } },
      select: { completedAt: true },
    }),
    req.server.prisma.course.findUnique({ where: { id: courseId }, select: { title: true } }),
    req.server.prisma.member.findUnique({ where: { id: memberId }, select: { firstName: true, lastName: true } }),
  ]);

  if (!enrollment?.completedAt || !course || !member) {
    return reply.status(404).send({ success: false, data: null, error: 'Certificate not found' });
  }

  reply.header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
  return reply.send({
    success: true,
    data: {
      memberName: `${member.firstName}${member.lastName ? ' ' + member.lastName : ''}`,
      courseTitle: course.title,
      completedAt: (enrollment.completedAt as Date).toISOString(),
      issuedAt: (enrollment.completedAt as Date).toISOString(),
    },
    error: null,
  });
}

// ── Public ebook preview ──────────────────────────────────────────────
// No auth. Powers the tbt-user-web /ebook/[slug] page a member sees
// after tapping "Share" on a book in the mobile app. Returns only the
// public-safe metadata (title, author, cover, description) — no
// bookmarks, progress, batch-restricted content, or PDF URL. Publish-
// date gating still applies so future-dated books stay hidden until
// their scheduled time. Returns 404 for restricted books rather than
// leaking their existence to the wider internet.

export async function pubEbookPreviewHandler(req: FastifyRequest, reply: FastifyReply) {
  const { slug } = req.params as { slug: string };
  const now = new Date();
  // Ebook.publishDate is non-nullable in the schema (default now()),
  // so a simple lte-now check covers "already published".
  const book = await req.server.prisma.ebook.findFirst({
    where: {
      slug,
      status: 'active',
      publishDate: { lte: now },
    },
    select: {
      id: true,
      title: true,
      slug: true,
      description: true,
      author: true,
      coverImage: true,
      readingTime: true,
      totalPages: true,
      publishDate: true,
      category: { select: { name: true } },
      authorRef: { select: { name: true, slug: true, photoUrl: true } },
      series: { select: { title: true, slug: true } },
      seriesNumber: true,
    },
  });
  if (!book) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: 'Book not found',
    });
  }
  // Hide books that opt into batch-restriction from the public
  // preview — the share URL is a footgun for confidential cohort
  // material otherwise. Cast is fine: batchIds is Json? in Prisma,
  // never selected above but we re-fetch to be explicit.
  const restricted = await req.server.prisma.ebook.findFirst({
    where: { slug },
    select: { batchIds: true },
  });
  const list = Array.isArray(restricted?.batchIds)
    ? (restricted!.batchIds as unknown as string[])
    : null;
  if (list && list.length > 0) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: 'Book not found',
    });
  }

  reply.header('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
  return reply.send({ success: true, data: book, error: null });
}

// ── Legal pages (Terms & Conditions / Privacy Policy) ─────────────────
// Public endpoint — no auth. Fetches from the legal_pages table (seeded
// at startup with placeholder bodies for 'terms' and 'privacy'). Slug
// must match one of the seeded rows; admin can edit body_markdown via
// direct DB access until a management UI is built.

export async function pubLegalPageHandler(req: FastifyRequest, reply: FastifyReply) {
  const { slug } = req.params as { slug: string };
  reply.header('Cache-Control', 'public, max-age=600, stale-while-revalidate=60');

  const rows = await req.server.prisma.$queryRawUnsafe<
    Array<{ slug: string; title: string; body_markdown: string; updated_at: Date }>
  >(
    'SELECT slug, title, body_markdown, updated_at FROM legal_pages WHERE slug = $1 LIMIT 1',
    slug,
  );

  if (rows.length === 0) {
    return reply.status(404).send({ success: false, data: null, error: 'Not found' });
  }

  const row = rows[0]!;
  return reply.send({
    success: true,
    data: {
      slug: row.slug,
      title: row.title,
      bodyMarkdown: row.body_markdown,
      updatedAt: row.updated_at.toISOString(),
    },
    error: null,
  });
}

// ── Modules page FAQ ──────────────────────────────────────────────────
// Public, read-only: published FAQs only, in admin display order, and only
// id/question/answer (no drafts, authors or timestamps). Not cached so an
// unpublish takes effect on every instance immediately.

export async function pubModuleFaqsHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'no-store');
  try {
    const rows = await req.server.prisma.$queryRawUnsafe<FaqRow[]>(
      `SELECT id::text AS id, question, answer, is_published, sort_order, video_url, bunny_video_id, category
       FROM module_faqs WHERE is_published = TRUE
       ORDER BY sort_order ASC, created_at ASC`,
    );
    return reply.send({ success: true, data: publicFaqList(rows), error: null });
  } catch (err) {
    req.log.error({ err }, 'module FAQ read failed');
    return reply.status(503).send({ success: false, data: null, error: 'FAQs are unavailable right now' });
  }
}

// ── WhatsApp → Autonomous Dev Pipeline ────────────────────────────────────────
//
// POST /api/pub/whatsapp-intake
//
// @zacx BSP fires this webhook when a message arrives on the business number.
// We verify the sender is the admin, create a GitHub Issue with the message
// as the task description, and reply to confirm.
//
// Webhook URL to register in @zacx dashboard:
//   https://tbt-backend-464464507912.asia-south1.run.app/api/pub/whatsapp-intake

function normalizeDigits(phone: string): string {
  const d = phone.replace(/\D/g, '');
  // Strip leading country code 91 for comparison (10-digit canonical)
  return d.startsWith('91') && d.length === 12 ? d.slice(2) : d;
}

function extractMessage(body: any): { from: string; text: string } | null {
  // @zacx primary shape: { wabaNumber, message: { from, type, text } }
  if (body?.message?.from && typeof body?.message?.text === 'string') {
    return { from: String(body.message.from), text: body.message.text.trim() };
  }
  // @zacx alt shape: { message: { from, type, text: { body } } }
  if (body?.message?.from && typeof body?.message?.text?.body === 'string') {
    return { from: String(body.message.from), text: body.message.text.body.trim() };
  }
  // Meta/Graph API webhook shape
  const msg = body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  if (msg?.from && (typeof msg?.text?.body === 'string' || typeof msg?.text === 'string')) {
    return { from: String(msg.from), text: (msg.text?.body ?? msg.text ?? '').trim() };
  }
  return null;
}

async function createGithubIssue(title: string, body: string): Promise<number | null> {
  if (!env.GITHUB_TOKEN) return null;
  try {
    const res = await fetch('https://api.github.com/repos/relentronofficial/admin/issues', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title, body, labels: ['devops:pending'] }),
    });
    if (!res.ok) {
      const err = await res.text();
      console.error('[WA-intake] GitHub issue creation failed', res.status, err);
      return null;
    }
    const issue = await res.json() as { number: number };
    return issue.number;
  } catch (err: any) {
    console.error('[WA-intake] GitHub API error', err.message);
    return null;
  }
}

export async function whatsappIntakeHandler(req: FastifyRequest, reply: FastifyReply) {
  // Always ACK the webhook immediately — @zacx retries on non-200
  reply.status(200).send({ success: true });

  try {
    const parsed = extractMessage(req.body as any);
    if (!parsed) {
      req.server.log.warn({ body: req.body }, '[WA-intake] unrecognised webhook shape — logged for debugging');
      return;
    }

    const { from, text } = parsed;
    if (!text) return;

    // Security: only accept messages from the configured admin number
    const adminNumber = env.ADMIN_WHATSAPP_NUMBER || '';
    if (adminNumber && normalizeDigits(from) !== normalizeDigits(adminNumber)) {
      req.server.log.warn({ from, adminNumber }, '[WA-intake] rejected — not from admin number');
      return;
    }

    req.server.log.info({ from, text: text.slice(0, 100) }, '[WA-intake] incoming task prompt');

    if (!env.GITHUB_TOKEN) {
      req.server.log.warn('[WA-intake] GITHUB_TOKEN not set — cannot create issue');
      await sendWhatsappMessage(from, 'Setup incomplete: GITHUB_TOKEN not configured on the server. Ask the admin to add it to Cloud Run env vars.');
      return;
    }

    // Title = first line or first 100 chars; body = full text + source note
    const titleLine = text.split('\n')[0]!.slice(0, 100) + (text.length > 100 ? '…' : '');
    const issueBody = `${text}\n\n---\n_Submitted via WhatsApp autonomous dev pipeline_`;

    const issueNumber = await createGithubIssue(titleLine, issueBody);

    const reply_text = issueNumber
      ? `Got it! Task #${issueNumber} queued.\n\nClaude will start within 15 minutes. I'll WhatsApp you when it's done or if it needs help.`
      : `Got it! But I couldn't create the GitHub Issue (check server logs). Please create it manually at github.com/relentronofficial/admin/issues with label devops:pending.`;

    await sendWhatsappMessage(from, reply_text);
  } catch (err: any) {
    req.server.log.error({ err }, '[WA-intake] handler error');
  }
}

// ── Public course-page FAQs ──────────────────────────────────────────────
// GET /api/pub/course-faqs — unauthenticated; returns active FAQs only.
export async function pubCourseFaqsHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'public, max-age=120, stale-while-revalidate=60');
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id, question, answer_type, answer_text, answer_video_url, sort_order
     FROM course_page_faqs
     WHERE is_active = true
     ORDER BY sort_order ASC, created_at ASC`,
  ).catch(() => []);
  return reply.send({
    success: true,
    data: rows.map(r => ({
      id: r.id,
      question: r.question,
      answerType: r.answer_type,
      answerText: r.answer_text ?? null,
      answerVideoUrl: r.answer_video_url ?? null,
    })),
    error: null,
  });
}
