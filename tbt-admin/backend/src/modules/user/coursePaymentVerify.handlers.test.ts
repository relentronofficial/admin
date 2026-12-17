import crypto from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The REAL course /verify handlers (single course, bundle, All Packages)
// against an in-memory course_payments table. A receipt only completes the
// payment record whose own order it is for, and one Razorpay payment never
// completes two purchases. No database, Razorpay or member data involved.

vi.mock('../../config/env.js', () => ({
  env: {
    RAZORPAY_KEY_ID: 'rzp_test', RAZORPAY_KEY_SECRET: 'sec', RAZORPAY_WEBHOOK_SECRET: 'wh',
    PROGRAM_TIMEZONE: 'Asia/Kolkata', MENTORSHIP_DEMO_MEMBER_ID: '', MENTORSHIP_DEMO_EMAIL: '',
  },
}));
vi.mock('../../lib/pushNotifications.js', () => ({ sendPushToMember: async () => {} }));
const granted = vi.hoisted(() => ({ single: [] as string[], pkg: [] as string[] }));
vi.mock('../../lib/coursePaymentGrant.js', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    grantCourseAccessAfterPayment: async (p: any) => { granted.single.push(p.paymentRecordId); rows.get(p.paymentRecordId)!.razorpay_payment_id = p.razorpayPaymentId; },
    loadPaymentForGrant: async (_db: any, id: string) => rows.get(id) ?? null,
    grantPaymentAccess: async (p: any) => { granted.pkg.push(p.payment.id); if (p.razorpayPaymentId) p.payment.razorpay_payment_id = p.razorpayPaymentId; return { failed: [], courseIds: [p.payment.course_id] }; },
  };
});

const user = await import('./controller.js');

const MEMBER = '31000000-0000-4000-8000-000000000001';
const CHEAP = '41000000-0000-4000-8000-000000000001';
const DEAR = '41000000-0000-4000-8000-000000000002';
const R_CHEAP = '51000000-0000-4000-8000-000000000001';
const R_DEAR = '51000000-0000-4000-8000-000000000002';
const sign = (o: string, p: string) => crypto.createHmac('sha256', 'sec').update(`${o}|${p}`).digest('hex');

type Row = { id: string; member_id: string; course_id: string; status: string; razorpay_order_id: string | null; razorpay_payment_id: string | null; bundle_data?: unknown; payment_type?: string };
const rows = new Map<string, Row>();

const prisma: any = {
  $queryRawUnsafe: async (sql: string, ...a: any[]) => {
    if (/FROM course_payments WHERE id = \$1::uuid AND member_id/.test(sql)) {
      const r = rows.get(a[0]);
      return r && r.member_id === a[1] && r.course_id === a[2] ? [{ ...r }] : [];
    }
    if (sql.includes('FROM course_payments WHERE razorpay_payment_id = $1')) {
      return [...rows.values()].filter((r) => r.razorpay_payment_id === a[0] && r.id !== a[1]).map(() => ({ '?column?': 1 }));
    }
    if (sql.includes('FROM courses')) return [{ access_duration_days: null }];
    return [];
  },
  $executeRawUnsafe: async () => 0,
};

function call(handler: any, courseId: string, body: any) {
  const r: any = { code: 200, body: null };
  r.status = (c: number) => { r.code = c; return r; };
  r.header = () => r;
  r.send = (b: any) => { r.body = b; return r; };
  const req: any = { params: { id: courseId }, memberId: MEMBER, body, server: { prisma, redis: null, io: null }, log: { info() {}, warn() {}, error() {} } };
  return Promise.resolve(handler(req, r)).then(() => r);
}
const receipt = (order: string, pay: string, record: string) =>
  ({ paymentRecordId: record, razorpayOrderId: order, razorpayPaymentId: pay, razorpaySignature: sign(order, pay) });

beforeEach(() => {
  granted.single.length = 0;
  granted.pkg.length = 0;
  rows.clear();
  rows.set(R_CHEAP, { id: R_CHEAP, member_id: MEMBER, course_id: CHEAP, status: 'pending', razorpay_order_id: 'order_CHEAP', razorpay_payment_id: null });
  rows.set(R_DEAR, { id: R_DEAR, member_id: MEMBER, course_id: DEAR, status: 'pending', razorpay_order_id: 'order_DEAR', razorpay_payment_id: null });
});

const handlers = [
  ['single course', () => user.verifyRazorpayPaymentHandler, 'single'],
  ['bundle', () => user.verifyBundlePaymentHandler, 'pkg'],
  ['All Packages', () => user.verifyAllAccessPaymentHandler, 'pkg'],
] as const;

describe.each(handlers)('%s /verify', (_name, h, kind) => {
  it("its own order's receipt completes it", async () => {
    const r = await call(h(), DEAR, receipt('order_DEAR', 'pay_1', R_DEAR));
    expect(r.code).toBe(200);
    expect(granted[kind]).toEqual([R_DEAR]);
  });

  it("refuses a real receipt from a different, cheaper order (price swap)", async () => {
    const r = await call(h(), DEAR, receipt('order_CHEAP', 'pay_cheap', R_DEAR));
    expect(r.code).toBe(400);
    expect(r.body.error.message).toBe('ORDER_MISMATCH');
    expect(granted[kind]).toEqual([]);
  });

  it('refuses a receipt from an order the server never created for any record', async () => {
    const r = await call(h(), DEAR, receipt('order_COINPACK', 'pay_coins', R_DEAR));
    expect(r.body.error.message).toBe('ORDER_MISMATCH');
    expect(granted[kind]).toEqual([]);
  });

  it('refuses a payment that already completed another purchase', async () => {
    rows.get(R_CHEAP)!.razorpay_payment_id = 'pay_used';
    rows.get(R_CHEAP)!.status = 'completed';
    const r = await call(h(), DEAR, receipt('order_DEAR', 'pay_used', R_DEAR));
    expect(r.code).toBe(409);
    expect(r.body.error.message).toBe('PAYMENT_ALREADY_USED');
    expect(granted[kind]).toEqual([]);
  });

  it('refuses a forged signature and missing details', async () => {
    const forged = { ...receipt('order_DEAR', 'pay_1', R_DEAR), razorpaySignature: 'x'.repeat(64) };
    expect((await call(h(), DEAR, forged)).body.error.message).toBe('SIGNATURE_INVALID');
    expect((await call(h(), DEAR, { paymentRecordId: R_DEAR })).body.error.message).toBe('INVALID_PAYMENT_DETAILS');
    expect(granted[kind]).toEqual([]);
  });

  it("another member's record is not found", async () => {
    rows.get(R_DEAR)!.member_id = '31000000-0000-4000-8000-000000000009';
    const r = await call(h(), DEAR, receipt('order_DEAR', 'pay_1', R_DEAR));
    expect(r.code).toBe(404);
  });
});
