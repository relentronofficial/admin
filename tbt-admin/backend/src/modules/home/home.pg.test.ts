import fs from 'node:fs';
import Fastify from 'fastify';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The real /api/home SQL against a real PostgreSQL. Opt-in and LOCAL ONLY: set
// HOME_PG_TEST_URL to a throwaway database. Nothing is sent to anyone.
const RAW_URL = process.env.HOME_PG_TEST_URL ?? '';
if (RAW_URL && !['localhost', '127.0.0.1'].includes(new URL(RAW_URL).hostname)) {
  throw new Error('HOME_PG_TEST_URL must point at localhost.');
}

vi.mock('../../config/env.js', () => ({ env: { NODE_ENV: 'test' } }));
vi.mock('../../lib/whatsapp.js', () => ({ sendOtpWhatsapp: async () => false }));
vi.mock('../../lib/msg91.js', () => ({ sendOtp: async () => false }));

describe.skipIf(!RAW_URL)('/api/home on PostgreSQL', () => {
  const PHONE = '+919876543210';
  const MEMBER = '11111111-1111-4111-8111-111111111111';
  const db = RAW_URL ? new PrismaClient({ datasources: { db: { url: RAW_URL } } }) : (null as any);
  let member: any = null;
  let f: any;
  const call = async (method: any, url: string, payload?: any, cookie?: string) => {
    const r = await f.inject({ method, url: `/api/home${url}`, payload, headers: cookie ? { cookie } : {} });
    return { status: r.statusCode, body: r.json(), cookie: String(r.headers['set-cookie'] ?? '').split(';')[0] };
  };

  beforeAll(async () => {
    const ddl = [...fs.readFileSync('src/plugins/prisma.ts', 'utf8')
      .matchAll(/(?:CREATE|ALTER) TABLE (?:IF NOT EXISTS )?home_(?:signups|sessions)[\s\S]*?(?=`\))/g)].map((m) => m[0]);
    expect(ddl).toHaveLength(9);
    // A table made before the questions existed, with a row in it.
    await db.$executeRawUnsafe('DROP TABLE IF EXISTS home_signups, home_sessions');
    await db.$executeRawUnsafe(ddl[0]);
    await db.$executeRawUnsafe(`INSERT INTO home_signups (phone_e164, full_name, business_name, state, city)
      VALUES ('+919876543299', 'Old', 'Old Biz', 'Kerala', 'Kochi')`);
    // Twice: startup runs it on every boot.
    for (const sql of [...ddl, ...ddl]) await db.$executeRawUnsafe(sql);
    expect((await db.$queryRawUnsafe<any[]>(`SELECT survey_at FROM home_signups`))[0].survey_at).toBeNull();
    await db.$executeRawUnsafe('TRUNCATE home_signups, home_sessions');
    const { homeRoutes } = await import('./routes.js');
    f = Fastify();
    f.decorate('authenticate', async () => {});
    f.decorate('prisma', {
      $queryRawUnsafe: (...a: any[]) => db.$queryRawUnsafe(...(a as [string])),
      $executeRawUnsafe: (...a: any[]) => db.$executeRawUnsafe(...(a as [string])),
      member: { findFirst: async () => member },
    });
    await f.register(homeRoutes, { prefix: '/api/home' });
  });
  afterAll(async () => { await f?.close(); await db?.$disconnect(); });

  async function signIn(phone = PHONE) {
    const { storeOtp } = await import('../../lib/otp.js');
    await storeOtp(null, phone, '123456', 'home');
    return call('POST', '/verify', { phone, code: '123456' });
  }

  it('saves a new person, their path and their sign-in', async () => {
    const r = await signIn();
    expect(r.body.data).toMatchObject({ isMember: false, profile: null });
    const days = await db.$queryRawUnsafe(`SELECT EXTRACT(DAY FROM expires_at - created_at)::int AS d FROM home_sessions`);
    expect(days).toEqual([{ d: 30 }]);
    expect((await call('PUT', '/path', { path: 'Service' }, r.cookie)).status).toBe(409);
    const survey = { stage: 'I am planning to start', interest: 'Freelancing', idea: "Anu's 100% idea" };
    const about = { fullName: "Anu O'Neil 100%", email: 'anu@example.com', state: 'Tamil Nadu', city: 'Erode', currentLocation: 'A_B' };
    const saved = await call('PUT', '/profile', { ...about, survey, utm: { utm_source: 'meta' } }, r.cookie);
    expect(saved.body.data.profile).toMatchObject({ fullName: "Anu O'Neil 100%", survey, path: null });
    expect((await call('PUT', '/path', { path: 'CoachX' }, r.cookie)).status).toBe(200);
    await call('PUT', '/profile', { ...about, fullName: 'Anu', currentLocation: 'A_B 100%', survey }, r.cookie);
    expect((await call('GET', '/me', undefined, r.cookie)).body.data.profile).toEqual({
      fullName: 'Anu', email: 'anu@example.com', state: 'Tamil Nadu', city: 'Erode', currentLocation: 'A_B 100%', survey, path: 'CoachX',
    });
    // A later save without UTM keeps the first one.
    expect(await db.$queryRawUnsafe(`SELECT utm FROM home_signups`)).toEqual([{ utm: { utm_source: 'meta' } }]);
  });

  it('links an existing member once they answer', async () => {
    member = { id: MEMBER, status: 'active', firstName: 'Arun', lastName: 'K', businessName: 'Arun Tex', state: 'Kerala', city: 'Kochi' };
    const r = await signIn('+919876543211');
    expect(r.body.data).toMatchObject({ isMember: true, profile: null, details: { fullName: 'Arun K', state: 'Kerala', city: 'Kochi' } });
    const survey = { stage: 'I just started (0–6 months)', describes: 'I offer a service', serviceType: 'Other (Please specify Below)', serviceDetail: 'Tailoring' };
    const saved = await call('PUT', '/profile', { fullName: 'Arun K', email: 'arun@example.com', state: 'Kerala', city: 'Kochi', currentLocation: 'Kochi', survey }, r.cookie);
    expect(saved.body.data.profile).toMatchObject({ survey });
    member = null;
  });

  it('lists, searches and pages for admins', async () => {
    const list = async (q: string) => (await call('GET', `/admin/signups${q}`)).body;
    const all = await list('');
    expect(all.meta.total).toBe(2);
    expect(all.data[0]).toMatchObject({ phone: '+919876543211', memberId: MEMBER, email: 'arun@example.com', utm: null });
    expect(all.data[1]).toMatchObject({ utm: { utm_source: 'meta' }, survey: { interest: 'Freelancing' } });
    expect(all.data[1].memberId).toBeNull();
    expect((await list('?search=100%25')).meta.total).toBe(1);
    expect((await list('?search=u_T')).meta.total).toBe(0); // "_" is not a wildcard
    expect((await list('?search=kochi')).meta.total).toBe(1);
    expect((await list('?search=ARUN@')).meta.total).toBe(1);
    const second = await list('?page=2&limit=1');
    expect(second.data).toHaveLength(1);
    expect(second.meta.total).toBe(2);
    expect((await list('?page=x&limit=9999')).data).toHaveLength(2);
  });

  it('ends expired and signed-out sign-ins', async () => {
    const r = await signIn();
    await db.$executeRawUnsafe(`UPDATE home_sessions SET expires_at = NOW() - INTERVAL '1 second'`);
    expect((await call('GET', '/me', undefined, r.cookie)).body.data).toBeNull();
    const again = await signIn();
    expect(await db.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM home_sessions`)).toEqual([{ n: 1 }]);
    await call('POST', '/logout', {}, again.cookie);
    expect(await db.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM home_sessions`)).toEqual([{ n: 0 }]);
  });
});
