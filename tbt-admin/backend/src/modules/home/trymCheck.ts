// Trym payments: the daily check against Trym's payments API (payments the
// webhook missed) and the 24-hour ageing alert. Both run as scheduled jobs
// (jobs/scheduledJobs.ts, off until switched on at /scheduled-jobs); the check
// also runs from the "Check Trym now" button on the Trym payments tab.
//
// API: GET https://services.leadconnectorhq.com/payments/transactions
//      ?altId=<location>&altType=location&startAt=YYYY-MM-DD&endAt=YYYY-MM-DD&limit&offset
//      Authorization: Bearer <TRYM_API_KEY>  (scope payments/transactions.readonly)

import type { FastifyInstance } from 'fastify';
import { env } from '../../config/env.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import {
  OVERDUE_HOURS, TRYM_LOCATION_ID, ZRM_EXPECTED_AMOUNT, pickMissedTransactions, processTrymPayment, txnToPayment,
  type TrymTxn,
} from '../../lib/trymZrm.js';
import { expectedZrmAmount, insertEvent, logOf, prismaTrymZrmStore } from '../pub/trymZrm.js';

const API = 'https://services.leadconnectorhq.com/payments/transactions';
const PAGE = 100;
const MAX_PAGES = 20;
/** The docs name "v3"; older HighLevel endpoints take 2021-07-28. Tried in this order. */
const API_VERSIONS = ['v3', '2021-07-28'];

const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export class TrymApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function fetchPage(startAt: string, endAt: string, offset: number): Promise<{ data: TrymTxn[]; total: number }> {
  let last: TrymApiError | null = null;
  for (const version of API_VERSIONS) {
    const url = new URL(API);
    url.search = new URLSearchParams({
      altId: TRYM_LOCATION_ID, altType: 'location', locationId: TRYM_LOCATION_ID,
      startAt, endAt, limit: String(PAGE), offset: String(offset),
    }).toString();
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${env.TRYM_API_KEY}`, Version: version, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      const j = (await res.json()) as { data?: TrymTxn[]; totalCount?: number };
      return { data: Array.isArray(j.data) ? j.data : [], total: Number(j.totalCount ?? 0) };
    }
    last = new TrymApiError(
      res.status === 401 || res.status === 403
        ? 'Trym refused the key: check TRYM_API_KEY and that it has the payments/transactions.readonly scope'
        : `Trym answered ${res.status}`,
      res.status,
    );
    if (res.status !== 400 && res.status !== 422) break; // only a version mismatch is worth another try
  }
  throw last!;
}

export interface TrymCheckResult {
  ok: boolean;
  error?: string;
  days: number;
  checked: number;
  found: number;
  unlocked: number;
  waiting: number;
}

/** Adds every paid ZRM transaction from the last `days` days that the webhook never delivered. */
export async function runTrymCheck(fastify: FastifyInstance, now = new Date(), days = 3): Promise<TrymCheckResult> {
  const db = fastify.prisma;
  const result: TrymCheckResult = { ok: true, days, checked: 0, found: 0, unlocked: 0, waiting: 0 };
  const save = async () => {
    await db.$executeRawUnsafe(
      `INSERT INTO zrm_settings (id, trym_check_last_at, trym_check_last_result) VALUES (1, NOW(), $1::jsonb)
       ON CONFLICT (id) DO UPDATE SET trym_check_last_at = NOW(), trym_check_last_result = EXCLUDED.trym_check_last_result`,
      JSON.stringify(result),
    ).catch(() => {});
    return result;
  };
  if (!env.TRYM_API_KEY) return save().then(() => ({ ...result, ok: false, error: 'TRYM_API_KEY is not set' }));

  const startAt = istDate(new Date(now.getTime() - days * 86_400_000));
  const endAt = istDate(new Date(now.getTime() + 86_400_000));
  const txns: TrymTxn[] = [];
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data, total } = await fetchPage(startAt, endAt, page * PAGE);
      txns.push(...data);
      if (data.length < PAGE || txns.length >= total) break;
    }
  } catch (err: any) {
    result.ok = false;
    result.error = err instanceof TrymApiError ? err.message : 'Could not reach Trym';
    fastify.log.error({ err }, 'trym check: fetch failed');
    return save();
  }
  result.checked = txns.length;

  const known = await db.$queryRawUnsafe<{ id: string }[]>(
    `SELECT DISTINCT unnest(alt_ids || ARRAY[transaction_id, order_id]) AS id FROM trym_zrm_payments
      WHERE paid_at > $1::timestamptz`,
    new Date(now.getTime() - (days + 7) * 86_400_000),
  );
  const expected = (await expectedZrmAmount(db)) ?? ZRM_EXPECTED_AMOUNT;
  const missed = pickMissedTransactions(txns, new Set(known.map((k) => k.id).filter(Boolean)), expected);
  const log = logOf(fastify.log);
  const store = prismaTrymZrmStore(db, { log });
  for (const t of missed) {
    const p = txnToPayment(t, expected, now);
    const r = await processTrymPayment(store, p, t, log);
    if (r.outcome === 'duplicate') continue;
    result.found++;
    if (r.outcome === 'granted') result.unlocked++;
    else result.waiting++;
    fastify.io?.to('admin').emit('admin:trym_zrm_payment', { paymentId: r.paymentId, outcome: r.outcome });
    void createAdminNotification(db, {
      title: 'Trym payment the webhook missed',
      body: `${p.firstName ?? 'A buyer'} paid${p.amount != null ? ` ₹${p.amount}` : ''} on Trym but the webhook never arrived. `
        + (r.outcome === 'granted' ? 'The course is now unlocked; please check it.' : 'It is waiting for a member.'),
      type: 'trym_zrm_payment',
      metadata: { paymentId: r.paymentId, outcome: r.outcome },
    });
  }
  if (result.found) fastify.log.info(result, 'trym check: added missed payments');
  return save();
}

/** Alerts admins once about each payment still waiting for a member after OVERDUE_HOURS. */
export async function runTrymAgeing(fastify: FastifyInstance): Promise<{ alerted: number }> {
  const db = fastify.prisma;
  const rows = await db.$queryRawUnsafe<any[]>(
    `UPDATE trym_zrm_payments SET ageing_alerted_at = NOW()
      WHERE status = 'pending' AND reviewed_at IS NULL AND ageing_alerted_at IS NULL
        AND received_at < NOW() - make_interval(hours => $1::int)
      RETURNING id::text AS id, first_name, last_name, amount`,
    OVERDUE_HOURS,
  );
  for (const r of rows) {
    await insertEvent(db, r.id, 'ageing_alert', null);
    const who = [r.first_name, r.last_name].filter(Boolean).join(' ') || 'A buyer';
    void createAdminNotification(db, {
      title: 'Trym payment still waiting',
      body: `${who} paid${r.amount != null ? ` ₹${Number(r.amount)}` : ''} for ZRM over ${OVERDUE_HOURS} hours ago and still has no TBT account.`,
      type: 'trym_zrm_payment',
      metadata: { paymentId: r.id, outcome: 'pending' },
    });
  }
  if (rows.length) fastify.io?.to('admin').emit('admin:trym_zrm_payment', { paymentId: null, outcome: 'ageing' });
  return { alerted: rows.length };
}

export async function previewTrymAgeing(fastify: FastifyInstance) {
  const n = Number((await fastify.prisma.$queryRawUnsafe<{ n: number }[]>(
    `SELECT COUNT(*)::int AS n FROM trym_zrm_payments
      WHERE status = 'pending' AND reviewed_at IS NULL AND ageing_alerted_at IS NULL
        AND received_at < NOW() - make_interval(hours => $1::int)`, OVERDUE_HOURS,
  ))[0]?.n ?? 0);
  return { count: n, unit: 'payments to alert about', notes: ['Admins only: an in-app bell notice per payment, once.'] };
}
