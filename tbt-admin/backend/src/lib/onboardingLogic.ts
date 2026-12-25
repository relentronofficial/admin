// Pure state-machine + validation helpers for self-onboarding. Deliberately
// zero imports of anything that touches config/env.ts or Prisma at module
// scope, so this file can be unit-tested with no .env / database present —
// see onboardingLogic.test.ts. DB orchestration lives in modules/onboarding/.
// Design reference: SELF_ONBOARDING_SPECKIT.md §6, §11.

export type VerificationStatus = 'awaiting_kyc' | 'under_review' | 'verified' | 'rejected' | 'changes_requested';

/** A member may edit their own onboarding details (profile, photo, documents)
 * whenever the wizard shows them the form: before submitting, after admin
 * sent it back for changes, once verified, and when no onboarding status was
 * ever set (e.g. an admin-created account). Not while under review (admin is
 * looking at it) or after rejection — the wizard shows those screens instead. */
export function canEditOnboarding(verificationStatus: VerificationStatus | null | undefined): boolean {
  return verificationStatus !== 'under_review' && verificationStatus !== 'rejected';
}

/** Submitting for review stays limited to an application that is not yet in
 * (or back from) review: before the first submit, or after changes were
 * requested. A verified member's edits are saved without a new review. */
export function canSubmitOnboarding(verificationStatus: VerificationStatus | null | undefined): boolean {
  return verificationStatus === 'awaiting_kyc' || verificationStatus === 'changes_requested';
}

/** Admin reject / request-changes both require the application to actually
 * be sitting in the review queue. */
export function canReviewOnboarding(verificationStatus: VerificationStatus): boolean {
  return verificationStatus === 'under_review';
}

/** Approve is the one action with two independent paths:
 *  - an admin-direct-created member (createdBy !== null) never went through
 *    self-onboarding at all, so the existing "create then immediately
 *    approve" workflow must keep working regardless of verificationStatus.
 *  - a self-signed-up member (createdBy === null) must have actually
 *    submitted the wizard (verificationStatus === 'under_review') before an
 *    admin can approve them.
 * Both paths additionally require status === 'pending' (an already-active,
 * suspended, etc. member can't be re-approved). */
export function canApproveMember(params: {
  status: string;
  createdBy: string | null;
  verificationStatus: VerificationStatus;
}): boolean {
  // Any pending member can be approved by admin — whether admin-created or
  // self-registered. The KYC wizard is a helpful step but not a hard gate;
  // the admin is the final authority on approval. A member already activated
  // without the form (approvalKeepsOnboardingOpen) who has since submitted it
  // can be approved too, which completes their onboarding.
  return params.status === 'pending' || (params.status === 'active' && params.verificationStatus === 'under_review');
}

/**
 * Approving a self-registered member who never submitted the onboarding form
 * (still `awaiting_kyc`) activates their account but does NOT complete
 * onboarding: they are still asked to fill the form, and an admin reviews it
 * when they submit. Before, approval marked such members verified with an
 * empty profile. Admin-created members are unaffected.
 */
export function approvalKeepsOnboardingOpen(params: { createdBy: string | null; verificationStatus: VerificationStatus }): boolean {
  return !params.createdBy && params.verificationStatus === 'awaiting_kyc';
}

/** Minimal required fields to submit — deliberately smaller than the full
 * ~25-field admin form (see SELF_ONBOARDING_SPECKIT.md §11 item 1). */
export const REQUIRED_ONBOARDING_FIELDS = ['firstName', 'businessName', 'productServiceType', 'city', 'state'] as const;

const GST_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export interface FullProfileOptions {
  /**
   * An app version without the "I don't have one" answers (it never sends
   * hasGst). Fields that need such an answer — GST, Instagram, Facebook and
   * website — are optional for it; everything else it shows is required.
   */
  legacyClient?: boolean;
  today?: Date;
}

const PINCODE_RE = /^[1-9]\d{5}$/;
const POSTAL_RE = /^[A-Z0-9][A-Z0-9 -]{1,11}$/i;
const WEBSITE_RE = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;
export const ONBOARDING_MIN_AGE = 16;

function ageOn(dob: Date, today: Date): number {
  let age = today.getUTCFullYear() - dob.getUTCFullYear();
  const m = today.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

/** A date of birth as the form stores it (Date or "YYYY-MM-DD…"), or null. */
function asDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v !== 'string' || !v.trim()) return null;
  const d = new Date(v.trim().slice(0, 10));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Filled fields whose value the web form would refuse (same rules as profileValidation.ts). */
export function invalidProfileFields(p: Record<string, unknown>, today = new Date()): string[] {
  const bad: string[] = [];
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string).trim() : '');
  if (!isBlank(p.dob)) {
    const d = asDate(p.dob);
    if (!d || d > today) bad.push('dob');
    else {
      const age = ageOn(d, today);
      if (age < ONBOARDING_MIN_AGE || age > 100) bad.push('dob');
    }
  }
  const pin = str('pincode');
  if (pin) {
    const country = str('country').toUpperCase();
    const india = !country || country === 'IN';
    if (!(india ? PINCODE_RE : POSTAL_RE).test(pin)) bad.push('pincode');
  }
  const started = str('businessStartedFrom');
  if (p.hasBusiness !== false && started && ISO_DATE_RE.test(started)) {
    const d = new Date(started.slice(0, 10));
    if (!Number.isNaN(d.getTime()) && d > today) bad.push('businessStartedFrom');
  }
  return bad;
}

/** Fields still missing (or refused) from the full wizard form. Same rules as
 * the web form (tbt-user-web lib/onboarding/profileValidation.ts): everything is
 * required unless the member said they don't have it. */
export function missingFullProfileFields(p: Record<string, unknown>, opts: FullProfileOptions = {}): string[] {
  const legacy = !!opts.legacyClient;
  const blank = (k: string) => isBlank(typeof p[k] === 'string' ? (p[k] as string).trim() : p[k]);
  const list = (k: string) => (Array.isArray(p[k]) ? (p[k] as unknown[]) : []).filter((v) => !isBlank(v));
  const channels = list('marketingChannels');
  const business = p.hasBusiness !== false;
  const required = [
    'firstName', ...(p.hasLastName === false ? [] : ['lastName']), 'dob', 'gender', 'state', 'city', 'pincode',
    'productServiceType', 'revenueGoalAfterTbt', 'goalAfter90Days', 'preferredSessionMode',
    ...(business ? ['businessName', 'businessStartedFrom', 'teamSize', 'businessAddress', 'annualTurnover'] : []),
    ...(legacy ? [] : [
      'hasWebsite',
      ...(p.hasWebsite === true ? ['weeklyWebsiteOrders', 'websiteUrl', 'domainHostingDetails'] : []),
      ...(p.hasInstagram === false ? [] : ['instagramLink', 'instagramStats']),
      ...(p.hasFacebook === false ? [] : ['facebookStats']),
    ]),
    ...(channels.some((c) => c !== 'None') ? ['marketingChannelName'] : []),
    'hasMarketingTeam', ...(p.hasMarketingTeam === true ? ['marketingTeamDetails'] : []),
    'hasVideoEditing', ...(p.hasVideoEditing === true ? ['videoEditingDetails'] : []),
  ];
  const missing = required.filter(blank);
  if (channels.length === 0) missing.push('marketingChannels');
  if (!legacy && business && p.hasGst !== false && !GST_RE.test(String(p.gstNumber ?? '').replace(/\s+/g, '').toUpperCase())) missing.push('gstNumber');
  if (list('currentChallenges').length < 3) missing.push('currentChallenges');
  if (!legacy && p.hasWebsite === true && !missing.includes('websiteUrl') && !WEBSITE_RE.test(String(p.websiteUrl).trim())) {
    missing.push('websiteUrl');
  }
  for (const f of invalidProfileFields(p, opts.today)) if (!missing.includes(f)) missing.push(f);
  return missing;
}

/** Steps outside the profile fields that the web form also requires before submitting. */
export interface SubmitGates {
  /** The member must choose mentorship modules and hasn't (mentorshipModules.ts selection). */
  mentorshipMissing?: boolean;
  /** The member has no password yet (members.password_hash is null). */
  passwordMissing?: boolean;
  today?: Date;
}

/** Same rule as the web wizard: a choice is due when there is something to
 * choose from and no usable choice was made. */
export function mentorshipChoiceMissing(access: { selectable: string[]; selection: string[] | null; selectionRequired: boolean }): boolean {
  return access.selectable.length > 0 && (access.selection === null || access.selectionRequired);
}

export interface OnboardingReadyCheck {
  valid: boolean;
  /** Includes 'profilePhotoUrl' (first) when the photo is missing. */
  missingFields: string[];
  hasDocument: boolean;
  hasProfilePhoto: boolean;
  unwatchedVideoSteps: string[];
}

// ── Profile photo (mandatory in the onboarding flow) ─────────────────────────

export const PROFILE_PHOTO_REQUIRED_MESSAGE = 'Profile photo is required.';
/** Largest profile photo the member upload endpoint accepts. */
export const MAX_PROFILE_PHOTO_BYTES = 10 * 1024 * 1024;

/** A saved photo is a non-empty http(s) URL (what the upload endpoints store). */
export function hasProfilePhoto(url: unknown): boolean {
  return typeof url === 'string' && /^https?:\/\/\S+$/i.test(url.trim());
}

export type ProfilePhotoType = 'jpeg' | 'png' | 'webp' | 'gif';

/** The image type from the file's own bytes, or null when it isn't a JPEG/PNG/WebP/GIF
 * (the Content-Type header alone can't be trusted). */
export function detectProfilePhotoType(b: Uint8Array): ProfilePhotoType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38
    && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return null;
}

/** Why a member profile photo upload is refused, or null when it is acceptable. */
export function validateProfilePhotoUpload(body: Uint8Array | null | undefined): { status: number; error: string } | null {
  if (!body || body.length === 0) return { status: 400, error: 'No file received' };
  if (body.length > MAX_PROFILE_PHOTO_BYTES) return { status: 413, error: 'Photo must be 10 MB or smaller' };
  if (!detectProfilePhotoType(body)) {
    return { status: 400, error: 'That file is not a valid image. Please upload a JPG, PNG, WebP or GIF photo.' };
  }
  return null;
}

/** Approving a self-registered member completes their onboarding, so it needs a
 * photo — the saved one, or one the admin supplies with the approval. An
 * admin-created member (createdBy set) never went through onboarding: unaffected. */
export function approvalMissingProfilePhoto(params: {
  createdBy: string | null;
  profilePhotoUrl: unknown;
  suppliedPhotoUrl?: unknown;
}): boolean {
  if (params.createdBy) return false;
  return !hasProfilePhoto(params.profilePhotoUrl) && !hasProfilePhoto(params.suppliedPhotoUrl);
}

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || value === '';
}

export function checkOnboardingReadyToSubmit(
  profile: Record<string, unknown>,
  documentCount: number,
  requiredVideoStepKeys: string[] = [],
  gates: SubmitGates = {},
): OnboardingReadyCheck {
  const photo = hasProfilePhoto(profile.profilePhotoUrl);
  const missingFields: string[] = photo ? [] : ['profilePhotoUrl'];
  // Answering the GST question means the form with every "I don't have one"
  // choice was used. Older app versions never send it: they get the same list
  // minus the fields that need such an answer (FullProfileOptions.legacyClient),
  // and minus the mentorship and password steps they don't have.
  const legacyClient = typeof profile.hasGst !== 'boolean';
  missingFields.push(...missingFullProfileFields(profile, { legacyClient, today: gates.today }));
  if (!legacyClient && gates.mentorshipMissing) missingFields.push('mentorshipModules');
  if (!legacyClient && gates.passwordMissing) missingFields.push('password');
  const hasDocument = documentCount > 0;
  const watched = Array.isArray(profile.watchedVideoSteps) ? (profile.watchedVideoSteps as string[]) : [];
  const unwatchedVideoSteps = requiredVideoStepKeys.filter((k) => !watched.includes(k));
  return {
    valid: missingFields.length === 0 && hasDocument && unwatchedVideoSteps.length === 0,
    missingFields,
    hasDocument,
    hasProfilePhoto: photo,
    unwatchedVideoSteps,
  };
}
