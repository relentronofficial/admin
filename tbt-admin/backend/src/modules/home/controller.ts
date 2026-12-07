import crypto from 'crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { sendOtp as sendOtpSms } from '../../lib/msg91.js';
import { checkOtpRateLimit, generateOtp, storeOtp, verifyAndConsumeOtp } from '../../lib/otp.js';
import { normalizePhone, phoneLookupVariants } from '../../lib/phoneNumber.js';
import { aboutSchema, cleanSurvey, cleanUtm, type HomeAbout, type HomeSurvey } from '../../lib/homeSurvey.js';
import { checkRateLimit } from '../../lib/rateLimit.js';
import { sendOtpWhatsapp } from '../../lib/whatsapp.js';
import { isMentorshipMember, isPlatformMember } from '../../lib/homeMember.js';
import { endMemberSessionFromHome, startMemberSessionFromHome } from '../user-auth/controller.js';

export const HOME_COOKIE = 'tbt_home';
const SESSION_DAYS = 30;
// Every code costs money and the page is public.
const CODES_PER_IP_PER_HOUR = 30; // phones on one mobile network share an address
const CODES_PER_HOUR = 300;
const CHECKS_PER_PHONE = 10;
const CHECKS_WINDOW_SEC = 300;
const BLOCKED_STATUSES = ['inactive', 'suspended', 'paused'];

const pathSchema = z.object({ path: z.enum(['E-commerce', 'Service', 'CoachX']) });
const listSchema = z.object({
  search: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
  limit: z.coerce.number().int().min(1).max(100).catch(25),
});

type Profile = HomeAbout & { survey: HomeSurvey; path: string | null };

const redisOf = (f: FastifyInstance): any => (f as any).redis ?? null;
const ok = (reply: FastifyReply, data: unknown) =>
  reply.header('Cache-Control', 'no-store').send({ success: true, data });
const fail = (reply: FastifyReply, status: number, error: string, extra: Record<string, unknown> = {}) =>
  reply.header('Cache-Control', 'no-store').status(status).send({ success: false, data: null, error, ...extra });
const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

function setCookie(reply: FastifyReply, token: string, maxAge: number) {
  const secure = env.NODE_ENV === 'production' ? '; Secure' : '';
  // Path keeps it off every request except this module's own.
  reply.header('set-cookie', `${HOME_COOKIE}=${token}; HttpOnly${secure}; SameSite=Lax; Path=/api/home; Max-Age=${maxAge}`);
}

function readToken(req: FastifyRequest): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === HOME_COOKIE && value.join('=')) return value.join('=');
  }
  return null;
}

/** The phone of the current /home sign-in, or null. */
async function signedInPhone(req: FastifyRequest): Promise<string | null> {
  const token = readToken(req);
  if (!token) return null;
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT phone_e164 FROM home_sessions WHERE token_hash = $1 AND expires_at > NOW() LIMIT 1`,
    hash(token),
  );
  return rows[0]?.phone_e164 ?? null;
}

/**
 * The TBT member account with this phone (read only, never changed here). Whether
 * it counts as a member on /home is isPlatformMember (lib/homeMember.ts).
 */
async function memberByPhone(prisma: any, phone: string) {
  return prisma.member.findFirst({
    where: { phone: { in: phoneLookupVariants(phone) }, deletedAt: null },
    select: {
      id: true, status: true, firstName: true, lastName: true, businessName: true, state: true, city: true,
      verificationStatus: true, onboardingSubmittedAt: true, batchId: true,
    },
  });
}

async function saveSignup(
  prisma: any, phone: string, about: HomeAbout, survey: HomeSurvey, utm: Record<string, string> | null, memberId: string | null,
) {
  await prisma.$executeRawUnsafe(
    `INSERT INTO home_signups (phone_e164, full_name, email, city, survey, utm, member_id, survey_at, state)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::uuid, NOW(), $8)
     ON CONFLICT (phone_e164) DO UPDATE SET full_name = EXCLUDED.full_name, email = EXCLUDED.email,
       state = EXCLUDED.state, city = EXCLUDED.city, survey = EXCLUDED.survey,
       utm = COALESCE(EXCLUDED.utm, home_signups.utm), member_id = EXCLUDED.member_id,
       survey_at = NOW(), updated_at = NOW(), last_seen_at = NOW()`,
    phone, about.fullName, about.email, about.city,
    JSON.stringify(survey), utm ? JSON.stringify(utm) : null, memberId, about.state,
  );
}

type Person =
  | { blocked: string }
  | { phone: string; isMember: boolean; mentorship: boolean; profile: Profile | null; details: Partial<HomeAbout> };

/**
 * Who this phone is to /home. `profile` is set once the questions are answered.
 * Until then `details` carries what we already know, to start the form with.
 */
async function loadPerson(prisma: any, phone: string): Promise<Person> {
  const member = await memberByPhone(prisma, phone);
  if (member && BLOCKED_STATUSES.includes(member.status)) return { blocked: member.status };

  const saved = (await prisma.$queryRawUnsafe(
    `UPDATE home_signups SET last_seen_at = NOW() WHERE phone_e164 = $1
     RETURNING full_name AS "fullName", email, state, city, survey, path,
               survey_at IS NOT NULL AS answered`,
    phone,
  ))[0];
  if (saved?.answered) {
    const { answered: _answered, ...profile } = saved;
    return { phone, isMember: isPlatformMember(member), mentorship: isMentorshipMember(member), profile, details: {} };
  }
  const clean = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
  const details = {
    fullName: clean(saved?.fullName) || clean([member?.firstName, member?.lastName].filter(Boolean).join(' ')),
    email: clean(saved?.email),
    state: clean(saved?.state) || clean(member?.state),
    city: clean(saved?.city) || clean(member?.city),
  };
  return { phone, isMember: isPlatformMember(member), mentorship: isMentorshipMember(member), profile: null, details };
}

const blockedMessage = (status: string) => `Account is ${status}. Please contact admin.`;

// POST /api/home/code
export async function sendCodeHandler(req: FastifyRequest, reply: FastifyReply) {
  const check = normalizePhone((req.body as any)?.phone);
  if (!check.ok) return fail(reply, 400, check.message);
  const phone = check.e164;
  const redis = redisOf(req.server);

  const perIp = await checkRateLimit(redis, `home-code-ip:${req.ip}`, CODES_PER_IP_PER_HOUR, 3600);
  if (!perIp.ok) return fail(reply, 429, 'Too many code requests. Please try again in an hour.');

  // The per-number limits are shared with the member login on purpose.
  const gate = await checkOtpRateLimit(redis, phone);
  if (!gate.ok) {
    return fail(
      reply, 429,
      gate.reason === 'cooldown'
        ? 'A code was requested less than a minute ago. Please wait a minute and try again.'
        : 'Too many codes for this number. Please try again in an hour.',
      { retryAfterSeconds: gate.retryAfterSeconds },
    );
  }
  const total = await checkRateLimit(redis, 'home-code-all', CODES_PER_HOUR, 3600);
  if (!total.ok) {
    req.log.error('home sign-in: hourly code limit reached');
    return fail(reply, 429, 'Sign-in is busy right now. Please try again later.');
  }

  const otp = generateOtp();
  await storeOtp(redis, phone, otp, 'home');
  const sent = (await sendOtpWhatsapp(phone, otp)) || (await sendOtpSms(phone, otp));
  req.log.info({ phone, sent }, 'OTP generated (home)');
  if (!sent) return fail(reply, 503, "We couldn't send your code right now. Please check the number and try again in a minute.");
  return ok(reply, { phone });
}

// POST /api/home/verify
export async function verifyCodeHandler(req: FastifyRequest, reply: FastifyReply) {
  const body = (req.body ?? {}) as any;
  const check = normalizePhone(body.phone);
  if (!check.ok) return fail(reply, 400, check.message);
  if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) return fail(reply, 400, 'Enter all 6 digits');
  const phone = check.e164;
  const redis = redisOf(req.server);

  const tries = await checkRateLimit(redis, `home-verify:${phone}`, CHECKS_PER_PHONE, CHECKS_WINDOW_SEC);
  if (!tries.ok) return fail(reply, 429, 'Too many attempts. Please try again in a few minutes.');
  const result = await verifyAndConsumeOtp(redis, phone, body.code, 'home');
  if (result === 'expired') return fail(reply, 400, 'This code has expired. Please request a new one.');
  if (result === 'invalid') return fail(reply, 400, 'That code is not right. Please check it and try again.');
  if (result === 'max_attempts') return fail(reply, 429, 'Too many wrong codes. Please request a new one.');

  const person = await loadPerson(req.server.prisma, phone);
  if ('blocked' in person) return fail(reply, 403, blockedMessage(person.blocked));

  const token = crypto.randomBytes(32).toString('hex');
  await req.server.prisma.$executeRawUnsafe(`DELETE FROM home_sessions WHERE expires_at < NOW()`);
  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO home_sessions (token_hash, phone_e164, expires_at) VALUES ($1, $2, NOW() + make_interval(days => $3::int))`,
    hash(token), phone, SESSION_DAYS,
  );
  setCookie(reply, token, SESSION_DAYS * 86_400);
  // Everyone is also signed in to the platform with the usual member session.
  // Someone without an account gets one once the questions are answered
  // (ensureMemberSession); it opens Courses and Community only.
  const memberSession = await ensureMemberSession(req, reply, phone);
  return ok(reply, { ...person, memberSession });
}

/** Splits "First Middle Last" into the member's first and last name. */
function splitName(full: string): { firstName: string; lastName: string | null } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: 'Member', lastName: null };
  return { firstName: parts[0].slice(0, 100), lastName: parts.slice(1).join(' ').slice(0, 100) || null };
}

const newMemberCode = () => `TBT-${Math.floor(1000 + Math.random() * 9000)}`;
const clashOn = (err: any, field: string) => {
  if (err?.code !== 'P2002') return false;
  const t = err?.meta?.target;
  const names: string[] = Array.isArray(t) ? t.map(String) : t ? [String(t)] : [];
  return names.some((n) => n === field || n.includes(field));
};

/**
 * Creates the member account for a /home person who has none, from their
 * answers (name, email, state, city). The account is `pending` like a
 * self-signup and marked signup_source = 'home', so it sees Courses and
 * Community only (lib/homeMember.ts isCourseOnlyMember). Null until the
 * questions are answered.
 */
async function createHomeMember(f: FastifyInstance, phone: string): Promise<{ id: string } | null> {
  const prisma = f.prisma as any;
  const saved = (await prisma.$queryRawUnsafe(
    `SELECT full_name, email, state, city FROM home_signups WHERE phone_e164 = $1 AND survey_at IS NOT NULL`,
    phone,
  ))[0];
  if (!saved) return null;
  const { firstName, lastName } = splitName(saved.full_name ?? '');
  // Email is unique across members; someone else's address must not block the account
  // (a .invalid address never receives mail).
  const placeholder = `${phone.replace(/\D/g, '')}@home-signup.tbt.invalid`;
  let email: string = (saved.email ?? '').trim().toLowerCase() || placeholder;
  let created: { id: string } | null = null;
  for (let attempt = 1; !created; attempt++) {
    try {
      created = await prisma.member.create({
        data: {
          memberId: newMemberCode(), firstName, lastName, email, phone,
          state: saved.state || null, city: saved.city || null,
          status: 'pending', membershipPlan: 'free',
        },
        select: { id: true },
      });
    } catch (err: any) {
      if (attempt >= 6) throw err;
      if (clashOn(err, 'email') && email !== placeholder) { email = placeholder; continue; }
      if (clashOn(err, 'member_id') || clashOn(err, 'memberId')) continue;
      if (clashOn(err, 'phone')) return memberByPhone(f.prisma, phone); // created meanwhile
      throw err;
    }
  }
  await prisma.$executeRawUnsafe(`UPDATE members SET signup_source = 'home' WHERE id = $1::uuid`, created.id);
  await prisma.$executeRawUnsafe(
    `UPDATE home_signups SET member_id = $2::uuid, updated_at = NOW() WHERE phone_e164 = $1`, phone, created.id,
  );
  f.log.info({ memberId: created.id }, 'home sign-in: member account created (courses only)');
  return created;
}

/**
 * Starts the member session for this /home phone, creating the account first
 * when there is none. False when there is no account yet (questions not
 * answered) or it is blocked.
 */
async function ensureMemberSession(req: FastifyRequest, reply: FastifyReply, phone: string): Promise<boolean> {
  let member: { id: string; status?: string } | null = await memberByPhone(req.server.prisma, phone);
  if (member?.status && BLOCKED_STATUSES.includes(member.status)) return false;
  if (!member) member = await createHomeMember(req.server, phone);
  if (!member) return false;
  await startMemberSessionFromHome(req.server, req, reply, member.id);
  return true;
}

// POST /api/home/enter: the member session for someone already signed in on /home.
export async function enterHandler(req: FastifyRequest, reply: FastifyReply) {
  const person = await requirePerson(req, reply);
  if (!person) return reply;
  return ok(reply, { memberSession: await ensureMemberSession(req, reply, person.phone) });
}

// GET /api/home/me: data is null when nobody is signed in (not an error).
export async function meHandler(req: FastifyRequest, reply: FastifyReply) {
  const phone = await signedInPhone(req);
  if (!phone) return ok(reply, null);
  const person = await loadPerson(req.server.prisma, phone);
  return ok(reply, 'blocked' in person ? null : person);
}

/** The signed-in person for a write; replies itself and returns null otherwise. */
export async function requirePerson(req: FastifyRequest, reply: FastifyReply) {
  const phone = await signedInPhone(req);
  if (!phone) {
    fail(reply, 401, 'Please sign in again.');
    return null;
  }
  const member = await memberByPhone(req.server.prisma, phone);
  if (member && BLOCKED_STATUSES.includes(member.status)) {
    fail(reply, 403, blockedMessage(member.status));
    return null;
  }
  return { phone, memberId: (member?.id as string | undefined) ?? null };
}

// PUT /api/home/profile
export async function saveProfileHandler(req: FastifyRequest, reply: FastifyReply) {
  const person = await requirePerson(req, reply);
  if (!person) return reply;
  const body = (req.body ?? {}) as any;
  const about = aboutSchema.safeParse(body);
  if (!about.success) return fail(reply, 400, 'Please fill in your name, email, state, city and current location.');
  const survey = cleanSurvey(body.survey);
  if (!survey) return fail(reply, 400, 'Please answer the questions marked as required.');
  await saveSignup(req.server.prisma, person.phone, about.data, survey, cleanUtm(body.utm), person.memberId);
  const memberSession = await ensureMemberSession(req, reply, person.phone);
  return ok(reply, { ...(await loadPerson(req.server.prisma, person.phone)), memberSession });
}

// PUT /api/home/path
export async function savePathHandler(req: FastifyRequest, reply: FastifyReply) {
  const person = await requirePerson(req, reply);
  if (!person) return reply;
  const parsed = pathSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Please choose one of the paths.');
  const changed = await req.server.prisma.$executeRawUnsafe(
    `UPDATE home_signups SET path = $2, updated_at = NOW() WHERE phone_e164 = $1`,
    person.phone, parsed.data.path,
  );
  if (!changed) return fail(reply, 409, 'Please answer the questions first.');
  return ok(reply, { path: parsed.data.path });
}

// POST /api/home/logout
export async function logoutHandler(req: FastifyRequest, reply: FastifyReply) {
  const token = readToken(req);
  if (token) await req.server.prisma.$executeRawUnsafe(`DELETE FROM home_sessions WHERE token_hash = $1`, hash(token));
  setCookie(reply, '', 0);
  // Signing out of /home also signs a member out of the platform in this browser.
  await endMemberSessionFromHome(req.server, req, reply);
  return ok(reply, null);
}

// GET /api/home/admin/signups
export async function listSignupsHandler(req: FastifyRequest, reply: FastifyReply) {
  const { search, page, limit } = listSchema.parse(req.query ?? {});
  const like = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
  const where = `($1::text IS NULL OR full_name ILIKE $1 OR business_name ILIKE $1 OR phone_e164 ILIKE $1 OR city ILIKE $1
    OR state ILIKE $1 OR email ILIKE $1 OR current_location ILIKE $1)`;
  const db = req.server.prisma;
  const [rows, count] = await Promise.all([
    db.$queryRawUnsafe<any[]>(
      `SELECT phone_e164 AS phone, full_name AS "fullName", business_name AS "businessName", state, city, path,
              email, current_location AS "currentLocation", survey, utm, survey_at AS "surveyAt",
              member_id::text AS "memberId", created_at AS "createdAt", last_seen_at AS "lastSeenAt"
         FROM home_signups WHERE ${where}
        ORDER BY created_at DESC, phone_e164 LIMIT $2::int OFFSET $3::int`,
      like, limit, (page - 1) * limit,
    ),
    db.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int AS total FROM home_signups WHERE ${where}`, like),
  ]);
  return reply.send({ success: true, data: rows, meta: { total: count[0]?.total ?? 0, page, limit } });
}
