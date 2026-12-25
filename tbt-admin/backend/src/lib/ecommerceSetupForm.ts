/**
 * Shopify Tech Setup Form — the form a member fills before watching the
 * e-commerce course videos. Same fields as the old LeadConnector form
 * "Shopify Tech Setup Form - TBT":
 *   Full Name*, Email for Shopify Management*, Company / Website Name*, Phone*,
 *   Address, Street Address, Country, City, State, Postal code.
 *
 * First question (2026-12-25): "Do you have an existing e-commerce website?"
 *   Yes → only Website URL* and Domain name* are collected, then it is submitted.
 *   No  → the fields above. A client that does not send the answer (older
 *         page) is treated as "No", so it keeps working.
 *
 * Which course needs it: a mentorship course in the E-commerce module
 * (courses.module = 'Product'). Until the member has submitted, that course
 * sends no playable video URL and progress/playback answer 403
 * (SETUP_FORM_REQUIRED). Admins view and verify submissions.
 *
 * Table (startup DDL, plugins/prisma.ts): ecommerce_setup_forms, one row per member.
 */

export const SETUP_FORM_REQUIRED = 'Please fill in the Shopify Tech Setup Form to start the e-commerce videos.';
export const SETUP_FORM_CODE = 'setup_form_required';

export const REVIEW_STATUSES = ['pending', 'verified', 'changes_requested'] as const;
export type SetupFormReviewStatus = typeof REVIEW_STATUSES[number];

/** The e-commerce course: a mentorship course in the 'Product' (E-commerce) module. */
export function requiresSetupForm(course: { courseType?: string | null; module?: string | null } | null | undefined): boolean {
  if (!course) return false;
  return (course.courseType ?? 'mentorship') === 'mentorship' && (course.module ?? '').trim().toLowerCase() === 'product';
}

export interface SetupFormInput {
  /** Answer to "Do you have an existing e-commerce website?"; null = not asked (older client). */
  hasExistingStore: boolean | null;
  /** Filled only when hasExistingStore is true. */
  websiteUrl: string | null;
  domainName: string | null;
  /** Filled only when hasExistingStore is not true. */
  fullName: string | null;
  email: string | null;
  companyName: string | null;
  phone: string | null;
  address: string | null;
  streetAddress: string | null;
  country: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

/** "mystore.com" → "https://mystore.com". Null unless it is an http(s) address with a real host. */
export function normalizeWebsiteUrl(v: unknown): string | null {
  const t = text(v, 300);
  if (!t || /\s/.test(t)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!isHostname(u.hostname)) return null;
    return u.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

function isHostname(h: string): boolean {
  return h.length <= 253 && /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,63}$/i.test(h);
}

/** "https://www.MyStore.com/shop" → "mystore.com"; "mystore.in" stays. Null if it is not a domain. */
export function normalizeDomainName(v: unknown): string | null {
  const t = text(v, 300)?.toLowerCase();
  if (!t) return null;
  const host = t.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#:]/)[0].replace(/^www\./, '').replace(/\.$/, '');
  return isHostname(host) ? host : null;
}

export type SetupFormErrors = Partial<Record<keyof SetupFormInput, string>>;

/** Checks and cleans a submission. Errors are keyed by field, worded for the member. */
export function validateSetupForm(body: unknown):
  | { ok: true; data: SetupFormInput }
  | { ok: false; errors: SetupFormErrors } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const errors: SetupFormErrors = {};

  const answer = b.hasExistingStore;
  if (answer !== undefined && answer !== null && typeof answer !== 'boolean') {
    return { ok: false, errors: { hasExistingStore: 'Please tell us if you have an existing e-commerce website.' } };
  }

  // "Yes, I have a website": only the website address and domain are needed.
  if (answer === true) {
    const websiteUrl = normalizeWebsiteUrl(b.websiteUrl);
    if (!text(b.websiteUrl, 300)) errors.websiteUrl = 'Please enter your website URL.';
    else if (!websiteUrl) errors.websiteUrl = 'Please enter a valid website URL, like https://yourstore.com.';
    const domainName = normalizeDomainName(b.domainName);
    if (!text(b.domainName, 300)) errors.domainName = 'Please enter your domain name.';
    else if (!domainName) errors.domainName = 'Please enter a valid domain name, like yourstore.com.';
    if (Object.keys(errors).length) return { ok: false, errors };
    return {
      ok: true,
      data: {
        hasExistingStore: true, websiteUrl, domainName,
        fullName: null, email: null, companyName: null, phone: null,
        address: null, streetAddress: null, country: null, city: null, state: null, postalCode: null,
      },
    };
  }

  const fullName = text(b.fullName, 120);
  if (!fullName || fullName.length < 2) errors.fullName = 'Please enter your full name.';

  const email = text(b.email, 200)?.toLowerCase() ?? null;
  if (!email) errors.email = 'Please enter the email for Shopify management.';
  else if (!EMAIL_RE.test(email)) errors.email = 'Please enter a valid email address.';

  const companyName = text(b.companyName, 150);
  if (!companyName) errors.companyName = 'Please enter your company or website name.';

  const phoneRaw = text(b.phone, 30);
  const phoneDigits = phoneRaw?.replace(/[^\d]/g, '') ?? '';
  if (!phoneRaw) errors.phone = 'Please enter your phone number.';
  else if (!/^\+?[\d\s()-]+$/.test(phoneRaw) || phoneDigits.length < 7 || phoneDigits.length > 15) {
    errors.phone = 'Please enter a valid phone number.';
  }

  const country = text(b.country, 60)?.toUpperCase() ?? null;
  if (country && !/^[A-Z]{2}$/.test(country)) errors.country = 'Please pick a country from the list.';

  const postalCode = text(b.postalCode, 12);
  if (postalCode && !/^[A-Za-z0-9 -]{3,12}$/.test(postalCode)) errors.postalCode = 'Please enter a valid postal code.';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      hasExistingStore: answer === false ? false : null,
      websiteUrl: null,
      domainName: null,
      fullName: fullName!,
      email: email!,
      companyName: companyName!,
      phone: phoneRaw!,
      address: text(b.address, 300),
      streetAddress: text(b.streetAddress, 300),
      country,
      city: text(b.city, 100),
      state: text(b.state, 100),
      postalCode,
    },
  };
}

/** Row → API shape (member and admin). */
export function setupFormJson(r: Record<string, any>) {
  return {
    memberId: r.member_id,
    hasExistingStore: typeof r.has_existing_store === 'boolean' ? r.has_existing_store : null,
    websiteUrl: r.website_url ?? null,
    domainName: r.domain_name ?? null,
    fullName: r.full_name ?? null,
    email: r.email ?? null,
    companyName: r.company_name ?? null,
    phone: r.phone ?? null,
    address: r.address ?? null,
    streetAddress: r.street_address ?? null,
    country: r.country ?? null,
    city: r.city ?? null,
    state: r.state ?? null,
    postalCode: r.postal_code ?? null,
    submittedAt: r.submitted_at,
    updatedAt: r.updated_at,
    reviewStatus: (r.review_status ?? 'pending') as SetupFormReviewStatus,
    reviewNote: r.review_note ?? null,
    reviewedAt: r.reviewed_at ?? null,
    reviewedBy: r.reviewed_by ?? null,
  };
}

type Db = { $queryRawUnsafe: (sql: string, ...args: unknown[]) => Promise<unknown> };

/** True once the member has a submission on file. Fails open so a DB fault never locks the course. */
export async function hasSubmittedSetupForm(db: Db, memberId: string): Promise<boolean> {
  try {
    const rows = (await db.$queryRawUnsafe(
      `SELECT 1 FROM ecommerce_setup_forms WHERE member_id = $1::uuid LIMIT 1`, memberId,
    )) as unknown[];
    return rows.length > 0;
  } catch {
    return true;
  }
}

/** Whether this member must still fill the form before watching this course. */
export async function setupFormBlocks(
  db: Db, memberId: string, course: { courseType?: string | null; module?: string | null } | null | undefined,
): Promise<boolean> {
  if (!requiresSetupForm(course)) return false;
  return !(await hasSubmittedSetupForm(db, memberId));
}

/** setupFormBlocks for a course looked up by id (progress and playback endpoints). */
export async function courseSetupFormBlocks(db: Db, memberId: string, courseId: string): Promise<boolean> {
  try {
    const rows = (await db.$queryRawUnsafe(
      `SELECT COALESCE(course_type, 'mentorship') AS course_type, module FROM courses WHERE id = $1::uuid`, courseId,
    )) as Array<{ course_type: string | null; module: string | null }>;
    const c = rows[0];
    return c ? setupFormBlocks(db, memberId, { courseType: c.course_type, module: c.module }) : false;
  } catch {
    return false;
  }
}
