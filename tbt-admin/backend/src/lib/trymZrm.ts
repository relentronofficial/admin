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
  // Trym writes an empty merge field as the word "null" / "undefined".
  if (/^(null|undefined)$/i.test(s)) return null;
  return s;
}

/** True when Trym's paid-at text has a time of day (not just a date like "December 5, 2026"). */
export function paidAtHasTime(raw: string | null | undefined): boolean {
  if (!raw) return true; // no text: the time of receipt was used, which has a time
  return /\d{1,2}:\d{2}|T\d{2}|^\d{10}(\d{3})?$/.test(raw.trim());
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
  /** Other ids this payment is known by (transaction / charge / order), to avoid a second row. */
  altIds: string[];
  /** 'webhook' (Trym called us) or 'trym_check' (found by the daily check against Trym). */
  source: 'webhook' | 'trym_check';
}

/**
 * A payment that must not unlock ZRM by itself: less than the ZRM price, or in
 * another currency. It is stored, flagged for review and the admin decides.
 * An overpayment still unlocks (flagged amount_unexpected only).
 */
export function isAmountShort(amount: number | null, currency: string | null, expected: number): boolean {
  if (currency && currency.toUpperCase() !== ZRM_EXPECTED_CURRENCY) return true;
  return amount != null && amount < expected - 0.005;
}

export interface ParseOptions {
  /** The ZRM price set on the Trym payments tab; ZRM_EXPECTED_AMOUNT when not set. */
  expectedAmount?: number | null;
}

export type ParseResult = { ok: true; payment: TrymPayment } | { ok: false; error: string };

export function parseTrymPayment(body: unknown, receivedAt: Date, opts: ParseOptions = {}): ParseResult {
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
  if (amount !== (opts.expectedAmount ?? ZRM_EXPECTED_AMOUNT)) warnings.push('amount_unexpected');
  if (currency !== ZRM_EXPECTED_CURRENCY) warnings.push('currency_unexpected');
  if (isAmountShort(amount, currency, opts.expectedAmount ?? ZRM_EXPECTED_AMOUNT)) { needsReview = true; warnings.push('amount_short'); }
  if (!paid.parsed) warnings.push(paid.raw ? 'paid_at_unparsed' : 'paid_at_missing');
  if (phoneRaw && !phoneE164) warnings.push('phone_invalid');
  if (!email && !phoneE164 && !contactId) { needsReview = true; warnings.push('no_contact_details'); }

  const orderId = cleanValue(b.orderId);
  return {
    ok: true,
    payment: {
      dedupeKey, transactionId, orderId, contactId,
      firstName: cleanValue(b.firstName), lastName: cleanValue(b.lastName),
      email, phoneRaw, phoneE164, productName, productOk, amountRaw, amount, currency,
      paidAtRaw: paid.raw, paidAt: paid.at, needsReview, warnings,
      altIds: [transactionId, orderId].filter((v): v is string => !!v), source: 'webhook',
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
  /** Member by email, then phone, then Trym contact id; never one of `exclude` (unlocks an admin undid). */
  findMember(
    q: { email: string | null; phoneE164: string | null; contactId: string | null }, exclude?: string[],
  ): Promise<string | null>;
  /** Lifetime access to the ZRM course; false when no ZRM course is configured. */
  grantZrm(memberId: string, p: StoredPayment): Promise<boolean>;
  markGranted(paymentId: string, memberId: string): Promise<void>;
  /** Remembers the Trym contact id on the member (only when not set yet). */
  setMemberContactId(memberId: string, contactId: string): Promise<void>;
  /** The member's email, phone (E.164) and Trym contact id. */
  memberIdentity(memberId: string): Promise<{ email: string | null; phoneE164: string | null; contactId: string | null } | null>;
  /** Pending payments whose email / phone / contact id match, except ones an admin took away from this member. */
  pendingFor(q: { memberId: string; email: string | null; phoneE164: string | null; contactId: string | null }): Promise<StoredPayment[]>;
  /** Adds a line to the payment's history (trym_payment_events). */
  recordEvent(paymentId: string, kind: PaymentEventKind, detail?: Record<string, unknown>): Promise<void>;
}

export const PAYMENT_EVENT_KINDS = [
  'received', 'found_by_check', 'waiting', 'auto_unlocked', 'claimed', 'admin_unlocked', 'rematched',
  'reviewed', 'undone', 'member_created', 'whatsapp_sent', 'whatsapp_failed', 'ageing_alert', 'held_amount',
] as const;
export type PaymentEventKind = (typeof PAYMENT_EVENT_KINDS)[number];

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
  if (p.warnings.includes('amount_short')) return 'less than the ZRM price (or another currency) was paid, so the course was not unlocked; unlock it by hand if this is fine';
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
  await store.recordEvent(stored.id, p.source === 'trym_check' ? 'found_by_check' : 'received', {
    amount: p.amount, warnings: p.warnings,
  });
  if (!p.productOk) {
    log.warn({ ...logCtx, productName: p.productName }, 'trym zrm payment: product mismatch — stored, not unlocked');
    return done('held_product');
  }
  if (p.warnings.includes('amount_short')) {
    // Paid less than the ZRM price (or another currency): never unlock by itself.
    log.warn(logCtx, 'trym zrm payment: amount below the ZRM price — held for review, not unlocked');
    await store.recordEvent(stored.id, 'held_amount', { amount: p.amount, currency: p.currency });
    return done('pending');
  }
  if (p.warnings.includes('amount_unexpected')) {
    log.warn(logCtx, 'trym zrm payment: amount above the ZRM price — unlocking');
  }

  const memberId = await store.findMember({ email: p.email, phoneE164: p.phoneE164, contactId: p.contactId });
  if (!memberId) {
    log.info(logCtx, 'trym zrm payment: no member yet — pending');
    await store.recordEvent(stored.id, 'waiting');
    return done('pending');
  }
  const granted = await store.grantZrm(memberId, stored);
  if (!granted) {
    log.error(logCtx, 'trym zrm payment: no ZRM course configured — left pending');
    return done('pending');
  }
  await store.markGranted(stored.id, memberId);
  if (p.contactId) await store.setMemberContactId(memberId, p.contactId);
  await store.recordEvent(stored.id, 'auto_unlocked', { memberId });
  log.info({ ...logCtx, memberId }, 'trym zrm payment: course unlocked');
  return done('granted');
}

// ── Admin list (Trym payments tab on /zrm-workshop) ──────────────────────────

export const PAYMENT_STATUSES = ['granted', 'pending', 'held_product'] as const;
export const PAYMENT_FLAGS = ['amount', 'overdue', 'found_by_check'] as const;
/** A payment still waiting for a member this long gets the ageing alert and shows red. */
export const OVERDUE_HOURS = 24;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

export interface PaymentListFilters {
  status: (typeof PAYMENT_STATUSES)[number] | null;
  needsReview: boolean;
  /** amount: unexpected amount; overdue: waiting over 24 h; found_by_check: missed by the webhook. */
  flag: (typeof PAYMENT_FLAGS)[number] | null;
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
    flag: (PAYMENT_FLAGS as readonly string[]).includes(str(q.flag) ?? '') ? (str(q.flag) as PaymentListFilters['flag']) : null,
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
  if (f.flag === 'amount') parts.push(`p.warnings ? 'amount_unexpected'`);
  if (f.flag === 'overdue') parts.push(`p.status = 'pending' AND p.received_at < NOW() - INTERVAL '${OVERDUE_HOURS} hours'`);
  if (f.flag === 'found_by_check') parts.push(`p.source = 'trym_check'`);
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
  const pending = await store.pendingFor({ ...who, memberId });
  let n = 0;
  for (const p of pending) {
    if (!(await store.grantZrm(memberId, p))) {
      log.error({ memberId }, 'trym zrm claim: no ZRM course configured');
      return n;
    }
    await store.markGranted(p.id, memberId);
    if (p.contactId) await store.setMemberContactId(memberId, p.contactId);
    await store.recordEvent(p.id, 'claimed', { memberId });
    n++;
  }
  if (n) log.info({ memberId, claimed: n }, 'trym zrm claim: course unlocked from pending payment');
  return n;
}

// ── Webhook health (badge on the Trym payments tab) ──────────────────────────

export const QUIET_HOURS = 72;
export const REFUSALS_ALARM_PER_HOUR = 5;
export type HealthLevel = 'ok' | 'quiet' | 'refusing' | 'never';

export function webhookHealth(i: { lastReceivedAt: Date | null; refusedLastHour: number; now: Date }): {
  level: HealthLevel; text: string;
} {
  if (i.refusedLastHour >= REFUSALS_ALARM_PER_HOUR) {
    return { level: 'refusing', text: `${i.refusedLastHour} calls refused in the last hour: check the secret in the Trym workflow` };
  }
  if (!i.lastReceivedAt) return { level: 'never', text: 'No payment received from Trym yet' };
  const hours = (i.now.getTime() - i.lastReceivedAt.getTime()) / 3_600_000;
  if (hours >= QUIET_HOURS) {
    return { level: 'quiet', text: `Nothing from Trym for ${Math.floor(hours / 24)} days: check the workflow is still published` };
  }
  return { level: 'ok', text: 'Receiving payments' };
}

// ── Suggested members (detail drawer) ────────────────────────────────────────

export interface MemberCandidate {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  memberCode: string | null;
  status: string | null;
}
export interface Suggestion extends MemberCandidate { score: number; reasons: string[] }

const lc = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
const last = (digits: string, n: number) => (digits.length >= n ? digits.slice(-n) : '');

/** Members who look like the buyer, best first; the reasons say why. */
export function rankSuggestions(
  buyer: { firstName: string | null; lastName: string | null; email: string | null; phoneE164: string | null },
  candidates: MemberCandidate[], max = 8,
): Suggestion[] {
  const bDigits = (buyer.phoneE164 ?? '').replace(/\D/g, '');
  const bLocal = lc(buyer.email).split('@')[0];
  const bFirst = lc(buyer.firstName);
  const bLast = lc(buyer.lastName);
  const out: Suggestion[] = [];
  for (const c of candidates) {
    let score = 0;
    const reasons: string[] = [];
    const cDigits = (c.phone ?? '').replace(/\D/g, '');
    if (last(bDigits, 10) && last(bDigits, 10) === last(cDigits, 10)) { score += 50; reasons.push('Same phone number'); }
    else if (last(bDigits, 7) && last(bDigits, 7) === last(cDigits, 7)) { score += 30; reasons.push('Phone ends with the same 7 digits'); }
    const cEmail = lc(c.email);
    const cLocal = cEmail.split('@')[0];
    if (bLocal && cEmail === lc(buyer.email)) { score += 50; reasons.push('Same email'); }
    else if (bLocal && cLocal === bLocal) { score += 30; reasons.push('Same email name, different domain'); }
    else if (bLocal.length >= 4 && cLocal.length >= 4 && (cLocal.includes(bLocal) || bLocal.includes(cLocal))) {
      score += 15; reasons.push('Similar email');
    }
    const cFirst = lc(c.firstName);
    const cLast = lc(c.lastName);
    if (bFirst && bLast && cFirst === bFirst && cLast === bLast) { score += 25; reasons.push('Same name'); }
    else {
      if (bFirst && cFirst === bFirst) { score += 8; reasons.push('Same first name'); }
      if (bLast && cLast === bLast) { score += 6; reasons.push('Same last name'); }
    }
    if (score >= 14) out.push({ ...c, score, reasons });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, max);
}

// ── Daily check against Trym (payments missed by the webhook) ────────────────

/** One item of GET services.leadconnectorhq.com/payments/transactions (only the fields used). */
export interface TrymTxn {
  _id: string;
  chargeId?: string | null;
  entityId?: string | null;
  contactId?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  currency?: string | null;
  amount?: number | null;
  amountRefunded?: number | null;
  status?: unknown;
  liveMode?: boolean | null;
  entitySourceName?: string | null;
  createdAt?: string | null;
  fulfilledAt?: string | null;
}

const PAID_STATUSES = ['succeeded', 'success', 'paid', 'captured', 'completed'];

export function txnStatus(t: TrymTxn): string {
  const s = t.status as any;
  return lc(typeof s === 'string' ? s : s?.status ?? s?.value ?? s?.name ?? '');
}

/** A paid, live, unrefunded ZRM payment: the ZRM price, or a source named like ZRM. */
export function isZrmTxn(t: TrymTxn, expectedAmount: number): boolean {
  if (!t?._id || !PAID_STATUSES.includes(txnStatus(t))) return false;
  if (t.liveMode === false) return false;
  if (t.currency && t.currency.toUpperCase() !== ZRM_EXPECTED_CURRENCY) return false;
  if ((t.amountRefunded ?? 0) > 0) return false;
  const amount = typeof t.amount === 'number' ? Math.round(t.amount * 100) / 100 : null;
  return amount === expectedAmount || /\bzrm\b|zero\s*rupee/i.test(t.entitySourceName ?? '');
}

export const txnIds = (t: TrymTxn): string[] =>
  [t._id, t.chargeId, t.entityId].filter((v): v is string => typeof v === 'string' && !!v.trim());

/** A transaction the webhook never delivered, as a payment: always flagged for review. */
export function txnToPayment(t: TrymTxn, expectedAmount: number, now: Date): TrymPayment {
  const name = cleanValue(t.contactName) ?? '';
  const [firstName, ...rest] = name.split(/\s+/);
  const paid = parsePaidAt(t.fulfilledAt || t.createdAt, now);
  const amount = typeof t.amount === 'number' ? Math.round(t.amount * 100) / 100 : null;
  const email = normEmail(t.contactEmail);
  const contactId = cleanValue(t.contactId);
  const warnings = ['found_by_check'];
  if (amount !== expectedAmount) warnings.push('amount_unexpected');
  const txnCurrency = (t.currency ?? ZRM_EXPECTED_CURRENCY).toUpperCase();
  if (txnCurrency !== ZRM_EXPECTED_CURRENCY) warnings.push('currency_unexpected');
  if (isAmountShort(amount, txnCurrency, expectedAmount)) warnings.push('amount_short');
  if (!email && !contactId) warnings.push('no_contact_details');
  return {
    dedupeKey: `txn:${t._id}`, transactionId: t._id, orderId: cleanValue(t.entityId), contactId,
    firstName: firstName || null, lastName: rest.join(' ') || null, email, phoneRaw: null, phoneE164: null,
    productName: cleanValue(t.entitySourceName), productOk: true,
    amountRaw: amount == null ? null : String(amount), amount, currency: (t.currency ?? ZRM_EXPECTED_CURRENCY).toUpperCase(),
    paidAtRaw: paid.raw, paidAt: paid.at, needsReview: true, warnings, altIds: txnIds(t), source: 'trym_check',
  };
}

/** Transactions to add: ZRM, and not known by any of their ids. */
export function pickMissedTransactions(txns: TrymTxn[], knownIds: Set<string>, expectedAmount: number): TrymTxn[] {
  return txns.filter((t) => isZrmTxn(t, expectedAmount) && !txnIds(t).some((id) => knownIds.has(id)));
}

// ── CSV export ───────────────────────────────────────────────────────────────

/** One CSV cell: quoted when needed; a leading = + - @ is defused so spreadsheets don't run it. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** IST date + time for the export, e.g. 2026-12-05 15:10. */
export function istStamp(d: Date | string | null): string {
  if (!d) return '';
  const t = new Date(new Date(d).getTime() + 330 * 60_000);
  return t.toISOString().slice(0, 16).replace('T', ' ');
}

// ── WhatsApp to the buyer (off until switched on in the tab) ─────────────────

export function unlockMessage(firstName: string | null, appUrl: string): string {
  return `Hi ${firstName || 'there'}, we have received your payment for Zero Rupee Marketing and the course is now unlocked in your TBT account. Open ${appUrl}/courses to start learning.`;
}

export function signupMessage(firstName: string | null, appUrl: string): string {
  return `Hi ${firstName || 'there'}, thank you for paying for Zero Rupee Marketing. To get the course, create your TBT account at ${appUrl}/signup with this phone number. The course unlocks by itself once you log in.`;
}
