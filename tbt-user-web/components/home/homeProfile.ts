// The /home preview's details and where they are kept. Nothing here reaches the
// backend or the member session (tbt_access / tbt_refresh): the details live in
// this browser tab only, until the real sign-in is connected.

export interface HomeProfile {
  phone: string;
  fullName: string;
  businessName: string;
  state: string;
  city: string;
}

export type HomeDetails = Omit<HomeProfile, "phone">;
export const EMPTY_DETAILS: HomeDetails = { fullName: "", businessName: "", state: "", city: "" };

const KEY = "tbt_home_preview";
const LIMIT = 100;

const FIELDS = ["fullName", "businessName", "state", "city"] as const;
const MISSING: Record<keyof HomeDetails, string> = {
  fullName: "Enter your full name",
  businessName: "Enter your business name",
  state: "Choose your state",
  city: "Choose your city",
};

export function trimDetails(d: HomeDetails): HomeDetails {
  const out = { ...d };
  for (const f of FIELDS) out[f] = d[f].trim().replace(/\s+/g, " ");
  return out;
}

export function detailErrors(d: HomeDetails): Partial<Record<keyof HomeDetails, string>> {
  const clean = trimDetails(d);
  const errors: Partial<Record<keyof HomeDetails, string>> = {};
  for (const f of FIELDS) {
    if (!clean[f]) errors[f] = MISSING[f];
    else if (clean[f].length > LIMIT) errors[f] = `Use ${LIMIT} characters or fewer`;
  }
  if (!errors.fullName && !/\p{L}/u.test(clean.fullName)) errors.fullName = MISSING.fullName;
  return errors;
}

export function readHomeProfile(): HomeProfile | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (!p || typeof p.phone !== "string" || !p.phone) return null;
    if (FIELDS.some((f) => typeof p[f] !== "string")) return null;
    return Object.keys(detailErrors(p)).length ? null : p;
  } catch {
    return null;
  }
}

export function saveHomeProfile(p: HomeProfile): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: kept in memory only */
  }
}

export function clearHomeProfile(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing was stored */
  }
}
