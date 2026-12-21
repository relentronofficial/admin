// Self-registration rules — pure (no Prisma, no clock).
//
// A sign-up becomes a member account only after its phone OTP is verified.
// Until then it is a pending registration (pending_registrations table, keyed
// by the E.164 phone), so an abandoned or mistyped attempt never blocks a
// retry with "email already exists".
//
// Accounts created by the old flow (account first, OTP after) may never have
// been verified. Such a row can be re-registered: the verified retry updates
// it instead of creating a new one — nothing is deleted.
//
// The same goes for an account that has not become a member yet: a /home user
// (signed in with a WhatsApp code, courses only) or a sign-up still waiting to
// fill the onboarding form. Signing up again with that account's phone number
// updates and converts that account — one person never gets two rows. Only
// the phone proves who they are here, so that OTP goes to the phone alone.

export interface ExistingAccount {
  id: string;
  status: string | null;
  verificationStatus: string | null;
  onboardingSubmittedAt: Date | string | null;
  /** member_sessions rows ever created for this member (one is written on every successful OTP login). */
  sessionCount: number;
  /** Mentorship batch an admin put the member in (absent = none). */
  batchId?: string | null;
}

/**
 * A member that only ever got as far as the old sign-up form: still pending,
 * still awaiting KYC, never submitted onboarding, and never completed an OTP
 * login (no session was ever created).
 */
export function isNeverVerified(m: ExistingAccount): boolean {
  return (
    m.status === 'pending' &&
    (m.verificationStatus === null || m.verificationStatus === 'awaiting_kyc') &&
    !m.onboardingSubmittedAt &&
    m.sessionCount === 0
  );
}

/**
 * Not a member yet: still pending, never sent the onboarding form for review,
 * and in no mentorship batch. Covers /home users and sign-ups that stopped
 * before the onboarding form, whether or not they ever signed in.
 */
export function isUnfinishedAccount(m: ExistingAccount): boolean {
  return (
    m.status === 'pending' &&
    (m.verificationStatus === null || m.verificationStatus === 'awaiting_kyc') &&
    !m.onboardingSubmittedAt &&
    !m.batchId
  );
}

export type RegistrationDecision =
  | {
      ok: true;
      claimMemberId: string | null;
      /**
       * The claimed account already holds this phone: send the OTP to the phone
       * only, never to the email typed into the form (that would let anyone who
       * knows the number take the account over).
       */
      phoneOnlyOtp: boolean;
    }
  | { ok: false; status: 409; error: string };

export const PHONE_TAKEN = 'An account with this phone number already exists. Please log in.';
export const EMAIL_TAKEN = 'An account with this email already exists. Please log in.';
export const NEEDS_SUPPORT =
  'This phone number and email belong to two different unfinished sign-ups. Please contact support to complete your registration.';

/**
 * Whether a sign-up for this phone/email may proceed to OTP, given the members
 * already holding that phone and that email (null = none).
 *  - the phone's account is not a member yet (isUnfinishedAccount) → it is
 *    updated and converted, never duplicated;
 *  - an account that never signed in at all (isNeverVerified) may also be
 *    claimed through its email (the old account-first flow);
 *  - a member (approved, in review, in a batch) blocks: "please log in".
 */
export function decideRegistration(input: {
  phoneMember: ExistingAccount | null;
  emailMember: ExistingAccount | null;
}): RegistrationDecision {
  const { phoneMember, emailMember } = input;
  if (phoneMember && !isUnfinishedAccount(phoneMember)) return { ok: false, status: 409, error: PHONE_TAKEN };
  const sameAccount = !!phoneMember && !!emailMember && phoneMember.id === emailMember.id;
  // An account someone has used is only ever claimed through its own phone.
  if (emailMember && !sameAccount && !isNeverVerified(emailMember)) return { ok: false, status: 409, error: EMAIL_TAKEN };
  if (phoneMember && emailMember && !sameAccount) {
    return { ok: false, status: 409, error: NEEDS_SUPPORT };
  }
  return { ok: true, claimMemberId: phoneMember?.id ?? emailMember?.id ?? null, phoneOnlyOtp: !!phoneMember };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Trimmed, lower-cased email, or null when it is not a plausible address. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  return EMAIL_RE.test(e) && e.length <= 254 ? e : null;
}

/** How long a pending registration (and so its OTP flow) stays usable. */
export const PENDING_REGISTRATION_TTL_MINUTES = 30;

// ── Profile photo at sign-up ──────────────────────────────────────────────────
// Uploaded before the account exists (POST /api/user-auth/signup/photo), into
// this folder of our own storage. Sign-up only accepts a URL from there, so a
// form can't point a new account at an arbitrary image on the internet.

export const SIGNUP_PHOTO_FOLDER = 'signup-photos';
export const SIGNUP_PHOTO_INVALID = 'Please upload your profile photo again.';

/** Public URL prefixes a sign-up photo can have, from the storage settings. */
export function signupPhotoBases(cfg: {
  cdnHost?: string | null; r2AccountId?: string | null; r2Bucket?: string | null;
}): string[] {
  const bases: string[] = [];
  if (cfg.cdnHost) bases.push(`https://${cfg.cdnHost.replace(/^https?:\/\//, '').replace(/\/$/, '')}/${SIGNUP_PHOTO_FOLDER}/`);
  if (cfg.r2AccountId && cfg.r2Bucket) {
    bases.push(`https://${cfg.r2AccountId}.r2.cloudflarestorage.com/${cfg.r2Bucket}/${SIGNUP_PHOTO_FOLDER}/`);
  }
  return bases;
}

/**
 * The sign-up photo to save: null when none was sent (older app versions; the
 * onboarding wizard still requires one before review), the trimmed URL when it
 * points into our sign-up photo folder, or an error otherwise.
 */
export function checkSignupPhotoUrl(
  raw: unknown,
  bases: string[],
): { ok: true; url: string | null } | { ok: false; error: string } {
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return { ok: true, url: null };
  if (typeof raw !== 'string') return { ok: false, error: SIGNUP_PHOTO_INVALID };
  const url = raw.trim();
  const base = bases.find((b) => url.startsWith(b));
  const rest = base ? url.slice(base.length) : null;
  // One plain file name inside the folder: no sub-paths, queries or traversal.
  if (rest == null || !/^[A-Za-z0-9._-]+$/.test(rest) || rest.includes('..') || url.length > 500) {
    return { ok: false, error: SIGNUP_PHOTO_INVALID };
  }
  return { ok: true, url };
}

// ── Required sign-up details ──────────────────────────────────────────────────
// Every field on the sign-up form is mandatory. Two of them not everyone has,
// so the member may say so instead of filling them in:
//   - noLastName: "I don't use a last name"
//   - noBusiness: "I haven't started a business yet" → no business name
// Both answers are stored (member_profile_extras), so "not applicable" is never
// confused with "not filled in".

export interface SignupDetails {
  firstName: string;
  lastName: string | null;
  businessName: string | null;
  productServiceType: string;
  country: string;
  state: string;
  city: string;
  hasLastName: boolean;
  hasBusiness: boolean;
}

const MAX_SIGNUP_FIELD = 150;

/**
 * The checked sign-up details, or the first problem. App versions without a
 * country field get the phone number's country (India if unknown).
 */
export function checkSignupDetails(
  body: Record<string, unknown>,
  phoneCountry: string | null = null,
): { ok: true; details: SignupDetails } | { ok: false; field: string; error: string } {
  const read = (k: string) => (typeof body[k] === 'string' ? (body[k] as string).trim() : '');
  const hasLastName = body.noLastName !== true;
  const hasBusiness = body.noBusiness !== true;
  const required: Array<[field: string, label: string]> = [
    ['firstName', 'First name'],
    ...(hasLastName ? [['lastName', 'Last name'] as [string, string]] : []),
    ...(hasBusiness ? [['businessName', 'Business name'] as [string, string]] : []),
    ['productServiceType', 'Business type'],
    ['state', 'State'],
    ['city', 'City'],
  ];
  for (const [field, label] of required) {
    const v = read(field);
    if (!v) return { ok: false, field, error: `${label} is required` };
    if (v.length > MAX_SIGNUP_FIELD) return { ok: false, field, error: `${label} is too long` };
  }
  const country = read('country').toUpperCase() || phoneCountry || 'IN';
  if (!/^[A-Z]{2}$/.test(country)) return { ok: false, field: 'country', error: 'Please select your country' };
  return {
    ok: true,
    details: {
      firstName: read('firstName'),
      lastName: hasLastName ? read('lastName') : null,
      businessName: hasBusiness ? read('businessName') : null,
      productServiceType: read('productServiceType'),
      country,
      state: read('state'),
      city: read('city'),
      hasLastName,
      hasBusiness,
    },
  };
}
