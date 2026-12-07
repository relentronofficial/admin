import { describe, expect, it } from 'vitest';
import { isCourseOnlyMember, isMentorshipMember, isPlatformMember } from './homeMember.js';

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
  const fresh = { status: 'pending', verificationStatus: 'awaiting_kyc', onboardingSubmittedAt: null };
  it('is true for an account the /home sign-in created that is not yet a platform member', () => {
    expect(isCourseOnlyMember({ ...fresh, signupSource: 'home' })).toBe(true);
  });
  it('is false once that account is approved or submits onboarding', () => {
    expect(isCourseOnlyMember({ ...fresh, status: 'active', signupSource: 'home' })).toBe(false);
    expect(isCourseOnlyMember({ ...fresh, verificationStatus: 'under_review', signupSource: 'home' })).toBe(false);
  });
  it('is false for a /home account an admin put in a mentorship batch', () => {
    expect(isCourseOnlyMember({ ...fresh, signupSource: 'home', batchId: 'b1' })).toBe(false);
  });
  it('is false for every other account, and for nobody', () => {
    expect(isCourseOnlyMember({ ...fresh, signupSource: null })).toBe(false);
    expect(isCourseOnlyMember({ ...fresh })).toBe(false);
    expect(isCourseOnlyMember(null)).toBe(false);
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
