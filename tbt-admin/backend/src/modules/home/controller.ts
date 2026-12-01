import crypto from 'crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { sendOtp as sendOtpSms } from '../../lib/msg91.js';
import { checkOtpRateLimit, generateOtp, storeOtp, verifyAndConsumeOtp } from '../../lib/otp.js';
import { normalizePhone, phoneLookupVariants } from '../../lib/phoneNumber.js';
import { checkRateLimit } from '../../lib/rateLimit.js';
import { sendOtpWhatsapp } from '../../lib/whatsapp.js';

export const HOME_COOKIE = 'tbt_home';
const SESSION_DAYS = 30;
// Every code costs money and the page is public.
const CODES_PER_IP_PER_HOUR = 30; // phones on one mobile network share an address
const CODES_PER_HOUR = 300;
const CHECKS_PER_PHONE = 10;
const CHECKS_WINDOW_SEC = 300;
const BLOCKED_STATUSES = ['inactive', 'suspended', 'paused'];

const line = (max: number) =>
  z.string().transform((s) => s.trim().replace(/\s+/g, ' ')).pipe(z.string().min(1).max(max));
const profileSchema = z.object({
  fullName: line(100).refine((s) => /\p{L}/u.test(s)),
  businessName: line(100),
  state: line(100),
  city: line(100),
});
const pathSchema = z.object({ path: z.enum(['E-commerce', 'Service', 'CoachX']) });
const listSchema = z.object({
  search: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
  limit: z.coerce.number().int().min(1).max(100).catch(25),
});

type Profile = z.infer<typeof profileSchema>;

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

/** The live TBT member with this phone (read only, never changed here). */
async function memberByPhone(prisma: any, phone: string) {
  return prisma.member.findFirst({
    where: { phone: { in: phoneLookupVariants(phone) }, deletedAt: null },
    select: { id: true, status: true, firstName: true, lastName: true, businessName: true, state: true, city: true },
  });
}

async function saveSignup(prisma: any, phone: string, p: Profile, memberId: string | null, replace: boolean) {
  const onConflict = replace
    ? `UPDATE SET full_name = EXCLUDED.full_name, business_name = EXCLUDED.business_name, state = EXCLUDED.state,
         city = EXCLUDED.city, member_id = EXCLUDED.member_id, updated_at = NOW(), last_seen_at = NOW()`
    : 'NOTHING';
  await prisma.$executeRawUnsafe(
    `INSERT INTO home_signups (phone_e164, full_name, business_name, state, city, member_id)
     VALUES ($1, $2, $3, $4, $5, $6::uuid)
     ON CONFLICT (phone_e164) DO ${onConflict}`,
    phone, p.fullName, p.businessName, p.state, p.city, memberId,
  );
}

type Person =
  | { blocked: string }
  | { phone: string; isMember: boolean; profile: (Profile & { path: string | null }) | null; details: Partial<Profile> };

/**
 * Who this phone is to /home. `profile` is set once all four details are
 * known: saved here before, or already on the person's TBT account. Otherwise
 * `details` carries the ones we have, to start the form with.
 */
async function loadPerson(prisma: any, phone: string): Promise<Person> {
  const member = await memberByPhone(prisma, phone);
  if (member && BLOCKED_STATUSES.includes(member.status)) return { blocked: member.status };

  const find = async () => (await prisma.$queryRawUnsafe(
    `UPDATE home_signups SET last_seen_at = NOW() WHERE phone_e164 = $1
     RETURNING full_name AS "fullName", business_name AS "businessName", state, city, path`,
    phone,
  ))[0];
  let saved = await find();
  const clean = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
  const details = {
    fullName: clean([member?.firstName, member?.lastName].filter(Boolean).join(' ')),
    businessName: clean(member?.businessName),
    state: clean(member?.state),
    city: clean(member?.city),
  };
  if (!saved) {
    const known = profileSchema.safeParse(details);
    if (known.success) {
      await saveSignup(prisma, phone, known.data, member?.id ?? null, false);
      saved = await find();
    }
  }
  return { phone, isMember: !!member, profile: saved ?? null, details: saved ? {} : details };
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
  return ok(reply, person);
}

// GET /api/home/me: data is null when nobody is signed in (not an error).
export async function meHandler(req: FastifyRequest, reply: FastifyReply) {
  const phone = await signedInPhone(req);
  if (!phone) return ok(reply, null);
  const person = await loadPerson(req.server.prisma, phone);
  return ok(reply, 'blocked' in person ? null : person);
}

/** The signed-in person for a write; replies itself and returns null otherwise. */
async function requirePerson(req: FastifyRequest, reply: FastifyReply) {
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
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return fail(reply, 400, 'Please fill in your full name, business name, state and city.');
  await saveSignup(req.server.prisma, person.phone, parsed.data, person.memberId, true);
  return ok(reply, await loadPerson(req.server.prisma, person.phone));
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
  if (!changed) return fail(reply, 409, 'Please fill in your details first.');
  return ok(reply, { path: parsed.data.path });
}

// POST /api/home/logout
export async function logoutHandler(req: FastifyRequest, reply: FastifyReply) {
  const token = readToken(req);
  if (token) await req.server.prisma.$executeRawUnsafe(`DELETE FROM home_sessions WHERE token_hash = $1`, hash(token));
  setCookie(reply, '', 0);
  return ok(reply, null);
}

// GET /api/home/admin/signups
export async function listSignupsHandler(req: FastifyRequest, reply: FastifyReply) {
  const { search, page, limit } = listSchema.parse(req.query ?? {});
  const like = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
  const where = `($1::text IS NULL OR full_name ILIKE $1 OR business_name ILIKE $1 OR phone_e164 ILIKE $1 OR city ILIKE $1 OR state ILIKE $1)`;
  const db = req.server.prisma;
  const [rows, count] = await Promise.all([
    db.$queryRawUnsafe<any[]>(
      `SELECT phone_e164 AS phone, full_name AS "fullName", business_name AS "businessName", state, city, path,
              member_id::text AS "memberId", created_at AS "createdAt", last_seen_at AS "lastSeenAt"
         FROM home_signups WHERE ${where}
        ORDER BY created_at DESC, phone_e164 LIMIT $2::int OFFSET $3::int`,
      like, limit, (page - 1) * limit,
    ),
    db.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int AS total FROM home_signups WHERE ${where}`, like),
  ]);
  return reply.send({ success: true, data: rows, meta: { total: count[0]?.total ?? 0, page, limit } });
}
