// Pure validation for the course `price` field on create/update — no I/O, so it
// can be unit-tested without a database. `null`/`undefined` mean "free course"
// (Course.price is nullable) and are left to the caller to pass through as-is;
// this only validates a price that was actually supplied.
export type CoursePriceValidation =
  | { valid: true; value: string }
  | { valid: false; error: string };

export function validateCoursePrice(rawPrice: unknown): CoursePriceValidation {
  const numPrice = typeof rawPrice === 'number' ? rawPrice : Number(rawPrice);
  if (!Number.isFinite(numPrice)) {
    return { valid: false, error: 'price must be a valid number' };
  }
  if (numPrice < 0) {
    return { valid: false, error: 'price must not be negative' };
  }
  // Prisma's Decimal(10,2) column — store as a plain decimal string so the
  // value round-trips correctly regardless of how the frontend serialised it.
  return { valid: true, value: numPrice.toFixed(2) };
}

/** Highest price (₹) an admin can set anywhere; stops typos like an extra 0s or 1e9. */
export const MAX_PRICE_INR = 10_000_000;

/**
 * An optional admin-set price: null / '' / undefined = not set; otherwise a finite
 * number from 0 to MAX_PRICE_INR. Returns the error to show, or null when valid.
 */
export function optionalPriceProblem(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (typeof raw === 'boolean' || !Number.isFinite(n)) return `${label} must be a number`;
  if (n < 0) return `${label} must not be negative`;
  if (n > MAX_PRICE_INR) return `${label} must be at most ₹${MAX_PRICE_INR.toLocaleString('en-IN')}`;
  return null;
}
