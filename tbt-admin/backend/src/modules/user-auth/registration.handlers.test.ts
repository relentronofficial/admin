import { beforeEach, describe, expect, it, vi } from 'vitest';

// Real user-auth handlers (signup → OTP → verify, login, resend) against an
// in-memory store and a fake Redis. WhatsApp/SMS senders are stubbed: nothing
// is sent anywhere; the OTP the handler "sends" is captured here.

const envMock = vi.hoisted(() => ({ env: { NODE_ENV: 'test', CRON_SECRET: 'x', PROGRAM_TIMEZONE: 'Asia/Kolkata' } as Record<string, any> }));
vi.mock('../../config/env.js', () => envMock);
const sent = vi.hoisted(() => [] as Array<{ phone: string; otp: string }>);
/** Each channel's outcome for the next sends (WhatsApp → SMS fallback on the phone; email). */
const channel = vi.hoisted(() => ({ whatsapp: true, sms: false, email: true }));
const emails = vi.hoisted(() => [] as Array<{ to: string; otp: string }>);
vi.mock('../../lib/whatsapp.js', () => ({
  sendOtpWhatsapp: vi.fn(async (phone: string, otp: string) => { if (!channel.whatsapp) return false; sent.push({ phone, otp }); return true; }),
  sendOtpWhatsappDiagnostic: vi.fn(),
}));
vi.mock('../../lib/msg91.js', () => ({ sendOtp: vi.fn(async (phone: string, otp: string) => { if (!channel.sms) return false; sent.push({ phone, otp }); return true; }) }));
vi.mock('../../lib/otpEmail.js', () => ({
  sendOtpEmail: vi.fn(async (to: string, otp: string) => { if (!channel.email) return false; emails.push({ to, otp }); return true; }),
}));
vi.mock('../../plugins/jwt.js', () => ({
  setAuthCookies: vi.fn(), clearAuthCookies: vi.fn(), generateRefreshToken: () => 'refresh-token',
  storeRefreshToken: vi.fn(async () => {}), consumeRefreshToken: vi.fn(), revokeRefreshToken: vi.fn(),
  revokeRefreshTokenByHash: vi.fn(), revokeAllForMember: vi.fn(async () => 0), hashRefreshToken: () => 'hash',
  setActiveLoginId: vi.fn(async () => {}), isRefreshHashLive: vi.fn(async () => null), peekRefreshToken: vi.fn(async () => null),
}));

const stored = vi.hoisted(() => [] as Array<{ key: string; type: string }>);
const storage = vi.hoisted(() => ({ ok: true }));
vi.mock('../../lib/profilePhotoStorage.js', () => ({
  storeProfilePhoto: vi.fn(async (_log: any, key: string, _body: Buffer, type: string) => {
    if (!storage.ok) return undefined;
    stored.push({ key, type });
    return `https://cdn.example.net/${key}`;
  }),
}));

const auth = await import('./controller.js');

interface Member {
  id: string; memberId: string; firstName: string; lastName: string | null; email: string; phone: string;
  passwordHash: string | null; status: string; verificationStatus: string | null; onboardingSubmittedAt: Date | null;
  deletedAt: Date | null; businessName?: string | null; city?: string | null; state?: string | null; productServiceType?: string | null;
  profilePhotoUrl?: string | null;
  batchId?: string | null; signupSource?: string | null;
}
let members: Member[];
let sessions: Array<{ memberId: string }>;
let pending: Map<string, { phone_e164: string; email: string; payload: any; claim_member_id: string | null; expires_at: number }>;
let seq = 0;
/** member_profile_extras rows: member id → column → value. */
let extras: Map<string, Record<string, unknown>> = new Map();
const extrasDb = { fail: false };
const warnings: Array<{ obj: any; msg?: string }> = [];

const pick = (m: Member | undefined, select: any) => (m ? Object.fromEntries(Object.keys(select ?? m).map((k) => [k, (m as any)[k] ?? null])) : null);
const matches = (m: Member, where: any): boolean => {
  if (where.id && m.id !== where.id) return false;
  if ('deletedAt' in where && where.deletedAt === null && m.deletedAt) return false;
  if (where.deletedAt?.not === null && !m.deletedAt) return false;
  if (where.OR && !where.OR.some((c: any) => matches(m, c))) return false;
  if (where.phone?.in && !where.phone.in.includes(m.phone)) return false;
  if (typeof where.phone === 'string' && m.phone !== where.phone) return false;
  if (where.email?.equals && m.email.toLowerCase() !== String(where.email.equals).toLowerCase()) return false;
  if (typeof where.email === 'string' && m.email !== where.email) return false;
  return true;
};
/** Like the real members_*_key unique indexes: exact values, deleted rows included. */
const uniqueClash = (data: any): string | null =>
  members.some((m) => m.email === data.email) ? 'email'
    : members.some((m) => m.phone === data.phone) ? 'phone'
    : members.some((m) => m.memberId === data.memberId) ? 'member_id' : null;

function prisma() {
  return {
    member: {
      findFirst: vi.fn(async ({ where, select }: any) => pick(members.find((m) => matches(m, where)), select)),
      findUnique: vi.fn(async ({ where, select }: any) => pick(members.find((m) => m.id === where.id), select)),
      create: vi.fn(async ({ data }: any) => {
        const field = uniqueClash(data);
        if (field) throw Object.assign(new Error('Unique constraint'), { code: 'P2002', meta: { target: [field] } });
        const m: Member = { id: `m${++seq}`, verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null, deletedAt: null, profilePhotoUrl: null, ...data };
        members.push(m);
        return m;
      }),
      update: vi.fn(async ({ where, data }: any) => { const m = members.find((x) => x.id === where.id)!; Object.assign(m, data); return m; }),
    },
    memberSession: {
      count: vi.fn(async ({ where }: any) => sessions.filter((s) => s.memberId === where.memberId).length),
      findMany: vi.fn(async ({ where }: any) => sessions.filter((s) => s.memberId === where.memberId)),
      create: vi.fn(async ({ data }: any) => { sessions.push({ memberId: data.memberId }); return data; }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    $executeRawUnsafe: vi.fn(async (sql: string, ...a: any[]) => {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q.startsWith('DELETE FROM pending_registrations WHERE expires_at < NOW() OR')) {
        for (const [k, r] of pending) if (r.expires_at < Date.now() || (r.email.toLowerCase() === a[0].toLowerCase() && r.phone_e164 !== a[1])) pending.delete(k);
        return 0;
      }
      if (q.startsWith('INSERT INTO pending_registrations')) {
        const kept = pending.get(a[0])?.payload?.otpHash; // the upsert keeps otpHash
        pending.set(a[0], { phone_e164: a[0], email: a[1], payload: { ...JSON.parse(a[2]), ...(kept ? { otpHash: kept } : {}) }, claim_member_id: a[3], expires_at: Date.now() + a[4] * 60_000 });
        return 1;
      }
      if (q.startsWith('UPDATE pending_registrations SET payload = payload || jsonb_build_object(\'otpHash\'')) {
        const r = pending.get(a[0]); if (r) r.payload = { ...r.payload, otpHash: a[1] }; return r ? 1 : 0;
      }
      if (q.startsWith("UPDATE members SET signup_source = 'home_signup' WHERE id = $1::uuid AND signup_source = 'home'")) {
        const m = members.find((x) => x.id === a[0]); if (m?.signupSource === 'home') { m.signupSource = 'home_signup'; return 1; } return 0;
      }
      if (q.startsWith('DELETE FROM pending_registrations WHERE phone_e164 = $1')) { pending.delete(a[0]); return 1; }
      const x = /^INSERT INTO member_profile_extras \(member_id, (.+), updated_at\)/.exec(q);
      if (x) {
        if (extrasDb.fail) throw new Error('extras down');
        extras.set(a[0], { ...extras.get(a[0]), ...Object.fromEntries(x[1].split(', ').map((c, i) => [c, a[i + 1]])) });
        return 1;
      }
      throw new Error(`Unhandled SQL: ${q.slice(0, 80)}`);
    }),
    $queryRawUnsafe: vi.fn(async (sql: string, ...a: any[]) => {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q.startsWith('SELECT phone_e164 AS "phoneE164"')) {
        const r = pending.get(a[0]);
        return r && r.expires_at > Date.now() ? [{ phoneE164: r.phone_e164, email: r.email, payload: r.payload, claimMemberId: r.claim_member_id }] : [];
      }
      throw new Error(`Unhandled SQL: ${q.slice(0, 80)}`);
    }),
  };
}

/** Minimal Redis: SET (EX/NX), GET, DEL, INCR, EXPIRE — what lib/otp.ts uses. */
function fakeRedis() {
  const store = new Map<string, string>();
  return {
    set: vi.fn(async (k: string, v: string, ...opts: any[]) => { if (opts.includes('NX') && store.has(k)) return null; store.set(k, v); return 'OK'; }),
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    del: vi.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    incr: vi.fn(async (k: string) => { const n = Number(store.get(k) ?? 0) + 1; store.set(k, String(n)); return n; }),
    expire: vi.fn(async () => 1),
  };
}

let server: any;
async function call(handler: (f: any, req: any, reply: any) => any, body: any, headers: Record<string, string> = {}) {
  const res: { status: number; body?: any } = { status: 200 };
  const reply: any = {
    status(c: number) { res.status = c; return reply; }, code(c: number) { res.status = c; return reply; },
    header() { return reply; }, setCookie() { return reply; }, clearCookie() { return reply; },
    send(b: any) { res.body = b; return reply; },
  };
  await handler(server, { body, headers, ip: '127.0.0.1' }, reply);
  return res;
}
const lastOtpFor = (e164: string) => [...sent].reverse().find((s) => s.phone === e164)?.otp;
const SIGNUP = { firstName: 'Priya', lastName: 'K', email: 'Priya@Example.com', password: 'secret123', businessName: 'Kolam Co',
  productServiceType: 'Product-based', country: 'IN', state: 'Tamil Nadu', city: 'Chennai' };

beforeEach(() => {
  extras = new Map(); extrasDb.fail = false;
  members = []; sessions = []; pending = new Map(); sent.length = 0; seq = 0;
  warnings.length = 0; emails.length = 0; logged.length = 0;
  Object.assign(channel, { whatsapp: true, sms: false, email: true });
  envMock.env.NODE_ENV = 'test';
  envMock.env.BUNNY_CDN_URL = 'cdn.example.net';
  stored.length = 0; storage.ok = true;
  const record = (obj: any, msg?: string) => { logged.push(JSON.stringify([obj, msg ?? null])); };
  server = { prisma: prisma(), redis: fakeRedis(), jwt: { sign: vi.fn(async () => 'access-token') },
    log: { info: record, warn: (obj: any, msg?: string) => { record(obj, msg); warnings.push({ obj, msg }); }, error: record } };
});
/** Every structured log line the handlers wrote (to check no OTP is ever logged). */
const logged: string[] = [];

describe('international phone numbers', () => {
  it('a complete UK number registers end to end and is stored in E.164', async () => {
    const r = await call(auth.signup, { ...SIGNUP, phone: '+44 7400 123456' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ step: 'otp_required', phone: '+447400123456' });
    expect(sent.at(-1)?.phone).toBe('+447400123456');
    expect(members).toHaveLength(0); // no account before the OTP

    const v = await call(auth.verifyOtp, { phone: '+447400123456', otp: lastOtpFor('+447400123456') });
    expect(v.status).toBe(200);
    expect(v.body.data).toMatchObject({ step: 'done', phone: '+447400123456', email: 'priya@example.com' });
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ phone: '+447400123456', status: 'pending', firstName: 'Priya' });
    expect(pending.size).toBe(0);
  });

  it('an incomplete number is rejected and never reaches OTP', async () => {
    for (const phone of ['+44 7400', '+1 202 555', '98765', '+65 9123']) {
      const r = await call(auth.signup, { ...SIGNUP, phone });
      expect(r.status, phone).toBe(400);
      expect(r.body.field).toBe('phone');
    }
    expect(sent).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('an existing Indian member stored as 10 digits still logs in with the +91 form (same OTP key)', async () => {
    members.push({ id: 'old', memberId: 'TBT-1', firstName: 'Ravi', lastName: null, email: 'ravi@x.com', phone: '9876543210',
      passwordHash: await (await import('bcrypt')).default.hash('pw123456', 4), status: 'active', verificationStatus: 'verified', onboardingSubmittedAt: new Date(), deletedAt: null });
    const l = await call(auth.login, { phone: '+919876543210', password: 'pw123456' });
    expect(l.body.data.step).toBe('otp_required');
    const otp = sent.at(-1)!.otp;
    const v = await call(auth.verifyOtp, { phone: '+91 98765 43210', otp });
    expect(v.status).toBe(200);
    expect(v.body.data.id).toBe('old');
  });
});

describe('pending registrations', () => {
  it('an abandoned sign-up does not block a retry with "email already exists"', async () => {
    await call(auth.signup, { ...SIGNUP, phone: '+919876543210' }); // never verified
    const retry = await call(auth.signup, { ...SIGNUP, phone: '+919812345678' }); // corrected number, same email
    expect(retry.status).toBe(201);
    expect([...pending.keys()]).toEqual(['+919812345678']); // latest attempt wins
    const v = await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    expect(v.status).toBe(200);
    expect(members.map((m) => m.phone)).toEqual(['+919812345678']);
  });

  it('a wrong OTP creates nothing; the right one creates exactly one account', async () => {
    await call(auth.signup, { ...SIGNUP, phone: '+971501234567' });
    const bad = await call(auth.verifyOtp, { phone: '+971501234567', otp: '000000' });
    expect(bad.status).toBe(400);
    expect(members).toHaveLength(0);
    const ok = await call(auth.verifyOtp, { phone: '+971501234567', otp: lastOtpFor('+971501234567') });
    expect(ok.status).toBe(200);
    expect(members).toHaveLength(1);
  });

  it('a real (verified) account with the same email still blocks', async () => {
    members.push({ id: 'real', memberId: 'TBT-2', firstName: 'A', lastName: null, email: 'priya@example.com', phone: '+919000000001',
      passwordHash: 'x', status: 'active', verificationStatus: 'verified', onboardingSubmittedAt: new Date(), deletedAt: null });
    const r = await call(auth.signup, { ...SIGNUP, phone: '+447400123456' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/email already exists/);
    expect(sent).toHaveLength(0);
  });

  it('an old never-verified account is taken over by the verified retry, not duplicated or deleted', async () => {
    members.push({ id: 'stale', memberId: 'TBT-3', firstName: 'Old', lastName: null, email: 'priya@example.com', phone: '9123456780',
      passwordHash: 'old', status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null, deletedAt: null });
    const r = await call(auth.signup, { ...SIGNUP, phone: '+447400123456' });
    expect(r.status).toBe(201);
    const v = await call(auth.verifyOtp, { phone: '+447400123456', otp: lastOtpFor('+447400123456') });
    expect(v.status).toBe(200);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ id: 'stale', phone: '+447400123456', firstName: 'Priya', email: 'priya@example.com' });
  });

  it('older clients that call /login right after /signup get the same OTP flow (no 429)', async () => {
    await call(auth.signup, { ...SIGNUP, phone: '+6591234567' });
    const l = await call(auth.login, { phone: '+6591234567', password: 'secret123' });
    expect(l.status).toBe(200);
    expect(l.body.data).toMatchObject({ step: 'otp_required', phone: '+6591234567' });
    expect(sent.filter((s) => s.phone === '+6591234567')).toHaveLength(1); // OTP not resent within the cooldown
    const wrongPw = await call(auth.login, { phone: '+6591234567', password: 'nope' });
    expect(wrongPw.status).toBe(401);
  });

  it('resend works for a pending sign-up and respects the cooldown', async () => {
    await call(auth.signup, { ...SIGNUP, phone: '+447400123456' });
    const r = await call(auth.resendOtp, { phone: '+447400123456' });
    expect(r.status).toBe(429); // still within the 60 s cooldown
    server.redis = fakeRedis(); // cooldown elapsed
    const r2 = await call(auth.resendOtp, { phone: '+447400123456' });
    expect(r2.status).toBe(200);
    expect(sent.filter((s) => s.phone === '+447400123456')).toHaveLength(2);
  });
});

describe('login when the phone also belongs to a soft-deleted account', () => {
  const bcryptHash = async (pw: string) => (await import('bcrypt')).default.hash(pw, 4);
  const deletedRow = async (): Promise<Member> => ({
    id: 'deleted-old', memberId: 'TBT-9', firstName: 'Old', lastName: null, email: 'old@x.com', phone: '9876543210',
    passwordHash: await bcryptHash('oldpass1'), status: 'active', verificationStatus: 'verified', onboardingSubmittedAt: new Date(),
    deletedAt: new Date('2026-09-01'),
  });

  it('signs in the live account, never the deleted one (deleted row listed first)', async () => {
    members.push(await deletedRow());
    members.push({ id: 'live', memberId: 'TBT-10', firstName: 'New', lastName: null, email: 'new@x.com', phone: '+919876543210',
      passwordHash: await bcryptHash('newpass1'), status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null, deletedAt: null });
    for (const typed of ['9876543210', '+91 98765 43210', '+919876543210']) {
      server.redis = fakeRedis(); // past the 60 s OTP resend cooldown
      const l = await call(auth.login, { phone: typed, password: 'newpass1' });
      expect(l.status, typed).toBe(200);
      expect(l.body.data.step, typed).toBe('otp_required');
      expect(l.body.error).toBeUndefined();
    }
    const v = await call(auth.verifyOtp, { phone: '+919876543210', otp: lastOtpFor('+919876543210') });
    expect(v.status).toBe(200);
    expect(v.body.data.id).toBe('live');
  });

  it('a phone whose only account is deleted returns 401 (no enumeration)', async () => {
    members.push(await deletedRow());
    const l = await call(auth.login, { phone: '9876543210', password: 'oldpass1' });
    expect(l.status).toBe(401);
    expect(l.body.error).toBe('Invalid phone or password');
  });

  it('re-registering after the old account was deleted: signup → OTP → login works, one live account', async () => {
    members.push(await deletedRow());
    const r = await call(auth.signup, { ...SIGNUP, phone: '98765 43210' });
    expect(r.status).toBe(201);
    const v = await call(auth.verifyOtp, { phone: '+919876543210', otp: lastOtpFor('+919876543210') });
    expect(v.status).toBe(200);
    expect(v.body.data.id).not.toBe('deleted-old');
    const live = members.filter((m) => !m.deletedAt);
    expect(live).toHaveLength(1);
    expect(members.find((m) => m.id === 'deleted-old')?.deletedAt).toBeInstanceOf(Date); // untouched
    sessions = []; // signed out
    server.redis = fakeRedis(); // past the 60 s OTP resend cooldown
    const l = await call(auth.login, { phone: '9876543210', password: 'secret123' });
    expect(l.status).toBe(200);
    expect(l.body.data.step).toBe('otp_required');
    const wrong = await call(auth.login, { phone: '9876543210', password: 'oldpass1' });
    expect(wrong.status).toBe(401); // the deleted account's password does not open the live one
  });

  it('forgot-password and resend-OTP reach the live account too', async () => {
    members.push(await deletedRow());
    members.push({ id: 'live', memberId: 'TBT-10', firstName: 'New', lastName: null, email: 'new@x.com', phone: '+919876543210',
      passwordHash: await bcryptHash('newpass1'), status: 'active', verificationStatus: 'verified', onboardingSubmittedAt: new Date(), deletedAt: null });
    const fp = await call(auth.forgotPassword, { phone: '9876543210' });
    expect(fp.status).toBe(200);
    const rs = await call(auth.resendOtp, { phone: '+919876543210' });
    expect([200, 429]).toContain(rs.status); // 429 = within the 60 s cooldown of the OTP just sent
    expect(rs.body.error).not.toMatch(/Account not found/);
  });
});

describe('exact unique values (deleted accounts included) and generated member IDs', () => {
  const REMOVED = 'This email or phone number belongs to a removed account. Please use a different one or contact support.';
  const removed = (over: Partial<Member>): Member => ({
    id: 'gone', memberId: 'TBT-5000', firstName: 'Gone', lastName: null, email: 'gone@x.com', phone: '9000000009',
    passwordHash: 'x', status: 'active', verificationStatus: 'verified', onboardingSubmittedAt: new Date(), deletedAt: new Date('2026-09-01'), ...over,
  });

  it('a removed account holding the exact email → 409 before any OTP, nothing saved', async () => {
    members.push(removed({ email: 'priya@example.com' }));
    const r = await call(auth.signup, { ...SIGNUP, phone: '+919812345678' }); // email normalises to priya@example.com
    expect(r.status).toBe(409);
    expect(r.body.error).toBe(REMOVED);
    expect(sent).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('a removed account holding the exact E.164 phone → 409 before any OTP, nothing saved', async () => {
    members.push(removed({ phone: '+919812345678' }));
    const r = await call(auth.signup, { ...SIGNUP, phone: '98123 45678' });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe(REMOVED);
    expect(sent).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('a removed account with the phone only in legacy form does not block (no unique clash)', async () => {
    members.push(removed({ phone: '9812345678' }));
    const r = await call(auth.signup, { ...SIGNUP, phone: '+919812345678' });
    expect(r.status).toBe(201);
    const v = await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    expect(v.status).toBe(200);
    expect(members.filter((m) => !m.deletedAt)).toHaveLength(1);
  });

  it('live duplicates keep their existing messages (email any case, phone any format)', async () => {
    members.push({ id: 'live', memberId: 'TBT-6000', firstName: 'L', lastName: null, email: 'priya@example.com', phone: '9812345678',
      passwordHash: 'x', status: 'active', verificationStatus: 'verified', onboardingSubmittedAt: new Date(), deletedAt: null });
    const byPhone = await call(auth.signup, { ...SIGNUP, email: 'other@example.com', phone: '+919812345678' });
    expect(byPhone.status).toBe(409);
    expect(byPhone.body.error).toBe('An account with this phone number already exists. Please log in.');
    const byEmail = await call(auth.signup, { ...SIGNUP, email: 'PRIYA@example.com', phone: '+919800000001' });
    expect(byEmail.status).toBe(409);
    expect(byEmail.body.error).toBe('An account with this email already exists. Please log in.');
    expect(sent).toHaveLength(0);
  });

  it('a generated member ID clash is retried and the account is still created', async () => {
    members.push(removed({ memberId: 'TBT-1000' }));
    await call(auth.signup, { ...SIGNUP, phone: '+919812345678' });
    // first draw → TBT-1000 (taken), second draw → TBT-5500
    const rnd = vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.5);
    const v = await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    rnd.mockRestore();
    expect(v.status).toBe(200);
    const live = members.filter((m) => !m.deletedAt);
    expect(live).toHaveLength(1);
    expect(live[0].memberId).toBe('TBT-5500');
    expect(server.prisma.member.create).toHaveBeenCalledTimes(2);
  });

  it('member ID clashes stop after 5 attempts → 409, pending kept, field name logged (no values)', async () => {
    members.push(removed({ memberId: 'TBT-1000' }));
    await call(auth.signup, { ...SIGNUP, phone: '+919812345678' });
    const rnd = vi.spyOn(Math, 'random').mockReturnValue(0); // always TBT-1000
    const v = await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    rnd.mockRestore();
    expect(v.status).toBe(409);
    expect(server.prisma.member.create).toHaveBeenCalledTimes(5);
    expect(members.filter((m) => !m.deletedAt)).toHaveLength(0);
    expect(pending.size).toBe(1);
    expect(warnings).toEqual([{ obj: { target: ['member_id'] }, msg: 'Self-signup create hit a unique constraint' }]);
    const logged = JSON.stringify(warnings);
    for (const value of ['+919812345678', '9812345678', 'priya@example.com', 'secret123', 'TBT-1000']) expect(logged).not.toContain(value);
  });

  it('a unique clash that appears only at OTP time (race) is a 409 that logs the field name only', async () => {
    await call(auth.signup, { ...SIGNUP, phone: '+919812345678' });
    members.push(removed({ email: 'priya@example.com' })); // appeared after the pre-OTP check
    const v = await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    expect(v.status).toBe(409);
    expect(server.prisma.member.create).toHaveBeenCalledTimes(1); // not a member-ID clash → no retry
    expect(warnings).toEqual([{ obj: { target: ['email'] }, msg: 'Self-signup create hit a unique constraint' }]);
    expect(JSON.stringify(warnings)).not.toContain('priya@example.com');
  });

  it('a clean signup still goes signup → OTP → one account → login', async () => {
    const r = await call(auth.signup, { ...SIGNUP, phone: '+919812345678' });
    expect(r.status).toBe(201);
    const v = await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    expect(v.status).toBe(200);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ phone: '+919812345678', email: 'priya@example.com', status: 'pending' });
    expect(members[0].memberId).toMatch(/^TBT-\d{4}$/);
    sessions = []; server.redis = fakeRedis();
    const l = await call(auth.login, { phone: '98123 45678', password: 'secret123' });
    expect(l.status).toBe(200);
    expect(l.body.data.step).toBe('otp_required');
    expect(warnings).toHaveLength(0);
  });
});

describe('business type', () => {
  it.each(['Product-based', 'Service-based', 'Coaching'])('"%s" chosen at signup is saved on the account', async (type) => {
    const r = await call(auth.signup, { ...SIGNUP, phone: '+919812345678', productServiceType: type });
    expect(r.status).toBe(201);
    const v = await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    expect(v.status).toBe(200);
    expect(members).toHaveLength(1);
    expect(members[0].productServiceType).toBe(type);
  });
});

describe('signup OTP on WhatsApp and email', () => {
  const PHONE = '+919812345678';
  const otpIn = (body: unknown, otp: string) => JSON.stringify(body).includes(otp);

  it('both succeed: one OTP, sent to the WhatsApp number and the signup email; either copy verifies', async () => {
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ step: 'otp_required', phone: PHONE, delivered: true, channels: { phone: true, email: true } });
    expect(sent).toHaveLength(1);
    expect(emails).toEqual([{ to: 'priya@example.com', otp: sent[0].otp }]); // the same OTP, to the normalised signup email
    expect(r.body.data.otp).toBeUndefined();
    const v = await call(auth.verifyOtp, { phone: PHONE, otp: emails[0].otp });
    expect(v.status).toBe(200);
    expect(members).toHaveLength(1);
  });

  it('WhatsApp (and SMS) fail, email works: signup continues and the emailed OTP verifies', async () => {
    envMock.env.NODE_ENV = 'production';
    channel.whatsapp = false;
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ step: 'otp_required', delivered: true, channels: { phone: false, email: true } });
    expect(sent).toHaveLength(0);
    expect(otpIn(r.body, emails[0].otp)).toBe(false); // never exposed
    const v = await call(auth.verifyOtp, { phone: PHONE, otp: emails[0].otp });
    expect(v.status).toBe(200);
    expect(members).toHaveLength(1);
  });

  it('WhatsApp fails but the SMS fallback works: still delivered on the phone channel', async () => {
    envMock.env.NODE_ENV = 'production';
    Object.assign(channel, { whatsapp: false, sms: true, email: false });
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ delivered: true, channels: { phone: true, email: false } });
    expect((await call(auth.verifyOtp, { phone: PHONE, otp: sent[0].otp })).status).toBe(200);
  });

  it('email fails, WhatsApp works: signup continues and the WhatsApp OTP verifies', async () => {
    envMock.env.NODE_ENV = 'production';
    channel.email = false;
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ delivered: true, channels: { phone: true, email: false } });
    expect(emails).toHaveLength(0);
    expect((await call(auth.verifyOtp, { phone: PHONE, otp: sent[0].otp })).status).toBe(200);
  });

  it('both fail in production: 503 with a clear message, no OTP in the reply, no account; resend reports the same', async () => {
    envMock.env.NODE_ENV = 'production';
    Object.assign(channel, { whatsapp: false, sms: false, email: false });
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ success: false, error: auth.SIGNUP_OTP_UNDELIVERED, channels: { phone: false, email: false } });
    expect(JSON.stringify(r.body)).not.toMatch(/\b\d{6}\b/);
    expect(members).toHaveLength(0);
    server.redis = fakeRedis(); // past the 60 s cooldown
    const again = await call(auth.resendOtp, { phone: PHONE });
    expect(again.status).toBe(503);
    expect(again.body.error).toBe(auth.SIGNUP_OTP_UNDELIVERED);
  });

  it('both fail outside production: the existing dev behaviour (OTP returned for testing) is kept', async () => {
    Object.assign(channel, { whatsapp: false, sms: false, email: false });
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ delivered: false, channels: { phone: false, email: false } });
    expect(r.body.data.otp).toMatch(/^\d{6}$/);
  });

  it('resend for a pending signup sends a fresh OTP on both channels; the old one stops working', async () => {
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    const first = emails[0].otp;
    server.redis = fakeRedis(); // past the cooldown (fresh fake Redis; the OTP store is in-memory too)
    const r = await call(auth.resendOtp, { phone: PHONE });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ delivered: true, channels: { phone: true, email: true } });
    expect(emails).toHaveLength(2);
    expect(emails[1].otp).toBe(sent[1].otp);
    if (emails[1].otp !== first) expect((await call(auth.verifyOtp, { phone: PHONE, otp: first })).status).toBe(400);
    expect((await call(auth.verifyOtp, { phone: PHONE, otp: emails[1].otp })).status).toBe(200);
  });

  it('a wrong OTP is rejected and creates no account; an expired OTP is rejected', async () => {
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    const wrong = emails[0].otp === '000000' ? '111111' : '000000';
    const bad = await call(auth.verifyOtp, { phone: PHONE, otp: wrong });
    expect(bad).toMatchObject({ status: 400, body: { error: 'Invalid OTP. Please try again.' } });
    expect(members).toHaveLength(0);
    // 5 minutes later the OTP has expired (Redis key gone, in-memory copy past its expiry).
    const otp = emails[0].otp;
    server.redis = fakeRedis();
    const now = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 5 * 60_000 + 1);
    try {
      const expired = await call(auth.verifyOtp, { phone: PHONE, otp });
      expect(expired).toMatchObject({ status: 400, body: { error: 'OTP expired. Please request a new one.' } });
    } finally { spy.mockRestore(); }
    expect(members).toHaveLength(0);
  });

  it('no OTP is ever written to the logs', async () => {
    channel.whatsapp = false;
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    server.redis = fakeRedis();
    await call(auth.resendOtp, { phone: PHONE });
    for (const e of emails) expect(logged.some((l) => l.includes(e.otp))).toBe(false);
    expect(logged.some((l) => l.includes('priya@example.com'))).toBe(false);
  });

  it('login and forgot-password for an existing member are unchanged: phone only, no email', async () => {
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    await call(auth.verifyOtp, { phone: PHONE, otp: emails[0].otp });
    emails.length = 0; sent.length = 0; sessions = [];
    server.redis = fakeRedis();
    const l = await call(auth.login, { phone: PHONE, password: 'secret123' });
    expect(l.status).toBe(200);
    expect(l.body.data.step).toBe('otp_required');
    expect(l.body.data.channels).toBeUndefined();
    server.redis = fakeRedis();
    const f = await call(auth.forgotPassword, { phone: PHONE });
    expect(f.status).toBe(200);
    expect(sent).toHaveLength(2);
    expect(emails).toHaveLength(0);
  });
});

describe('login brute-force protection (DEF-002)', () => {
  const bcryptHash = async (pw: string) => (await import('bcrypt')).default.hash(pw, 4);

  it('returns 429 after 10 failed login attempts on the same phone, with Retry-After header', async () => {
    members.push({ id: 'rl', memberId: 'TBT-99', firstName: 'RL', lastName: null, email: 'rl@x.com',
      phone: '+919000000099', passwordHash: await bcryptHash('correct'), status: 'active',
      verificationStatus: 'verified', onboardingSubmittedAt: new Date(), deletedAt: null });
    let last: any;
    // Exhaust the 10-attempt window
    for (let i = 0; i < 10; i++) {
      last = await call(auth.login, { phone: '+919000000099', password: 'wrong' });
      expect(last.status, `attempt ${i + 1}`).toBe(401);
    }
    // 11th attempt must be rate-limited regardless of password
    const limited = await call(auth.login, { phone: '+919000000099', password: 'correct' });
    expect(limited.status).toBe(429);
    expect(limited.body.error).toMatch(/too many login attempts/i);
    expect(limited.body.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('rate limit is keyed per phone: different phones are independent', async () => {
    for (let i = 0; i < 10; i++) await call(auth.login, { phone: '+919000000001', password: 'x' });
    const other = await call(auth.login, { phone: '+919000000002', password: 'x' });
    expect(other.status).toBe(401); // not 429 — different key
  });
});

describe('login user enumeration prevention (DEF-003)', () => {
  it('a non-existent phone returns 401 not 404 (no account existence disclosure)', async () => {
    const r = await call(auth.login, { phone: '+919000000000', password: 'anypassword' });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe('Invalid phone or password');
    expect(r.body.error).not.toMatch(/not found/i);
  });

  it('a non-existent phone and a wrong-password phone both return the same 401', async () => {
    const bcrypt = await import('bcrypt');
    members.push({ id: 'x', memberId: 'TBT-77', firstName: 'X', lastName: null, email: 'x@x.com',
      phone: '+919111111111', passwordHash: await bcrypt.default.hash('realpass', 4), status: 'active',
      verificationStatus: 'verified', onboardingSubmittedAt: new Date(), deletedAt: null });
    const noAccount = await call(auth.login, { phone: '+919000000099', password: 'anypassword' });
    const wrongPw = await call(auth.login, { phone: '+919111111111', password: 'wrongpassword' });
    expect(noAccount.status).toBe(401);
    expect(wrongPw.status).toBe(401);
    expect(noAccount.body.error).toBe(wrongPw.body.error);
  });

  it('forgot-password on a non-existent phone returns 200 silently (no enumeration)', async () => {
    const r = await call(auth.forgotPassword, { phone: '+919000000000' });
    expect(r.status).toBe(200);
    expect(r.body.success).toBe(true);
    expect(r.body.data.step).toBe('reset_password');
    expect(sent).toHaveLength(0); // no OTP sent for non-existent phone
  });
});

describe('profile photo at sign-up', () => {
  const PHOTO = 'https://cdn.example.net/signup-photos/1-abc.webp';
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  it('a photo uploaded at sign-up is saved on the new account', async () => {
    const r = await call(auth.signup, { ...SIGNUP, phone: '+919812345678', profilePhotoUrl: PHOTO });
    expect(r.status).toBe(201);
    await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    expect(members).toHaveLength(1);
    expect(members[0].profilePhotoUrl).toBe(PHOTO);
  });

  it('a photo URL from anywhere else is refused before any OTP is sent', async () => {
    const r = await call(auth.signup, { ...SIGNUP, phone: '+919812345678', profilePhotoUrl: 'https://evil.example.com/x.png' });
    expect(r.status).toBe(400);
    expect(r.body.field).toBe('profilePhotoUrl');
    expect(sent).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('older app versions without a photo can still sign up (onboarding requires it later)', async () => {
    const r = await call(auth.signup, { ...SIGNUP, phone: '+919812345678' });
    expect(r.status).toBe(201);
    await call(auth.verifyOtp, { phone: '+919812345678', otp: lastOtpFor('+919812345678') });
    expect(members[0].profilePhotoUrl).toBeNull();
  });

  it('upload: a real image is stored under a random name in the sign-up folder', async () => {
    const r = await call(auth.signupPhotoUpload, PNG, { 'content-type': 'image/png' });
    expect(r.status).toBe(201);
    expect(stored).toHaveLength(1);
    expect(stored[0].key).toMatch(/^signup-photos\/\d+-[0-9a-f-]{36}\.png$/);
    expect(r.body.data.publicUrl).toBe(`https://cdn.example.net/${stored[0].key}`);
    // ...and that URL is accepted by sign-up.
    const s = await call(auth.signup, { ...SIGNUP, phone: '+919812345678', profilePhotoUrl: r.body.data.publicUrl });
    expect(s.status).toBe(201);
  });

  it('upload: refuses non-images, fake images and empty bodies; nothing is stored', async () => {
    expect((await call(auth.signupPhotoUpload, PNG, { 'content-type': 'application/pdf' })).status).toBe(400);
    expect((await call(auth.signupPhotoUpload, Buffer.from('not an image'), { 'content-type': 'image/png' })).status).toBe(400);
    expect((await call(auth.signupPhotoUpload, Buffer.alloc(0), { 'content-type': 'image/png' })).status).toBe(400);
    expect(stored).toHaveLength(0);
  });

  it('upload: storage failure answers 502', async () => {
    storage.ok = false;
    expect((await call(auth.signupPhotoUpload, PNG, { 'content-type': 'image/png' })).status).toBe(502);
  });

  it('upload: at most 10 per IP per hour', async () => {
    for (let i = 0; i < 10; i++) expect((await call(auth.signupPhotoUpload, PNG, { 'content-type': 'image/png' })).status).toBe(201);
    expect((await call(auth.signupPhotoUpload, PNG, { 'content-type': 'image/png' })).status).toBe(429);
  });
});

describe('every sign-up field is required', () => {
  const PHONE = '+919812345678';
  const verify = () => call(auth.verifyOtp, { phone: PHONE, otp: lastOtpFor(PHONE) });

  it.each([
    ['firstName', 'First name is required'], ['lastName', 'Last name is required'],
    ['email', 'Email is required'], ['password', 'Password is required'],
    ['businessName', 'Business name is required'], ['productServiceType', 'Business type is required'],
    ['state', 'State is required'], ['city', 'City is required'],
  ])('%s missing or blank → 400 naming the field, no OTP, nothing saved', async (field, error) => {
    for (const value of [undefined, '', '   ', 42]) {
      const r = await call(auth.signup, { ...SIGNUP, phone: PHONE, [field]: value });
      expect(r.status).toBe(400);
      expect(r.body).toMatchObject({ success: false, error, field });
    }
    expect(sent).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('every answer reaches the database', async () => {
    await call(auth.signup, { ...SIGNUP, phone: PHONE, country: 'sg', state: 'Central Singapore', city: 'Singapore' });
    expect((await verify()).status).toBe(200);
    expect(members[0]).toMatchObject({
      firstName: 'Priya', lastName: 'K', email: 'priya@example.com', phone: PHONE, businessName: 'Kolam Co',
      productServiceType: 'Product-based', state: 'Central Singapore', city: 'Singapore',
    });
    // Columns that don't exist on members must not be sent to it.
    for (const k of ['country', 'hasLastName', 'hasBusiness']) expect(members[0]).not.toHaveProperty(k);
    expect(extras.get(members[0].id)).toEqual({ country: 'SG', has_last_name: true, has_business: true });
  });

  it('no last name / no business yet: accepted, stored as such, and stray values are dropped', async () => {
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE, noLastName: true, noBusiness: true });
    expect(r.status).toBe(201);
    await verify();
    expect(members[0]).toMatchObject({ lastName: null, businessName: null });
    expect(extras.get(members[0].id)).toEqual({ country: 'IN', has_last_name: false, has_business: false });
  });

  it('an app version without a country field takes the country of its phone; a malformed country is refused', async () => {
    const { country: _c, ...older } = SIGNUP;
    expect((await call(auth.signup, { ...older, phone: PHONE, country: 'India' })).body.field).toBe('country');
    expect((await call(auth.signup, { ...older, phone: PHONE })).status).toBe(201);
    await verify();
    expect(extras.get(members[0].id)).toMatchObject({ country: 'IN' });
  });

  it('a failed extras write never fails the OTP step', async () => {
    extrasDb.fail = true;
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect((await verify()).status).toBe(200);
    expect(members).toHaveLength(1);
  });

  it('a sign-up started before this change still completes', async () => {
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    const p = pending.get(PHONE)!.payload;
    for (const k of ['country', 'hasLastName', 'hasBusiness']) delete p[k];
    expect((await verify()).status).toBe(200);
    expect(extras.size).toBe(0);
  });
});

describe('signing up with the phone of an account that is not a member yet', () => {
  const PHONE = '+919812345678';
  const hashPw = async (pw: string) => (await import('bcrypt')).default.hash(pw, 4);
  const homeUser = async (extra: Partial<Member> = {}): Promise<Member> => {
    const m: Member = { id: 'home1', memberId: 'TBT-7', firstName: 'Home', lastName: null, email: '919812345678@home-signup.tbt.invalid',
      phone: PHONE, passwordHash: null, status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null,
      deletedAt: null, signupSource: 'home', batchId: null, ...extra };
    members.push(m);
    sessions.push({ memberId: m.id }); // signed in on /home before
    return m;
  };

  it('a /home user is converted into a member: same row updated, nothing duplicated, OTP on WhatsApp only', async () => {
    await homeUser();
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(201);
    expect(emails).toHaveLength(0); // never to the email typed into the form
    expect(sent.filter((x) => x.phone === PHONE)).toHaveLength(1);

    const v = await call(auth.verifyOtp, { phone: PHONE, otp: lastOtpFor(PHONE) });
    expect(v.status).toBe(200);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ id: 'home1', memberId: 'TBT-7', firstName: 'Priya', email: 'priya@example.com',
      businessName: 'Kolam Co', signupSource: 'home_signup', status: 'pending' });
    expect(pending.size).toBe(0);

    server.redis = fakeRedis(); // cooldown over
    const l = await call(auth.login, { phone: PHONE, password: 'secret123' }); // the password chosen at sign-up now works
    expect(l.body.data.step).toBe('otp_required');
  });

  it('a self-signup still waiting to fill the onboarding form is updated, not duplicated', async () => {
    members.push({ id: 'p1', memberId: 'TBT-8', firstName: 'Old', lastName: null, email: 'old@example.com', phone: '9812345678',
      passwordHash: await hashPw('oldpass1'), status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null, deletedAt: null });
    sessions.push({ memberId: 'p1' });
    expect((await call(auth.signup, { ...SIGNUP, phone: PHONE })).status).toBe(201);
    const v = await call(auth.verifyOtp, { phone: PHONE, otp: lastOtpFor(PHONE) });
    expect(v.status).toBe(200);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ id: 'p1', firstName: 'Priya', email: 'priya@example.com', phone: PHONE });
  });

  it.each([
    ['in review', { onboardingSubmittedAt: new Date(), verificationStatus: 'under_review' }],
    ['approved', { status: 'active', verificationStatus: 'verified' }],
    ['in a mentorship batch', { batchId: 'b1' }],
  ])('a member %s is told to log in; nothing changes', async (_label, extra) => {
    await homeUser({ signupSource: null, ...(extra as any) });
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/phone number already exists/);
    expect(sent).toHaveLength(0);
    expect(members[0].firstName).toBe('Home');
  });

  it("someone else's email on the form still blocks", async () => {
    await homeUser();
    members.push({ id: 'x', memberId: 'TBT-9', firstName: 'X', lastName: null, email: 'priya@example.com', phone: '+919000000009',
      passwordHash: 'x', status: 'active', verificationStatus: 'verified', onboardingSubmittedAt: new Date(), deletedAt: null });
    const r = await call(auth.signup, { ...SIGNUP, phone: PHONE });
    expect(r.status).toBe(409);
    expect(members.find((m) => m.id === 'home1')!.email).toContain('home-signup');
  });

  it("the account holder's own login drops a sign-up someone else started for their phone", async () => {
    await homeUser({ passwordHash: await hashPw('mine1234'), signupSource: null });
    await call(auth.signup, { ...SIGNUP, phone: PHONE }); // not the owner; the OTP went to the owner's phone only
    server.redis = fakeRedis();
    const l = await call(auth.login, { phone: PHONE, password: 'mine1234' });
    expect(l.body.data.step).toBe('otp_required');
    expect(pending.size).toBe(0);
    const v = await call(auth.verifyOtp, { phone: PHONE, otp: lastOtpFor(PHONE) });
    expect(v.status).toBe(200);
    expect(members[0]).toMatchObject({ id: 'home1', firstName: 'Home' }); // untouched
  });

  it('an ordinary login OTP never applies a pending sign-up for the account', async () => {
    await homeUser();
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    // A different OTP for the same phone (e.g. a /home code), not the sign-up's.
    const { storeOtp } = await import('../../lib/otp.js');
    await storeOtp(server.redis, PHONE, '135790');
    const v = await call(auth.verifyOtp, { phone: PHONE, otp: '135790' });
    expect(v.status).toBe(200);
    expect(members[0].firstName).toBe('Home');
    expect(pending.size).toBe(1);
  });

  it('older clients: /login with the new password right after /signup continues the conversion', async () => {
    await homeUser();
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    const l = await call(auth.login, { phone: PHONE, password: 'secret123' });
    expect(l.status).toBe(200);
    expect(l.body.data.step).toBe('otp_required');
    expect(pending.size).toBe(1); // not dropped
    const v = await call(auth.verifyOtp, { phone: PHONE, otp: lastOtpFor(PHONE) });
    expect(v.status).toBe(200);
    expect(members).toHaveLength(1);
    expect(members[0].firstName).toBe('Priya');
  });

  it('resend gives a new OTP that still converts the account; the old one stops working', async () => {
    await homeUser();
    await call(auth.signup, { ...SIGNUP, phone: PHONE });
    const first = lastOtpFor(PHONE)!;
    server.redis = fakeRedis();
    expect((await call(auth.resendOtp, { phone: PHONE })).status).toBe(200);
    const second = lastOtpFor(PHONE)!;
    expect(second).not.toBe(first);
    expect(emails).toHaveLength(0);
    expect((await call(auth.verifyOtp, { phone: PHONE, otp: first })).status).toBe(400);
    expect((await call(auth.verifyOtp, { phone: PHONE, otp: second })).status).toBe(200);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ id: 'home1', firstName: 'Priya', signupSource: 'home_signup' });
  });
});
