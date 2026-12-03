import { describe, expect, it } from 'vitest';
import { isPlatformMember } from './homeMember.js';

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
