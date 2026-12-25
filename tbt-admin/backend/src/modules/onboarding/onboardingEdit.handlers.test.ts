import { beforeEach, describe, expect, it, vi } from 'vitest';

// PATCH /api/onboarding (save a wizard step) and POST /api/onboarding/submit,
// by the member's onboarding state. A member can edit their details whenever
// the wizard shows the form (incl. verified and no status); a verified member
// finishing the wizard is not sent back for review.

vi.mock('../../config/env.js', () => ({ env: {} }));
vi.mock('../../lib/memberProfileExtras.js', () => ({
  readProfileExtras: vi.fn(async () => ({})),
  writeProfileExtras: vi.fn(async () => {}),
}));
const moduleAccess = vi.hoisted(() => ({ value: { selectable: [] as string[], selection: null as string[] | null, selectionRequired: false } }));
vi.mock('../../lib/memberModuleAccess.js', () => ({
  invalidateMemberModuleAccess: vi.fn(),
  loadMemberModuleAccess: vi.fn(async () => moduleAccess.value),
}));
vi.mock('../../lib/adminNotifications.js', () => ({ createAdminNotification: vi.fn(async () => {}) }));

const onboarding = await import('./controller.js');

const ME = '50000000-0000-4000-8000-0000000000c1';
let member: Record<string, any> | null;
let updates: any[];
let emitted: any[];

function server() {
  return {
    prisma: {
      member: {
        findUnique: vi.fn(async () => member),
        update: vi.fn(async ({ data }: any) => { updates.push(data); Object.assign(member!, data); return member; }),
      },
      kycDocument: { count: vi.fn(async () => 1) },
      $queryRawUnsafe: vi.fn(async () => []),
    },
    io: { to: () => ({ emit: (...a: any[]) => emitted.push(a) }) },
    redis: null,
    log: { info() {}, warn() {}, error() {} },
  };
}
async function call(handler: (req: any, reply: any) => any, body: unknown = {}) {
  const res: { status: number; body?: any } = { status: 200 };
  const reply: any = { status(c: number) { res.status = c; return reply; }, send(b: any) { res.body = b; return reply; } };
  await handler({ memberId: ME, body, server: server(), log: { info() {}, warn() {}, error() {} } }, reply);
  return res;
}

beforeEach(() => {
  member = { id: ME, verificationStatus: 'awaiting_kyc', firstName: 'Kavi', lastName: 'R', phone: '9000000001' };
  updates = [];
  emitted = [];
});

describe('PATCH /api/onboarding — who can save their details', () => {
  for (const status of ['awaiting_kyc', 'changes_requested', 'verified', null]) {
    it(`saves for a member who is ${status ?? 'without an onboarding status'}`, async () => {
      member!.verificationStatus = status;
      const r = await call(onboarding.updateOnboardingHandler, { businessName: 'Kavi Crafts', city: 'Madurai' });
      expect(r.status).toBe(200);
      expect(r.body.success).toBe(true);
      expect(updates).toEqual([expect.objectContaining({ businessName: 'Kavi Crafts', city: 'Madurai' })]);
    });
  }

  for (const status of ['under_review', 'rejected']) {
    it(`still refuses while ${status}, and saves nothing`, async () => {
      member!.verificationStatus = status;
      const r = await call(onboarding.updateOnboardingHandler, { businessName: 'X' });
      expect(r.status).toBe(403);
      expect(r.body.error).toBe('Onboarding cannot be edited in its current state');
      expect(updates).toHaveLength(0);
    });
  }

  it('fields sent back as null (never filled in) do not fail the save and change nothing', async () => {
    const r = await call(onboarding.updateOnboardingHandler, { city: 'Madurai', gstNumber: null, gender: null, hasGst: null, country: null });
    expect(r.status).toBe(200);
    expect(updates).toEqual([{ city: 'Madurai' }]);
  });

  it('the sign-up answers go to the side table, never to the members row', async () => {
    const extras = await import('../../lib/memberProfileExtras.js');
    const answers = { country: 'IN', hasLastName: false, hasBusiness: true, hasGst: false, hasInstagram: true, hasFacebook: false };
    const r = await call(onboarding.updateOnboardingHandler, { city: 'Madurai', ...answers });
    expect(r.status).toBe(200);
    expect(updates).toEqual([{ city: 'Madurai' }]);
    expect(extras.writeProfileExtras).toHaveBeenLastCalledWith(expect.anything(), ME, expect.objectContaining(answers));
  });

  it('a member still cannot change admin-only fields (status, verificationStatus, plan)', async () => {
    member!.verificationStatus = 'verified';
    const r = await call(onboarding.updateOnboardingHandler, {
      businessName: 'Kavi Crafts', verificationStatus: 'awaiting_kyc', status: 'active', membershipPlan: 'premium',
    });
    expect(r.status).toBe(400); // the member schema is strict: admin-only keys are refused, nothing saved
    expect(updates).toHaveLength(0);
    expect(member!.verificationStatus).toBe('verified');
  });
});

describe('POST /api/onboarding/submit', () => {
  it('a verified member finishing the wizard is confirmed as saved — no new review, no admin alert', async () => {
    member!.verificationStatus = 'verified';
    const r = await call(onboarding.submitOnboardingHandler);
    expect(r.status).toBe(200);
    expect(r.body.data.verificationStatus).toBe('verified');
    expect(updates).toHaveLength(0);
    expect(emitted).toHaveLength(0);
  });

  for (const status of ['under_review', 'rejected', null]) {
    it(`cannot submit while ${status ?? 'without an onboarding status'} (unchanged)`, async () => {
      member!.verificationStatus = status;
      const r = await call(onboarding.submitOnboardingHandler);
      expect(r.status).toBe(403);
      expect(updates).toHaveLength(0);
    });
  }

  it('awaiting_kyc with missing required fields is still asked to complete them (unchanged)', async () => {
    const r = await call(onboarding.submitOnboardingHandler);
    expect(r.status).toBe(400);
    expect(updates).toHaveLength(0);
  });

  describe('profile photo is mandatory', () => {
    // Everything an older app version can fill (it never sends hasGst).
    const complete = {
      businessName: 'Kavi Crafts', productServiceType: 'Retail', city: 'Madurai', state: 'Tamil Nadu',
      dob: new Date('1992-04-10'), gender: 'female', pincode: '625001', businessStartedFrom: '2021-01-01', teamSize: '3',
      businessAddress: '2 Temple St', annualTurnover: '0-10L', revenueGoalAfterTbt: '25L', goalAfter90Days: 'Grow sales',
      preferredSessionMode: 'online', marketingChannels: ['None'], hasMarketingTeam: false, hasVideoEditing: false,
      currentChallenges: ['a', 'b', 'c'],
    };

    it('everything complete except the photo → refused with "Profile photo is required.", nothing changes', async () => {
      Object.assign(member!, complete, { profilePhotoUrl: null });
      const r = await call(onboarding.submitOnboardingHandler);
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('Profile photo is required. Please upload your photo before submitting.');
      expect(r.body.data).toMatchObject({ missingFields: ['profilePhotoUrl'], hasProfilePhoto: false });
      expect(updates).toHaveLength(0);
      expect(member!.verificationStatus).toBe('awaiting_kyc');
      expect(emitted).toHaveLength(0);
    });

    it('a blank or non-URL photo value does not count', async () => {
      for (const photo of ['', '   ', 'photo.jpg']) {
        Object.assign(member!, complete, { profilePhotoUrl: photo });
        expect((await call(onboarding.submitOnboardingHandler)).status).toBe(400);
      }
      expect(updates).toHaveLength(0);
    });

    it('other fields missing too → the general message mentions the photo', async () => {
      member!.profilePhotoUrl = null;
      const r = await call(onboarding.submitOnboardingHandler);
      expect(r.status).toBe(400);
      expect(r.body.error).toMatch(/including your profile photo/);
      expect(r.body.data.missingFields[0]).toBe('profilePhotoUrl');
    });

    it('with a saved photo the application goes to review', async () => {
      Object.assign(member!, complete, { profilePhotoUrl: 'https://cdn.example.test/members/m/photo.jpg' });
      const r = await call(onboarding.submitOnboardingHandler);
      expect(r.status).toBe(200);
      expect(member!.verificationStatus).toBe('under_review');
      expect(member!.profilePhotoUrl).toBe('https://cdn.example.test/members/m/photo.jpg'); // untouched
    });

    it('a verified member without a photo is not forced to add one (no new review)', async () => {
      Object.assign(member!, { verificationStatus: 'verified', profilePhotoUrl: null });
      const r = await call(onboarding.submitOnboardingHandler);
      expect(r.status).toBe(200);
      expect(updates).toHaveLength(0);
    });
  });

  describe('web form: the server checks what the website checks', () => {
    const web = {
      businessName: 'Kavi Crafts', productServiceType: 'Retail', city: 'Madurai', state: 'Tamil Nadu',
      dob: new Date('1992-04-10'), gender: 'female', pincode: '625001', businessStartedFrom: '2021-01-01', teamSize: '3',
      businessAddress: '2 Temple St', annualTurnover: '0-10L', revenueGoalAfterTbt: '25L', goalAfter90Days: 'Grow sales',
      preferredSessionMode: 'online', marketingChannels: ['None'], hasMarketingTeam: false, hasVideoEditing: false,
      currentChallenges: ['a', 'b', 'c'], hasGst: false, hasInstagram: false, hasFacebook: false, hasWebsite: false,
      profilePhotoUrl: 'https://cdn.example.test/members/m/photo.jpg', passwordHash: 'hash',
    };
    beforeEach(() => { moduleAccess.value = { selectable: [], selection: null, selectionRequired: false }; });

    it('a complete web profile goes to review', async () => {
      Object.assign(member!, web);
      expect((await call(onboarding.submitOnboardingHandler)).status).toBe(200);
      expect(member!.verificationStatus).toBe('under_review');
    });

    it('no password yet → refused', async () => {
      Object.assign(member!, web, { passwordHash: null });
      const r = await call(onboarding.submitOnboardingHandler);
      expect(r.status).toBe(400);
      expect(r.body.data.missingFields).toEqual(['password']);
      expect(updates).toHaveLength(0);
    });

    it('mentorship modules not chosen → refused', async () => {
      moduleAccess.value = { selectable: ['Product'], selection: null, selectionRequired: true };
      Object.assign(member!, web);
      const r = await call(onboarding.submitOnboardingHandler);
      expect(r.status).toBe(400);
      expect(r.body.data.missingFields).toEqual(['mentorshipModules']);
    });

    it('website answered Yes without its details, or a bad pincode → refused', async () => {
      Object.assign(member!, web, { hasWebsite: true, weeklyWebsiteOrders: 2, pincode: '12345' });
      const r = await call(onboarding.submitOnboardingHandler);
      expect(r.status).toBe(400);
      expect(r.body.data.missingFields).toEqual(['websiteUrl', 'domainHostingDetails', 'pincode']);
    });
  });
});
