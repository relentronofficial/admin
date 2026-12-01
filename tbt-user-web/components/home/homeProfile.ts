// Checks for the /home details form. The server checks them again.
import type { HomeDetails } from "@/lib/api/services/home.service";

export type { HomeDetails };
export const EMPTY_DETAILS: HomeDetails = { fullName: "", businessName: "", state: "", city: "" };

const LIMIT = 100;

const FIELDS = ["fullName", "businessName", "state", "city"] as const;
const MISSING: Record<keyof HomeDetails, string> = {
  fullName: "Enter your full name",
  businessName: "Enter your business name",
  state: "Choose your state",
  city: "Choose your city",
};

export function trimDetails(d: HomeDetails): HomeDetails {
  const out = { ...EMPTY_DETAILS };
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
