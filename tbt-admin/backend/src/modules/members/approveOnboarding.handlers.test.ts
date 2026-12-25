import { beforeEach, describe, expect, it, vi } from 'vitest';

// Approve on a member who never submitted the onboarding form activates them but
// leaves the form open (lib/onboardingLogic.ts approvalKeepsOnboardingOpen).
// Before, it marked them verified + onboarding completed with an empty profile.

vi.mock('../../config/env.js', () => ({ env: {} }));
const notified = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock('../../lib/notifications.js', () => ({ notifyMembers: vi.fn(async (_f: any, n: any) => { notified.calls.push(n); }) }));
vi.mock('../../lib/approvedMemberCourses.js', () => ({ grantFreeCoursesToApprovedMembers: vi.fn(async () => {}) }));
vi.mock('../../lib/cache.js', () => ({ invalidateCache: vi.fn(async () => {}) }));

const members = await import('./controller.js');

const ID = '50000000-0000-4000-8000-0000000000d1';
let existing: Record<string, any>;
let written: any[];

function server() {
  return {
    prisma: {
      member: {
        findUnique: vi.fn(async () => existing),
        update: vi.fn(async ({ data }: any) => { written.push(data); return { id: ID, ...existing, ...data }; }),
      },
      admin: { findFirst: vi.fn(async () => ({ id: 'admin-1' })) },
      subscription: { create: vi.fn(async () => ({})) },
      $executeRawUnsafe: vi.fn(async () => 1),
      $queryRawUnsafe: vi.fn(async () => []),
    },
    redis: null,
    io: { to: () => ({ emit() {} }) },
    log: { info() {}, warn() {}, error() {} },
  };
}

async function approve(body: Record<string, unknown> = {}) {
  const res: { status: number; body?: any } = { status: 200 };
  const reply: any = { status(c: number) { res.status = c; return reply; }, send(b: any) { res.body = b; return reply; } };
  await members.approveMemberHandler({ params: { id: ID }, body, user: 'user_admin', server: server(), log: { info() {}, warn() {}, error() {} } } as any, reply);
  return res;
}

beforeEach(() => {
  written = [];
  notified.calls = [];
});

describe('POST /api/members/:id/approve', () => {
  it('a self-registered member who never submitted the form: activated, onboarding stays open', async () => {
    existing = { id: ID, status: 'pending', createdBy: null, verificationStatus: 'awaiting_kyc', profilePhotoUrl: null };
    const r = await approve();
    expect(r.status).toBe(200);
    expect(written[0]).toMatchObject({ status: 'active' });
    expect(written[0]).not.toHaveProperty('verificationStatus');
    expect(written[0]).not.toHaveProperty('onboardingCompleted');
    expect(r.body.data.onboardingOpen).toBe(true);
    expect(notified.calls[0]).toMatchObject({ actionUrl: '/onboarding' });
  });

  it('a submitted form: approval completes onboarding (needs the photo)', async () => {
    existing = { id: ID, status: 'pending', createdBy: null, verificationStatus: 'under_review', profilePhotoUrl: null };
    expect((await approve()).status).toBe(400);
    expect(written).toHaveLength(0);

    existing.profilePhotoUrl = 'https://cdn.example.test/p.jpg';
    const r = await approve();
    expect(r.status).toBe(200);
    expect(written[0]).toMatchObject({ status: 'active', verificationStatus: 'verified', onboardingCompleted: true });
    expect(r.body.data.onboardingOpen).toBe(false);
  });

  it('a member activated earlier who has now submitted the form can be approved', async () => {
    existing = { id: ID, status: 'active', createdBy: null, verificationStatus: 'under_review', profilePhotoUrl: 'https://cdn.example.test/p.jpg' };
    const r = await approve();
    expect(r.status).toBe(200);
    expect(written[0]).toMatchObject({ verificationStatus: 'verified', onboardingCompleted: true });
  });

  it('an admin-created member is approved and completed as before', async () => {
    existing = { id: ID, status: 'pending', createdBy: 'admin-1', verificationStatus: 'awaiting_kyc', profilePhotoUrl: null };
    const r = await approve();
    expect(r.status).toBe(200);
    expect(written[0]).toMatchObject({ verificationStatus: 'verified', onboardingCompleted: true });
  });

  it('a suspended member is never approved here', async () => {
    existing = { id: ID, status: 'suspended', createdBy: null, verificationStatus: 'under_review', profilePhotoUrl: null };
    expect((await approve()).status).toBe(400);
    expect(written).toHaveLength(0);
  });
});
