// Trym → TBT: "someone paid for the ZRM workshop" — unlock the ZRM course.
//
// Trym (app.trym.co.in, HighLevel-based CRM) runs the workflow
// "TBT — ZRM payment → unlock course": on Payment Received for the ZRM product
// it POSTs to /api/pub/trym/zrm-payment with header X-TBT-Secret.
//
// This file is the whole decision logic, with no I/O of its own: parsing the
// payload (Trym's quirks: empty or unfilled {{placeholders}}, odd number/date/
// phone formats), the secret check, and processing a payment / claiming pending
// payments against a TrymZrmStore. modules/pub/trymZrm.ts is the thin Prisma
// store and the route handler. Tests: trymZrm.test.ts (in-memory store).
//
// Every notice is stored in trym_zrm_payments (unique dedupe_key), so a repeat
// changes nothing. A payment with no matching member waits as status 'pending'
// and is claimed when someone logs in / is added with that email or phone.

import { createHash, timingSafeEqual } from 'crypto';
import { normalizePhone } from './phoneNumber.js';

export const TRYM_LOCATION_ID = 'aBufoc0rf2FKIQB1CCM6';
export const ZRM_PRODUCT_NAME = 'ZRM 3days Live Webinar @499+18% GST';
export const ZRM_EXPECTED_AMOUNT = 588.82;
export const ZRM_EXPECTED_CURRENCY = 'INR';
/** What Trym's header holds until the owner types the real secret. Never accepted. */
export const PLACEHOLDER_SECRET = 'PASTE_SECRET_HERE';

// ── Secret ─────────────────────────────────────────────────────────────────────

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

export type SecretVerdict = 'ok' | 'not_configured' | 'missing_secret' | 'placeholder_secret' | 'wrong_secret';

/** Constant-time check of X-TBT-Secret, with the reason when it fails (for the rejection log). */
export function checkSecret(header: unknown, expected: string | undefined | null): SecretVerdict {
  if (!expected || expected.trim() === PLACEHOLDER_SECRET) return 'not_configured';
  const got = Array.isArray(header) ? header[0] : header;
  if (typeof got !== 'string' || !got) return 'missing_secret';
  if (got.trim() === PLACEHOLDER_SECRET) return 'placeholder_secret';
  return timingSafeEqual(digest(got), digest(expected)) ? 'ok' : 'wrong_secret';
}

/** Constant-time check of X-TBT-Secret. The placeholder word is never accepted. */
export function secretOk(header: unknown, expected: string | undefined | null): boolean {
  return checkSecret(header, expected) === 'ok';
}

// ── Field cleaning ───────────────────────────────────────────────────────────

/** Trimmed string, or null when empty or an unfilled "{{…}}" placeholder. */
export function cleanValue(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/^\{\{[^}]*\}\}$/.test(s)) return null;
  return s;
}

/** "588.82", "₹588.82", "1,588.82", "INR 588.82" → number; null when there is no number. */
export function parseAmount(v: unknown): number | null {
  const s = cleanValue(v);
  if (!s) return null;
  const m = s.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Wall-clock time in India (+05:30) → UTC Date. */
function istToUtc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date | null {
  if (mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = Date.UTC(y, mo, d, h, mi, s) - (5 * 60 + 30) * 60_000;
  const out = new Date(ms);
  return Number.isNaN(out.getTime()) ? null : out;
}

function timeParts(rest: string): [number, number, number] | null {
  const t = rest.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!rest.trim()) return [0, 0, 0];
  if (!t) return null;
  let h = Number(t[1]);
  const ap = t[4]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return [h, Number(t[2]), Number(t[3] ?? 0)];
}

/**
 * Lenient paid-at parse. A time with its own zone (ISO "Z"/"+05:30", epoch) is
 * used as is; a readable date without a zone is India time (Trym's account zone).
 * Falls back to the time of receipt.
 */
export function parsePaidAt(v: unknown, receivedAt: Date): { at: Date; parsed: boolean; raw: string | null } {
  const raw = cleanValue(v);
  const fallback = { at: receivedAt, parsed: false, raw };
  if (!raw) return fallback;

  if (/^\d{10}(\d{3})?$/.test(raw)) {
    const n = Number(raw);
    return { at: new Date(raw.length === 10 ? n * 1000 : n), parsed: true, raw };
  }
  // ISO with an explicit zone.
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return { at: d, parsed: true, raw };
  }
  // 2026-12-05 or 2026-12-05 14:30[:00] or 2026-12-05T14:30 (no zone → IST)
  let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(.*))?$/);
  if (m) {
    const t = timeParts(m[4] ?? '');
    const d = t && istToUtc(+m[1], +m[2] - 1, +m[3], ...t);
    if (d) return { at: d, parsed: true, raw };
  }
  // 05-12-2026 / 05/12/2026 [time] → day first (India)
  m = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[,\s]+(.*))?$/);
  if (m) {
    const t = timeParts(m[4] ?? '');
    const d = t && istToUtc(+m[3], +m[2] - 1, +m[1], ...t);
    if (d) return { at: d, parsed: true, raw };
  }
  // "Dec 5, 2026 2:30 PM", "December 5 2026", "5 Dec 2026, 14:30"
  m = raw.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:[,\s]+(?:at\s+)?(.*))?$/);
  const m2 = m ? null : raw.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})(?:[,\s]+(?:at\s+)?(.*))?$/);
  if (m || m2) {
    const [mon, day, year, rest] = m ? [m[1], m[2], m[3], m[4]] : [m2![2], m2![1], m2![3], m2![4]];
    const mo = MONTHS[mon.slice(0, 3).toLowerCase()];
    const t = timeParts(rest ?? '');
    const d = mo !== undefined && t ? istToUtc(+year, mo, +day, ...t) : null;
    if (d) return { at: d, parsed: true, raw };
  }
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) return { at: d, parsed: true, raw };
  return fallback;
}

export function normEmail(v: unknown): string | null {
  const s = cleanValue(v);
  if (!s) return null;
  const e = s.replace(/\s+/g, '').toLowerCase();
  return /^[^@]+@[^@]+\.[^@]+$/.test(e) ? e : null;
}

/** E.164; a number without a country code is Indian. Null when not a real number. */
export function normPhone(v: unknown): string | null {
  const s = cleanValue(v);
  if (!s) return null;
  const n = normalizePhone(s);
  return n.ok ? n.e164 : null;
}

export function maskEmail(e: string | null): string {
  if (!e) return '-';
  const [u, d] = e.split('@');
  return `${u.slice(0, 2)}***@${d ?? ''}`;
}
export function maskPhone(p: string | null): string {
  if (!p) return '-';
  return `${p.slice(0, 3)}******${p.slice(-2)}`;
}

// ── Payload ──────────────────────────────────────────────────────────────────

export interface TrymPayment {
  dedupeKey: string;
  transactionId: string | null;
  orderId: string | null;
  contactId: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phoneRaw: string | null;
  phoneE164: string | null;
  productName: string | null;
  productOk: boolean;
  amountRaw: string | null;
  amount: number | null;
  currency: string | null;
  paidAtRaw: string | null;
  paidAt: Date;
  /** No transactionId (dedupe falls back to a hash), or nothing to match a member on. */
  needsReview: boolean;
  warnings: string[];
}

export type ParseResult = { ok: true; payment: TrymPayment } | { ok: false; error: string };

export function parseTrymPayment(body: unknown, receivedAt: Date): ParseResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Body must be a JSON object' };
  const b = body as Record<string, unknown>;
  if (cleanValue(b.event) !== 'zrm_payment') return { ok: false, error: 'Unknown event' };
  if (cleanValue(b.locationId) !== TRYM_LOCATION_ID) return { ok: false, error: 'Unknown locationId' };

  const warnings: string[] = [];
  const transactionId = cleanValue(b.transactionId);
  const contactId = cleanValue(b.contactId);
  const amountRaw = cleanValue(b.amount);
  const amount = parseAmount(amountRaw);
  const currency = cleanValue(b.currency)?.toUpperCase() ?? null;
  const paid = parsePaidAt(b.paidAt, receivedAt);
  const productName = cleanValue(b.productName);
  const productOk = productName === ZRM_PRODUCT_NAME;
  const phoneRaw = cleanValue(b.phone);
  const phoneE164 = normPhone(phoneRaw);
  const email = normEmail(b.email);

  let needsReview = false;
  let dedupeKey: string;
  if (transactionId) {
    dedupeKey = `txn:${transactionId}`;
  } else {
    needsReview = true;
    warnings.push('no_transaction_id');
    dedupeKey = `hash:${createHash('sha256').update(`${contactId ?? ''}|${amountRaw ?? ''}|${paid.raw ?? ''}`).digest('hex')}`;
  }
  if (!productOk) warnings.push('product_mismatch');
  if (amount !== ZRM_EXPECTED_AMOUNT) warnings.push('amount_unexpected');
  if (currency !== ZRM_EXPECTED_CURRENCY) warnings.push('currency_unexpected');
  if (!paid.parsed) warnings.push(paid.raw ? 'paid_at_unparsed' : 'paid_at_missing');
  if (phoneRaw && !phoneE164) warnings.push('phone_invalid');
  if (!email && !phoneE164 && !contactId) { needsReview = true; warnings.push('no_contact_details'); }

  return {
    ok: true,
    payment: {
      dedupeKey, transactionId, orderId: cleanValue(b.orderId), contactId,
      firstName: cleanValue(b.firstName), lastName: cleanValue(b.lastName),
      email, phoneRaw, phoneE164, productName, productOk, amountRaw, amount, currency,
      paidAtRaw: paid.raw, paidAt: paid.at, needsReview, warnings,
    },
  };
}

// ── Processing ───────────────────────────────────────────────────────────────

export type PaymentStatus = 'granted' | 'pending' | 'held_product';

export interface StoredPayment {
  id: string;
  transactionId: string | null;
  dedupeKey: string;
  paidAt: Date;
  contactId: string | null;
}

export interface TrymZrmStore {
  /** Stores the notice; null when this dedupe key was already stored. */
  insertPayment(p: TrymPayment, raw: unknown, status: PaymentStatus): Promise<StoredPayment | null>;
  /** Member by email, then phone, then Trym contact id. */
  findMember(q: { email: string | null; phoneE164: string | null; contactId: string | null }): Promise<string | null>;
  /** Lifetime access to the ZRM course; false when no ZRM course is configured. */
  grantZrm(memberId: string, p: StoredPayment): Promise<boolean>;
  markGranted(paymentId: string, memberId: string): Promise<void>;
  /** Remembers the Trym contact id on the member (only when not set yet). */
  setMemberContactId(memberId: string, contactId: string): Promise<void>;
  /** The member's email, phone (E.164) and Trym contact id. */
  memberIdentity(memberId: string): Promise<{ email: string | null; phoneE164: string | null; contactId: string | null } | null>;
  /** Pending payments whose email / phone / contact id match. */
  pendingFor(q: { email: string | null; phoneE164: string | null; contactId: string | null }): Promise<StoredPayment[]>;
}

export interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export type ProcessOutcome = 'duplicate' | 'held_product' | 'granted' | 'pending';
export interface ProcessResult { outcome: ProcessOutcome; paymentId: string | null }

/** An admin should look at it: not unlocked automatically, or flagged. */
export function needsAttention(r: ProcessResult, p: Pick<TrymPayment, 'needsReview'>): boolean {
  if (r.outcome === 'duplicate') return false;
  return r.outcome !== 'granted' || p.needsReview;
}

/** Plain-words reason for the admin alert. */
export function attentionReason(r: ProcessResult, p: Pick<TrymPayment, 'needsReview' | 'warnings'>): string {
  if (r.outcome === 'held_product') return 'a different product was paid for, so the course was not unlocked';
  if (r.outcome === 'pending') return 'no TBT account has this email or phone yet, so it is waiting';
  if (p.warnings.includes('no_transaction_id')) return 'Trym sent no transaction ID; please check it';
  if (p.warnings.includes('no_contact_details')) return 'Trym sent no email, phone or contact ID';
  return 'it was flagged for review';
}

/** Stores one parsed payment and, when possible, unlocks the course. */
export async function processTrymPayment(
  store: TrymZrmStore, p: TrymPayment, raw: unknown, log: Logger,
): Promise<ProcessResult> {
  const logCtx = {
    dedupeKey: p.dedupeKey, email: maskEmail(p.email), phone: maskPhone(p.phoneE164),
    amount: p.amount, currency: p.currency, warnings: p.warnings,
  };
  const stored = await store.insertPayment(p, raw, p.productOk ? 'pending' : 'held_product');
  if (!stored) {
    log.info(logCtx, 'trym zrm payment: duplicate ignored');
    return { outcome: 'duplicate', paymentId: null };
  }
  const done = (outcome: ProcessOutcome): ProcessResult => ({ outcome, paymentId: stored.id });
  if (!p.productOk) {
    log.warn({ ...logCtx, productName: p.productName }, 'trym zrm payment: product mismatch — stored, not unlocked');
    return done('held_product');
  }
  if (p.warnings.some((w) => w === 'amount_unexpected' || w === 'currency_unexpected')) {
    log.warn(logCtx, 'trym zrm payment: unexpected amount/currency — unlocking anyway');
  }

  const memberId = await store.findMember({ email: p.email, phoneE164: p.phoneE164, contactId: p.contactId });
  if (!memberId) {
    log.info(logCtx, 'trym zrm payment: no member yet — pending');
    return done('pending');
  }
  const granted = await store.grantZrm(memberId, stored);
  if (!granted) {
    log.error(logCtx, 'trym zrm payment: no ZRM course configured — left pending');
    return done('pending');
  }
  await store.markGranted(stored.id, memberId);
  if (p.contactId) await store.setMemberContactId(memberId, p.contactId);
  log.info({ ...logCtx, memberId }, 'trym zrm payment: course unlocked');
  return done('granted');
}

// ── Admin list (Trym payments tab on /zrm-workshop) ──────────────────────────

export const PAYMENT_STATUSES = ['granted', 'pending', 'held_product'] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

export interface PaymentListFilters {
  status: (typeof PAYMENT_STATUSES)[number] | null;
  needsReview: boolean;
  search: string | null;
  /** IST calendar dates YYYY-MM-DD, inclusive, on paid_at. */
  from: string | null;
  to: string | null;
  page: number;
  limit: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parsePaymentListFilters(q: Record<string, unknown>): PaymentListFilters {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const status = str(q.status);
  const page = Math.max(1, Math.floor(Number(q.page) || 1));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(q.limit) || 25)));
  return {
    status: (PAYMENT_STATUSES as readonly string[]).includes(status ?? '') ? (status as PaymentListFilters['status']) : null,
    needsReview: q.review === '1' || q.review === 'true' || q.review === true,
    search: str(q.search)?.slice(0, 100) ?? null,
    from: DATE_RE.test(str(q.from) ?? '') ? str(q.from) : null,
    to: DATE_RE.test(str(q.to) ?? '') ? str(q.to) : null,
    page,
    limit,
  };
}

/** WHERE clause (on alias p) and its params for the admin list. */
export function buildPaymentListWhere(f: PaymentListFilters): { where: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (f.status) parts.push(`p.status = ${add(f.status)}`);
  if (f.needsReview) parts.push(`p.needs_review = TRUE AND p.reviewed_at IS NULL`);
  if (f.search) {
    const like = add(`%${f.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const digits = f.search.replace(/\D/g, '');
    const phone = digits.length >= 4 ? ` OR p.phone_e164 LIKE ${add(`%${digits.slice(-10)}%`)}` : '';
    parts.push(`(COALESCE(p.first_name,'') || ' ' || COALESCE(p.last_name,'') ILIKE ${like}
      OR p.email ILIKE ${like} OR p.phone_raw ILIKE ${like} OR p.transaction_id ILIKE ${like}
      OR p.order_id ILIKE ${like}${phone})`);
  }
  if (f.from) parts.push(`p.paid_at >= (${add(f.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.to) parts.push(`p.paid_at < ((${add(f.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  return { where: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
}

/** A member logged in / was added: unlock any ZRM payment waiting for their email or phone. */
export async function claimPendingTrymZrm(store: TrymZrmStore, memberId: string, log: Logger): Promise<number> {
  const who = await store.memberIdentity(memberId);
  if (!who || (!who.email && !who.phoneE164 && !who.contactId)) return 0;
  const pending = await store.pendingFor(who);
  let n = 0;
  for (const p of pending) {
    if (!(await store.grantZrm(memberId, p))) {
      log.error({ memberId }, 'trym zrm claim: no ZRM course configured');
      return n;
    }
    await store.markGranted(p.id, memberId);
    if (p.contactId) await store.setMemberContactId(memberId, p.contactId);
    n++;
  }
  if (n) log.info({ memberId, claimed: n }, 'trym zrm claim: course unlocked from pending payment');
  return n;
}
