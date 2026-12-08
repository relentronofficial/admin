import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import bcrypt from 'bcrypt';

vi.mock('../../config/env.js', () => ({ env: {} }));
vi.mock('../../lib/adminNotifications.js', () => ({ createAdminNotification: vi.fn(async () => {}) }));
const { setOnboardingPasswordHandler } = await import('./controller.js');

const MEMBER = 'b0000000-0000-4000-8000-000000000002';
let member: { id: string; passwordHash: string | null };
let unlocked: string[];

function app() {
  const f: any = Fastify();
  f.decorate('prisma', {
    $executeRawUnsafe: async (q: string, ...a: any[]) => {
      if (q.includes('UPDATE mentorship_locks')) unlocked.push(a[0]);
      return 1;
    },
    member: {
      findUnique: async () => member,
      updateMany: async ({ where, data }: any) => {
        if (where.passwordHash === null && member.passwordHash !== null) return { count: 0 };
        Object.assign(member, data);
        return { count: 1 };
      },
    },
  });
  f.addHook('preHandler', async (req: any) => { req.memberId = MEMBER; req.loginId = 'login-1'; });
  f.post('/password', setOnboardingPasswordHandler);
  return f;
}

let f: any;
beforeEach(() => {
  member = { id: MEMBER, passwordHash: null };
  unlocked = [];
  f = app();
});
const post = async (payload: any) => {
  const r = await f.inject({ method: 'POST', url: '/password', payload });
  return { status: r.statusCode, body: r.json() };
};

describe('POST /api/onboarding/password', () => {
  it('sets the password once and opens Mentorship for this sign-in', async () => {
    const r = await post({ password: 'secret1' });
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ hasPassword: true });
    expect(await bcrypt.compare('secret1', member.passwordHash!)).toBe(true);
    expect(unlocked).toEqual(['login-1']);
  });

  it('refuses a short password', async () => {
    expect((await post({ password: '123' })).status).toBe(400);
    expect(member.passwordHash).toBeNull();
  });

  it('never replaces a password the member already has', async () => {
    member.passwordHash = 'existing-hash';
    expect((await post({ password: 'secret1' })).status).toBe(409);
    expect(member.passwordHash).toBe('existing-hash');
  });
});
