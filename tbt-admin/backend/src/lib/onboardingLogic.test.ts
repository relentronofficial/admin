import { describe, expect, it } from 'vitest';

import {
  approvalKeepsOnboardingOpen,
  approvalMissingProfilePhoto,
  canApproveMember,
  canEditOnboarding,
  canReviewOnboarding,
  canSubmitOnboarding,
  checkOnboardingReadyToSubmit,
  missingFullProfileFields,
  detectProfilePhotoType,
  hasProfilePhoto,
  invalidProfileFields,
  MAX_PROFILE_PHOTO_BYTES,
  mentorshipChoiceMissing,
  REQUIRED_ONBOARDING_FIELDS,
  validateProfilePhotoUpload,
} from './onboardingLogic.js';

const TODAY = new Date('2026-12-25T00:00:00Z');

/** Every field an older app version (no "I don't have one" answers) can fill. */
const APP_COMPLETE: Record<string, unknown> = {
  profilePhotoUrl: 'https://cdn.example.com/members/m1/photo.jpg', firstName: 'Priya', lastName: 'Kumar',
  dob: new Date('1990-01-01'), gender: 'female', state: 'Tamil Nadu', city: 'Chennai', pincode: '600001',
  businessName: 'Priya Textiles', productServiceType: 'Retail', businessStartedFrom: '2020-01-01', teamSize: '5',
  businessAddress: '1 Main Road', annualTurnover: '0-10L', revenueGoalAfterTbt: '50L', goalAfter90Days: 'Grow',
  preferredSessionMode: 'online', marketingChannels: ['SEO'], marketingChannelName: 'Blog',
  hasMarketingTeam: false, hasVideoEditing: false, currentChallenges: ['a', 'b', 'c'],
};

describe('canEditOnboarding / canSubmitOnboarding', () => {
  it('allows editing/submitting while awaiting_kyc', () => {
    expect(canEditOnboarding('awaiting_kyc')).toBe(true);
    expect(canSubmitOnboarding('awaiting_kyc')).toBe(true);
  });

  it('allows editing/submitting after changes_requested', () => {
    expect(canEditOnboarding('changes_requested')).toBe(true);
    expect(canSubmitOnboarding('changes_requested')).toBe(true);
  });

  it('blocks editing/submitting while under_review', () => {
    expect(canEditOnboarding('under_review')).toBe(false);
    expect(canSubmitOnboarding('under_review')).toBe(false);
  });

  it('a verified member may edit their details, but not submit for review again', () => {
    expect(canEditOnboarding('verified')).toBe(true);
    expect(canSubmitOnboarding('verified')).toBe(false);
  });

  it('a member without an onboarding status (e.g. admin-created) may edit, not submit', () => {
    expect(canEditOnboarding(null)).toBe(true);
    expect(canEditOnboarding(undefined)).toBe(true);
    expect(canSubmitOnboarding(null)).toBe(false);
  });

  it('blocks editing/submitting once rejected', () => {
    expect(canEditOnboarding('rejected')).toBe(false);
    expect(canSubmitOnboarding('rejected')).toBe(false);
  });
});

describe('canReviewOnboarding', () => {
  it('only allows admin reject/request-changes while under_review', () => {
    expect(canReviewOnboarding('under_review')).toBe(true);
    expect(canReviewOnboarding('awaiting_kyc')).toBe(false);
    expect(canReviewOnboarding('changes_requested')).toBe(false);
    expect(canReviewOnboarding('verified')).toBe(false);
    expect(canReviewOnboarding('rejected')).toBe(false);
  });
});

describe('canApproveMember', () => {
  it('allows approving any pending member regardless of createdBy or verificationStatus', () => {
    expect(canApproveMember({ status: 'pending', createdBy: 'admin-1', verificationStatus: 'awaiting_kyc' })).toBe(true);
    expect(canApproveMember({ status: 'pending', createdBy: 'admin-1', verificationStatus: 'under_review' })).toBe(true);
    expect(canApproveMember({ status: 'pending', createdBy: null, verificationStatus: 'under_review' })).toBe(true);
    expect(canApproveMember({ status: 'pending', createdBy: null, verificationStatus: 'awaiting_kyc' })).toBe(true);
    expect(canApproveMember({ status: 'pending', createdBy: null, verificationStatus: 'changes_requested' })).toBe(true);
  });

  it('never allows approving a member that is not pending, except an active one whose form awaits review', () => {
    expect(canApproveMember({ status: 'active', createdBy: null, verificationStatus: 'under_review' })).toBe(true);
    expect(canApproveMember({ status: 'active', createdBy: null, verificationStatus: 'awaiting_kyc' })).toBe(false);
    expect(canApproveMember({ status: 'active', createdBy: null, verificationStatus: 'verified' })).toBe(false);
    expect(canApproveMember({ status: 'suspended', createdBy: 'admin-1', verificationStatus: 'awaiting_kyc' })).toBe(false);
    expect(canApproveMember({ status: 'suspended', createdBy: null, verificationStatus: 'under_review' })).toBe(false);
  });
});

describe('approvalKeepsOnboardingOpen', () => {
  it('only for a self-registered member who never submitted the form', () => {
    expect(approvalKeepsOnboardingOpen({ createdBy: null, verificationStatus: 'awaiting_kyc' })).toBe(true);
    for (const v of ['under_review', 'changes_requested', 'verified', 'rejected'] as const) {
      expect(approvalKeepsOnboardingOpen({ createdBy: null, verificationStatus: v })).toBe(false);
    }
    expect(approvalKeepsOnboardingOpen({ createdBy: 'admin-1', verificationStatus: 'awaiting_kyc' })).toBe(false);
  });
});

describe('checkOnboardingReadyToSubmit', () => {
  const completeProfile = APP_COMPLETE;

  it('is valid when every required field and the photo are present and at least one document exists', () => {
    const result = checkOnboardingReadyToSubmit(completeProfile, 1);
    expect(result).toEqual({ valid: true, missingFields: [], hasDocument: true, hasProfilePhoto: true, unwatchedVideoSteps: [] });
  });

  it('lists every missing required field, photo first', () => {
    const result = checkOnboardingReadyToSubmit({ firstName: 'Priya', lastName: 'K' }, 1);
    expect(result.valid).toBe(false);
    expect(result.missingFields[0]).toBe('profilePhotoUrl');
    expect(result.missingFields).toEqual(expect.arrayContaining(['dob', 'gender', 'pincode', 'businessName', 'productServiceType', 'city', 'state', 'currentChallenges']));
  });

  it('is invalid without a profile photo even when everything else is complete', () => {
    for (const photo of [undefined, null, '', '   ', 'not-a-url', 'javascript:alert(1)']) {
      const result = checkOnboardingReadyToSubmit({ ...completeProfile, profilePhotoUrl: photo }, 1);
      expect(result.valid).toBe(false);
      expect(result.hasProfilePhoto).toBe(false);
      expect(result.missingFields).toEqual(['profilePhotoUrl']);
    }
  });

  it('treats empty string the same as missing, not as provided', () => {
    const result = checkOnboardingReadyToSubmit({ ...completeProfile, city: '' }, 1);
    expect(result.valid).toBe(false);
    expect(result.missingFields).toEqual(['city']);
  });

  it('is invalid with zero documents even when every field is filled', () => {
    const result = checkOnboardingReadyToSubmit(completeProfile, 0);
    expect(result.valid).toBe(false);
    expect(result.hasDocument).toBe(false);
    expect(result.missingFields).toEqual([]);
  });

  it('is invalid when required video steps have not been watched', () => {
    const profile = { ...completeProfile, watchedVideoSteps: ['intro_welcome_video'] };
    const result = checkOnboardingReadyToSubmit(profile, 1, ['intro_welcome_video', 'mentorship_comparison']);
    expect(result.valid).toBe(false);
    expect(result.unwatchedVideoSteps).toEqual(['mentorship_comparison']);
  });

  it('is valid when all required video steps have been watched', () => {
    const profile = { ...completeProfile, watchedVideoSteps: ['intro_welcome_video', 'mentorship_comparison'] };
    const result = checkOnboardingReadyToSubmit(profile, 1, ['intro_welcome_video', 'mentorship_comparison']);
    expect(result.valid).toBe(true);
    expect(result.unwatchedVideoSteps).toEqual([]);
  });

  it('treats missing watchedVideoSteps as none watched', () => {
    const result = checkOnboardingReadyToSubmit(completeProfile, 1, ['intro_welcome_video']);
    expect(result.valid).toBe(false);
    expect(result.unwatchedVideoSteps).toEqual(['intro_welcome_video']);
  });

  it('required field list matches the documented minimal set', () => {
    expect(REQUIRED_ONBOARDING_FIELDS).toEqual(['firstName', 'businessName', 'productServiceType', 'city', 'state']);
  });
});

describe('profile photo (mandatory in onboarding)', () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0]);
  const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

  it('hasProfilePhoto accepts only an http(s) URL', () => {
    expect(hasProfilePhoto('https://cdn.example.com/a.jpg')).toBe(true);
    expect(hasProfilePhoto('  http://x.y/z.png  ')).toBe(true);
    for (const v of [undefined, null, '', '  ', 'a.jpg', 'ftp://x/y', 'data:image/png;base64,xx', 42]) expect(hasProfilePhoto(v)).toBe(false);
  });

  it('detects JPEG / PNG / GIF / WebP from the bytes, and nothing else', () => {
    expect(detectProfilePhotoType(jpeg)).toBe('jpeg');
    expect(detectProfilePhotoType(png)).toBe('png');
    expect(detectProfilePhotoType(gif)).toBe('gif');
    expect(detectProfilePhotoType(webp)).toBe('webp');
    expect(detectProfilePhotoType(new TextEncoder().encode('%PDF-1.7 not an image'))).toBeNull();
    expect(detectProfilePhotoType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectProfilePhotoType(new Uint8Array(0))).toBeNull();
  });

  it('upload validation refuses empty, oversized and non-image files', () => {
    expect(validateProfilePhotoUpload(jpeg)).toBeNull();
    expect(validateProfilePhotoUpload(null)?.status).toBe(400);
    expect(validateProfilePhotoUpload(new Uint8Array(0))?.error).toBe('No file received');
    const big = new Uint8Array(MAX_PROFILE_PHOTO_BYTES + 1); big.set(jpeg);
    expect(validateProfilePhotoUpload(big)?.status).toBe(413);
    expect(validateProfilePhotoUpload(new TextEncoder().encode('hello'))?.error).toMatch(/not a valid image/);
  });

  it('approval of a self-registered member needs a photo (saved or supplied); admin-created members are unaffected', () => {
    expect(approvalMissingProfilePhoto({ createdBy: null, profilePhotoUrl: null })).toBe(true);
    expect(approvalMissingProfilePhoto({ createdBy: null, profilePhotoUrl: '' })).toBe(true);
    expect(approvalMissingProfilePhoto({ createdBy: null, profilePhotoUrl: 'https://cdn/x.jpg' })).toBe(false);
    expect(approvalMissingProfilePhoto({ createdBy: null, profilePhotoUrl: null, suppliedPhotoUrl: 'https://cdn/y.jpg' })).toBe(false);
    expect(approvalMissingProfilePhoto({ createdBy: 'admin-1', profilePhotoUrl: null })).toBe(false);
  });
});

describe('full required list (form with the "I don\'t have one" choices)', () => {
  const FULL: Record<string, unknown> = {
    profilePhotoUrl: 'https://cdn.example.com/p.jpg', firstName: 'Asha', lastName: 'Kumar', dob: new Date('1990-01-01'), gender: 'female',
    state: 'Tamil Nadu', city: 'Chennai', pincode: '600001', businessName: 'Asha Foods', productServiceType: 'Product-based',
    businessStartedFrom: '2020-01-01', teamSize: '5', businessAddress: '1 Main Road', annualTurnover: '0-10L',
    revenueGoalAfterTbt: '50L', goalAfter90Days: 'Grow', preferredSessionMode: 'online',
    instagramLink: '@asha', instagramStats: '1k', facebookStats: '500', marketingChannels: ['SEO'], marketingChannelName: 'Blog',
    hasMarketingTeam: false, hasVideoEditing: false, hasWebsite: true, weeklyWebsiteOrders: 0,
    websiteUrl: 'https://ashafoods.in', domainHostingDetails: 'GoDaddy', hasGst: true, gstNumber: '33ABCDE1234F1Z5', currentChallenges: ['a', 'b', 'c'],
  };
  const missing = (over: object) => missingFullProfileFields({ ...FULL, ...over });

  it('a complete profile is ready', () => {
    expect(missing({})).toEqual([]);
    expect(checkOnboardingReadyToSubmit(FULL, 1).valid).toBe(true);
  });

  it('each field is required, whitespace counts as empty', () => {
    for (const k of ['lastName', 'dob', 'pincode', 'businessAddress', 'teamSize', 'instagramLink', 'facebookStats', 'annualTurnover', 'marketingChannelName']) {
      expect(missing({ [k]: k === 'dob' ? null : '  ' })).toEqual([k]);
    }
    expect(missing({ currentChallenges: ['a', '', 'c'] })).toEqual(['currentChallenges']);
    expect(missing({ marketingChannels: [], marketingChannelName: '' })).toEqual(['marketingChannels']);
  });

  it('GST: required and valid, unless the member said they have none', () => {
    expect(missing({ gstNumber: '' })).toEqual(['gstNumber']);
    expect(missing({ gstNumber: '12345' })).toEqual(['gstNumber']);
    expect(missing({ gstNumber: '', hasGst: false })).toEqual([]);
  });

  it('no last name, Instagram, Facebook or business: only their own fields are exempt', () => {
    expect(missing({ lastName: null, hasLastName: false })).toEqual([]);
    expect(missing({ instagramLink: '', instagramStats: '', hasInstagram: false })).toEqual([]);
    expect(missing({ facebookStats: '', hasFacebook: false })).toEqual([]);
    const noBusiness = { hasBusiness: false, businessName: null, businessStartedFrom: null, teamSize: null, businessAddress: null, annualTurnover: null, gstNumber: null, hasGst: false };
    expect(missing(noBusiness)).toEqual([]);
    expect(missing({ ...noBusiness, productServiceType: '' })).toEqual(['productServiceType']);
  });

  it('app versions that never asked about GST: every field they show, but not GST, Instagram, Facebook or website', () => {
    const app = { ...APP_COMPLETE, hasGst: null };
    expect(checkOnboardingReadyToSubmit(app, 1).valid).toBe(true);
    // The old 5-field minimum is no longer enough.
    const minimal = { profilePhotoUrl: FULL.profilePhotoUrl, firstName: 'A', businessName: 'B', productServiceType: 'Coaching', city: 'C', state: 'S' };
    expect(checkOnboardingReadyToSubmit(minimal, 1).missingFields).toEqual(expect.arrayContaining(['lastName', 'dob', 'gender', 'pincode', 'goalAfter90Days']));
    for (const k of ['dob', 'pincode', 'teamSize', 'goalAfter90Days', 'preferredSessionMode']) {
      expect(checkOnboardingReadyToSubmit({ ...app, [k]: '' }, 1).missingFields).toEqual([k]);
    }
    // No-business members are not stuck on business fields.
    const noBusiness = { ...app, hasBusiness: false, businessName: null, businessStartedFrom: null, teamSize: null, businessAddress: null, annualTurnover: null };
    expect(checkOnboardingReadyToSubmit(noBusiness, 1).valid).toBe(true);
  });

  it('website answered Yes: URL (valid) and domain & hosting details are required', () => {
    expect(missing({ websiteUrl: '' })).toEqual(['websiteUrl']);
    expect(missing({ websiteUrl: 'not a site' })).toEqual(['websiteUrl']);
    expect(missing({ domainHostingDetails: ' ' })).toEqual(['domainHostingDetails']);
    expect(missing({ hasWebsite: false, websiteUrl: '', domainHostingDetails: '', weeklyWebsiteOrders: null })).toEqual([]);
    expect(missing({ hasWebsite: null })).toEqual(['hasWebsite']);
  });

  it('mentorship choice and password: required from the web form, not from older app versions', () => {
    const gates = { mentorshipMissing: true, passwordMissing: true };
    expect(checkOnboardingReadyToSubmit(FULL, 1, [], gates).missingFields).toEqual(['mentorshipModules', 'password']);
    expect(checkOnboardingReadyToSubmit(FULL, 1, [], {}).valid).toBe(true);
    expect(checkOnboardingReadyToSubmit({ ...APP_COMPLETE }, 1, [], gates).valid).toBe(true);
  });
});

describe('invalidProfileFields (same formats as the web form)', () => {
  const bad = (over: object) => invalidProfileFields({ ...APP_COMPLETE, ...over }, TODAY);

  it('a valid profile has none', () => expect(bad({})).toEqual([]));

  it('date of birth: a real date, not in the future, age 16–100', () => {
    for (const dob of ['2027-01-01', 'yesterday', '2015-06-01', '1900-01-01', new Date('nope')]) expect(bad({ dob })).toEqual(['dob']);
    expect(bad({ dob: '2010-12-25' })).toEqual([]);
    expect(bad({ dob: '2010-12-26' })).toEqual(['dob']);
  });

  it('pincode: 6 digits in India, a postal code elsewhere', () => {
    for (const pincode of ['60001', '060001', '6000012', 'ABCDEF']) expect(bad({ pincode })).toEqual(['pincode']);
    expect(bad({ pincode: 'SW1A 1AA', country: 'GB' })).toEqual([]);
    expect(bad({ pincode: '!', country: 'GB' })).toEqual(['pincode']);
  });

  it('business start date cannot be in the future (ignored without a business)', () => {
    expect(bad({ businessStartedFrom: '2027-03-01' })).toEqual(['businessStartedFrom']);
    expect(bad({ businessStartedFrom: '2027-03-01', hasBusiness: false })).toEqual([]);
    expect(bad({ businessStartedFrom: '3 years' })).toEqual([]);
  });

  it('a refused value counts as missing on submit', () => {
    expect(checkOnboardingReadyToSubmit({ ...APP_COMPLETE, pincode: '123' }, 1, [], { today: TODAY }).missingFields).toEqual(['pincode']);
  });
});

describe('mentorshipChoiceMissing', () => {
  it('due when there is something to choose and no usable choice', () => {
    expect(mentorshipChoiceMissing({ selectable: ['Product'], selection: null, selectionRequired: false })).toBe(true);
    expect(mentorshipChoiceMissing({ selectable: ['Product'], selection: [], selectionRequired: true })).toBe(true);
    expect(mentorshipChoiceMissing({ selectable: ['Product'], selection: ['Product'], selectionRequired: false })).toBe(false);
    expect(mentorshipChoiceMissing({ selectable: [], selection: null, selectionRequired: false })).toBe(false);
  });
});
