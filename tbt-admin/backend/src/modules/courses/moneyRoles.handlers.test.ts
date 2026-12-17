import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

// Money actions (refunds, free access, coin grants, prices) are admin / super_admin
// only. Drives the REAL route modules with a fake Clerk authenticate that sets
// request.adminRole from a header; the fake Prisma never moves anything.
vi.mock('../../config/env.js', () => ({ env: { PROGRAM_TIMEZONE: 'Asia/Kolkata', MENTORSHIP_DEMO_MEMBER_ID: '', MENTORSHIP_DEMO_EMAIL: '' } }));
vi.mock('../../lib/pushNotifications.js', () => ({ sendPushToMember: async () => {} }));

import { changedCourseMoneyFields, canManageMoney } from '../../lib/adminRole.js';
const { courseRoutes } = await import('./routes.js');
const { creditsRoutes } = await import('../credits/routes.js');
const { memberRoutes } = await import('../members/routes.js');

const ID = '41000000-0000-4000-8000-000000000001';
const CURRENT = {
  price: '499.00', original_price: null, bundle_price: null, all_access_price: '999',
  bundle_course_ids: [ID], access_duration_days: 365, payment_link_url: null, free_for_approved_members: false,
};

async function app() {
  const f = Fastify();
  const prisma: any = new Proxy({}, {
    get: (_t, k) => {
      if (k === '$queryRawUnsafe') return async (sql: string) => (sql.includes('FROM courses WHERE id') ? [CURRENT] : []);
      if (k === '$executeRawUnsafe') return async () => 0;
      if (k === '$transaction') return async () => { throw new Error('reached handler'); };
      return new Proxy({}, { get: () => async () => { throw new Error('reached handler'); } });
    },
  });
  f.decorate('prisma', prisma);
  f.decorate('redis', null);
  f.decorate('authenticate', async (req: any) => { req.user = 'user_x'; req.adminRole = req.headers['x-role']; });
  await f.register(courseRoutes, { prefix: '/api/courses' });
  await f.register(creditsRoutes, { prefix: '/api/credits' });
  await f.register(memberRoutes, { prefix: '/api/members' });
  return f;
}

const MONEY_ROUTES: Array<[string, string, unknown?]> = [
  ['POST', `/api/courses/${ID}/payments/${ID}/refund`],
  ['POST', `/api/courses/${ID}/grant-access`, { memberId: ID }],
  ['DELETE', `/api/courses/${ID}/access/${ID}`],
  ['POST', '/api/courses/payments/repair-package-access'],
  ['POST', `/api/credits/${ID}/approve`],
  ['POST', `/api/credits/${ID}/reject`],
  ['PUT', '/api/credits/pricing/lifeline', { priceInr: 1 }],
  ['POST', '/api/credits/coin-packages', { coins: 1000, priceInr: 1 }],
  ['PUT', `/api/credits/coin-packages/${ID}`, { priceInr: 1 }],
  ['DELETE', `/api/credits/coin-packages/${ID}`],
  ['POST', `/api/members/${ID}/coins`, { amount: 100000 }],
  ['POST', '/api/members/coins/grant', { amount: 100000 }],
];

describe('money routes are admin / super_admin only', () => {
  it.each(['mentor', 'moderator', 'account_manager', undefined])('%s gets 403 on every money route', async (role) => {
    const f = await app();
    for (const [method, url, payload] of MONEY_ROUTES) {
      const r = await f.inject({ method: method as any, url, payload: payload as any, headers: role ? { 'x-role': role } : {} });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
    }
  });

  it.each(['admin', 'super_admin'])('%s passes the role check', async (role) => {
    const f = await app();
    for (const [method, url, payload] of MONEY_ROUTES) {
      const r = await f.inject({ method: method as any, url, payload: payload as any, headers: { 'x-role': role } });
      expect(r.statusCode, `${method} ${url}`).not.toBe(403);
    }
  });

  it('a mentor may save a course without changing its price', async () => {
    const f = await app();
    const r = await f.inject({ method: 'PUT', url: `/api/courses/${ID}`, headers: { 'x-role': 'mentor' },
      payload: { title: 'New title', price: 499, allAccessPrice: '999', bundleCourseIds: [ID], accessDurationDays: 365, freeForApprovedMembers: false } });
    expect(r.statusCode).not.toBe(403);
  });

  it('a mentor cannot change a course price or make it free', async () => {
    const f = await app();
    for (const payload of [{ price: 1 }, { allAccessPrice: 1 }, { bundleCourseIds: [ID, 'x'] }, { freeForApprovedMembers: true }, { accessDurationDays: null }]) {
      const r = await f.inject({ method: 'PUT', url: `/api/courses/${ID}`, headers: { 'x-role': 'mentor' }, payload });
      expect(r.statusCode, JSON.stringify(payload)).toBe(403);
    }
  });
});

describe('changedCourseMoneyFields', () => {
  it('ignores unchanged values in any form', () => {
    expect(changedCourseMoneyFields(CURRENT, { price: 499, allAccessPrice: '999.00', bundleCourseIds: [ID], originalPrice: '', paymentLinkUrl: null })).toEqual([]);
  });
  it('lists the money fields that change', () => {
    expect(changedCourseMoneyFields(CURRENT, { price: 100, title: 'x', freeForApprovedMembers: true })).toEqual(['price', 'freeForApprovedMembers']);
  });
  it('only admin and super_admin can manage money', () => {
    expect(['super_admin', 'admin', 'mentor', 'moderator', undefined].map(canManageMoney)).toEqual([true, true, false, false, false]);
  });
});
