import { FastifyInstance } from 'fastify';
import bcrypt from 'bcrypt';
import { generateOtp, storeOtp, verifyAndConsumeOtp, checkOtpRateLimit } from '../../lib/otp.js';
import { sendOtpWhatsapp, sendOtpWhatsappDiagnostic } from '../../lib/whatsapp.js';
import { sendOtp as sendOtpSms } from '../../lib/msg91.js';
import { sendOtpEmail } from '../../lib/otpEmail.js';
import { normalizePhone, phoneLookupVariants, phoneKey } from '../../lib/phoneNumber.js';
import { checkRateLimit } from '../../lib/rateLimit.js';
import { checkSignupDetails, checkSignupPhotoUrl, decideRegistration, normalizeEmail, SIGNUP_PHOTO_FOLDER, signupPhotoBases, type ExistingAccount } from '../../lib/registrationLogic.js';
import { detectProfilePhotoType, validateProfilePhotoUpload } from '../../lib/onboardingLogic.js';
import { storeProfilePhoto } from '../../lib/profilePhotoStorage.js';
import { deletePendingRegistration, findPendingRegistration, markPendingRegistrationOtp, savePendingRegistration, type PendingRegistration } from '../../lib/pendingRegistrations.js';
import { writeProfileExtras } from '../../lib/memberProfileExtras.js';

async function sendOtpWithFallback(phone: string, otp: string): Promise<boolean> {
  const waOk = await sendOtpWhatsapp(phone, otp);
  if (waOk) return true;
  // WhatsApp delivery failed — fall back to SMS via MSG91
  return sendOtpSms(phone, otp);
}
import { cacheGet, cacheSet, invalidateCache } from '../../lib/cache.js';
import { env } from '../../config/env.js';
import {
  setAuthCookies,
  clearAuthCookies,
  generateRefreshToken,
  storeRefreshToken,
  consumeRefreshToken,
  revokeRefreshToken,
  revokeRefreshTokenByHash,
  revokeAllForMember,
  hashRefreshToken,
  setActiveLoginId,
  isRefreshHashLive,
  peekRefreshToken,
} from '../../plugins/jwt.js';
import { classifyLoginSessions } from '../../lib/sessionRevocation.js';
import crypto from 'crypto';
import { claimTrymZrmFor } from '../pub/trymZrm.js';
import { lockMentorshipForLogin } from '../../lib/mentorshipLock.js';

// In-memory fallback for login_pending tokens — same resilience pattern as OTP store.
// Protects against Upstash ETIMEDOUT spikes where the Redis SET silently fails but
// the pendingToken is already returned to the client.
const _pendingStore = new Map<string, { value: string; expiresAt: number }>();

function storePending(key: string, value: string, ttlSeconds: number) {
  _pendingStore.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}
function getPending(key: string): string | null {
  const entry = _pendingStore.get(key);
  if (!entry || Date.now() >= entry.expiresAt) { _pendingStore.delete(key); return null; }
  return entry.value;
}
function deletePending(key: string) { _pendingStore.delete(key); }

function parseUserAgent(ua: string | undefined | null): {
  browser: string; os: string; deviceType: 'desktop' | 'mobile' | 'tablet';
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

function getRedis(fastify: FastifyInstance): any {
  return (fastify as any).redis ?? null;
}

function parseCookies(header?: string): Record<string, string> {
  if (!header) return {};
  return Object.fromEntries(
    header.split(';').map((c) => {
      const idx = c.indexOf('=');
      if (idx === -1) return [c.trim(), ''];
      return [c.slice(0, idx).trim(), c.slice(idx + 1).trim()];
    }),
  );
}

interface SessionMeta { deviceId?: string; userAgent?: string; ip?: string; }

/// The member's sessions that are live on another device. Every other
/// member_sessions row is deleted (and, for this device's own old rows, its
/// refresh token revoked). Best effort: a failure here never blocks login.
async function findLoginConflicts(fastify: FastifyInstance, memberId: string, deviceId?: string): Promise<any[]> {
  const rows: any[] = await (fastify.prisma.memberSession as any).findMany({
    where: { memberId },
    select: { id: true, tokenHash: true, deviceId: true, userAgent: true, ipAddress: true, startedAt: true, lastActiveAt: true },
    orderBy: { lastActiveAt: 'desc' },
  });
  const redis = getRedis(fastify);
  const hashes = [...new Set(rows.map((r) => r.tokenHash).filter(Boolean))] as string[];
  const live = new Map<string, boolean>();
  await Promise.all(hashes.map(async (h) => {
    const v = await isRefreshHashLive(redis, h);
    if (v !== null) live.set(h, v);
  }));
  const { conflicts, stale } = classifyLoginSessions(rows, deviceId, live);
  if (stale.length) {
    try {
      await Promise.all(stale.filter((r) => r.tokenHash && live.get(r.tokenHash) !== false)
        .map((r) => revokeRefreshTokenByHash(redis, r.tokenHash).catch(() => {})));
      await (fastify.prisma.memberSession as any).deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });
    } catch (err: any) {
      fastify.log.warn({ err: err?.message }, 'login: stale member_sessions cleanup failed');
    }
  }
  return conflicts;
}

// existingLoginId: pass on normal token refresh so concurrent in-flight requests
// carrying the old access token aren't invalidated mid-flight. Leave undefined
// on a new login (generates a fresh loginId and updates active_login in Redis).
async function issueTokens(fastify: FastifyInstance, reply: any, memberId: string, meta?: SessionMeta, existingLoginId?: string): Promise<string> {
  // A fresh login (not a token refresh): unlock a ZRM course paid on Trym with this email/phone.
  if (!existingLoginId) void claimTrymZrmFor(fastify, memberId);
  const loginId = existingLoginId ?? crypto.randomBytes(16).toString('hex');
  const accessToken: string = await (fastify as any).jwt.sign({ memberId, loginId }, { expiresIn: 900 });
  const refreshToken = generateRefreshToken();
  await storeRefreshToken(getRedis(fastify), refreshToken, memberId);
  // Only update active_login when issuing a brand-new session (not on rotate).
  // On refresh the loginId is preserved so concurrent requests aren't kicked.
  if (!existingLoginId) {
    await setActiveLoginId(getRedis(fastify), memberId, loginId);
  }
  setAuthCookies(reply, accessToken, refreshToken);
  // Record session in DB — best effort, never block login on failure
  const tokenHash = hashRefreshToken(refreshToken);
  fastify.prisma.memberSession.create({
    data: {
      memberId,
      tokenHash,
      deviceId: meta?.deviceId ?? null,
      ipAddress: meta?.ip ?? null,
      userAgent: meta?.userAgent ?? null,
    } as any,
  }).catch((err: any) => fastify.log.warn({ err: err?.message }, 'member_sessions insert failed'));
  return loginId;
}

/**
 * Signs a member in after a code verified on /home (modules/home). The platform
 * keeps one session per member, so this ends the member's other sessions the
 * way completeLogin does, then sets the usual tbt_access / tbt_refresh cookies.
 */
export async function startMemberSessionFromHome(fastify: FastifyInstance, request: any, reply: any, memberId: string) {
  await revokeAllForMember(getRedis(fastify), memberId).catch(() => {});
  await (fastify.prisma.memberSession as any).deleteMany({ where: { memberId } }).catch(() => {});
  (fastify as any).io?.to(`user:${memberId}`).emit('session:revoked', {});
  const loginId = await issueTokens(fastify, reply, memberId, {
    deviceId: request.headers['x-device-id'] as string | undefined,
    userAgent: request.headers['user-agent'] as string | undefined,
    ip: request.ip,
  });
  // A /home sign-in is by WhatsApp code only: Mentorship asks for the password
  // once for this sign-in (lib/mentorshipLock.ts).
  await lockMentorshipForLogin(fastify.prisma, memberId, loginId).catch((err: any) =>
    fastify.log.warn({ err: err?.message }, 'mentorship lock insert failed'));
}

/** Ends this browser's member session, if it has one (sign-out on /home). Never throws. */
export async function endMemberSessionFromHome(fastify: FastifyInstance, request: any, reply: any) {
  const refreshToken = parseCookies(request.headers.cookie)['tbt_refresh'];
  if (refreshToken) {
    await revokeRefreshToken(getRedis(fastify), refreshToken).catch(() => {});
    await (fastify.prisma.memberSession as any)
      .deleteMany({ where: { tokenHash: hashRefreshToken(refreshToken) } }).catch(() => {});
  }
  clearAuthCookies(reply);
}

/// Decides what to put in the `otp` field of an OTP-issuing endpoint's
/// response body.
///
///   * **`sent === true`** → WhatsApp delivered successfully.
///     Return `undefined` so the mobile / web client shows the OTP
///     entry screen and the user copies the code from WhatsApp.
///   * **`sent === false` AND non-production** → WhatsApp delivery
///     failed but we're in dev / staging — return the OTP so the
///     testing engineer can proceed without a real phone. Mobile
///     pre-fills the boxes (but does NOT auto-submit; the user still
///     taps Verify — see otp_screen.dart).
///   * **`sent === false` AND production** → WhatsApp is genuinely
///     broken for a real user. Return `undefined` so the mobile
///     surfaces "OTP delivery failed, try resending" instead of
///     silently leaking the OTP into the response body (which older
///     mobile builds auto-submitted, bypassing 2FA entirely).
///
/// A separate `delivered` boolean is included in the response so the
/// client can distinguish "OTP is on the way" from "delivery failed,
/// user should press Resend".
// Shared 429 response for OTP rate-limit rejections. Includes
// retryAfterSeconds so the mobile client can render a countdown
// instead of a bare error toast.
function otpRateLimitReply(reply: any, gate: Extract<Awaited<ReturnType<typeof checkOtpRateLimit>>, { ok: false }>) {
  const message = gate.reason === 'cooldown'
    ? `Please wait ${gate.retryAfterSeconds}s before requesting another OTP.`
    : 'Too many OTP requests. Please try again in an hour.';
  return reply
    .status(429)
    .header('Retry-After', String(gate.retryAfterSeconds))
    .send({
      success: false,
      data: null,
      error: message,
      retryAfterSeconds: gate.retryAfterSeconds,
    });
}

function otpResponseFields(sent: boolean, otp: string): {
  otp?: string;
  delivered: boolean;
} {
  const isProduction = env.NODE_ENV === 'production';
  if (sent) return { delivered: true };
  return {
    delivered: false,
    ...(isProduction ? {} : { otp }),
  };
}

/**
 * Every stored format of a phone (legacy rows hold what was typed, e.g. a bare
 * 10-digit Indian number; new rows hold E.164) — see lib/phoneNumber.ts.
 */
function normalizePhoneForLookup(raw: string): string[] {
  return phoneLookupVariants(raw);
}

/**
 * The live (not soft-deleted) member with this phone. Signup only counts live
 * members, so a phone whose old account was deleted can register again; without
 * this filter login / OTP could pick the deleted row first and answer
 * "Account not found" — or sign in as the deleted account.
 */
function activeMemberByPhone(raw: string): any {
  return { phone: { in: normalizePhoneForLookup(raw) }, deletedAt: null };
}

/**
 * Sends the OTP for a pending (not yet verified) registration. When the
 * sign-up call just sent one (cooldown active), the same OTP stays valid, so
 * the client is simply told to enter it — that keeps the existing apps'
 * "signup, then login" sequence working.
 */
async function sendPendingRegistrationOtp(fastify: FastifyInstance, reply: any, phoneE164: string, email: string, status = 200) {
  const gate = await checkOtpRateLimit(getRedis(fastify), phoneE164);
  if (!gate.ok) {
    if (gate.reason === 'cooldown') {
      return reply.status(status).send({ success: true, data: { step: 'otp_required', phone: phoneE164, delivered: true } });
    }
    return otpRateLimitReply(reply, gate);
  }
  const otp = generateOtp();
  await storeOtp(getRedis(fastify), phoneE164, otp);
  await markPendingRegistrationOtp(fastify.prisma, phoneE164, otpHashOf(otp));
  const channels = await deliverSignupOtp(phoneE164, email, otp);
  return signupOtpReply(fastify, reply, status, phoneE164, otp, channels, { step: 'otp_required', phone: phoneE164 });
}

const otpHashOf = (otp: string) => crypto.createHash('sha256').update(otp).digest('hex');

/** Where a pending sign-up's OTP email goes: nowhere when it converts an account that holds the phone. */
const signupOtpEmail = (pending: PendingRegistration) => (pending.payload.phoneOnlyOtp ? '' : pending.email);

/**
 * The pending sign-up that converts this existing member (it claimed the
 * account through its phone — see signup), or null.
 */
async function pendingClaimOf(fastify: FastifyInstance, memberId: string, phone: string): Promise<PendingRegistration | null> {
  const check = normalizePhone(phone);
  if (!check.ok) return null;
  const pending = await findPendingRegistration(fastify.prisma, check.e164);
  return pending?.claimMemberId === memberId ? pending : null;
}

/**
 * The account holder is signing in as themselves (their own password, or a
 * password reset): a sign-up someone started for this phone is dropped, so the
 * OTP they are about to get can never apply it.
 */
async function dropPendingClaim(fastify: FastifyInstance, memberId: string, phone: string): Promise<void> {
  const claim = await pendingClaimOf(fastify, memberId, phone).catch(() => null);
  if (claim) await deletePendingRegistration(fastify.prisma, claim.phoneE164).catch(() => {});
}

/**
 * Sign-up only: one OTP (generated and stored once, so either copy verifies)
 * sent on both channels at the same time — WhatsApp (SMS fallback) to the
 * phone and email to the address on the pending registration. Either channel
 * failing never stops the other.
 */
async function deliverSignupOtp(phoneE164: string, email: string, otp: string): Promise<{ phone: boolean; email: boolean }> {
  const [phone, mail] = await Promise.all([
    sendOtpWithFallback(phoneE164, otp),
    email ? sendOtpEmail(email, otp) : Promise.resolve(false),
  ]);
  return { phone, email: mail };
}

export const SIGNUP_OTP_UNDELIVERED =
  "We couldn't send your OTP by WhatsApp or email right now. Please check your phone number and email, then try again in a minute.";

/**
 * The reply for a sign-up OTP send: which channels delivered (never the OTP,
 * except the existing non-production fallback when nothing was delivered).
 * Nothing delivered in production → 503 with a clear message so the user can retry.
 */
function signupOtpReply(
  fastify: FastifyInstance, reply: any, status: number, phoneE164: string, otp: string,
  channels: { phone: boolean; email: boolean }, extra: Record<string, unknown> = {},
) {
  const sent = channels.phone || channels.email;
  fastify.log.info({ phone: phoneE164, sent, viaPhone: channels.phone, viaEmail: channels.email }, 'OTP generated (pending registration)');
  if (!sent && env.NODE_ENV === 'production') {
    return reply.status(503).send({ success: false, data: null, error: SIGNUP_OTP_UNDELIVERED, channels });
  }
  return reply.status(status).send({ success: true, data: { ...extra, channels, ...otpResponseFields(sent, otp) } });
}

// POST /api/user-auth/login
export async function login(fastify: FastifyInstance, request: any, reply: any) {
  const { phone, password } = request.body as { phone: string; password?: string };

  if (!phone) return reply.status(400).send({ success: false, data: null, error: 'Phone is required' });

  // Brute-force protection: 10 login attempts per phone per 15 minutes.
  // Checked before the DB query so attackers can't probe account existence by
  // counting attempts needed to trigger 429 (enumeration via timing).
  const rl = await checkRateLimit(getRedis(fastify), `login:${phoneKey(phone)}`, 10, 900);
  if (!rl.ok) {
    fastify.log.warn({ phone }, 'Login rate limit exceeded');
    return reply
      .status(429)
      .header('Retry-After', String(rl.retryAfterSeconds))
      .send({ success: false, data: null, error: 'Too many login attempts. Please try again later.', retryAfterSeconds: rl.retryAfterSeconds });
  }

  const member = await fastify.prisma.member.findFirst({
    where: activeMemberByPhone(phone),
    select: { id: true, phone: true, passwordHash: true, status: true, deletedAt: true } as any,
  });

  if (!member) {
    // A sign-up still waiting for its OTP (older clients call /login right
    // after /signup): continue it when the password matches the one given.
    const check = normalizePhone(phone);
    const pending = check.ok ? await findPendingRegistration(fastify.prisma, check.e164) : null;
    if (pending && password && (await bcrypt.compare(password, pending.payload.passwordHash))) {
      return sendPendingRegistrationOtp(fastify, reply, pending.phoneE164, signupOtpEmail(pending));
    }
    // Return 401 (not 404) to avoid revealing whether the phone is registered.
    return reply.status(401).send({ success: false, data: null, error: 'Invalid phone or password' });
  }

  const m = member as any;

  if (m.deletedAt) {
    return reply.status(403).send({ success: false, data: null, error: 'Account not found. Please contact admin.' });
  }

  if (['inactive', 'suspended', 'paused'].includes(m.status)) {
    return reply.status(403).send({ success: false, data: null, error: `Account is ${m.status}. Please contact admin.` });
  }

  // A sign-up converting this account (older clients call /login right after
  // /signup): continue it when the password is the one chosen at sign-up.
  // Its OTP goes to the phone only.
  const claim = password ? await pendingClaimOf(fastify, m.id, phone) : null;
  if (claim && (await bcrypt.compare(password!, claim.payload.passwordHash))) {
    return sendPendingRegistrationOtp(fastify, reply, claim.phoneE164, '');
  }

  // Account has no passwordHash yet (first-time member, or admin-created
  // without a password). We only send the "set your password" OTP when the
  // client explicitly asked for it by submitting an EMPTY password field.
  // If the client sent a non-empty password, they're trying to authenticate
  // against a hash that doesn't exist — reject as invalid credentials to
  // prevent a "any password → OTP → session" bypass on passwordless accounts.
  if (!m.passwordHash) {
    if (password && password.length > 0) {
      fastify.log.warn({ phone: m.phone }, 'Login: password submitted for passwordless account — returning 401');
      return reply.status(401).send({
        success: false,
        data: null,
        error: 'Invalid phone or password',
      });
    }
    const gate = await checkOtpRateLimit(getRedis(fastify), m.phone);
    if (!gate.ok) return otpRateLimitReply(reply, gate);
    await dropPendingClaim(fastify, m.id, phone);
    const otp = generateOtp();
    await storeOtp(getRedis(fastify), m.phone, otp);
    const sent = await sendOtpWithFallback(m.phone, otp);
    fastify.log.info({ phone: m.phone, sent }, 'OTP generated (first login)');
    return reply.send({
      success: true,
      data: { step: 'first_login', phone: m.phone, ...otpResponseFields(sent, otp) },
    });
  }

  // Password required for returning users
  if (!password) {
    return reply.status(400).send({ success: false, data: null, error: 'Password is required' });
  }

  const valid = await bcrypt.compare(password, m.passwordHash);

  // SECURITY: bcrypt mismatch MUST return 401. A prior "auto-heal stale hash"
  // shortcut (commit 46144dd6) silently sent an OTP on any wrong password
  // and the follow-up OTP verify issued session cookies — which meant anyone
  // who could receive the target phone's OTP could log in with any password.
  // Users who genuinely forgot their password must use the Forgot Password
  // flow (POST /api/user-auth/forgot-password) which they trigger explicitly.
  if (!valid) {
    fastify.log.warn({ phone: m.phone }, 'Login: bcrypt mismatch — returning 401');
    return reply.status(401).send({
      success: false,
      data: null,
      error: 'Invalid phone or password',
    });
  }

  const gate = await checkOtpRateLimit(getRedis(fastify), m.phone);
  if (!gate.ok) return otpRateLimitReply(reply, gate);
  await dropPendingClaim(fastify, m.id, phone);
  const otp = generateOtp();
  await storeOtp(getRedis(fastify), m.phone, otp);
  const sent = await sendOtpWithFallback(m.phone, otp);
  fastify.log.info({ phone: m.phone, sent }, 'OTP generated');
  return reply.send({
    success: true,
    data: { step: 'otp_required', phone: m.phone, ...otpResponseFields(sent, otp) },
  });
}

// POST /api/user-auth/verify-otp
export async function verifyOtp(fastify: FastifyInstance, request: any, reply: any) {
  const { phone, otp } = request.body as { phone: string; otp: string };

  if (!phone || !otp) {
    return reply.status(400).send({ success: false, data: null, error: 'Phone and OTP are required' });
  }

  const result = await verifyAndConsumeOtp(getRedis(fastify), phone.trim(), otp.trim());

  if (result === 'expired') return reply.status(400).send({ success: false, data: null, error: 'OTP expired. Please request a new one.' });
  if (result === 'invalid') return reply.status(400).send({ success: false, data: null, error: 'Invalid OTP. Please try again.' });
  if (result === 'max_attempts') return reply.status(429).send({ success: false, data: null, error: 'Too many failed attempts. Please request a new OTP.' });

  const memberSelect = { id: true, memberId: true, firstName: true, lastName: true, email: true, phone: true, profilePhotoUrl: true } as any;
  let member = await fastify.prisma.member.findFirst({
    where: activeMemberByPhone(phone),
    select: memberSelect,
  });

  if (member) {
    // The OTP of a sign-up that converts this existing account (a /home user or
    // an unfinished sign-up): apply the sign-up to it. Only that sign-up's own
    // OTP does this — an ordinary login OTP for the phone never does.
    const claim = await pendingClaimOf(fastify, (member as any).id, phone);
    if (claim?.payload.otpHash && claim.payload.otpHash === otpHashOf(otp.trim())) {
      const converted = await completePendingRegistration(fastify, phone);
      if ('error' in converted) return reply.status(converted.status).send({ success: false, data: null, error: converted.error });
      member = await fastify.prisma.member.findUnique({ where: { id: converted.memberId }, select: memberSelect });
      if (!member) return reply.status(404).send({ success: false, data: null, error: 'Account not found' });
    }
  } else {
    // A verified OTP for a pending sign-up: only now does the account exist.
    const created = await completePendingRegistration(fastify, phone);
    if ('error' in created) return reply.status(created.status).send({ success: false, data: null, error: created.error });
    member = await fastify.prisma.member.findUnique({ where: { id: created.memberId }, select: memberSelect });
    if (!member) return reply.status(404).send({ success: false, data: null, error: 'Account not found' });
  }

  const meta: SessionMeta = {
    deviceId: request.headers['x-device-id'] as string | undefined,
    userAgent: request.headers['user-agent'] as string | undefined,
    ip: request.ip,
  };

  // Check for live sessions on OTHER devices — let the member choose which to revoke.
  // Rows that are not one (device-tracking rows with no token, this device's own
  // old rows, rows whose refresh token is gone) used to trigger the "Active
  // Sessions" screen on a member's first login; they are now cleaned up instead.
  const activeSessions = await findLoginConflicts(fastify, (member as any).id, meta.deviceId);

  if (activeSessions.length > 0) {
    // Store a short-lived login-pending token so the client can complete the login
    // after the user decides which device to remove.
    const pendingId = crypto.randomUUID();
    const redis = getRedis(fastify);
    const pendingVal = JSON.stringify({ memberId: (member as any).id, meta });
    // Always mirror to in-memory first (Redis may ETIMEDOUT silently)
    storePending(`login_pending:${pendingId}`, pendingVal, 300);
    if (redis) {
      await redis.set(
        `login_pending:${pendingId}`,
        pendingVal,
        'EX', 300, // 5 minutes
      ).catch(() => {});
    }
    const sessions = (activeSessions as any[]).map((s: any) => {
      const { browser, os, deviceType } = parseUserAgent(s.userAgent);
      return {
        id: s.id,
        browser,
        os,
        deviceType,
        ipAddress: s.ipAddress ?? null,
        lastActiveAt: s.lastActiveAt.toISOString(),
        startedAt: s.startedAt.toISOString(),
      };
    });
    return reply.send({ success: true, data: { step: 'session_conflict', sessions, pendingToken: pendingId } });
  }

  // No active sessions — issue tokens directly
  await issueTokens(fastify, reply, (member as any).id, meta);
  return reply.send({ success: true, data: { ...(member as any), step: 'done' } });
}

// POST /api/user-auth/session-revoke  (unauthenticated — validated by pendingToken)
// Revokes a specific active session during the login-conflict flow.
export async function sessionRevokeDuringLogin(fastify: FastifyInstance, request: any, reply: any) {
  const { pendingToken, sessionId } = request.body as { pendingToken: string; sessionId: string };
  if (!pendingToken || !sessionId) {
    return reply.status(400).send({ success: false, data: null, error: 'pendingToken and sessionId are required' });
  }

  const redis = getRedis(fastify);
  const pendingKey2 = `login_pending:${pendingToken}`;
  let raw2 = redis ? await redis.get(pendingKey2).catch(() => null) : null;
  if (!raw2) raw2 = getPending(pendingKey2); // in-memory fallback
  if (!raw2) return reply.status(400).send({ success: false, data: null, error: 'Login session expired. Please try logging in again.' });
  const { memberId } = JSON.parse(raw2);

  const session = await (fastify.prisma.memberSession as any).findFirst({ where: { id: sessionId, memberId } });
  if (!session) return reply.status(404).send({ success: false, data: null, error: 'Session not found' });

  if (session.tokenHash) {
    await revokeRefreshTokenByHash(redis, session.tokenHash).catch(() => {});
  }
  await (fastify.prisma.memberSession as any).delete({ where: { id: sessionId } });

  const remaining = await (fastify.prisma.memberSession as any).findMany({
    where: { memberId },
    select: { id: true, deviceId: true, userAgent: true, ipAddress: true, startedAt: true, lastActiveAt: true },
    orderBy: { lastActiveAt: 'desc' },
  });
  const sessions = remaining.map((s: any) => {
    const { browser, os, deviceType } = parseUserAgent(s.userAgent);
    return { id: s.id, browser, os, deviceType, ipAddress: s.ipAddress ?? null, lastActiveAt: s.lastActiveAt.toISOString(), startedAt: s.startedAt.toISOString() };
  });
  return reply.send({ success: true, data: { sessions, pendingToken } });
}

// POST /api/user-auth/complete-login  (unauthenticated — validated by pendingToken)
// Revokes all remaining sessions and issues a new access+refresh token pair.
export async function completeLogin(fastify: FastifyInstance, request: any, reply: any) {
  const { pendingToken } = request.body as { pendingToken: string };
  if (!pendingToken) {
    return reply.status(400).send({ success: false, data: null, error: 'pendingToken is required' });
  }

  const redis = getRedis(fastify);
  const pendingKey = `login_pending:${pendingToken}`;
  let raw = redis ? await redis.get(pendingKey).catch(() => null) : null;
  if (!raw) raw = getPending(pendingKey); // in-memory fallback
  if (!raw) return reply.status(400).send({ success: false, data: null, error: 'Login session expired. Please try logging in again.' });

  if (redis) await redis.del(pendingKey).catch(() => {});
  deletePending(pendingKey);
  const { memberId, meta } = JSON.parse(raw);

  // Revoke all remaining Redis tokens for this member
  await revokeAllForMember(redis, memberId).catch(() => {});
  // Clean up all DB session records
  await (fastify.prisma.memberSession as any).deleteMany({ where: { memberId } }).catch(() => {});

  // Kick the existing device immediately via socket
  const io = (fastify as any).io;
  if (io) {
    io.to(`user:${memberId}`).emit('session:revoked', {});
  }

  const member = await fastify.prisma.member.findUnique({
    where: { id: memberId },
    select: { id: true, memberId: true, firstName: true, lastName: true, email: true, phone: true, profilePhotoUrl: true } as any,
  });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Account not found' });

  // Merge any device metadata from the current request (may differ from login time)
  const finalMeta: SessionMeta = {
    deviceId: (request.headers['x-device-id'] as string) || meta?.deviceId,
    userAgent: (request.headers['user-agent'] as string) || meta?.userAgent,
    ip: request.ip || meta?.ip,
  };
  await issueTokens(fastify, reply, memberId, finalMeta);
  return reply.send({ success: true, data: member });
}

// POST /api/user-auth/set-password
export async function setPassword(fastify: FastifyInstance, request: any, reply: any) {
  const { phone, otp, password } = request.body as { phone: string; otp: string; password: string };

  if (!phone || !otp || !password) {
    return reply.status(400).send({ success: false, data: null, error: 'phone, otp and password are required' });
  }
  if (password.length < 6) {
    return reply.status(400).send({ success: false, data: null, error: 'Password must be at least 6 characters' });
  }

  const result = await verifyAndConsumeOtp(getRedis(fastify), phone.trim(), otp.trim());
  if (result === 'expired') return reply.status(400).send({ success: false, data: null, error: 'OTP expired. Please request a new one.' });
  if (result === 'invalid') return reply.status(400).send({ success: false, data: null, error: 'Invalid OTP.' });
  if (result === 'max_attempts') return reply.status(429).send({ success: false, data: null, error: 'Too many failed attempts.' });

  const passwordHash = await bcrypt.hash(password, 12);

  const member = await fastify.prisma.member.findFirst({
    where: activeMemberByPhone(phone),
    select: { id: true } as any,
  });

  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Account not found' });

  await (fastify.prisma.member as any).update({
    where: { id: (member as any).id },
    data: { passwordHash },
  });

  const updated = await fastify.prisma.member.findUnique({
    where: { id: (member as any).id },
    select: { id: true, memberId: true, firstName: true, lastName: true, email: true, phone: true, profilePhotoUrl: true } as any,
  });

  // Single-session enforcement: wipe all Redis tokens and DB session records.
  await revokeAllForMember(getRedis(fastify), (member as any).id).catch(() => {});
  await (fastify.prisma.memberSession as any).deleteMany({ where: { memberId: (member as any).id } }).catch(() => {});

  await issueTokens(fastify, reply, (member as any).id);
  return reply.send({ success: true, data: updated });
}

// POST /api/user-auth/forgot-password
export async function forgotPassword(fastify: FastifyInstance, request: any, reply: any) {
  const { phone } = request.body as { phone: string };

  if (!phone) return reply.status(400).send({ success: false, data: null, error: 'Phone is required' });

  const member = await fastify.prisma.member.findFirst({
    where: activeMemberByPhone(phone),
    select: { id: true, phone: true, status: true } as any,
  });

  // Return a generic 200 when no account matches — prevents phone enumeration.
  // The client sees the same "check your phone for an OTP" UX regardless.
  if (!member) {
    const check = normalizePhone(phone);
    const displayPhone = check.ok ? check.e164 : phone.trim();
    fastify.log.info({ phone: displayPhone }, 'Forgot password: account not found (silent)');
    return reply.send({ success: true, data: { step: 'reset_password', phone: displayPhone } });
  }

  const m = member as any;
  if (['inactive', 'suspended', 'paused'].includes(m.status)) {
    return reply.status(403).send({ success: false, data: null, error: `Account is ${m.status}. Please contact admin.` });
  }

  const gate = await checkOtpRateLimit(getRedis(fastify), m.phone);
  if (!gate.ok) return otpRateLimitReply(reply, gate);
  await dropPendingClaim(fastify, m.id, phone);
  const otp = generateOtp();
  await storeOtp(getRedis(fastify), m.phone, otp);
  const sent = await sendOtpWithFallback(m.phone, otp);
  fastify.log.info({ phone: m.phone, sent }, 'OTP generated (forgot password)');

  return reply.send({
    success: true,
    data: { step: 'reset_password', phone: m.phone, ...otpResponseFields(sent, otp) },
  });
}

// POST /api/user-auth/resend-otp
export async function resendOtp(fastify: FastifyInstance, request: any, reply: any) {
  const { phone } = request.body as { phone: string };

  if (!phone) return reply.status(400).send({ success: false, data: null, error: 'Phone is required' });

  const member = await fastify.prisma.member.findFirst({
    where: activeMemberByPhone(phone),
    select: { id: true, phone: true } as any,
  });

  if (!member) {
    // Resend for a sign-up still waiting for its OTP (same rate limits apply).
    const check = normalizePhone(phone);
    const pending = check.ok ? await findPendingRegistration(fastify.prisma, check.e164) : null;
    if (!pending) return reply.status(404).send({ success: false, data: null, error: 'Account not found' });
    const gate = await checkOtpRateLimit(getRedis(fastify), pending.phoneE164);
    if (!gate.ok) return otpRateLimitReply(reply, gate);
    const otp = generateOtp();
    await storeOtp(getRedis(fastify), pending.phoneE164, otp);
    await markPendingRegistrationOtp(fastify.prisma, pending.phoneE164, otpHashOf(otp));
    const channels = await deliverSignupOtp(pending.phoneE164, signupOtpEmail(pending), otp);
    if (!channels.phone && !channels.email) fastify.log.warn({ phone: pending.phoneE164 }, 'OTP resend failed for pending registration (WhatsApp + SMS + email all failed)');
    return signupOtpReply(fastify, reply, 200, pending.phoneE164, otp, channels);
  }

  const gate = await checkOtpRateLimit(getRedis(fastify), (member as any).phone);
  if (!gate.ok) return otpRateLimitReply(reply, gate);
  const otp = generateOtp();
  await storeOtp(getRedis(fastify), (member as any).phone, otp);
  // Resend for a sign-up converting this account: the new OTP belongs to it.
  // (A plain login drops such a sign-up first — dropPendingClaim.)
  const claim = await pendingClaimOf(fastify, (member as any).id, phone);
  if (claim) await markPendingRegistrationOtp(fastify.prisma, claim.phoneE164, otpHashOf(otp));
  const sent = await sendOtpWithFallback((member as any).phone, otp);
  if (!sent) fastify.log.warn({ phone }, 'OTP resend failed (WhatsApp + SMS both failed)');

  return reply.send({ success: true, data: null });
}

// POST /api/user-auth/refresh
//
// Session-preservation rules mirror the mobile client's expectations:
//
//   * 401  → refresh token invalid / revoked / expired. The mobile
//            side wipes local tokens and lands on /login. Only send
//            401 when we're certain the token is genuinely dead.
//   * 403  → account is HARD-blocked (inactive / suspended / paused).
//            Same effect on the client as 401.
//   * 5xx  → transient backend problem. The mobile side KEEPS its
//            tokens intact and retries. Never invalidate on our end
//            in this case either — leave the refresh cookie alone.
//   * 200  → success, new access + refresh cookies attached.
//
// Historic bug: this endpoint used to return 403 for any status
// other than `active`. That included `pending` — meaning newly-
// signed-up members would land, get logged out by their first
// refresh, and bounce back to /login in a loop. Now we allow both
// `active` and `pending` through (matches `authenticateUser`
// middleware in plugins/jwt.ts).
export async function refresh(fastify: FastifyInstance, request: any, reply: any) {
  const cookies = parseCookies(request.headers.cookie);
  const refreshToken = cookies['tbt_refresh'];

  if (!refreshToken) {
    return reply.status(401).send({ success: false, data: null, error: 'No refresh token' });
  }

  const oldHash = hashRefreshToken(refreshToken);

  const memberId = await consumeRefreshToken(getRedis(fastify), refreshToken);
  if (!memberId) {
    clearAuthCookies(reply);
    return reply.status(401).send({ success: false, data: null, error: 'Invalid or expired refresh token' });
  }

  // Delete the old session record so it doesn't accumulate stale entries
  (fastify.prisma.memberSession as any).deleteMany({ where: { tokenHash: oldHash } }).catch(() => {});

  let member: { id: string; status: string } | null;
  try {
    member = (await fastify.prisma.member.findUnique({
      where: { id: memberId },
      select: { id: true, status: true } as any,
    })) as any;
  } catch (err: any) {
    // DB blip — the refresh token WAS valid (peek+rotate succeeded).
    // Return 5xx so the mobile client keeps its tokens and retries,
    // rather than wrongly logging out because of an infra hiccup.
    request.server.log.warn({ err: err.message }, 'refresh: member lookup failed');
    return reply.status(503).send({ success: false, data: null, error: 'Service temporarily unavailable' });
  }

  if (!member) {
    // Account deleted → really invalid, clear cookies.
    clearAuthCookies(reply);
    return reply.status(401).send({ success: false, data: null, error: 'Account not found' });
  }

  // Hard-block statuses actually invalidate the session.
  // `pending` is intentionally NOT here — pending members can hold a
  // valid session while the admin approves them; SubscriptionGate on
  // the client surfaces the pending state via /me.
  const HARD_BLOCKED = new Set(['inactive', 'suspended', 'paused']);
  if (HARD_BLOCKED.has(member.status)) {
    clearAuthCookies(reply);
    return reply.status(403).send({ success: false, data: null, error: `Account is ${member.status}` });
  }

  const refreshMeta: SessionMeta = {
    deviceId: request.headers['x-device-id'] as string | undefined,
    userAgent: request.headers['user-agent'] as string | undefined,
    ip: request.ip,
  };
  // Preserve the existing loginId so the new access token is compatible with
  // any in-flight requests still carrying the old token. Only if active_login
  // is missing or REVOKED do we generate a fresh loginId (that would mean a
  // concurrent completeLogin invalidated the session — this path would have
  // already returned 401 from consumeRefreshToken, so this is defensive only).
  const redis = getRedis(fastify);
  const rawLoginId: string | null = redis
    ? await redis.get(`active_login:${memberId}`).catch(() => null)
    : null;
  const existingLoginId = rawLoginId && rawLoginId !== 'REVOKED' ? rawLoginId : undefined;
  await issueTokens(fastify, reply, memberId, refreshMeta, existingLoginId);
  return reply.send({ success: true, data: null });
}

// ── Session handoff: backend-origin cookies → app-origin cookies ───────────────
//
// User-web used to call this backend directly on its run.app origin, so the
// auth cookies were stored for that origin: third-party cookies from the app's
// point of view, which Safari / blocked-3P-cookie browsers drop (the sign-in
// loop). User-web now calls the backend through its own origin (Next.js
// rewrite), so new cookies are first-party. Members who are already signed in
// still hold the old run.app cookies, which the proxied path can't see. To
// move them over without signing anyone out:
//   1. the app calls POST /session-handoff DIRECTLY on the backend origin
//      (cross-site, credentials) — the old refresh cookie is sent; we return a
//      single-use handoff token (CORS lets only allowed origins read it);
//   2. the app posts that token to /session-handoff/redeem THROUGH the proxy;
//      we rotate the old refresh token and issue cookies on the app origin.
const HANDOFF_TTL_SECONDS = 120;

// POST /api/user-auth/session-handoff   (called cross-site on the backend origin)
export async function sessionHandoffStart(fastify: FastifyInstance, request: any, reply: any) {
  const refreshToken = parseCookies(request.headers.cookie)['tbt_refresh'];
  if (!refreshToken) return reply.status(401).send({ success: false, data: null, error: 'No session to hand off' });

  const memberId = await peekRefreshToken(getRedis(fastify), hashRefreshToken(refreshToken));
  if (!memberId) return reply.status(401).send({ success: false, data: null, error: 'No session to hand off' });

  const handoffToken = crypto.randomBytes(32).toString('hex');
  const key = `session_handoff:${handoffToken}`;
  const value = JSON.stringify({ refreshToken });
  storePending(key, value, HANDOFF_TTL_SECONDS); // in-memory mirror (Upstash ETIMEDOUT resilience)
  const redis = getRedis(fastify);
  if (redis) await redis.set(key, value, 'EX', HANDOFF_TTL_SECONDS).catch(() => {});
  return reply.send({ success: true, data: { handoffToken } });
}

// POST /api/user-auth/session-handoff/redeem   (called through the app-origin proxy)
export async function sessionHandoffRedeem(fastify: FastifyInstance, request: any, reply: any) {
  const { handoffToken } = (request.body ?? {}) as { handoffToken?: string };
  if (!handoffToken || typeof handoffToken !== 'string') {
    return reply.status(400).send({ success: false, data: null, error: 'handoffToken is required' });
  }
  const redis = getRedis(fastify);
  const key = `session_handoff:${handoffToken}`;
  let raw: string | null = redis ? await redis.get(key).catch(() => null) : null;
  if (!raw) raw = getPending(key);
  // Single use.
  if (redis) await redis.del(key).catch(() => {});
  deletePending(key);
  if (!raw) return reply.status(401).send({ success: false, data: null, error: 'Handoff expired' });

  const { refreshToken } = JSON.parse(raw) as { refreshToken: string };
  // Rotate the old (backend-origin) refresh token exactly as /refresh does.
  const memberId = await consumeRefreshToken(redis, refreshToken);
  if (!memberId) return reply.status(401).send({ success: false, data: null, error: 'Session expired' });
  (fastify.prisma.memberSession as any).deleteMany({ where: { tokenHash: hashRefreshToken(refreshToken) } }).catch(() => {});

  let member: { id: string; status: string } | null;
  try {
    member = (await fastify.prisma.member.findUnique({ where: { id: memberId }, select: { id: true, status: true } as any })) as any;
  } catch (err: any) {
    request.server.log.warn({ err: err.message }, 'session-handoff: member lookup failed');
    return reply.status(503).send({ success: false, data: null, error: 'Service temporarily unavailable' });
  }
  if (!member || ['inactive', 'suspended', 'paused'].includes(member.status)) {
    return reply.status(401).send({ success: false, data: null, error: 'Session expired' });
  }

  const rawLoginId: string | null = redis ? await redis.get(`active_login:${memberId}`).catch(() => null) : null;
  const existingLoginId = rawLoginId && rawLoginId !== 'REVOKED' ? rawLoginId : undefined;
  await issueTokens(fastify, reply, memberId, {
    deviceId: request.headers['x-device-id'] as string | undefined,
    userAgent: request.headers['user-agent'] as string | undefined,
    ip: request.ip,
  }, existingLoginId);
  return reply.send({ success: true, data: null });
}

// POST /api/user-auth/logout
export async function logout(fastify: FastifyInstance, request: any, reply: any) {
  const cookies = parseCookies(request.headers.cookie);
  const refreshToken = cookies['tbt_refresh'];

  if (refreshToken) {
    await revokeRefreshToken(getRedis(fastify), refreshToken).catch(() => {});
    // Clean up the corresponding DB session record
    const hash = hashRefreshToken(refreshToken);
    await (fastify.prisma.memberSession as any).deleteMany({ where: { tokenHash: hash } }).catch(() => {});
  }

  clearAuthCookies(reply);
  return reply.send({ success: true, data: null });
}

// DELETE /api/user-auth/sessions  (member-facing: sign out on ALL devices)
// Requires an authenticated member. Wipes every refresh token for this
// member from Redis, so any other device holding a session will be
// signed out on its next refresh.
export async function revokeAllSessions(
  fastify: FastifyInstance,
  request: any,
  reply: any,
) {
  const memberId = request.memberId as string | undefined;
  if (!memberId) {
    return reply
      .status(401)
      .send({ success: false, data: null, error: 'Unauthorized' });
  }
  const deleted = await revokeAllForMember(getRedis(fastify), memberId);
  await (fastify.prisma.memberSession as any).deleteMany({ where: { memberId } }).catch(() => {});
  // Also clear THIS request's cookies so the caller gets a clean state.
  clearAuthCookies(reply);
  return reply.send({
    success: true,
    data: { revokedSessions: deleted },
  });
}

// GET /api/user-auth/whatsapp-diagnostic?phone=<10-digits>
//
// Admin diagnostic endpoint — protected by CRON_SECRET header (same
// pattern as the existing cron endpoints). Does a live send-OTP call
// against the @zacx BSP and returns the raw response envelope so the
// exact failure reason is visible without SSHing into Cloud Run.
//
// Never logs / returns the access token. Only the last 4 chars of the
// token are echoed for correlation ("does the deployed token match
// what I have in the zacx dashboard?").
//
// Usage:
//   curl -H "x-cron-secret: $CRON_SECRET" \
//     "https://tbt-backend-.../api/user-auth/whatsapp-diagnostic?phone=7010834661"
export async function whatsappDiagnostic(
  fastify: FastifyInstance,
  request: any,
  reply: any,
) {
  const secret = request.headers['x-cron-secret'];
  if (!env.CRON_SECRET || secret !== env.CRON_SECRET) {
    return reply.status(401).send({ success: false, error: 'Unauthorized' });
  }
  const phone = (request.query?.phone as string) ?? '';
  if (!phone || phone.length < 8) {
    return reply.status(400).send({
      success: false,
      error: 'Missing or invalid ?phone=<digits> query parameter',
    });
  }

  // Use a fixed OTP for the diagnostic call so nobody accidentally
  // ends up logged in from a stray verification — this OTP is NOT
  // stored in Redis, so it can't be verified against a subsequent
  // /verify-otp call.
  const diagnostic = await sendOtpWhatsappDiagnostic(phone, '000000');

  // Attach a short human-readable hint so whoever's reading the
  // response (probably the person triaging the outage) doesn't have
  // to parse @zacx-specific status codes on the spot.
  const hint = interpretationHint(diagnostic.interpreted);

  return reply.send({
    success: true,
    data: {
      ...diagnostic,
      hint,
    },
  });
}

function interpretationHint(
  interpreted: 'success' | 'bsp_rejected' | 'bad_credentials' | 'network_error' | 'not_configured',
): string {
  switch (interpreted) {
    case 'success':
      return 'BSP accepted the send. If the phone still didn\'t receive it, check @zacx delivery logs and Meta template approval status.';
    case 'bsp_rejected':
      return 'BSP rejected the send. Read `response.body` — typical causes: template not approved, template argument count mismatch, phone not opted in to WhatsApp Business, account balance depleted.';
    case 'bad_credentials':
      return '401/403 from BSP. WABA_ACCESS_TOKEN is invalid or expired — rotate it in the @zacx dashboard and update the Cloud Run secret.';
    case 'network_error':
      return 'Could not reach the BSP endpoint. Verify WABA_API_BASE_URL points at the correct @zacx host and Cloud Run has outbound network to it.';
    case 'not_configured':
      return 'One or more WABA_* env vars are missing on Cloud Run. See `configured` field.';
  }
}

// POST /api/members/:id/sessions/revoke  (admin-facing helper — exported
// so the admin module can wire it under the Clerk-protected auth
// middleware. Kills every session for a target member id.)
export async function adminRevokeMemberSessions(
  fastify: FastifyInstance,
  request: any,
  reply: any,
) {
  const targetId = (request.params as any)?.id as string | undefined;
  if (!targetId) {
    return reply
      .status(400)
      .send({ success: false, data: null, error: 'Member id required' });
  }
  const deleted = await revokeAllForMember(getRedis(fastify), targetId);
  return reply.send({
    success: true,
    data: { memberId: targetId, revokedSessions: deleted },
  });
}

// GET /api/user-auth/me  (protected by authenticateUser)
export async function me(fastify: FastifyInstance, request: any, reply: any) {
  const redis = (fastify as any).redis ?? null;
  const cacheKey = `user-auth:me:${request.memberId}`;
  const cached = await cacheGet<any>(redis, cacheKey);
  if (cached) return reply.send({ success: true, data: cached });

  const member = await fastify.prisma.member.findUnique({
    where: { id: request.memberId },
    select: {
      id: true,
      memberId: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      profilePhotoUrl: true,
      avatarGradient: true,
      status: true,
      verificationStatus: true,
      onboardingCompleted: true,
      onboardingSubmittedAt: true,
      onboardingReviewNote: true,
      currentTier: true,
      membershipPlan: true,
      batchId: true,
    } as any,
  });

  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Not found' });
  void cacheSet(redis, cacheKey, member, 300);
  return reply.send({ success: true, data: member });
}

const existingAccountSelect = { id: true, phone: true, status: true, verificationStatus: true, onboardingSubmittedAt: true, batchId: true } as any;

/** The member's status fields plus whether it ever had a session (= ever completed an OTP login). */
async function toExistingAccount(fastify: FastifyInstance, m: any | null): Promise<ExistingAccount | null> {
  if (!m) return null;
  const sessionCount = await fastify.prisma.memberSession.count({ where: { memberId: m.id } } as any);
  return {
    id: m.id,
    status: m.status ?? null,
    verificationStatus: m.verificationStatus ?? null,
    onboardingSubmittedAt: m.onboardingSubmittedAt ?? null,
    batchId: m.batchId ?? null,
    sessionCount,
  };
}

const REMOVED_ACCOUNT =
  'This email or phone number belongs to a removed account. Please use a different one or contact support.';

/** Generated member IDs (TBT-1000…TBT-9999) are retried this many times on a clash. */
const MEMBER_ID_ATTEMPTS = 5;
const newMemberId = () => `TBT-${Math.floor(1000 + Math.random() * 9000)}`;

/** Field / constraint names from a Prisma P2002 error — never the values. */
function uniqueTarget(err: any): string[] {
  const t = err?.meta?.target;
  return Array.isArray(t) ? t.map(String) : t ? [String(t)] : [];
}
const isMemberIdClash = (err: any) =>
  err?.code === 'P2002' && uniqueTarget(err).some((f) => f === 'memberId' || f.includes('member_id'));

/**
 * Turns a verified pending sign-up into a member: creates it, or updates the
 * existing row it claimed — a /home user, an unfinished sign-up or an old
 * never-verified row (nothing is deleted, no second row is made). Re-checks
 * that the claimed row is still claimable, and maps a unique-constraint race
 * to 409.
 */
async function completePendingRegistration(
  fastify: FastifyInstance,
  phone: string,
): Promise<{ memberId: string } | { status: number; error: string }> {
  const check = normalizePhone(phone);
  const pending = check.ok ? await findPendingRegistration(fastify.prisma, check.e164) : null;
  if (!pending) return { status: 404, error: 'Account not found' };

  const p = pending.payload;
  const data = {
    firstName: p.firstName,
    lastName: p.lastName,
    phone: pending.phoneE164,
    email: p.email,
    passwordHash: p.passwordHash,
    businessName: p.businessName,
    city: p.city,
    state: p.state,
    productServiceType: p.productServiceType,
    // Only when one was uploaded at sign-up — never wipe a claimed account's photo.
    ...(p.profilePhotoUrl ? { profilePhotoUrl: p.profilePhotoUrl } : {}),
  };
  try {
    let memberId: string;
    if (pending.claimMemberId) {
      const current = await fastify.prisma.member.findFirst({
        where: { id: pending.claimMemberId, deletedAt: null } as any,
        select: existingAccountSelect,
      });
      const account = await toExistingAccount(fastify, current);
      const holdsPhone = !!current && normalizePhoneForLookup(pending.phoneE164).includes((current as any).phone);
      const decision = decideRegistration(holdsPhone
        ? { phoneMember: account, emailMember: account }
        : { phoneMember: null, emailMember: account });
      if (!current || !decision.ok) {
        await deletePendingRegistration(fastify.prisma, pending.phoneE164);
        return { status: 409, error: 'This account has already been activated. Please log in.' };
      }
      await (fastify.prisma.member as any).update({ where: { id: pending.claimMemberId }, data });
      memberId = pending.claimMemberId;
      // A /home user who signs up becomes a member: off the Users list and into
      // the onboarding form like any sign-up, keeping course access until
      // approved (lib/homeMember.ts keepsCourseAccess).
      await fastify.prisma.$executeRawUnsafe(
        `UPDATE members SET signup_source = 'home_signup' WHERE id = $1::uuid AND signup_source = 'home'`, memberId,
      ).catch((err: any) => fastify.log.warn({ err: err?.message, memberId }, 'Self-signup: converting the /home user failed'));
      void invalidateCache(getRedis(fastify), `me:${memberId}`);
    } else {
      let created: any;
      for (let attempt = 1; ; attempt++) {
        try {
          created = await (fastify.prisma.member as any).create({
            data: { ...data, memberId: newMemberId(), status: 'pending', membershipPlan: 'free' },
          });
          break;
        } catch (err) {
          // Only a generated-ID clash is retried; anything else goes to the catch below.
          if (!isMemberIdClash(err) || attempt >= MEMBER_ID_ATTEMPTS) throw err;
        }
      }
      memberId = created.id;
    }
    // The account exists at this point, so a failure here must not fail the OTP
    // step: the onboarding wizard asks for these answers again when missing.
    await writeProfileExtras(fastify.prisma, memberId, {
      country: p.country, hasLastName: p.hasLastName, hasBusiness: p.hasBusiness,
    }).catch((err: any) => fastify.log.warn({ err: err?.message, memberId }, 'Self-signup: saving profile extras failed'));
    await deletePendingRegistration(fastify.prisma, pending.phoneE164);
    // Admins are notified when the member SUBMITS the onboarding wizard
    // (onboarding/controller.ts submitOnboardingHandler), not here.
    fastify.log.info({ memberId, phone: pending.phoneE164, claimed: !!pending.claimMemberId }, 'Self-signup verified — account created');
    return { memberId };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      fastify.log.warn({ target: uniqueTarget(err) }, 'Self-signup create hit a unique constraint');
      return { status: 409, error: 'An account with this phone number or email already exists. Please log in.' };
    }
    throw err;
  }
}

// POST /api/user-auth/signup  (public — self-registration)
//
// Validates the details and the phone (any country, E.164), then stores a
// PENDING registration and sends the OTP. The member account is created only
// when that OTP is verified (verifyOtp → completePendingRegistration), so an
// unverified attempt can never block a retry with "email already exists".
export async function signup(fastify: FastifyInstance, request: any, reply: any) {
  const body = (request.body ?? {}) as Record<string, unknown>;
  const { phone, email, password, profilePhotoUrl } = body as {
    phone: string; email: string; password: string; profilePhotoUrl?: string;
  };

  // Every field is required here too (not just in the form) — see checkSignupDetails.
  for (const [field, label] of [['phone', 'Phone number'], ['email', 'Email'], ['password', 'Password']]) {
    if (typeof body[field] !== 'string' || !(body[field] as string).trim()) {
      return reply.status(400).send({ success: false, data: null, error: `${label} is required`, field });
    }
  }
  const phoneCheck = normalizePhone(phone);
  const checked = checkSignupDetails(body, phoneCheck.ok ? phoneCheck.country : null);
  if (!checked.ok) {
    return reply.status(400).send({ success: false, data: null, error: checked.error, field: checked.field });
  }
  if (password.length < 6) {
    return reply.status(400).send({ success: false, data: null, error: 'Password must be at least 6 characters' });
  }
  if (!phoneCheck.ok) {
    return reply.status(400).send({ success: false, data: null, error: phoneCheck.message, field: 'phone' });
  }
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) {
    return reply.status(400).send({ success: false, data: null, error: 'Please enter a valid email address.', field: 'email' });
  }
  // The sign-up forms require a photo; the server accepts only one uploaded to
  // our sign-up folder. A missing photo is still let through for older app
  // versions — the onboarding wizard refuses to submit for review without one.
  const photo = checkSignupPhotoUrl(profilePhotoUrl, signupPhotoBases({
    cdnHost: env.BUNNY_CDN_URL, r2AccountId: env.CLOUDFLARE_R2_ACCOUNT_ID, r2Bucket: env.CLOUDFLARE_R2_BUCKET_NAME,
  }));
  if (!photo.ok) {
    return reply.status(400).send({ success: false, data: null, error: photo.error, field: 'profilePhotoUrl' });
  }

  const [phoneRow, emailRow] = await Promise.all([
    fastify.prisma.member.findFirst({
      where: { phone: { in: normalizePhoneForLookup(phoneCheck.e164) }, deletedAt: null } as any,
      select: existingAccountSelect,
    }),
    fastify.prisma.member.findFirst({
      where: { email: { equals: cleanEmail, mode: 'insensitive' }, deletedAt: null } as any,
      select: existingAccountSelect,
    }),
  ]);
  const decision = decideRegistration({
    phoneMember: await toExistingAccount(fastify, phoneRow),
    emailMember: await toExistingAccount(fastify, emailRow),
  });
  if (!decision.ok) return reply.status(decision.status).send({ success: false, data: null, error: decision.error });

  // The unique indexes compare exact values and include removed (soft-deleted)
  // accounts, which the checks above skip — catch that clash before the OTP,
  // so a verified OTP can never fail to create the account.
  const removedHolder = await fastify.prisma.member.findFirst({
    where: { deletedAt: { not: null }, OR: [{ email: cleanEmail }, { phone: phoneCheck.e164 }] } as any,
    select: { id: true },
  });
  if (removedHolder) return reply.status(409).send({ success: false, data: null, error: REMOVED_ACCOUNT });

  await savePendingRegistration(fastify.prisma, {
    phoneE164: phoneCheck.e164,
    email: cleanEmail,
    claimMemberId: decision.claimMemberId,
    payload: {
      ...checked.details,
      email: cleanEmail,
      passwordHash: await bcrypt.hash(password, 12),
      profilePhotoUrl: photo.url,
      ...(decision.phoneOnlyOtp ? { phoneOnlyOtp: true } : {}),
    },
  });

  return sendPendingRegistrationOtp(fastify, reply, phoneCheck.e164, decision.phoneOnlyOtp ? '' : cleanEmail, 201);
}

// POST /api/user-auth/signup/photo  (public — before the account exists)
//
// Raw image body (same checks as the onboarding upload: ≤ 10 MB, real
// JPEG/PNG/WebP/GIF by its bytes). Stored under a random name in the sign-up
// folder; the returned URL is sent with POST /signup. Rate-limited per IP.
export async function signupPhotoUpload(fastify: FastifyInstance, request: any, reply: any) {
  const rl = await checkRateLimit(getRedis(fastify), `signup-photo:${request.ip}`, 10, 3600);
  if (!rl.ok) {
    return reply.status(429).header('Retry-After', String(rl.retryAfterSeconds))
      .send({ success: false, data: null, error: 'Too many photo uploads. Please try again later.' });
  }
  const contentType = String(request.headers?.['content-type'] ?? '').split(';')[0].trim();
  if (!contentType.startsWith('image/')) {
    return reply.status(400).send({ success: false, data: null, error: 'Please choose an image file' });
  }
  const body = request.body as Buffer;
  const invalid = validateProfilePhotoUpload(Buffer.isBuffer(body) ? body : null);
  if (invalid) return reply.status(invalid.status).send({ success: false, data: null, error: invalid.error });
  const photoType = detectProfilePhotoType(body)!;

  const key = `${SIGNUP_PHOTO_FOLDER}/${Date.now()}-${crypto.randomUUID()}.${photoType === 'jpeg' ? 'jpg' : photoType}`;
  const publicUrl = await storeProfilePhoto(fastify.log as any, key, body, photoType);
  if (!publicUrl) {
    return reply.status(502).send({ success: false, data: null, error: 'Photo upload failed. Please try again.' });
  }
  return reply.status(201).send({ success: true, data: { publicUrl }, error: null });
}
