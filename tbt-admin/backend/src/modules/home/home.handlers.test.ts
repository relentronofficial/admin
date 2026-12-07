import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real /api/home routes against an in-memory store and a fake Redis.
// WhatsApp and SMS are stubbed: nothing is sent.

vi.mock('../../config/env.js', () => ({ env: { NODE_ENV: 'production' } }));
const sent = vi.hoisted(() => ({ list: [] as Array<{ phone: string; otp: string }>, whatsapp: true, sms: true }));
vi.mock('../../lib/whatsapp.js', () => ({
  sendOtpWhatsapp: async (phone: string, otp: string) => { if (sent.whatsapp) sent.list.push({ phone, otp }); return sent.whatsapp; },
}));
vi.mock('../../lib/msg91.js', () => ({
  sendOtp: async (phone: string, otp: string) => { if (sent.sms) sent.list.push({ phone, otp }); return sent.sms; },
}));

// The member session is user-auth's; here we only check when /home asks for it.
const memberSession = vi.hoisted(() => ({ started: [] as string[], ended: 0 }));
vi.mock('../user-auth/controller.js', () => ({
  startMemberSessionFromHome: async (_f: any, _r: any, reply: any, memberId: string) => {
    memberSession.started.push(memberId);
    reply.header('set-cookie', 'tbt_access=member-token; Path=/');
  },
  endMemberSessionFromHome: async () => { memberSession.ended++; },
}));

const { homeRoutes } = await import('./routes.js');
const { verifyAndConsumeOtp, storeOtp } = await import('../../lib/otp.js');

const PHONE = '+919876543210';
let members: any[];
let signups: Map<string, any>;
let sessions: Map<string, { phone: string; expired?: boolean }>;
let kv: Map<string, string>;
let memberWrites = 0;

const redis = {
  get: async (k: string) => kv.get(k) ?? null,
  set: async (k: string, v: string, ...a: any[]) => { if (a.includes('NX') && kv.has(k)) return null; kv.set(k, v); return 'OK'; },
  del: async (k: string) => { kv.delete(k); return 1; },
  incr: async (k: string) => { const n = Number(kv.get(k) ?? 0) + 1; kv.set(k, String(n)); return n; },
  expire: async () => 1,
};

async function sql(q: string, ...a: any[]): Promise<any> {
  const s = q.trim();
  if (s.startsWith('SELECT phone_e164 FROM home_sessions')) {
    const x = sessions.get(a[0]);
    return x && !x.expired ? [{ phone_e164: x.phone }] : [];
  }
  if (s.startsWith('DELETE FROM home_sessions WHERE expires_at')) return 0;
  if (s.startsWith('DELETE FROM home_sessions WHERE token_hash')) return sessions.delete(a[0]) ? 1 : 0;
  if (s.startsWith('INSERT INTO home_sessions')) { sessions.set(a[0], { phone: a[1] }); return 1; }
  if (s.startsWith('UPDATE home_signups SET last_seen_at')) { const r = signups.get(a[0]); return r ? [{ ...r }] : []; }
  if (s.startsWith('UPDATE home_signups SET path')) { const r = signups.get(a[0]); if (!r) return 0; r.path = a[1]; return 1; }
  if (s.startsWith('INSERT INTO home_signups')) {
    const old = signups.get(a[0]);
    signups.set(a[0], {
      fullName: a[1], email: a[2], city: a[3], survey: JSON.parse(a[4]), state: a[7],
      path: old?.path ?? null, answered: true, utm: a[5] ? JSON.parse(a[5]) : old?.utm ?? null, memberId: a[6],
    });
    return 1;
  }
  if (s.startsWith('SELECT full_name, email, state, city FROM home_signups')) {
    const r = signups.get(a[0]);
    return r?.answered ? [{ full_name: r.fullName, email: r.email, state: r.state, city: r.city }] : [];
  }
  if (s.startsWith("UPDATE members SET signup_source = 'home'")) {
    const m = members.find((x) => x.id === a[0]); if (m) m.signupSource = 'home'; return m ? 1 : 0;
  }
  if (s.startsWith('UPDATE home_signups SET member_id')) { const r = signups.get(a[0]); if (r) r.memberId = a[1]; return r ? 1 : 0; }
  throw new Error(`unexpected SQL: ${s.slice(0, 60)}`);
}

function app() {
  const f: any = Fastify({ trustProxy: true });
  const write = async () => { memberWrites++; };
  f.decorate('redis', redis);
  f.decorate('authenticate', async (_r: any, reply: any) => reply.status(401).send({ success: false }));
  f.decorate('authenticateUser', async (_r: any, reply: any) => reply.status(401).send({ success: false }));
  f.decorate('prisma', {
    $queryRawUnsafe: sql, $executeRawUnsafe: sql,
    member: {
      findFirst: async ({ where }: any) => members.find((m) => where.phone.in.includes(m.phone) && !m.deletedAt) ?? null,
      create: async ({ data }: any) => {
        await write();
        const m = { id: `new-${members.length + 1}`, ...data };
        members.push(m);
        return { id: m.id };
      },
      update: write,
    },
  });
  f.register(homeRoutes, { prefix: '/api/home' });
  return f;
}

let f: any;
beforeEach(() => {
  members = []; signups = new Map(); sessions = new Map(); kv = new Map(); memberWrites = 0;
  Object.assign(sent, { list: [], whatsapp: true, sms: true });
  Object.assign(memberSession, { started: [], ended: 0 });
  f = app();
});

const call = async (method: any, url: string, payload?: any, cookie?: string) => {
  const r = await f.inject({ method, url: `/api/home${url}`, payload, headers: cookie ? { cookie } : {} });
  return { status: r.statusCode, body: r.json(), setCookie: String(r.headers['set-cookie'] ?? '') };
};
async function signIn(phone = PHONE) {
  await call('POST', '/code', { phone });
  const r = await call('POST', '/verify', { phone, code: sent.list.at(-1)!.otp });
  const cookie = (r.setCookie.match(/tbt_home=[^;,]*/) ?? [''])[0];
  return { ...r, cookie };
}
const SURVEY = { stage: 'I just started (0–6 months)', describes: 'I sell a product', productType: 'Others', productDetail: 'Millet snacks', revenue: 'Below ₹25,000' };
const DETAILS = { fullName: ' Priya   Kumar ', email: ' Priya@Example.com ', state: 'Tamil Nadu', city: 'Madurai', survey: SURVEY };

describe('/api/home codes', () => {
  it('sends a code and never returns it', async () => {
    const r = await call('POST', '/code', { phone: '9876543210' });
    expect(r.status).toBe(200);
    expect(sent.list).toHaveLength(1);
    expect(JSON.stringify(r.body)).not.toContain(sent.list[0].otp);
    expect((await call('POST', '/code', { phone: '12' })).status).toBe(400);
    expect((await call('POST', '/code', {})).status).toBe(400);
  });

  it('falls back to SMS, and says so when nothing could be sent', async () => {
    sent.whatsapp = false;
    expect((await call('POST', '/code', { phone: PHONE })).status).toBe(200);
    sent.sms = false;
    expect((await call('POST', '/code', { phone: '+919876543211' })).status).toBe(503);
  });

  it('limits codes per number and per address', async () => {
    await call('POST', '/code', { phone: PHONE });
    expect((await call('POST', '/code', { phone: PHONE })).status).toBe(429);
    for (let i = 0; i < 30; i++) await call('POST', '/code', { phone: `+9198765432${String(20 + i)}` });
    expect((await call('POST', '/code', { phone: '+919876543299' })).status).toBe(429);
  });

  it('a /home code never signs in to a member account, and a login code never opens /home', async () => {
    await call('POST', '/code', { phone: PHONE });
    expect(await verifyAndConsumeOtp(redis as any, PHONE, sent.list[0].otp)).toBe('expired');
    await storeOtp(redis as any, '+919876543222', '123456');
    expect((await call('POST', '/verify', { phone: '+919876543222', code: '123456' })).status).toBe(400);
  });

  it('rejects wrong codes, stops after three, and a code works once', async () => {
    await call('POST', '/code', { phone: PHONE });
    const good = sent.list[0].otp;
    const bad = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 3; i++) expect((await call('POST', '/verify', { phone: PHONE, code: bad })).status).toBe(400);
    expect((await call('POST', '/verify', { phone: PHONE, code: good })).status).toBe(429);

    const other = '+919876543211';
    await call('POST', '/code', { phone: other });
    const code = sent.list.at(-1)!.otp;
    expect((await call('POST', '/verify', { phone: other, code })).status).toBe(200);
    expect((await call('POST', '/verify', { phone: other, code })).status).toBe(400);
  });
});

describe('/api/home sign-in', () => {
  it('sets only its own cookie, limited to /api/home, and stores no plain token', async () => {
    const r = await signIn();
    expect(r.status).toBe(200);
    expect(r.setCookie).toMatch(/^tbt_home=[0-9a-f]{64}; HttpOnly; Secure; SameSite=Lax; Path=\/api\/home; Max-Age=2592000$/);
    expect(r.setCookie).not.toMatch(/tbt_access|tbt_refresh/);
    expect([...sessions.keys()]).not.toContain(r.cookie.split('=')[1]);
  });

  it('a new person answers the questions, is let in, and is remembered', async () => {
    const r = await signIn();
    expect(r.body.data).toMatchObject({ isMember: false, profile: null });
    expect((await call('PUT', '/path', { path: 'Service' }, r.cookie)).status).toBe(409);
    expect((await call('PUT', '/profile', { ...DETAILS, city: '  ' }, r.cookie)).status).toBe(400);
    expect((await call('PUT', '/profile', { ...DETAILS, state: undefined }, r.cookie)).status).toBe(400);
    expect((await call('PUT', '/profile', { ...DETAILS, email: 'not-an-email' }, r.cookie)).status).toBe(400);
    expect((await call('PUT', '/profile', { ...DETAILS, fullName: '12345' }, r.cookie)).status).toBe(400);
    expect((await call('PUT', '/profile', { ...DETAILS, survey: { stage: 'I just started (0–6 months)' } }, r.cookie)).status).toBe(400);
    const saved = await call('PUT', '/profile', { ...DETAILS, utm: { utm_source: 'meta', evil: 'x' } }, r.cookie);
    expect(saved.body.data.profile).toMatchObject({ fullName: 'Priya Kumar', email: 'priya@example.com', survey: SURVEY });
    expect(signups.get(PHONE).utm).toEqual({ utm_source: 'meta' });
    expect((await call('PUT', '/path', { path: 'Nope' }, r.cookie)).status).toBe(400);
    expect((await call('PUT', '/path', { path: 'Service' }, r.cookie)).status).toBe(200);
    const me = await call('GET', '/me', undefined, r.cookie);
    expect(me.body.data.profile).toMatchObject({ state: 'Tamil Nadu', city: 'Madurai', path: 'Service' });
  });

  it('gives a new person a courses-only member account once the questions are answered', async () => {
    const r = await signIn();
    expect(r.body.data.memberSession).toBe(false); // no account until the questions are answered
    expect(memberSession.started).toEqual([]);
    const saved = await call('PUT', '/profile', DETAILS, r.cookie);
    expect(saved.body.data.memberSession).toBe(true);
    expect(memberWrites).toBe(1);
    expect(members[0]).toMatchObject({
      phone: PHONE, firstName: 'Priya', lastName: 'Kumar', email: 'priya@example.com',
      status: 'pending', membershipPlan: 'free', signupSource: 'home',
    });
    expect(signups.get(PHONE).memberId).toBe(members[0].id);
    expect(memberSession.started).toEqual([members[0].id]);
    expect(saved.setCookie).toContain('tbt_access=member-token');

    // Next time, the same account: nothing new is created.
    kv.clear();
    const again = await signIn();
    expect(again.body.data.memberSession).toBe(true);
    expect(memberWrites).toBe(1);
    // /enter starts the member session for someone already signed in on /home.
    expect((await call('POST', '/enter', {}, again.cookie)).body.data.memberSession).toBe(true);
    expect((await call('POST', '/enter', {})).status).toBe(401);
  });

  it('keeps the member ZRM endpoints behind the member session', async () => {
    expect((await call('GET', '/member/zrm')).status).toBe(401);
    expect((await call('POST', '/member/zrm/days/1/answer', { attended: true })).status).toBe(401);
  });

  it('starts an existing member with the name and city we have, and still asks the questions', async () => {
    members = [{ id: 'm1', phone: '9876543210', status: 'active', firstName: 'Arun', lastName: 'K', businessName: 'Arun Tex', state: 'Tamil Nadu', city: 'Erode' }];
    const r = await signIn();
    expect(r.body.data).toMatchObject({ isMember: true, profile: null, details: { fullName: 'Arun K', state: 'Tamil Nadu', city: 'Erode', email: '' } });
    expect(signups.size).toBe(0);
    await call('PUT', '/profile', DETAILS, r.cookie);
    expect(signups.get(PHONE).memberId).toBe('m1');
    expect(memberWrites).toBe(0);
  });

  it('signs a member in to the platform too, and signing out of /home ends it', async () => {
    members = [{ id: 'm1', phone: PHONE, status: 'active', firstName: 'Arun' }];
    const r = await signIn();
    expect(r.body.data.isMember).toBe(true);
    expect(memberSession.started).toEqual(['m1']);
    expect(r.setCookie).toContain('tbt_access=member-token');
    await call('POST', '/logout', {}, r.cookie);
    expect(memberSession.ended).toBe(1);
  });

  it('a pending account counts as a member only once the onboarding form is submitted, and is signed in either way', async () => {
    members = [{ id: 'm2', phone: PHONE, status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null, firstName: 'New' }];
    const r = await signIn();
    expect(r.body.data.isMember).toBe(false);
    expect(memberSession.started).toEqual(['m2']);
    expect(memberWrites).toBe(0);

    members = [{ id: 'm2', phone: PHONE, status: 'pending', verificationStatus: 'under_review', onboardingSubmittedAt: new Date(), firstName: 'New' }];
    kv.clear();
    expect((await signIn()).body.data.isMember).toBe(true);
    expect(memberSession.started).toEqual(['m2', 'm2']);
  });

  it('marks a member with a mentorship batch, signs them in to the platform, and never creates an account', async () => {
    members = [{ id: 'm3', phone: PHONE, status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null, firstName: 'Batch', batchId: 'b1' }];
    const r = await signIn();
    expect(r.body.data).toMatchObject({ mentorship: true, profile: null, memberSession: true });
    expect(memberSession.started).toEqual(['m3']);
    expect(memberWrites).toBe(0);
    expect((await call('GET', '/me', undefined, r.cookie)).body.data.mentorship).toBe(true);
  });

  it('does not mark a member without a batch, or a new person, as mentorship', async () => {
    members = [{ id: 'm1', phone: PHONE, status: 'active', firstName: 'Arun', batchId: null }];
    expect((await signIn()).body.data.mentorship).toBe(false);
    members = [];
    kv.clear();
    expect((await signIn()).body.data.mentorship).toBe(false);
  });

  it('asks again someone who signed up before the questions existed', async () => {
    signups.set(PHONE, { fullName: 'Old Name', city: 'Salem', email: null, path: 'CoachX', answered: false });
    const r = await signIn();
    expect(r.body.data).toMatchObject({ profile: null, details: { fullName: 'Old Name', city: 'Salem' } });
  });

  it('refuses a blocked account, also after it was signed in', async () => {
    const r = await signIn();
    members = [{ id: 'm1', phone: PHONE, status: 'suspended', firstName: 'A' }];
    expect((await call('GET', '/me', undefined, r.cookie)).body.data).toBeNull();
    expect((await call('PUT', '/profile', DETAILS, r.cookie)).status).toBe(403);
    kv.clear();
    const again = await signIn();
    expect(again.status).toBe(403);
    expect(again.setCookie).toBe('');
  });

  it('needs a live sign-in to write, and signing out ends it', async () => {
    expect((await call('PUT', '/profile', DETAILS)).status).toBe(401);
    expect((await call('GET', '/me', undefined, 'tbt_home=made-up')).body.data).toBeNull();
    expect((await call('GET', '/me', undefined, 'tbt_access=whatever')).body.data).toBeNull();
    const r = await signIn();
    const out = await call('POST', '/logout', {}, r.cookie);
    expect(out.setCookie).toContain('Max-Age=0');
    expect((await call('GET', '/me', undefined, r.cookie)).body.data).toBeNull();
  });

  it('keeps the list for admins only', async () => {
    const r = await signIn();
    expect((await call('GET', '/admin/signups', undefined, r.cookie)).status).toBe(401);
  });
});
