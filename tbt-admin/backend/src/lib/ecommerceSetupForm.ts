/**
 * Shopify Tech Setup Form — the form a member fills before watching the
 * e-commerce course videos. Same fields as the old LeadConnector form
 * "Shopify Tech Setup Form - TBT":
 *   Full Name*, Email for Shopify Management*, Company / Website Name*, Phone*,
 *   Address, Street Address, Country, City, State, Postal code.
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
  fullName: string;
  email: string;
  companyName: string;
  phone: string;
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

/** Checks and cleans a submission. Errors are keyed by field, worded for the member. */
export function validateSetupForm(body: unknown):
  | { ok: true; data: SetupFormInput }
  | { ok: false; errors: Partial<Record<keyof SetupFormInput, string>> } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const errors: Partial<Record<keyof SetupFormInput, string>> = {};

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
    fullName: r.full_name,
    email: r.email,
    companyName: r.company_name,
    phone: r.phone,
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
