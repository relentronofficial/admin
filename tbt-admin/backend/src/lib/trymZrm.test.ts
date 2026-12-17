import { describe, expect, it, vi } from 'vitest';
import {
  PLACEHOLDER_SECRET, TRYM_LOCATION_ID, ZRM_PRODUCT_NAME,
  csvCell, isZrmTxn, paidAtHasTime, istStamp, pickMissedTransactions, rankSuggestions, signupMessage, toCsv, txnToPayment,
  unlockMessage, webhookHealth,
  attentionReason, buildPaymentListWhere, checkSecret, needsAttention, parsePaymentListFilters,
  claimPendingTrymZrm, cleanValue, maskEmail, maskPhone, normEmail, normPhone, parseAmount, parsePaidAt,
  isAmountShort, parseTrymPayment, processTrymPayment, secretOk,
  type PaymentStatus, type StoredPayment, type TrymPayment, type TrymZrmStore,
} from './trymZrm.js';

const RECEIVED = new Date('2026-12-05T10:00:00Z');

function body(over: Record<string, unknown> = {}) {
  return {
    event: 'zrm_payment',
    locationId: TRYM_LOCATION_ID,
    contactId: 'c_123',
    firstName: 'Kavi',
    lastName: 'Raj',
    phone: '+91 98765 43210',
    email: ' Kavi.Raj@Example.com ',
    orderId: '{{payment.invoice.number}}',
    transactionId: 'txn_abc',
    productName: ZRM_PRODUCT_NAME,
    amount: '588.82',
    currency: 'INR',
    paidAt: '2026-12-05T09:30:00Z',
    ...over,
  };
}

// ── In-memory store ─────────────────────────────────────────────────────────

interface Row extends StoredPayment { p: TrymPayment; status: PaymentStatus; memberId: string | null; blocked: string[] }
interface Member { id: string; email: string | null; phoneE164: string | null; contactId: string | null }

function memStore(opts: { members?: Member[]; courseConfigured?: boolean } = {}) {
  const rows: Row[] = [];
  const members: Member[] = opts.members ?? [];
  const grants: Array<{ memberId: string; paymentId: string }> = [];
  const events: Array<{ paymentId: string; kind: string; detail?: Record<string, unknown> }> = [];
  const store: TrymZrmStore = {
    async insertPayment(p, _raw, status) {
      if (rows.some((r) => r.dedupeKey === p.dedupeKey)) return null;
      if (rows.some((r) => p.altIds.some((id) => r.p.altIds.includes(id) || r.transactionId === id))) return null;
      const r: Row = { id: `pay_${rows.length + 1}`, dedupeKey: p.dedupeKey, transactionId: p.transactionId, paidAt: p.paidAt, contactId: p.contactId, p, status, memberId: null, blocked: [] };
      rows.push(r);
      return r;
    },
    async findMember({ email, phoneE164, contactId }, exclude = []) {
      const ok = members.filter((m) => !exclude.includes(m.id));
      return (email && ok.find((m) => m.email === email)?.id)
        || (phoneE164 && ok.find((m) => m.phoneE164 === phoneE164)?.id)
        || (contactId && ok.find((m) => m.contactId === contactId)?.id)
        || null;
    },
    async grantZrm(memberId, p) {
      if (opts.courseConfigured === false) return false;
      grants.push({ memberId, paymentId: p.id });
      return true;
    },
    async markGranted(id, memberId) {
      const r = rows.find((x) => x.id === id)!;
      r.status = 'granted';
      r.memberId = memberId;
    },
    async setMemberContactId(memberId, contactId) {
      const m = members.find((x) => x.id === memberId)!;
      if (!m.contactId) m.contactId = contactId;
    },
    async memberIdentity(memberId) {
      const m = members.find((x) => x.id === memberId);
      return m ? { email: m.email, phoneE164: m.phoneE164, contactId: m.contactId } : null;
    },
    async recordEvent(paymentId, kind, detail) {
      events.push({ paymentId, kind, detail });
    },
    async pendingFor({ memberId, email, phoneE164, contactId }) {
      return rows.filter((r) => r.status === 'pending' && !r.memberId && !r.blocked.includes(memberId) && !r.p.warnings.includes('amount_short') && (
        (email && r.p.email === email) || (phoneE164 && r.p.phoneE164 === phoneE164) || (contactId && r.contactId === contactId)));
    },
  };
  return { store, rows, members, grants, events };
}

const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const parse = (over: Record<string, unknown> = {}) => {
  const r = parseTrymPayment(body(over), RECEIVED);
  if (!r.ok) throw new Error(r.error);
  return r.payment;
};

// ── Secret ──────────────────────────────────────────────────────────────────

describe('secretOk', () => {
  it('accepts the right secret', () => expect(secretOk('s3cret-value', 's3cret-value')).toBe(true));
  it('rejects a wrong or missing secret', () => {
    expect(secretOk('nope', 's3cret-value')).toBe(false);
    expect(secretOk(undefined, 's3cret-value')).toBe(false);
    expect(secretOk('', 's3cret-value')).toBe(false);
  });
  it('rejects when TBT has no secret configured', () => {
    expect(secretOk('anything', undefined)).toBe(false);
    expect(secretOk('anything', '')).toBe(false);
  });
  it('rejects the placeholder even if the env var is set to it', () => {
    expect(secretOk(PLACEHOLDER_SECRET, PLACEHOLDER_SECRET)).toBe(false);
    expect(secretOk(PLACEHOLDER_SECRET, 's3cret-value')).toBe(false);
  });
});

// ── Field parsing ──────────────────────────────────────────────────────────

describe('field cleaning', () => {
  it('treats empty strings and unfilled placeholders as missing', () => {
    expect(cleanValue('')).toBeNull();
    expect(cleanValue('   ')).toBeNull();
    expect(cleanValue('{{payment.invoice.number}}')).toBeNull();
    expect(cleanValue(' INV-12 ')).toBe('INV-12');
  });
  it('parses amounts leniently', () => {
    expect(parseAmount('588.82')).toBe(588.82);
    expect(parseAmount('₹588.82')).toBe(588.82);
    expect(parseAmount('INR 1,588.82')).toBe(1588.82);
    expect(parseAmount('{{payment.total_amount}}')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });
  it('normalises phones to E.164 (India by default, other countries kept)', () => {
    expect(normPhone('98765 43210')).toBe('+919876543210');
    expect(normPhone('+91-98765-43210')).toBe('+919876543210');
    expect(normPhone('919876543210')).toBe('+919876543210');
    expect(normPhone('+1 (415) 555-2671')).toBe('+14155552671');
    expect(normPhone('12')).toBeNull();
    expect(normPhone('{{contact.phone}}')).toBeNull();
  });
  it('trims and lowercases email', () => {
    expect(normEmail('  A.B@Ex.COM ')).toBe('a.b@ex.com');
    expect(normEmail('not-an-email')).toBeNull();
  });
  it('masks for logs', () => {
    expect(maskEmail('kavi.raj@example.com')).toBe('ka***@example.com');
    expect(maskPhone('+919876543210')).toBe('+91******10');
  });
});

describe('parsePaidAt', () => {
  it('keeps ISO times with a zone', () => {
    expect(parsePaidAt('2026-12-05T09:30:00Z', RECEIVED)).toMatchObject({ parsed: true, at: new Date('2026-12-05T09:30:00Z') });
    expect(parsePaidAt('2026-12-05T15:00:00+05:30', RECEIVED).at.toISOString()).toBe('2026-12-05T09:30:00.000Z');
  });
  it('reads readable dates without a zone as India time', () => {
    const want = '2026-12-05T09:00:00.000Z'; // 2:30 PM IST
    expect(parsePaidAt('2026-12-05 14:30', RECEIVED).at.toISOString()).toBe(want);
    expect(parsePaidAt('05-12-2026 14:30', RECEIVED).at.toISOString()).toBe(want);
    expect(parsePaidAt('Dec 5, 2026 2:30 PM', RECEIVED).at.toISOString()).toBe(want);
    expect(parsePaidAt('5 December 2026, 2:30 pm', RECEIVED).at.toISOString()).toBe(want);
    expect(parsePaidAt('2026-12-05', RECEIVED).at.toISOString()).toBe('2026-12-04T18:30:00.000Z');
  });
  it('reads epoch seconds and milliseconds', () => {
    expect(parsePaidAt('1796463000', RECEIVED).at.toISOString()).toBe(new Date(1796463000 * 1000).toISOString());
    expect(parsePaidAt('1796463000000', RECEIVED).parsed).toBe(true);
  });
  it('falls back to the time of receipt, keeping the raw text', () => {
    expect(parsePaidAt('sometime soon', RECEIVED)).toEqual({ at: RECEIVED, parsed: false, raw: 'sometime soon' });
    expect(parsePaidAt('{{payment.created_on}}', RECEIVED)).toEqual({ at: RECEIVED, parsed: false, raw: null });
  });
});

describe('parseTrymPayment', () => {
  it('parses a valid payment', () => {
    const p = parse();
    expect(p).toMatchObject({
      dedupeKey: 'txn:txn_abc', transactionId: 'txn_abc', orderId: null, email: 'kavi.raj@example.com',
      phoneE164: '+919876543210', amount: 588.82, currency: 'INR', productOk: true, needsReview: false, warnings: [],
    });
  });
  it('400s on a wrong event or location, or a non-object body', () => {
    expect(parseTrymPayment(body({ event: 'other' }), RECEIVED).ok).toBe(false);
    expect(parseTrymPayment(body({ locationId: 'xyz' }), RECEIVED).ok).toBe(false);
    expect(parseTrymPayment('nope', RECEIVED).ok).toBe(false);
    expect(parseTrymPayment([], RECEIVED).ok).toBe(false);
  });
  it('without a transactionId: hash key, flagged for review, stable across repeats', () => {
    const a = parse({ transactionId: '' });
    const b = parse({ transactionId: '{{payment.transaction_id}}' });
    expect(a.dedupeKey).toMatch(/^hash:[0-9a-f]{64}$/);
    expect(a.dedupeKey).toBe(b.dedupeKey);
    expect(a.needsReview).toBe(true);
    expect(a.warnings).toContain('no_transaction_id');
    expect(parse({ transactionId: '', amount: '1.00' }).dedupeKey).not.toBe(a.dedupeKey);
  });
  it('treats every unfilled placeholder as missing', () => {
    const p = parse({
      contactId: '{{contact.id}}', email: '{{contact.email}}', phone: '{{contact.phone}}',
      amount: '{{payment.total_amount}}', currency: '{{payment.currency_code}}', paidAt: '{{payment.created_on}}',
    });
    expect(p).toMatchObject({ contactId: null, email: null, phoneE164: null, amount: null, currency: null, paidAt: RECEIVED });
    expect(p.needsReview).toBe(true);
    expect(p.warnings).toEqual(expect.arrayContaining(['no_contact_details', 'amount_unexpected', 'currency_unexpected', 'paid_at_missing']));
  });
  it('flags odd amount/currency and an invalid phone without failing', () => {
    const p = parse({ amount: '₹499', currency: 'usd', phone: '123' });
    expect(p.amount).toBe(499);
    expect(p.currency).toBe('USD');
    expect(p.warnings).toEqual(expect.arrayContaining(['amount_unexpected', 'currency_unexpected', 'phone_invalid']));
  });
  it('marks a different product', () => {
    const p = parse({ productName: 'Something else' });
    expect(p.productOk).toBe(false);
    expect(p.warnings).toContain('product_mismatch');
  });
});

// ── Processing ──────────────────────────────────────────────────────────────

describe('processTrymPayment', () => {
  const member: Member = { id: 'm1', email: 'kavi.raj@example.com', phoneE164: '+919876543210', contactId: null };

  it('unlocks the course for a member matched by email and remembers the contact id', async () => {
    const s = memStore({ members: [{ ...member }] });
    expect((await processTrymPayment(s.store, parse(), body(), log())).outcome).toBe('granted');
    expect(s.grants).toEqual([{ memberId: 'm1', paymentId: 'pay_1' }]);
    expect(s.rows[0]).toMatchObject({ status: 'granted', memberId: 'm1' });
    expect(s.members[0].contactId).toBe('c_123');
  });

  it('a duplicate notice changes nothing', async () => {
    const s = memStore({ members: [{ ...member }] });
    await processTrymPayment(s.store, parse(), body(), log());
    expect((await processTrymPayment(s.store, parse(), body(), log())).outcome).toBe('duplicate');
    expect(s.rows).toHaveLength(1);
    expect(s.grants).toHaveLength(1);
  });

  it('matches by phone when the email differs, then by contact id', async () => {
    const s = memStore({ members: [{ ...member, email: 'other@x.com' }] });
    expect((await processTrymPayment(s.store, parse(), body(), log())).outcome).toBe('granted');
    const s2 = memStore({ members: [{ id: 'm2', email: null, phoneE164: null, contactId: 'c_123' }] });
    expect((await processTrymPayment(s2.store, parse({ transactionId: 't2' }), body(), log())).outcome).toBe('granted');
    expect(s2.grants[0].memberId).toBe('m2');
  });

  it('a different product is stored but never unlocked', async () => {
    const s = memStore({ members: [{ ...member }] });
    const l = log();
    expect((await processTrymPayment(s.store, parse({ productName: 'Other' }), body(), l)).outcome).toBe('held_product');
    expect(s.rows[0].status).toBe('held_product');
    expect(s.grants).toHaveLength(0);
    expect(l.warn).toHaveBeenCalled();
  });

  it('holds a payment below the ZRM price for review instead of unlocking', async () => {
    const s = memStore({ members: [{ ...member }] });
    const l = log();
    const p = parse({ amount: '499' });
    expect(p.warnings).toEqual(expect.arrayContaining(['amount_unexpected', 'amount_short']));
    expect(p.needsReview).toBe(true);
    const r = await processTrymPayment(s.store, p, body(), l);
    expect(r.outcome).toBe('pending');
    expect(s.grants).toEqual([]);
    expect(s.events.map((e) => e.kind)).toContain('held_amount');
    expect(l.warn).toHaveBeenCalled();
    expect(needsAttention(r, p)).toBe(true);
    expect(attentionReason(r, p)).toMatch(/less than the ZRM price/);
  });

  it('a short payment is not unlocked later when the member logs in', async () => {
    const s = memStore({ members: [] });
    await processTrymPayment(s.store, parse({ amount: '1' }), body(), log());
    s.members.push({ ...member });
    expect(await claimPendingTrymZrm(s.store, 'm1', log())).toBe(0);
    expect(s.grants).toEqual([]);
  });

  it('holds another currency, but still unlocks an overpayment', async () => {
    const s = memStore({ members: [{ ...member }] });
    expect((await processTrymPayment(s.store, parse({ currency: 'USD' }), body(), log())).outcome).toBe('pending');
    const over = parse({ amount: '600', transactionId: 'txn_over' });
    expect(over.warnings).toContain('amount_unexpected');
    expect(over.warnings).not.toContain('amount_short');
    expect((await processTrymPayment(s.store, over, body(), log())).outcome).toBe('granted');
  });

  it('isAmountShort uses the configured price and tolerates paise rounding', () => {
    expect(isAmountShort(588.82, 'INR', 588.82)).toBe(false);
    expect(isAmountShort(588.818, 'inr', 588.82)).toBe(false);
    expect(isAmountShort(588.8, 'INR', 588.82)).toBe(true);
    expect(isAmountShort(null, null, 588.82)).toBe(false);
    expect(isAmountShort(699, 'INR', 699)).toBe(false);
  });

  it('leaves it pending when no ZRM course is configured', async () => {
    const s = memStore({ members: [{ ...member }], courseConfigured: false });
    expect((await processTrymPayment(s.store, parse(), body(), log())).outcome).toBe('pending');
    expect(s.rows[0].status).toBe('pending');
  });

  it('never logs a full email or phone', async () => {
    const s = memStore({ members: [{ ...member }] });
    const l = log();
    await processTrymPayment(s.store, parse(), body(), l);
    const logged = JSON.stringify([...l.info.mock.calls, ...l.warn.mock.calls, ...l.error.mock.calls]);
    expect(logged).not.toContain('kavi.raj@example.com');
    expect(logged).not.toContain('9876543210');
  });

  it('no member yet → pending → unlocked when they sign up / log in', async () => {
    const s = memStore();
    expect((await processTrymPayment(s.store, parse(), body(), log())).outcome).toBe('pending');
    expect(s.rows[0].status).toBe('pending');
    expect(s.grants).toHaveLength(0);

    // Later someone signs up with that phone (different email): first login claims it.
    s.members.push({ id: 'new1', email: 'someone@else.com', phoneE164: '+919876543210', contactId: null });
    expect(await claimPendingTrymZrm(s.store, 'new1', log())).toBe(1);
    expect(s.rows[0]).toMatchObject({ status: 'granted', memberId: 'new1' });
    expect(s.members[0].contactId).toBe('c_123');
    // A second login finds nothing left.
    expect(await claimPendingTrymZrm(s.store, 'new1', log())).toBe(0);
    expect(s.grants).toHaveLength(1);
  });

  it('a member with no matching payment claims nothing', async () => {
    const s = memStore({ members: [{ id: 'x', email: 'x@x.com', phoneE164: '+919999999999', contactId: null }] });
    await processTrymPayment(s.store, parse(), body(), log()); // pending, different person
    expect(await claimPendingTrymZrm(s.store, 'x', log())).toBe(0);
    expect(s.rows[0].status).toBe('pending');
  });
});

// ── Admin tab helpers ───────────────────────────────────────────────────────

describe('checkSecret (reason for the refused-requests list)', () => {
  it('names why a call was refused', () => {
    expect(checkSecret('abc', 'abc')).toBe('ok');
    expect(checkSecret('abc', undefined)).toBe('not_configured');
    expect(checkSecret('abc', PLACEHOLDER_SECRET)).toBe('not_configured');
    expect(checkSecret(undefined, 'abc')).toBe('missing_secret');
    expect(checkSecret(PLACEHOLDER_SECRET, 'abc')).toBe('placeholder_secret');
    expect(checkSecret('nope', 'abc')).toBe('wrong_secret');
  });
});

describe('needsAttention / attentionReason', () => {
  const clean = { needsReview: false, warnings: [] as string[] };
  it('alerts on anything not unlocked automatically, or flagged; never on duplicates', () => {
    expect(needsAttention({ outcome: 'granted', paymentId: 'p' }, clean)).toBe(false);
    expect(needsAttention({ outcome: 'granted', paymentId: 'p' }, { needsReview: true })).toBe(true);
    expect(needsAttention({ outcome: 'pending', paymentId: 'p' }, clean)).toBe(true);
    expect(needsAttention({ outcome: 'held_product', paymentId: 'p' }, clean)).toBe(true);
    expect(needsAttention({ outcome: 'duplicate', paymentId: null }, { needsReview: true })).toBe(false);
  });
  it('explains in plain words', () => {
    expect(attentionReason({ outcome: 'pending', paymentId: 'p' }, clean)).toMatch(/no TBT account/);
    expect(attentionReason({ outcome: 'held_product', paymentId: 'p' }, clean)).toMatch(/different product/);
    expect(attentionReason({ outcome: 'granted', paymentId: 'p' }, { needsReview: true, warnings: ['no_transaction_id'] })).toMatch(/no transaction ID/);
  });
});

describe('admin list filters', () => {
  it('parses and bounds the query', () => {
    expect(parsePaymentListFilters({})).toEqual({ status: null, needsReview: false, flag: null, search: null, from: null, to: null, page: 1, limit: 25 });
    const f = parsePaymentListFilters({ status: 'pending', review: '1', search: '  kavi ', from: '2026-12-01', to: 'bad', page: '3', limit: '500' });
    expect(parsePaymentListFilters({ flag: 'overdue' }).flag).toBe('overdue');
    expect(parsePaymentListFilters({ flag: 'drop table' }).flag).toBeNull();
    expect(buildPaymentListWhere({ ...parsePaymentListFilters({ flag: 'amount' }) }).where).toContain("warnings ? 'amount_unexpected'");
    expect(f).toMatchObject({ status: 'pending', needsReview: true, search: 'kavi', from: '2026-12-01', to: null, page: 3, limit: 100 });
    expect(parsePaymentListFilters({ status: 'DROP TABLE' }).status).toBeNull();
  });
  it('builds a parameterised WHERE — values never in the SQL', () => {
    expect(buildPaymentListWhere(parsePaymentListFilters({}))).toEqual({ where: '', params: [] });
    const { where, params } = buildPaymentListWhere(parsePaymentListFilters({
      status: 'pending', review: '1', search: "98765 o'brien%", from: '2026-12-01', to: '2026-12-05',
    }));
    expect(where).toContain('p.status = $1');
    expect(where).toContain('p.needs_review = TRUE AND p.reviewed_at IS NULL');
    expect(where).not.toContain("o'brien");
    expect(params[0]).toBe('pending');
    expect(params[1]).toBe(String.raw`%98765 o'brien\%%`);
    expect(params[2]).toBe('%98765%');
    expect(params.slice(3)).toEqual(['2026-12-01', '2026-12-05']);
    expect(where).toContain("AT TIME ZONE 'Asia/Kolkata'");
  });
  it('skips the phone clause when the search has under 4 digits', () => {
    const { where, params } = buildPaymentListWhere(parsePaymentListFilters({ search: 'kavi' }));
    expect(where).not.toContain('phone_e164 LIKE');
    expect(params).toEqual(['%kavi%']);
  });
});

describe('payment history events', () => {
  it('records received → auto_unlocked, and received → waiting → claimed', async () => {
    const a = memStore({ members: [{ id: 'm1', email: 'kavi.raj@example.com', phoneE164: null, contactId: null }] });
    await processTrymPayment(a.store, parse(), {}, log());
    expect(a.events.map((e) => e.kind)).toEqual(['received', 'auto_unlocked']);

    const b = memStore();
    await processTrymPayment(b.store, parse(), {}, log());
    b.members.push({ id: 'm9', email: 'kavi.raj@example.com', phoneE164: null, contactId: null });
    await claimPendingTrymZrm(b.store, 'm9', log());
    expect(b.events.map((e) => e.kind)).toEqual(['received', 'waiting', 'claimed']);
  });

  it('an undone unlock is never claimed again by the same member', async () => {
    const b = memStore();
    await processTrymPayment(b.store, parse(), {}, log());
    b.rows[0].blocked.push('m9');
    b.members.push({ id: 'm9', email: 'kavi.raj@example.com', phoneE164: null, contactId: null });
    expect(await claimPendingTrymZrm(b.store, 'm9', log())).toBe(0);
  });
});

describe('expected amount setting', () => {
  it('flags against the price set in the tab', () => {
    const r = parseTrymPayment(body({ amount: '699' }), RECEIVED, { expectedAmount: 699 });
    expect(r.ok && r.payment.warnings).not.toContain('amount_unexpected');
    const r2 = parseTrymPayment(body({ amount: '588.82' }), RECEIVED, { expectedAmount: 699 });
    expect(r2.ok && r2.payment.warnings).toContain('amount_unexpected');
  });
  it('a webhook payment carries its ids for de-duplication', () => {
    expect(parse({ orderId: 'ord_1' }).altIds).toEqual(['txn_abc', 'ord_1']);
  });
});

describe('webhookHealth', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  it('ok / quiet / refusing / never', () => {
    expect(webhookHealth({ lastReceivedAt: new Date('2026-12-05T09:00:00Z'), refusedLastHour: 0, now }).level).toBe('ok');
    expect(webhookHealth({ lastReceivedAt: new Date('2026-12-01T09:00:00Z'), refusedLastHour: 0, now }).level).toBe('quiet');
    expect(webhookHealth({ lastReceivedAt: now, refusedLastHour: 5, now }).level).toBe('refusing');
    expect(webhookHealth({ lastReceivedAt: null, refusedLastHour: 0, now }).level).toBe('never');
  });
});

describe('rankSuggestions', () => {
  const buyer = { firstName: 'Kavi', lastName: 'Raj', email: 'kavi.raj@gmail.com', phoneE164: '+919876543210' };
  const c = (id: string, over: Partial<{ firstName: string; lastName: string; email: string; phone: string }>) => ({
    id, firstName: null, lastName: null, email: null, phone: null, memberCode: null, status: 'active', ...over,
  });
  it('ranks by phone, email and name, with reasons, and drops weak matches', () => {
    const out = rankSuggestions(buyer, [
      c('name', { firstName: 'Kavi', lastName: 'Raj', email: 'x@y.com' }),
      c('phone', { phone: '9876543210', firstName: 'K' }),
      c('email', { email: 'kavi.raj@yahoo.com' }),
      c('weak', { firstName: 'Kavi', email: 'z@z.com' }),
    ]);
    expect(out.map((s) => s.id)).toEqual(['phone', 'email', 'name']);
    expect(out[0].reasons).toContain('Same phone number');
    expect(out[1].reasons).toContain('Same email name, different domain');
  });
});

describe('daily check against Trym', () => {
  const txn = (over: Record<string, unknown> = {}) => ({
    _id: 't1', chargeId: 'ch_1', entityId: 'ord_1', contactId: 'c_9', contactName: 'Priya Devi Kumar',
    contactEmail: 'Priya@Example.com', currency: 'INR', amount: 588.82, status: 'succeeded', liveMode: true,
    entitySourceName: 'ZRM payment link', createdAt: '2026-12-05T08:00:00Z', ...over,
  });
  it('keeps paid, live, unrefunded ZRM payments', () => {
    expect(isZrmTxn(txn(), 588.82)).toBe(true);
    expect(isZrmTxn(txn({ amount: 100, entitySourceName: 'Zero Rupee Marketing' }), 588.82)).toBe(true);
    expect(isZrmTxn(txn({ amount: 100, entitySourceName: 'Other' }), 588.82)).toBe(false);
    expect(isZrmTxn(txn({ status: 'failed' }), 588.82)).toBe(false);
    expect(isZrmTxn(txn({ status: { status: 'succeeded' } }), 588.82)).toBe(true);
    expect(isZrmTxn(txn({ liveMode: false }), 588.82)).toBe(false);
    expect(isZrmTxn(txn({ amountRefunded: 588.82 }), 588.82)).toBe(false);
  });
  it('skips transactions already known by any id', () => {
    const t = [txn(), txn({ _id: 't2', chargeId: 'ch_2', entityId: null }), txn({ _id: 't3', chargeId: null, entityId: null })];
    expect(pickMissedTransactions(t, new Set(['ord_1', 'ch_2']), 588.82).map((x) => x._id)).toEqual(['t3']);
  });
  it('turns a transaction into a payment flagged for review', () => {
    const p = txnToPayment(txn(), 588.82, RECEIVED);
    expect(p).toMatchObject({
      dedupeKey: 'txn:t1', transactionId: 't1', orderId: 'ord_1', firstName: 'Priya', lastName: 'Devi Kumar',
      email: 'priya@example.com', productOk: true, needsReview: true, source: 'trym_check', amount: 588.82,
    });
    expect(p.warnings).toEqual(['found_by_check']);
    expect(p.altIds).toEqual(['t1', 'ch_1', 'ord_1']);
    expect(p.paidAt.toISOString()).toBe('2026-12-05T08:00:00.000Z');
  });
  it('is stored once even when the webhook delivers it later under the charge id', async () => {
    const m = memStore();
    await processTrymPayment(m.store, txnToPayment(txn(), 588.82, RECEIVED), {}, log());
    const r = await processTrymPayment(m.store, parse({ transactionId: 'ch_1' }), {}, log());
    expect(r.outcome).toBe('duplicate');
    expect(m.rows).toHaveLength(1);
  });
});

describe('CSV export', () => {
  it('quotes, escapes and defuses formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(null)).toBe('');
    expect(toCsv(['A', 'B'], [[1, 'x']])).toBe('A,B\r\n1,x\r\n');
  });
  it('stamps in IST', () => expect(istStamp('2026-12-05T09:40:00Z')).toBe('2026-12-05 15:10'));
});

describe('buyer WhatsApp messages', () => {
  it('names the buyer and links to the app', () => {
    expect(unlockMessage('Kavi', 'https://app.x')).toContain('https://app.x/courses');
    expect(signupMessage(null, 'https://app.x')).toMatch(/^Hi there, .*https:\/\/app\.x\/signup/);
  });
});

describe('Trym empty fields and date-only times', () => {
  it('treats the word "null" / "undefined" as missing', () => {
    expect(cleanValue('null')).toBeNull();
    expect(cleanValue(' NULL ')).toBeNull();
    expect(cleanValue('undefined')).toBeNull();
    expect(parse({ orderId: 'null' }).orderId).toBeNull();
  });
  it('a "null" transaction id is not used as the dedupe key', () => {
    const p = parse({ transactionId: 'null' });
    expect(p.transactionId).toBeNull();
    expect(p.dedupeKey.startsWith('hash:')).toBe(true);
    expect(p.altIds).not.toContain('null');
  });
  it('knows when Trym sent only a date', () => {
    expect(paidAtHasTime('December 5, 2026')).toBe(false);
    expect(paidAtHasTime('05-12-2026')).toBe(false);
    expect(paidAtHasTime('Dec 5, 2026 2:30 PM')).toBe(true);
    expect(paidAtHasTime('2026-12-05T09:30:00Z')).toBe(true);
    expect(paidAtHasTime('1764927000')).toBe(true);
    expect(paidAtHasTime(null)).toBe(true);
  });
});
