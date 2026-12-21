import { describe, expect, it } from 'vitest';
import { isCourseOnlyMember, isMentorshipMember, keepsCourseAccess, isPlatformMember, needsZrmAttendance, zrmAttendedAllDays } from './homeMember.js';

describe('isPlatformMember', () => {
  it('counts approved members, also older ones who never submitted the form', () => {
    expect(isPlatformMember({ status: 'active', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null })).toBe(true);
    expect(isPlatformMember({ status: 'active', verificationStatus: 'verified' })).toBe(true);
  });
  it('counts a pending member once the onboarding form is submitted', () => {
    expect(isPlatformMember({ status: 'pending', verificationStatus: 'under_review' })).toBe(true);
    expect(isPlatformMember({ status: 'pending', verificationStatus: 'changes_requested' })).toBe(true);
    expect(isPlatformMember({ status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: '2026-12-01T00:00:00Z' })).toBe(true);
  });
  it('does not count someone who has not submitted the form, nobody, or a blocked account', () => {
    expect(isPlatformMember({ status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null })).toBe(false);
    expect(isPlatformMember({ status: 'pending', verificationStatus: 'rejected' })).toBe(false);
    expect(isPlatformMember(null)).toBe(false);
    expect(isPlatformMember({ status: 'suspended', verificationStatus: 'verified' })).toBe(false);
  });
});

describe('isCourseOnlyMember', () => {
  const fresh = { status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null, signupSource: 'home' };
  it('is true for an account the /home sign-in created, until something opens Mentorship', () => {
    expect(isCourseOnlyMember(fresh)).toBe(true);
  });
  it('stays true after the onboarding form is submitted (that alone does not open Mentorship)', () => {
    expect(isCourseOnlyMember({ ...fresh, verificationStatus: 'under_review', onboardingSubmittedAt: '2026-12-01T00:00:00Z' })).toBe(true);
  });
  it('is false once they attended all 3 ZRM days, get a batch, or are approved', () => {
    expect(isCourseOnlyMember({ ...fresh, zrmAttended: true })).toBe(false);
    expect(isCourseOnlyMember({ ...fresh, batchId: 'b1' })).toBe(false);
    expect(isCourseOnlyMember({ ...fresh, status: 'active' })).toBe(false);
  });
  it('is false for every other account, and for nobody', () => {
    expect(isCourseOnlyMember({ ...fresh, signupSource: null })).toBe(false);
    expect(isCourseOnlyMember({ status: 'pending' })).toBe(false);
    expect(isCourseOnlyMember(null)).toBe(false);
  });
});

describe('needsZrmAttendance', () => {
  it('only asks for /home accounts that nothing else has opened yet', () => {
    expect(needsZrmAttendance({ signupSource: 'home', status: 'pending', batchId: null })).toBe(true);
    expect(needsZrmAttendance({ signupSource: 'home', status: 'active' })).toBe(false);
    expect(needsZrmAttendance({ signupSource: 'home', status: 'pending', batchId: 'b1' })).toBe(false);
    expect(needsZrmAttendance({ signupSource: null, status: 'pending' })).toBe(false);
    expect(needsZrmAttendance(null)).toBe(false);
  });
});

describe('zrmAttendedAllDays', () => {
  it('asks the database with every form of the number and the day count', async () => {
    const calls: any[] = [];
    const db = { $queryRawUnsafe: async (...a: any[]) => { calls.push(a); return [{ '?column?': 1 }]; } };
    expect(await zrmAttendedAllDays(db, ['+919876543210', '9876543210'])).toBe(true);
    expect(calls[0][0]).toContain("p.answer = 'yes' OR p.verified");
    expect(calls[0][1]).toEqual(['+919876543210', '9876543210']);
    expect(calls[0][2]).toBe(3);
  });
  it('is false with no rows, and without asking when there is no number', async () => {
    let asked = 0;
    const db = { $queryRawUnsafe: async () => { asked++; return []; } };
    expect(await zrmAttendedAllDays(db, ['+919876543210'])).toBe(false);
    expect(await zrmAttendedAllDays(db, [])).toBe(false);
    expect(asked).toBe(1);
  });
});

describe('isMentorshipMember', () => {
  it('is true only when the member has a batch', () => {
    expect(isMentorshipMember({ batchId: 'b1' })).toBe(true);
    expect(isMentorshipMember({ batchId: null })).toBe(false);
    expect(isMentorshipMember({})).toBe(false);
    expect(isMentorshipMember(null)).toBe(false);
  });
});

describe('keepsCourseAccess', () => {
  it('a /home user who signed up as a member keeps courses while pending', () => {
    expect(keepsCourseAccess({ signupSource: 'home_signup', status: 'pending' })).toBe(true);
  });
  it('ends once approved or blocked, and never applies to other accounts', () => {
    expect(keepsCourseAccess({ signupSource: 'home_signup', status: 'active' })).toBe(false);
    expect(keepsCourseAccess({ signupSource: 'home_signup', status: 'suspended' })).toBe(false);
    expect(keepsCourseAccess({ signupSource: 'home', status: 'pending' })).toBe(false);
    expect(keepsCourseAccess({ signupSource: null, status: 'pending' })).toBe(false);
    expect(keepsCourseAccess(null)).toBe(false);
  });
});
