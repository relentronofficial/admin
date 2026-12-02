// The /home questions after the code: the TBT survey form, two pages, with its
// options and show/hide rules. The server checks everything again
// (tbt-admin/backend/src/lib/homeSurvey.ts keeps the same lists).
import type { HomeDetails, HomeSurvey } from "@/lib/api/services/home.service";

export type { HomeDetails, HomeSurvey };

export const STAGES = [
  "I am planning to start",
  "I just started (0–6 months)",
  "I've been running for 6 months – 3 years",
  "I've been running for 3+ years",
];
export const PLANNING = STAGES[0];
export const DESCRIBES = ["I sell a product", "I offer a service", "I run coaching / training"];
export const INTERESTS = [
  "Selling Physical Products",
  "Selling Digital Products",
  "Offering Services",
  "Starting Coaching / Training",
  "Personal Branding / Content Creation",
  "Freelancing",
  "Not sure yet (Exploring options)",
];
export const PRODUCT_TYPES = [
  "Fashion & Clothing",
  "Beauty & Personal Care",
  "Health & Wellness",
  "Electronics & Gadgets",
  "Home & Kitchen",
  "Food & Beverages",
  "Fitness & Sports",
  "Baby & Kids Products",
  "Jewelry & Accessories",
  "Others",
];
export const SERVICE_TYPES = [
  "Digital Marketing Service",
  "Creative & Design Services",
  "Tech / Development Services",
  "Business / Consulting Services",
  "Financial / Legal Services",
  "Health / Fitness Services",
  "Beauty & Personal Services",
  "Education / Training Services",
  "Local / Home Services",
  "Other (Please specify Below)",
];
export const COACHING_TYPES = [
  "Business / Entrepreneurship Coaching",
  "Financial / Investment Coaching",
  "Skill-Based Training (e.g., design, coding, editing)",
  "Academic / Educational Coaching",
  "Career / Job Coaching",
  "Life / Mindset Coaching",
  "Fitness / Health Coaching",
  "Relationship / Personal Development Coaching",
  "Spiritual / Wellness Coaching",
  "Other (Please specify Below)",
];
export const REVENUES = ["Below ₹25,000", "₹25,000 – ₹1,00,000", "₹1,00,000 – ₹3,00,000", "₹3,00,000+"];

/** All the answers the form holds, shown or not. */
export interface HomeForm extends HomeDetails {
  stage: string;
  describes: string;
  interest: string;
  idea: string;
  productType: string;
  productDetail: string;
  serviceType: string;
  serviceDetail: string;
  coachingType: string;
  coachingDetail: string;
  revenue: string;
}
export type FormKey = keyof HomeForm;

export const EMPTY_FORM: HomeForm = {
  fullName: "",
  email: "",
  state: "",
  city: "",
  currentLocation: "",
  stage: "",
  describes: "",
  interest: "",
  idea: "",
  productType: "",
  productDetail: "",
  serviceType: "",
  serviceDetail: "",
  coachingType: "",
  coachingDetail: "",
  revenue: "",
};

export interface Question {
  key: FormKey;
  label: string;
  /** Options make it a dropdown; without, a text field. */
  options?: string[];
  long?: boolean;
  required?: boolean;
  placeholder?: string;
  type?: "email";
  autoComplete?: string;
  /** State and city come from the location lists (useLocationOptions). */
  location?: "state" | "city";
}

const branch = (f: HomeForm) => (f.stage === PLANNING ? "planning" : (["product", "service", "coaching"] as const)[DESCRIBES.indexOf(f.describes)]);

/** The questions shown on a page for the answers so far, in order. */
export function questions(page: 1 | 2, f: HomeForm): Question[] {
  if (page === 1) {
    const list: Question[] = [
      { key: "fullName", label: "Name", required: true, autoComplete: "name" },
      { key: "email", label: "Email", required: true, type: "email", autoComplete: "email" },
      { key: "state", label: "State", required: true, location: "state" },
      { key: "city", label: "City", required: true, location: "city" },
      { key: "currentLocation", label: "Current Location", required: true, placeholder: "Eg: Chennai, Madurai, Salem" },
      { key: "stage", label: "What stage are you currently in?", options: STAGES, required: true },
    ];
    if (f.stage !== PLANNING) list.push({ key: "describes", label: "What best describes you?", options: DESCRIBES, required: true });
    return list;
  }
  const revenue: Question = { key: "revenue", label: "What was your approximate revenue last month?", options: REVENUES };
  switch (branch(f)) {
    case "planning":
      return [
        { key: "interest", label: "What are you interested in starting?", options: INTERESTS, required: true },
        { key: "idea", label: "What specific idea or niche do you want to start?", long: true },
      ];
    case "product":
      return [
        { key: "productType", label: "What type of product do you sell?", options: PRODUCT_TYPES },
        ...(f.productType === "Others"
          ? [{ key: "productDetail", label: "Please describe your product in detail", long: true } as Question]
          : []),
        revenue,
      ];
    case "service":
      return [
        { key: "serviceType", label: "What type of service do you offer?", options: SERVICE_TYPES },
        ...(f.serviceType === SERVICE_TYPES[9]
          ? [{ key: "serviceDetail", label: "Please describe your service in detail", long: true } as Question]
          : []),
        revenue,
      ];
    case "coaching":
      return [
        { key: "coachingType", label: "What type of coaching or training do you offer?", options: COACHING_TYPES },
        ...(f.coachingType === COACHING_TYPES[9]
          ? [{ key: "coachingDetail", label: "Please describe your course or training program in detail", long: true } as Question]
          : []),
        revenue,
      ];
    default:
      return [];
  }
}

const tidy = (s: string) => s.trim().replace(/\s+/g, " ");

/** What is wrong on a page, by field. */
export function pageErrors(page: 1 | 2, f: HomeForm): Partial<Record<FormKey, string>> {
  const errors: Partial<Record<FormKey, string>> = {};
  for (const q of questions(page, f)) {
    const v = q.long ? f[q.key].trim() : tidy(f[q.key]);
    if (q.required && !v) errors[q.key] = q.options || q.location ? "Please choose one" : "This field is required";
    else if (v.length > (q.long ? 1000 : q.type === "email" ? 200 : 100)) errors[q.key] = "This is too long";
  }
  if (page === 1) {
    if (!errors.fullName && !/\p{L}/u.test(f.fullName)) errors.fullName = "Enter your name";
    if (!errors.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) errors.email = "Enter a valid email";
  }
  return errors;
}

/** The details and the answers to the questions shown, as the server takes them. */
export function toAnswers(f: HomeForm): { details: HomeDetails; survey: HomeSurvey } {
  const survey: Record<string, string> = {};
  for (const page of [1, 2] as const) {
    for (const q of questions(page, f)) {
      const v = q.long ? f[q.key].trim() : tidy(f[q.key]);
      if (v && !["fullName", "email", "state", "city", "currentLocation"].includes(q.key)) survey[q.key] = v;
    }
  }
  return {
    details: {
      fullName: tidy(f.fullName),
      email: f.email.trim().toLowerCase(),
      state: tidy(f.state),
      city: tidy(f.city),
      currentLocation: tidy(f.currentLocation),
    },
    survey: survey as unknown as HomeSurvey,
  };
}

/** One line on what they do, for the card and the page. */
export function aboutLine(s: Partial<HomeSurvey>): string {
  if (s.stage === PLANNING) return s.interest ? `Planning: ${s.interest}` : "Planning to start";
  return s.describes ?? "";
}

const UTM_KEYS = [
  "utm",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_adset_id",
  "utm_ad_id",
  "utm_adset_name",
];
const UTM_STORE = "tbt_home_utm";

/** The ad link's UTM values, kept for the visit in case the address changes. */
export function readUtm(): Record<string, string> | null {
  const out: Record<string, string> = {};
  try {
    const params = new URLSearchParams(window.location.search);
    for (const k of UTM_KEYS) {
      const v = params.get(k)?.trim();
      if (v) out[k] = v.slice(0, 200);
    }
    if (Object.keys(out).length) {
      sessionStorage.setItem(UTM_STORE, JSON.stringify(out));
      return out;
    }
    const kept = JSON.parse(sessionStorage.getItem(UTM_STORE) ?? "null");
    return kept && typeof kept === "object" ? kept : null;
  } catch {
    return Object.keys(out).length ? out : null;
  }
}
