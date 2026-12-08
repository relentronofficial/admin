import type { FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcrypt';
import { generateOtp, storeOtp, verifyAndConsumeOtp, checkOtpRateLimit } from '../../lib/otp.js';
import { sendOtpWhatsapp } from '../../lib/whatsapp.js';
import { normalizePhone } from '../../lib/phoneNumber.js';
import { checkRateLimit } from '../../lib/rateLimit.js';
import { isMentorshipLocked, passwordProblem, unlockMentorship } from '../../lib/mentorshipLock.js';

/**
 * Mentorship password prompt (lib/mentorshipLock.ts), under /api/user (JWT cookie):
 *   GET  /mentorship/lock            { locked, hasPassword }
 *   POST /mentorship/unlock          { password }        → opens Mentorship for this sign-in
 *   POST /mentorship/password/code                       → WhatsApp code to the member's own number
 *   POST /mentorship/password        { code, password }  → sets (or resets) the password, opens Mentorship
 */

const ok = (reply: FastifyReply, data: unknown) => reply.send({ success: true, data, error: null });
const fail = (reply: FastifyReply, status: number, message: string, code = 'ERROR') =>
  reply.status(status).send({ success: false, data: null, error: { code, message } });

const redisOf = (req: FastifyRequest): any => (req.server as any).redis ?? null;

// Wrong-password attempts per member. Redis first; an in-process count as well,
// so guessing stays limited when Redis is unreachable (checkRateLimit fails open).
const UNLOCK_TRIES = 5;
const UNLOCK_WINDOW_SEC = 15 * 60;
const localTries = new Map<string, { count: number; resetAt: number }>();
function localTry(key: string): boolean {
  const now = Date.now();
  const cur = localTries.get(key);
  if (!cur || cur.resetAt <= now) {
    localTries.set(key, { count: 1, resetAt: now + UNLOCK_WINDOW_SEC * 1000 });
    return true;
  }
  cur.count += 1;
  return cur.count <= UNLOCK_TRIES;
}
/** Test hook. */
export function _resetMentorshipLockTries() { localTries.clear(); }

async function loadMember(req: FastifyRequest) {
  return (req.server.prisma as any).member.findUnique({
    where: { id: req.memberId },
    select: { id: true, phone: true, passwordHash: true },
  }) as Promise<{ id: string; phone: string | null; passwordHash: string | null } | null>;
}

// GET /api/user/mentorship/lock
export async function getMentorshipLockHandler(req: FastifyRequest, reply: FastifyReply) {
  const member = await loadMember(req);
  if (!member) return fail(reply, 404, 'Member not found');
  const locked = await isMentorshipLocked(req.server.prisma as any, member.id, req.loginId);
  return ok(reply, { locked, hasPassword: !!member.passwordHash });
}

// POST /api/user/mentorship/unlock { password }
export async function unlockMentorshipHandler(req: FastifyRequest, reply: FastifyReply) {
  const password = (req.body as any)?.password;
  if (typeof password !== 'string' || !password) return fail(reply, 400, 'Enter your password.');
  const member = await loadMember(req);
  if (!member) return fail(reply, 404, 'Member not found');
  if (!member.passwordHash) {
    return fail(reply, 409, 'You have not set a password yet. Create one with a WhatsApp code.', 'NO_PASSWORD');
  }
  const key = `ms-unlock:${member.id}`;
  const remote = await checkRateLimit(redisOf(req), key, UNLOCK_TRIES, UNLOCK_WINDOW_SEC);
  if (!remote.ok || !localTry(key)) {
    return fail(reply, 429, 'Too many tries. Please wait 15 minutes, or reset your password with a WhatsApp code.', 'TOO_MANY');
  }
  if (!(await bcrypt.compare(password, member.passwordHash))) {
    return fail(reply, 401, 'That password is not right. Please try again.', 'WRONG_PASSWORD');
  }
  localTries.delete(key);
  await unlockMentorship(req.server.prisma as any, member.id, req.loginId);
  return ok(reply, { locked: false });
}

// POST /api/user/mentorship/password/code
export async function sendMentorshipPasswordCodeHandler(req: FastifyRequest, reply: FastifyReply) {
  const member = await loadMember(req);
  if (!member) return fail(reply, 404, 'Member not found');
  const check = normalizePhone(member.phone ?? '');
  if (!check.ok) return fail(reply, 400, 'Your account has no valid mobile number. Please contact support.');
  const redis = redisOf(req);
  const gate = await checkOtpRateLimit(redis, check.e164);
  if (!gate.ok) {
    return fail(
      reply, 429,
      gate.reason === 'cooldown'
        ? 'A code was requested less than a minute ago. Please wait a minute and try again.'
        : 'Too many codes for this number. Please try again in an hour.',
    );
  }
  const otp = generateOtp();
  await storeOtp(redis, check.e164, otp, 'mentorship');
  const sent = await sendOtpWhatsapp(check.e164, otp);
  req.log.info({ memberId: member.id, sent }, 'OTP generated (mentorship password)');
  if (!sent) return fail(reply, 503, "We couldn't send the WhatsApp code right now. Please try again in a minute.");
  // Only the last digits: the member sees which number, the response never carries it whole.
  return ok(reply, { sentTo: `•••• ${check.e164.slice(-4)}` });
}

// POST /api/user/mentorship/password { code, password }
export async function setMentorshipPasswordHandler(req: FastifyRequest, reply: FastifyReply) {
  const body = (req.body ?? {}) as any;
  if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) return fail(reply, 400, 'Enter all 6 digits of the code.');
  const problem = passwordProblem(body.password);
  if (problem) return fail(reply, 400, problem);
  const member = await loadMember(req);
  if (!member) return fail(reply, 404, 'Member not found');
  const check = normalizePhone(member.phone ?? '');
  if (!check.ok) return fail(reply, 400, 'Your account has no valid mobile number. Please contact support.');
  const result = await verifyAndConsumeOtp(redisOf(req), check.e164, body.code, 'mentorship');
  if (result === 'expired') return fail(reply, 400, 'This code has expired. Please request a new one.');
  if (result === 'invalid') return fail(reply, 400, 'That code is not right. Please check it and try again.');
  if (result === 'max_attempts') return fail(reply, 429, 'Too many wrong codes. Please request a new one.');
  const passwordHash = await bcrypt.hash(body.password, 12);
  await (req.server.prisma as any).member.update({ where: { id: member.id }, data: { passwordHash } });
  localTries.delete(`ms-unlock:${member.id}`);
  await unlockMentorship(req.server.prisma as any, member.id, req.loginId);
  return ok(reply, { locked: false });
}
