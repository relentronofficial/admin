import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import bcrypt from 'bcrypt';

const sent = vi.hoisted(() => ({ list: [] as Array<{ phone: string; otp: string }>, ok: true }));
vi.mock('../../lib/whatsapp.js', () => ({
  sendOtpWhatsapp: async (phone: string, otp: string) => { sent.list.push({ phone, otp }); return sent.ok; },
}));

import {
  _resetMentorshipLockTries,
  getMentorshipLockHandler,
  sendMentorshipPasswordCodeHandler,
  setMentorshipPasswordHandler,
  unlockMentorshipHandler,
} from './mentorshipLock.controller.js';
import { isLocked, lockMentorshipForLogin, passwordProblem } from '../../lib/mentorshipLock.js';

const MEMBER = 'a0000000-0000-4000-8000-000000000001';
let member: { id: string; phone: string | null; passwordHash: string | null };
let locks: Map<string, { memberId: string; unlockedAt: Date | null }>;
let loginId: string | undefined;

function sql(q: string, ...a: any[]) {
  const s = q.replace(/\s+/g, ' ').trim();
  if (s.startsWith('DELETE FROM mentorship_locks')) { for (const [k, v] of locks) if (v.memberId === a[0]) locks.delete(k); return 1; }
  if (s.startsWith('INSERT INTO mentorship_locks')) { if (!locks.has(a[0])) locks.set(a[0], { memberId: a[1], unlockedAt: null }); return 1; }
  if (s.startsWith('SELECT unlocked_at FROM mentorship_locks')) {
    const r = locks.get(a[0]);
    return r && r.memberId === a[1] ? [{ unlocked_at: r.unlockedAt }] : [];
  }
  if (s.startsWith('UPDATE mentorship_locks SET unlocked_at')) {
    const r = locks.get(a[0]);
    if (r && r.memberId === a[1] && !r.unlockedAt) r.unlockedAt = new Date();
    return 1;
  }
  throw new Error(`unexpected SQL: ${s.slice(0, 60)}`);
}

function app() {
  const f: any = Fastify();
  f.decorate('redis', null);
  f.decorate('prisma', {
    $queryRawUnsafe: async (q: string, ...a: any[]) => sql(q, ...a),
    $executeRawUnsafe: async (q: string, ...a: any[]) => sql(q, ...a),
    member: {
      findUnique: async () => member,
      update: async ({ data }: any) => { Object.assign(member, data); return member; },
    },
  });
  f.addHook('preHandler', async (req: any) => { req.memberId = MEMBER; req.loginId = loginId; });
  f.get('/lock', getMentorshipLockHandler);
  f.post('/unlock', unlockMentorshipHandler);
  f.post('/password/code', sendMentorshipPasswordCodeHandler);
  f.post('/password', setMentorshipPasswordHandler);
  return f;
}

let f: any;
const call = async (method: string, url: string, payload?: any) => {
  const r = await f.inject({ method, url, payload });
  return { status: r.statusCode, body: r.json() };
};

beforeEach(async () => {
  member = { id: MEMBER, phone: '9876543210', passwordHash: await bcrypt.hash('secret1', 4) };
  locks = new Map();
  loginId = 'login-home';
  sent.list = [];
  sent.ok = true;
  _resetMentorshipLockTries();
  f = app();
});

describe('mentorship lock rules', () => {
  it('needs 6 to 128 characters', () => {
    expect(passwordProblem('12345')).toMatch(/at least 6/);
    expect(passwordProblem(undefined)).toMatch(/at least 6/);
    expect(passwordProblem('x'.repeat(129))).toMatch(/at most/);
    expect(passwordProblem('123456')).toBeNull();
  });
  it('is locked only with a row that is not unlocked yet', () => {
    expect(isLocked(null)).toBe(false);
    expect(isLocked({ unlocked_at: null })).toBe(true);
    expect(isLocked({ unlocked_at: new Date() })).toBe(false);
  });
});

describe('/api/user/mentorship lock', () => {
  it('a /home sign-in is locked until the right password is entered, then stays open', async () => {
    await lockMentorshipForLogin(f.prisma, MEMBER, 'login-home');
    expect((await call('GET', '/lock')).body.data).toEqual({ locked: true, hasPassword: true });

    const wrong = await call('POST', '/unlock', { password: 'nope123' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('WRONG_PASSWORD');
    expect((await call('GET', '/lock')).body.data.locked).toBe(true);

    expect((await call('POST', '/unlock', { password: 'secret1' })).status).toBe(200);
    expect((await call('GET', '/lock')).body.data.locked).toBe(false);
  });

  it('a /login session (no lock row) and an old token (no loginId) are never asked', async () => {
    await lockMentorshipForLogin(f.prisma, MEMBER, 'login-home');
    loginId = 'login-password';
    expect((await call('GET', '/lock')).body.data.locked).toBe(false);
    loginId = undefined;
    expect((await call('GET', '/lock')).body.data.locked).toBe(false);
  });

  it('a new /home sign-in locks again, and drops the earlier sign-in row', async () => {
    await lockMentorshipForLogin(f.prisma, MEMBER, 'login-home');
    await call('POST', '/unlock', { password: 'secret1' });
    await lockMentorshipForLogin(f.prisma, MEMBER, 'login-home-2');
    expect(locks.has('login-home')).toBe(false);
    loginId = 'login-home-2';
    expect((await call('GET', '/lock')).body.data.locked).toBe(true);
  });

  it('stops guessing after 5 wrong passwords', async () => {
    await lockMentorshipForLogin(f.prisma, MEMBER, 'login-home');
    for (let i = 0; i < 5; i++) expect((await call('POST', '/unlock', { password: `bad${i}xx` })).status).toBe(401);
    const blocked = await call('POST', '/unlock', { password: 'secret1' });
    expect(blocked.status).toBe(429);
    expect((await call('GET', '/lock')).body.data.locked).toBe(true);
  });

  it('someone with no password is told to create one', async () => {
    member.passwordHash = null;
    await lockMentorshipForLogin(f.prisma, MEMBER, 'login-home');
    expect((await call('GET', '/lock')).body.data).toEqual({ locked: true, hasPassword: false });
    const r = await call('POST', '/unlock', { password: 'whatever' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('NO_PASSWORD');
  });

  it('creates (or resets) the password with a WhatsApp code to their own number, and opens Mentorship', async () => {
    member.passwordHash = null;
    await lockMentorshipForLogin(f.prisma, MEMBER, 'login-home');
    const code = await call('POST', '/password/code');
    expect(code.status).toBe(200);
    expect(code.body.data.sentTo).toBe('•••• 3210');
    expect(sent.list).toHaveLength(1);
    expect(sent.list[0].phone).toBe('+919876543210');
    expect(JSON.stringify(code.body)).not.toContain(sent.list[0].otp);

    expect((await call('POST', '/password', { code: '000000', password: 'newpass1' })).status).toBe(400);
    expect((await call('POST', '/password', { code: sent.list[0].otp, password: '123' })).status).toBe(400);
    const r = await call('POST', '/password', { code: sent.list[0].otp, password: 'newpass1' });
    expect(r.status).toBe(200);
    expect(await bcrypt.compare('newpass1', member.passwordHash!)).toBe(true);
    expect((await call('GET', '/lock')).body.data.locked).toBe(false);
  });

  it('says so when the WhatsApp code could not be sent', async () => {
    sent.ok = false;
    member.phone = '9876543211';
    expect((await call('POST', '/password/code')).status).toBe(503);
  });
});
