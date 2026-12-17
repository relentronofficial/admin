import { describe, expect, it } from 'vitest';
import { istDay, MIN_GAP_MINUTES, needsOnboardingReminder, reminderDue, reminderItems, REMINDERS_PER_DAY } from './onboardingReminder.js';

describe('needsOnboardingReminder', () => {
  it('reminds until the form is submitted', () => {
    expect(needsOnboardingReminder({ status: 'pending', verificationStatus: 'awaiting_kyc' })).toBe(true);
    expect(needsOnboardingReminder({ status: 'active', verificationStatus: 'awaiting_kyc' })).toBe(true);
    expect(needsOnboardingReminder({ status: 'pending', verificationStatus: 'changes_requested' })).toBe(true);
  });
  it('stops once submitted, verified or rejected, and never for blocked accounts', () => {
    for (const v of ['under_review', 'verified', 'rejected']) expect(needsOnboardingReminder({ status: 'pending', verificationStatus: v })).toBe(false);
    for (const s of ['inactive', 'suspended', 'paused']) expect(needsOnboardingReminder({ status: s, verificationStatus: 'awaiting_kyc' })).toBe(false);
    expect(needsOnboardingReminder(null)).toBe(false);
  });
});

describe('reminderDue', () => {
  const now = new Date('2026-12-17T06:00:00Z');
  it(`at most ${REMINDERS_PER_DAY} a day, at least ${MIN_GAP_MINUTES} minutes apart`, () => {
    expect(reminderDue({ shownToday: 0, lastShownAt: null, now })).toBe(true);
    expect(reminderDue({ shownToday: 2, lastShownAt: new Date(now.getTime() - (MIN_GAP_MINUTES - 1) * 60_000), now })).toBe(false);
    expect(reminderDue({ shownToday: 2, lastShownAt: new Date(now.getTime() - MIN_GAP_MINUTES * 60_000), now })).toBe(true);
    expect(reminderDue({ shownToday: REMINDERS_PER_DAY, lastShownAt: null, now })).toBe(false);
  });
});

describe('istDay', () => {
  it('rolls over at IST midnight, not UTC', () => {
    expect(istDay(new Date('2026-12-17T18:29:00Z'))).toBe('2026-12-17');
    expect(istDay(new Date('2026-12-17T18:31:00Z'))).toBe('2026-12-18');
  });
});

describe('reminderItems', () => {
  it('groups missing fields into a short list, plus document and videos', () => {
    expect(reminderItems({ missingFields: ['profilePhotoUrl', 'city', 'pincode', 'businessName', 'teamSize'], hasDocument: false, unwatchedVideoSteps: ['intro'] }))
      .toEqual(['Profile photo', 'Location (state, city, pincode)', 'Business details', 'ID document (KYC)', 'Onboarding videos']);
  });
  it('everything filled but not sent: asks to submit', () => {
    expect(reminderItems({ missingFields: [], hasDocument: true, unwatchedVideoSteps: [] })).toEqual(['Submit your form for review']);
    expect(reminderItems({ missingFields: [], hasDocument: true, unwatchedVideoSteps: [] }, 'changes_requested')).toEqual(['Re-submit your form for review']);
  });
});
