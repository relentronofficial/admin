// The /home questions after the code: a copy of the TBT survey form
// (payment.tbtmart.com), with the same options and the same show/hide rules.
// Pure: the user-web form keeps the same lists in components/home/homeSurvey.ts.
import { z } from 'zod';

export const STAGES = [
  'I am planning to start',
  'I just started (0–6 months)',
  "I've been running for 6 months – 3 years",
  "I've been running for 3+ years",
] as const;
export const PLANNING = STAGES[0];

export const DESCRIBES = ['I sell a product', 'I offer a service', 'I run coaching / training'] as const;

export const INTERESTS = [
  'Selling Physical Products',
  'Selling Digital Products',
  'Offering Services',
  'Starting Coaching / Training',
  'Personal Branding / Content Creation',
  'Freelancing',
  'Not sure yet (Exploring options)',
] as const;

export const PRODUCT_TYPES = [
  'Fashion & Clothing',
  'Beauty & Personal Care',
  'Health & Wellness',
  'Electronics & Gadgets',
  'Home & Kitchen',
  'Food & Beverages',
  'Fitness & Sports',
  'Baby & Kids Products',
  'Jewelry & Accessories',
  'Others',
] as const;

export const SERVICE_TYPES = [
  'Digital Marketing Service',
  'Creative & Design Services',
  'Tech / Development Services',
  'Business / Consulting Services',
  'Financial / Legal Services',
  'Health / Fitness Services',
  'Beauty & Personal Services',
  'Education / Training Services',
  'Local / Home Services',
  'Other (Please specify Below)',
] as const;

export const COACHING_TYPES = [
  'Business / Entrepreneurship Coaching',
  'Financial / Investment Coaching',
  'Skill-Based Training (e.g., design, coding, editing)',
  'Academic / Educational Coaching',
  'Career / Job Coaching',
  'Life / Mindset Coaching',
  'Fitness / Health Coaching',
  'Relationship / Personal Development Coaching',
  'Spiritual / Wellness Coaching',
  'Other (Please specify Below)',
] as const;

export const REVENUES = ['Below ₹25,000', '₹25,000 – ₹1,00,000', '₹1,00,000 – ₹3,00,000', '₹3,00,000+'] as const;

/** URL parameters kept from an ad link (the form's hidden UTM fields). */
export const UTM_KEYS = [
  'utm', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'utm_adset_id', 'utm_ad_id', 'utm_adset_name',
] as const;

export interface HomeSurvey {
  stage: string;
  describes?: string;
  interest?: string;
  idea?: string;
  productType?: string;
  productDetail?: string;
  serviceType?: string;
  serviceDetail?: string;
  coachingType?: string;
  coachingDetail?: string;
  revenue?: string;
}

const line = (max: number) =>
  z.string().transform((s) => s.trim().replace(/\s+/g, ' ')).pipe(z.string().min(1).max(max));
const text = z.string().transform((s) => s.trim()).pipe(z.string().max(1000)).optional();
const pick = (list: readonly string[]) => z.string().refine((s) => list.includes(s)).optional();

export const aboutSchema = z.object({
  fullName: line(100).refine((s) => /\p{L}/u.test(s)),
  email: z.string().trim().toLowerCase().pipe(z.string().max(200).email()),
  state: line(100),
  city: line(100),
  currentLocation: line(100),
});
export type HomeAbout = z.infer<typeof aboutSchema>;

const rawSurvey = z.object({
  stage: z.string().refine((s) => (STAGES as readonly string[]).includes(s)),
  describes: pick(DESCRIBES),
  interest: pick(INTERESTS),
  idea: text,
  productType: pick(PRODUCT_TYPES),
  productDetail: text,
  serviceType: pick(SERVICE_TYPES),
  serviceDetail: text,
  coachingType: pick(COACHING_TYPES),
  coachingDetail: text,
  revenue: pick(REVENUES),
});

/**
 * Checks the answers and keeps only the questions the form shows for them.
 * Returns null when a required answer is missing or not one of the options.
 */
export function cleanSurvey(input: unknown): HomeSurvey | null {
  const parsed = rawSurvey.safeParse(input);
  if (!parsed.success) return null;
  const a = parsed.data;
  const keep = (s: string | undefined) => (s ? s : undefined);
  let out: HomeSurvey;
  if (a.stage === PLANNING) {
    if (!a.interest) return null;
    out = { stage: a.stage, interest: a.interest, idea: keep(a.idea) };
  } else {
    if (!a.describes) return null;
    out = { stage: a.stage, describes: a.describes, revenue: a.revenue };
    if (a.describes === DESCRIBES[0]) {
      out.productType = a.productType;
      if (a.productType === 'Others') out.productDetail = keep(a.productDetail);
    } else if (a.describes === DESCRIBES[1]) {
      out.serviceType = a.serviceType;
      if (a.serviceType === SERVICE_TYPES[9]) out.serviceDetail = keep(a.serviceDetail);
    } else {
      out.coachingType = a.coachingType;
      if (a.coachingType === COACHING_TYPES[9]) out.coachingDetail = keep(a.coachingDetail);
    }
  }
  return JSON.parse(JSON.stringify(out)); // drops the unanswered ones
}

/** Known UTM keys only, each at most 200 characters; null when there are none. */
export function cleanUtm(input: unknown): Record<string, string> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const v = (input as Record<string, unknown>)[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, 200);
  }
  return Object.keys(out).length ? out : null;
}
