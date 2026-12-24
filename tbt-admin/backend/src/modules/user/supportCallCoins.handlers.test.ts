import crypto from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Drives the REAL member + admin handlers for support-call booking, coin
// unlocks and TBT coin purchases against a small in-memory store that answers
// the SQL they issue. $transaction snapshots the store and restores it if the
// callback throws, like Postgres would roll back — so "atomic" claims are
// checked against behaviour, not just code shape. Nothing here touches a real
// database, Razorpay or any member's data.

const KEY_SECRET = 'test_key_secret';
const WEBHOOK_SECRET = 'test_webhook_secret';

const envMock = vi.hoisted(() => ({
  env: {
    RAZORPAY_KEY_ID: 'rzp_test_key',
    RAZORPAY_KEY_SECRET: 'test_key_secret',
    RAZORPAY_WEBHOOK_SECRET: 'test_webhook_secret',
    PROGRAM_TIMEZONE: 'Asia/Kolkata',
    MENTORSHIP_DEMO_MEMBER_ID: '',
    MENTORSHIP_DEMO_EMAIL: '',
  } as Record<string, string | undefined>,
}));
vi.mock('../../config/env.js', () => envMock);

const rzp = vi.hoisted(() => ({
  created: [] as any[],
  fetched: {} as Record<string, any>,
  nextOrderId: 1,
  failCreate: false,
}));
vi.mock('razorpay', () => ({
  default: class {
    orders = {
      create: async (o: any) => {
        if (rzp.failCreate) throw new Error('Razorpay API unavailable');
        const order = { id: `order_T${rzp.nextOrderId++}`, ...o };
        rzp.created.push(order);
        return order;
      },
      fetch: async (id: string) => {
        if (!rzp.fetched[id]) throw new Error('not found');
        return rzp.fetched[id];
      },
    };
  },
}));

// LiveKit room state for the incoming-call list: room name → participants.
const lkRooms = vi.hoisted(() => ({ rooms: {} as Record<string, Array<{ identity: string; name: string; joinedAt: bigint }>> }));
vi.mock('livekit-server-sdk', async (orig) => ({
  ...(await orig<any>()),
  RoomServiceClient: class {
    async listParticipants(room: string) {
      if (!lkRooms.rooms[room]) throw new Error('requested room does not exist');
      return lkRooms.rooms[room];
    }
  },
}));

const user = await import('./controller.js');
const admin = await import('../support-entitlements/controller.js');
const credits = await import('../credits/controller.js');

const MEMBER = '30000000-0000-4000-8000-000000000001';
const OTHER = '30000000-0000-4000-8000-000000000002';
const S1 = '50000000-0000-4000-8000-000000000001';
const S2 = '50000000-0000-4000-8000-000000000002';
const S3 = '50000000-0000-4000-8000-000000000003';
const PKG = '60000000-0000-4000-8000-000000000001';
const HOUR = 3_600_000;

let seq = 0;
const uuid = () => `9${String(++seq).padStart(7, '0')}-0000-4000-8000-000000000000`;

interface Store {
  members: Record<string, { plan: string; status: string; totalPoints: number }>;
  admins: Record<string, { id: string; fullName: string; role: string; isAccountManager?: boolean }>;
  entitlements: Record<string, { tech_support_days: number; ad_support_days: number; group_call_count: number; call_credit_count: number; one_to_one_enabled: boolean; sales_call_count: number; content_call_count: number }>;
  sessions: Array<{ id: string; category: string; title: string; startsAt: Date; durationMinutes: number; capacity: number; status: string; hostAdminId: string | null; hostName?: string | null }>;
  bookings: Array<{ id: string; sessionId: string; memberId: string; status: string; coinCost: number | null; bookedAt: Date }>;
  usage: Array<{ memberId: string; type: string }>;
  ledger: Array<{ memberId: string; points: number; source: string; ref: string | null }>;
  pricing: Record<string, number | null>;
  packages: Array<{ id: string; label: string; coins: number; price_inr: number; is_active: boolean; sort_order: number }>;
  coinOrders: Array<{ id: string; memberId: string; rzpOrderId: string; packageId: string | null; coins: number; amountPaise: number; status: string; paymentId: string | null }>;
  legs: Array<{ id: string; sessionId: string; kind: string; personId: string; name: string; joinedAt: Date; leftAt: Date | null; endReason: string | null }>;
  missed: Array<{ sessionId: string; memberId: string; waitedSeconds: number }>;
}
let db: Store;
let failNextSpend = false;
const broadcasts: Array<{ event: string; payload: any }> = [];
const roomEmits: Array<{ room: string; event: string; payload: any }> = [];
const fakeIo = {
  emit: (event: string, payload: any) => { broadcasts.push({ event, payload }); },
  to: (room: string) => ({ emit: (event: string, payload: any) => { roomEmits.push({ room, event, payload }); } }),
};

function fresh(): Store {
  const future = new Date(Date.now() + 48 * HOUR);
  return {
    members: {
      [MEMBER]: { plan: 'premium', status: 'active', totalPoints: 0 },
      [OTHER]: { plan: 'premium', status: 'active', totalPoints: 0 },
    },
    admins: {
      clerk_admin: { id: '70000000-0000-4000-8000-000000000001', fullName: 'Admin', role: 'admin' },
      clerk_mentor: { id: '70000000-0000-4000-8000-000000000002', fullName: 'Mentor', role: 'mentor' },
      clerk_am: { id: '70000000-0000-4000-8000-000000000003', fullName: 'Karthik AM', role: 'account_manager' },
      clerk_mod: { id: '70000000-0000-4000-8000-000000000004', fullName: 'Moderator', role: 'moderator' },
    },
    entitlements: {
      premium: { tech_support_days: 1, ad_support_days: 0, group_call_count: 0, call_credit_count: 0, one_to_one_enabled: false, sales_call_count: 0, content_call_count: 0 },
    },
    sessions: [S1, S2, S3].map((id, i) => ({
      id, category: 'tech_support', title: `Tech ${i + 1}`, startsAt: new Date(future.getTime() + i * HOUR),
      durationMinutes: 45, capacity: 5, status: 'scheduled', hostAdminId: null,
    })),
    bookings: [],
    usage: [],
    ledger: [],
    pricing: {},
    packages: [{ id: PKG, label: 'Starter', coins: 500, price_inr: 199, is_active: true, sort_order: 0 }],
    coinOrders: [],
    legs: [],
    missed: [],
  };
}

const sessionRow = (s: Store['sessions'][number]) => ({
  id: s.id, category: s.category, title: s.title, description: null, host_admin_id: s.hostAdminId, host_name: s.hostName ?? null,
  host_role: Object.values(db.admins).find((x) => x.id === s.hostAdminId)?.role ?? null,
  host_is_account_manager: Object.values(db.admins).find((x) => x.id === s.hostAdminId)?.isAccountManager ?? null,
  starts_at: s.startsAt, duration_minutes: s.durationMinutes, capacity: s.capacity, status: s.status,
  created_at: s.startsAt, updated_at: s.startsAt, has_meeting_url: false, meeting_url: null, created_by: null,
  active_count: db.bookings.filter((b) => b.sessionId === s.id && b.status !== 'cancelled').length,
  booked_count: db.bookings.filter((b) => b.sessionId === s.id && b.status === 'booked').length,
  total_count: db.bookings.filter((b) => b.sessionId === s.id).length,
});
const sessionOf = (id: string) => db.sessions.find((s) => s.id === id)!;
const balanceOf = (m: string) => db.ledger.filter((l) => l.memberId === m).reduce((a, l) => a + l.points, 0);

/** Answers exactly the statements these handlers issue; anything else is recorded. */
const unhandled: string[] = [];
async function sql(text: string, ...a: any[]): Promise<any> {
  const q = text.replace(/\s+/g, ' ').trim();
  if (q.startsWith('SELECT pg_advisory_xact_lock')) return [];
  if (q.includes('FROM plan_entitlements WHERE plan = $1')) return db.entitlements[a[0]] ? [db.entitlements[a[0]]] : [];
  // Upfront call-quota purchases (lib/supportQuota.ts): none are made in these tests.
  if (q.includes('FROM support_call_coin_purchases')) return [];
  if (q.includes('FROM support_usage')) {
    const counts: Record<string, number> = {};
    for (const u of db.usage.filter((u) => u.memberId === a[0])) counts[u.type] = (counts[u.type] ?? 0) + 1;
    return Object.entries(counts).map(([type, cnt]) => ({ type, cnt }));
  }
  if (q.includes('FROM credit_purchases')) return [];
  if (q.includes('b.coin_cost IS NOT NULL') && q.includes('GROUP BY s.category')) {
    const counts: Record<string, number> = {};
    for (const b of db.bookings.filter((b) => b.memberId === a[0] && b.coinCost != null && b.status !== 'cancelled')) {
      const c = sessionOf(b.sessionId).category;
      counts[c] = (counts[c] ?? 0) + 1;
    }
    return Object.entries(counts).map(([type, cnt]) => ({ type, cnt }));
  }
  if (q.startsWith('SELECT s.category, COUNT(*)::int AS n FROM support_call_bookings b')) {
    const counts: Record<string, number> = {};
    for (const b of db.bookings.filter((b) => b.memberId === a[0] && b.status === 'booked' && sessionOf(b.sessionId).status === 'scheduled')) {
      const c = sessionOf(b.sessionId).category;
      counts[c] = (counts[c] ?? 0) + 1;
    }
    return Object.entries(counts).map(([category, n]) => ({ category, n }));
  }
  if (q.startsWith('SELECT COUNT(*)::int AS n FROM support_call_bookings b JOIN support_call_sessions s')) {
    return [{ n: db.bookings.filter((b) => b.memberId === a[0] && b.status === 'booked' && sessionOf(b.sessionId).status === 'scheduled' && sessionOf(b.sessionId).category === a[1]).length }];
  }
  if (q.startsWith('SELECT coin_cost FROM support_call_coin_pricing')) return a[0] in db.pricing ? [{ coin_cost: db.pricing[a[0]] }] : [];
  if (q.startsWith('SELECT category, coin_cost FROM support_call_coin_pricing')) return Object.entries(db.pricing).map(([category, coin_cost]) => ({ category, coin_cost }));
  if (q.startsWith('INSERT INTO support_call_coin_pricing')) { db.pricing[a[0]] = a[1]; return 1; }
  if (q.includes('FROM tbt_activity_log WHERE member_id = $1::uuid')) return [{ balance: BigInt(balanceOf(a[0])) }];

  // Sessions
  if (q.startsWith('SELECT id FROM support_call_sessions WHERE id = $1::uuid FOR UPDATE')) {
    return db.sessions.filter((s) => s.id === a[0]).map((s) => ({ id: s.id }));
  }
  if (q.includes('FROM support_call_sessions s WHERE s.id = $1::uuid')) {
    const s = db.sessions.find((x) => x.id === a[0]);
    return s ? [sessionRow(s)] : [];
  }
  if (q.includes('FROM support_call_sessions s LEFT JOIN support_call_bookings mb')) {
    return db.sessions.filter((s) => s.category === a[1] && s.status === 'scheduled').map((s) => {
      const mine = db.bookings.find((b) => b.sessionId === s.id && b.memberId === a[0] && b.status !== 'cancelled');
      return { ...sessionRow(s), my_booking_id: mine?.id ?? null, my_booking_status: mine?.status ?? null, my_booking_coin_cost: mine?.coinCost ?? null };
    });
  }
  if (q.startsWith('SELECT b.id, b.status, b.booked_at, b.coin_cost, s.title')) {
    return db.bookings.filter((b) => b.memberId === a[0] && sessionOf(b.sessionId).category === a[1]).map((b) => {
      const s = sessionOf(b.sessionId);
      return { id: b.id, status: b.status, booked_at: b.bookedAt, coin_cost: b.coinCost, title: s.title, starts_at: s.startsAt, duration_minutes: s.durationMinutes, session_status: s.status };
    });
  }
  if (q.includes("FROM support_call_sessions s WHERE s.status = 'scheduled' AND (s.meeting_url IS NULL")) {
    // In-app call window: opens 10 minutes before the start, closes at the end.
    const now = Date.now();
    return db.sessions
      .filter((s) => s.status === 'scheduled' && s.startsAt.getTime() - 10 * 60_000 <= now && s.startsAt.getTime() + s.durationMinutes * 60_000 >= now)
      .map(sessionRow);
  }
  if (q.startsWith("UPDATE support_call_sessions SET status = 'cancelled'")) { sessionOf(a[0]).status = 'cancelled'; return 1; }
  // Admin availability (publish / edit / delete slots)
  if (q.startsWith('SELECT s.starts_at, s.duration_minutes FROM support_call_sessions s WHERE')) {
    const byHost = q.includes('s.host_admin_id = $1::uuid');
    return db.sessions
      .filter((s) => (byHost ? s.hostAdminId === a[0] : s.hostAdminId === null && s.category === a[0]))
      .filter((s) => s.status === 'scheduled' && s.startsAt.getTime() + s.durationMinutes * 60_000 > Date.now())
      .filter((s) => !q.includes('s.id <> $2::uuid') || s.id !== a[1])
      .map((s) => ({ starts_at: s.startsAt, duration_minutes: s.durationMinutes }));
  }
  if (q.startsWith('INSERT INTO support_call_sessions')) {
    const s = { id: uuid(), category: a[0], title: a[1], hostAdminId: a[3], hostName: a[4], startsAt: a[5], durationMinutes: a[6], capacity: a[7], status: 'scheduled' };
    db.sessions.push(s);
    return [{ id: s.id }];
  }
  if (q.includes('FROM support_call_sessions s WHERE s.id = ANY($1::uuid[])')) {
    return db.sessions.filter((s) => a[0].includes(s.id)).sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime()).map(sessionRow);
  }
  if (q.startsWith('UPDATE support_call_sessions SET category = $2')) {
    Object.assign(sessionOf(a[0]), { category: a[1], title: a[2], hostAdminId: a[4], startsAt: a[6], durationMinutes: a[7], capacity: a[8] });
    return 1;
  }
  if (q.startsWith('DELETE FROM support_call_sessions WHERE id = $1::uuid')) {
    db.sessions = db.sessions.filter((s) => s.id !== a[0]);
    db.bookings = db.bookings.filter((b) => b.sessionId !== a[0]); // ON DELETE CASCADE
    return 1;
  }
  if (q.startsWith('SELECT') && q.includes('FROM support_call_sessions s WHERE') && q.includes('ORDER BY s.starts_at')) {
    // Admin list; the date range (if any) is the last two params.
    const ranged = q.includes('s.starts_at >= $');
    const [start, end] = ranged ? a.slice(-2) : [null, null];
    return db.sessions
      .filter((s) => !ranged || (s.startsAt >= start && s.startsAt < end))
      .filter((s) => !q.includes('s.category = $1') || s.category === a[0])
      .filter((s) => {
        const m = q.match(/s\.host_admin_id = \$(\d+)::uuid/);
        if (m) return s.hostAdminId === a[Number(m[1]) - 1];
        return !q.includes('s.host_admin_id IS NULL') || s.hostAdminId == null;
      })
      .sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime())
      .map(sessionRow);
  }

  // Bookings
  if (q.startsWith('SELECT m.id, m.first_name, m.last_name FROM support_call_bookings b JOIN members m')) {
    return db.bookings.filter((b) => b.sessionId === a[0] && (b.status === 'booked' || b.status === 'attended'))
      .map((b) => ({ id: b.memberId, first_name: 'Test', last_name: 'Member' }));
  }
  if (q.startsWith("SELECT COUNT(*)::int AS n FROM support_call_bookings WHERE session_id = $1::uuid AND status <> 'cancelled'")) {
    return [{ n: db.bookings.filter((b) => b.sessionId === a[0] && b.status !== 'cancelled').length }];
  }
  if (q.startsWith('SELECT id FROM support_call_bookings WHERE session_id = $1::uuid AND member_id = $2::uuid')) {
    return db.bookings.filter((b) => b.sessionId === a[0] && b.memberId === a[1] && b.status !== 'cancelled').map((b) => ({ id: b.id }));
  }
  if (q.startsWith('INSERT INTO support_call_bookings')) {
    if (db.bookings.some((b) => b.sessionId === a[0] && b.memberId === a[1] && b.status !== 'cancelled')) {
      throw Object.assign(new Error('duplicate key value violates unique constraint "uq_support_call_bookings_active"'), { meta: { code: '23505' } });
    }
    const b = { id: uuid(), sessionId: a[0], memberId: a[1], status: 'booked', coinCost: q.includes('coin_cost) VALUES') ? a[2] : null, bookedAt: new Date() };
    db.bookings.push(b);
    return [{ id: b.id, status: b.status, booked_at: b.bookedAt, coin_cost: b.coinCost }];
  }
  if (q.includes('FROM support_call_bookings b JOIN support_call_sessions s ON s.id = b.session_id WHERE b.id = $1::uuid AND b.member_id = $2::uuid')) {
    const b = db.bookings.find((x) => x.id === a[0] && x.memberId === a[1]);
    // Only the cancel query selects b.id; the join query's only id column is s.id.
    const bookingId = q.startsWith('SELECT b.id') ? { id: b?.id } : {};
    return b ? [{ ...sessionRow(sessionOf(b.sessionId)), ...bookingId, booking_status: b.status, coin_cost: b.coinCost }] : [];
  }
  if (q.startsWith('SELECT b.id, b.status, b.booked_at, b.cancelled_at, b.member_id')) {
    // Admin bookings list for one session.
    return db.bookings.filter((b) => b.sessionId === a[0]).map((b) => ({ id: b.id, status: b.status, booked_at: b.bookedAt, cancelled_at: null, member_id: b.memberId, coin_cost: b.coinCost, first_name: 'M', last_name: '', phone: null, email: null }));
  }
  if (q.startsWith('SELECT b.id AS booking_id, b.status AS booking_status')) {
    // Admin marking attendance: the booking with its session (only reached up to the permission check here).
    const b = db.bookings.find((x) => x.id === a[0]);
    return b ? [{ ...sessionRow(sessionOf(b.sessionId)), booking_id: b.id, booking_status: b.status, member_id: b.memberId, member_batch_id: null }] : [];
  }
  if (q.startsWith("UPDATE support_call_bookings SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE id")) {
    db.bookings.find((b) => b.id === a[0])!.status = 'cancelled';
    return 1;
  }
  if (q.startsWith("UPDATE support_call_bookings SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE session_id")) {
    const hit = db.bookings.filter((b) => b.sessionId === a[0] && b.status === 'booked');
    for (const b of hit) b.status = 'cancelled';
    return hit.map((b) => ({ id: b.id, member_id: b.memberId, coin_cost: b.coinCost }));
  }

  // Ledger
  if (q.startsWith('INSERT INTO tbt_activity_log')) {
    const source = q.match(/VALUES \(\$1::uuid, \$2, '([a-z_]+)'/)?.[1] ?? 'unknown';
    if (source === 'support_call_unlock' && failNextSpend) { failNextSpend = false; throw new Error('ledger write failed'); }
    const ref = a[2] ?? null;
    if (ref && db.ledger.some((l) => l.memberId === a[0] && l.source === source && l.ref === ref)) return [];
    db.ledger.push({ memberId: a[0], points: a[1], source, ref });
    return [{ id: uuid() }];
  }
  if (q.startsWith('UPDATE members SET total_points')) { db.members[a[1]].totalPoints += a[0]; return 1; }

  // Coin packages + orders
  if (q.startsWith('SELECT id, label, coins, price_inr FROM coin_packages WHERE id')) return db.packages.filter((p) => p.id === a[0] && p.is_active);
  if (q.startsWith('SELECT id, label, coins, price_inr FROM coin_packages WHERE is_active')) return db.packages.filter((p) => p.is_active);
  if (q.startsWith('INSERT INTO coin_orders')) {
    if (db.coinOrders.some((o) => o.rzpOrderId === a[1])) return 0;
    const withPackage = q.includes('package_id');
    db.coinOrders.push({
      id: uuid(), memberId: a[0], rzpOrderId: a[1], packageId: withPackage ? a[2] : null,
      coins: withPackage ? a[3] : a[2], amountPaise: withPackage ? a[4] : a[3], status: 'created', paymentId: null,
    });
    return 1;
  }
  if (q.startsWith('SELECT id, member_id, coins, amount_paise, status FROM coin_orders')) {
    return db.coinOrders.filter((o) => o.rzpOrderId === a[0]).map((o) => ({ id: o.id, member_id: o.memberId, coins: o.coins, amount_paise: o.amountPaise, status: o.status }));
  }
  if (q.startsWith("UPDATE coin_orders SET status = 'paid'")) {
    const o = db.coinOrders.find((x) => x.id === a[0])!;
    o.status = 'paid';
    o.paymentId = a[1];
    return 1;
  }
  if (q.startsWith("UPDATE coin_orders SET status = 'failed'")) {
    const o = db.coinOrders.find((x) => x.rzpOrderId === a[0] && x.status === 'created');
    if (o) o.status = 'failed';
    return o ? 1 : 0;
  }
  if (q.includes('FROM course_payments') || q.startsWith('UPDATE course_payments')) return q.startsWith('UPDATE') ? 0 : [];
  // The shared webhook checks for an Extra Lifeline order first (lifelinePurchase.ts
  // handleLifelineWebhookEvent). These tests create none, so the lookup finds no rows
  // and the event falls through to the coin / course logic — as the real database would.
  if (q.startsWith('SELECT 1 FROM lifeline_razorpay_orders WHERE order_id')) return [];
  if (q.startsWith('SELECT 1 FROM ai_credit_orders WHERE razorpay_order_id')) return []; // no AI credit orders here

  // In-app voice call legs (call history) and missed-call alerts
  if (q.startsWith("UPDATE support_call_legs SET left_at = NOW(), end_reason = 'rejoined'")) {
    const hit = db.legs.filter((l) => l.sessionId === a[0] && l.kind === a[1] && l.personId === a[2] && !l.leftAt);
    for (const l of hit) { l.leftAt = new Date(); l.endReason = 'rejoined'; }
    return hit.length;
  }
  if (q.startsWith('INSERT INTO support_call_legs')) {
    const l = { id: uuid(), sessionId: a[0], kind: a[1], personId: a[2], name: a[3], joinedAt: new Date(), leftAt: null, endReason: null };
    db.legs.push(l);
    return [{ id: l.id }];
  }
  if (q.startsWith('UPDATE support_call_legs SET left_at = NOW(), end_reason = $4')) {
    const l = db.legs.find((x) => x.id === a[0] && x.kind === a[1] && x.personId === a[2] && !x.leftAt);
    if (l) { l.leftAt = new Date(); l.endReason = a[3]; }
    return l ? [{ id: l.id }] : [];
  }
  if (q.startsWith('SELECT kind, person_id, joined_at FROM support_call_legs')) {
    return db.legs.filter((l) => l.sessionId === a[0] && !l.leftAt).map((l) => ({ kind: l.kind, person_id: l.personId, joined_at: l.joinedAt }));
  }
  if (q.startsWith('INSERT INTO support_call_missed')) {
    if (db.missed.some((m) => m.sessionId === a[0] && m.memberId === a[1])) return [];
    db.missed.push({ sessionId: a[0], memberId: a[1], waitedSeconds: a[2] });
    return [{ id: uuid() }];
  }
  if (q.startsWith("SELECT id FROM support_call_recordings WHERE session_id = $1::uuid AND status = 'recording'")) return [];
  // Usage check after a leg closes (fire-and-forget): no settings, no legs this month in the fake.
  if (q.startsWith('SELECT l.joined_at, l.left_at, s.starts_at, s.duration_minutes FROM support_call_legs')) return [];
  if (q.startsWith('SELECT value FROM support_call_settings')) return [];

  unhandled.push(q.slice(0, 120));
  return q.startsWith('SELECT') || q.includes('RETURNING') ? [] : 0;
}

// Postgres row locks (FOR UPDATE) and advisory xact locks, held until the
// transaction ends, so parallel handler calls interleave the way they would
// against a real database instead of running one after the other.
const heldLocks = new Map<string, Promise<void>>();
async function acquire(key: string, owned: Map<string, () => void>) {
  if (owned.has(key)) return;
  while (heldLocks.has(key)) await heldLocks.get(key);
  let release!: () => void;
  heldLocks.set(key, new Promise<void>((r) => (release = r)));
  owned.set(key, () => { heldLocks.delete(key); release(); });
}
function lockKey(q: string, a: any[]): string | null {
  if (q.startsWith('SELECT pg_advisory_xact_lock')) return `advisory:${a[0]}`;
  if (q.includes('FOR UPDATE') && typeof a[0] === 'string') return `row:${a[0]}`;
  return null;
}

function prisma(owned?: Map<string, () => void>): any {
  const run = async (text: string, ...a: any[]) => {
    const key = owned ? lockKey(text.replace(/\s+/g, ' ').trim(), a) : null;
    if (key) await acquire(key, owned!);
    return sql(text, ...a);
  };
  const client: any = {
    $queryRawUnsafe: run,
    $executeRawUnsafe: run,
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const locks = new Map<string, () => void>();
      const snapshot = structuredClone(db);
      try {
        return await fn(prisma(locks));
      } catch (err) {
        db = snapshot;
        throw err;
      } finally {
        for (const release of locks.values()) release();
      }
    },
    member: {
      findUnique: async ({ where }: any) => {
        const m = db.members[where.id];
        return m ? { membershipPlan: m.plan, status: m.status, batchId: null, firstName: 'Test', lastName: 'Member' } : null;
      },
    },
    admin: {
      findMany: async ({ where }: any) =>
        Object.values(db.admins).filter((x) => where.role.in.includes(x.role)).sort((x, y) => x.fullName.localeCompare(y.fullName)),
      findUnique: async ({ where }: any) =>
        where.clerkId !== undefined
          ? db.admins[where.clerkId] ?? null
          : Object.values(db.admins).find((x) => x.id === where.id) ?? null,
    },
    appNotification: { create: async () => ({}) },
  };
  return client;
}

async function call(handler: any, opts: { memberId?: string; clerk?: string; params?: any; body?: any; query?: any; headers?: any; rawBody?: string } = {}) {
  const sent: { status: number; body: any } = { status: 200, body: undefined };
  const reply: any = {
    status(code: number) { sent.status = code; return reply; },
    code(code: number) { sent.status = code; return reply; },
    header() { return reply; },
    send(b: any) { sent.body = b; return reply; },
  };
  const req: any = {
    memberId: opts.memberId, user: opts.clerk, params: opts.params ?? {}, body: opts.body, query: opts.query ?? {},
    headers: opts.headers ?? {}, rawBody: opts.rawBody,
    server: { prisma: prisma(), redis: null, io: fakeIo, log: { error() {}, warn() {} } },
    log: { error() {}, warn() {} },
  };
  await handler(req, reply);
  return sent;
}

const book = (sessionId: string, body?: any, memberId = MEMBER) => call(user.bookSupportCallHandler, { memberId, params: { id: sessionId }, body });
const cancel = (bookingId: string, memberId = MEMBER) => call(user.cancelSupportCallBookingHandler, { memberId, params: { id: bookingId } });
const sign = (orderId: string, paymentId: string) => crypto.createHmac('sha256', KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
const giveCoins = (memberId: string, points: number) => db.ledger.push({ memberId, points, source: 'task_completion', ref: null });

afterEach(() => {
  // Only fire-and-forget notification writes may fall outside the fake.
  expect(unhandled.filter((q) => !q.includes('admin_notifications') && !q.includes('push_tokens') && !q.includes('fcm'))).toEqual([]);
});

beforeEach(() => {
  db = fresh();
  failNextSpend = false;
  rzp.created = [];
  rzp.fetched = {};
  rzp.failCreate = false;
  unhandled.length = 0;
  broadcasts.length = 0;
  roomEmits.length = 0;
});

describe('booking with free quota', () => {
  it('books while a free call remains and returns the committed confirmation', async () => {
    const r = await book(S1);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'booked', category: 'tech_support', title: 'Tech 1', paidWithCoins: false, coinsSpent: 0 });
    expect(db.bookings).toHaveLength(1);
    expect(balanceOf(MEMBER)).toBe(0);
  });

  it('refuses to exceed the quota for free (pending booking counts)', async () => {
    await book(S1);
    const r = await book(S2);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('quota_exhausted');
    expect(db.bookings.filter((b) => b.status === 'booked')).toHaveLength(1);
  });

  it('a completed call counts as used; a cancelled one gives the call back', async () => {
    db.usage.push({ memberId: MEMBER, type: 'tech_support' }); // attended earlier
    expect((await book(S1)).body.error.code).toBe('quota_exhausted');
    db.usage = [];
    const first = await book(S1);
    await cancel(first.body.data.id);
    expect((await book(S2)).status).toBe(201);
  });

  it('a duplicate request for the same session is refused, not double-booked', async () => {
    db.entitlements.premium.tech_support_days = 3;
    await book(S1);
    const r = await book(S1);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('already_booked');
    expect(db.bookings).toHaveLength(1);
  });
});

describe('booking an extra call with TBT coins', () => {
  beforeEach(() => {
    db.usage.push({ memberId: MEMBER, type: 'tech_support' }); // the 1 included call is used
    db.pricing.tech_support = 120;
  });

  it('never spends coins without an explicit payWithCoins request', async () => {
    giveCoins(MEMBER, 500);
    const r = await book(S1);
    expect(r.body.error.code).toBe('quota_exhausted');
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('with enough coins: deducts exactly the price and books in one step', async () => {
    giveCoins(MEMBER, 500);
    const r = await book(S1, { payWithCoins: true, expectedCoinCost: 120 });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ paidWithCoins: true, coinsSpent: 120, coinBalance: 380, status: 'booked' });
    expect(balanceOf(MEMBER)).toBe(380);
    expect(db.ledger.find((l) => l.source === 'support_call_unlock')).toMatchObject({ points: -120, ref: r.body.data.id });
    expect(db.bookings[0]).toMatchObject({ coinCost: 120, status: 'booked' });
  });

  it('with too few coins: 402 and nothing changes', async () => {
    giveCoins(MEMBER, 119);
    const r = await book(S1, { payWithCoins: true, expectedCoinCost: 120 });
    expect(r.status).toBe(402);
    expect(r.body.error.code).toBe('insufficient_coins');
    expect(db.bookings).toHaveLength(0);
    expect(balanceOf(MEMBER)).toBe(119);
  });

  it('is atomic: if the coin debit fails, the booking is rolled back too', async () => {
    giveCoins(MEMBER, 500);
    failNextSpend = true;
    await expect(book(S1, { payWithCoins: true, expectedCoinCost: 120 })).rejects.toThrow('ledger write failed');
    expect(db.bookings).toHaveLength(0);
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('refuses a price the member did not confirm', async () => {
    giveCoins(MEMBER, 500);
    const r = await book(S1, { payWithCoins: true, expectedCoinCost: 100 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('coin_price_changed');
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('refuses when no coin price is configured', async () => {
    delete db.pricing.tech_support;
    giveCoins(MEMBER, 500);
    expect((await book(S1, { payWithCoins: true, expectedCoinCost: 120 })).body.error.code).toBe('coin_unlock_unavailable');
  });

  it('refuses to charge coins while a free call is still available', async () => {
    db.usage = [];
    giveCoins(MEMBER, 500);
    expect((await book(S1, { payWithCoins: true, expectedCoinCost: 120 })).body.error.code).toBe('free_quota_available');
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('a repeated paid request charges once', async () => {
    giveCoins(MEMBER, 500);
    await book(S1, { payWithCoins: true, expectedCoinCost: 120 });
    const again = await book(S1, { payWithCoins: true, expectedCoinCost: 120 });
    expect(again.body.error.code).toBe('already_booked');
    expect(balanceOf(MEMBER)).toBe(380);
  });

  it('a paid booking adds its own call: it never eats an included one, and can be followed by another paid call', async () => {
    giveCoins(MEMBER, 500);
    await book(S1, { payWithCoins: true, expectedCoinCost: 120 });
    const second = await book(S2, { payWithCoins: true, expectedCoinCost: 120 });
    expect(second.status).toBe(201);
    expect(balanceOf(MEMBER)).toBe(260);
    const list = await call(user.listSupportCallsHandler, { memberId: MEMBER, query: { category: 'tech_support' } });
    expect(list.body.data.quota).toMatchObject({ included: 1, unlocked: 2, used: 1, reserved: 2, remaining: 0 });
  });

  it('member cancellation refunds the coins once', async () => {
    giveCoins(MEMBER, 500);
    const r = await book(S1, { payWithCoins: true, expectedCoinCost: 120 });
    const c = await cancel(r.body.data.id);
    expect(c.body.data).toMatchObject({ status: 'cancelled', coinsRefunded: 120 });
    expect(balanceOf(MEMBER)).toBe(500);
    const again = await cancel(r.body.data.id);
    expect(again.status).toBe(409);
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('an admin cancelling the session refunds paid bookings and leaves free ones as before', async () => {
    giveCoins(MEMBER, 500);
    db.entitlements.premium.tech_support_days = 1;
    await book(S1, { payWithCoins: true, expectedCoinCost: 120 }, MEMBER);
    await book(S1, undefined, OTHER);
    const r = await call(admin.cancelSupportSessionHandler, { clerk: 'clerk_admin', params: { id: S1 } });
    expect(r.body.data).toMatchObject({ status: 'cancelled', cancelledBookings: 2 });
    expect(balanceOf(MEMBER)).toBe(500);
    expect(balanceOf(OTHER)).toBe(0);
  });

  it('another member cannot cancel (or refund) this booking', async () => {
    giveCoins(MEMBER, 500);
    const r = await book(S1, { payWithCoins: true, expectedCoinCost: 120 });
    const c = await cancel(r.body.data.id, OTHER);
    expect(c.status).toBe(404);
    expect(db.bookings[0].status).toBe('booked');
    expect(balanceOf(OTHER)).toBe(0);
  });
});

describe('call card summary', () => {
  it('reports Book Call / Unlock / Purchase / locked from server state', async () => {
    db.pricing.tech_support = 120;
    let s = await call(user.getSupportCallsSummaryHandler, { memberId: MEMBER });
    const tech = () => s.body.data.categories.find((c: any) => c.category === 'tech_support');
    const sales = () => s.body.data.categories.find((c: any) => c.category === 'sales_support');
    expect(tech()).toMatchObject({ action: 'book', coinCost: 120 });
    expect(sales()).toMatchObject({ action: 'locked', lockedReason: 'not_included' });

    db.usage.push({ memberId: MEMBER, type: 'tech_support' });
    s = await call(user.getSupportCallsSummaryHandler, { memberId: MEMBER });
    expect(tech().action).toBe('purchase_coins');

    giveCoins(MEMBER, 120);
    s = await call(user.getSupportCallsSummaryHandler, { memberId: MEMBER });
    expect(tech().action).toBe('unlock_with_coins');
    expect(s.body.data.coinBalance).toBe(120);
  });
});

describe('TBT coin purchase (Razorpay)', () => {
  async function order(body?: any, memberId = MEMBER) {
    const r = await call(user.createCoinOrderHandler, { memberId, body });
    return r.body.data as { orderId: string; amount: number; coins: number };
  }
  const verify = (orderId: string, paymentId: string, memberId = MEMBER, signature = sign(orderId, paymentId)) =>
    call(user.verifyCoinPaymentHandler, { memberId, body: { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature } });
  function webhook(event: string, entity: any) {
    const rawBody = JSON.stringify({ event, payload: { payment: { entity } } });
    const signature = crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
    return call(user.razorpayWebhookHandler, { rawBody, headers: { 'x-razorpay-signature': signature } });
  }

  it('creates the order at the admin package price and records it against the member', async () => {
    const o = await order({ packageId: PKG });
    expect(o).toMatchObject({ amount: 19900, coins: 500 });
    expect(db.coinOrders[0]).toMatchObject({ memberId: MEMBER, coins: 500, amountPaise: 19900, status: 'created' });
  });

  it('keeps the original package when no packageId is sent', async () => {
    const o = await order();
    expect(o).toMatchObject({ amount: 9900, coins: 200 });
  });

  it('rejects an unknown or inactive package', async () => {
    db.packages[0].is_active = false;
    const r = await call(user.createCoinOrderHandler, { memberId: MEMBER, body: { packageId: PKG } });
    expect(r.status).toBe(404);
    expect(rzp.created).toHaveLength(0);
  });

  it('successful payment: verify credits the order coins (not a client-supplied number)', async () => {
    const o = await order({ packageId: PKG });
    const r = await verify(o.orderId, 'pay_A1');
    expect(r.body.data).toMatchObject({ coinsAdded: 500, totalCoins: 500, alreadyProcessed: false });
    expect(db.coinOrders[0]).toMatchObject({ status: 'paid', paymentId: 'pay_A1' });
    // reference is the order UUID, so the UUID ledger column accepts it
    expect(db.ledger[0].ref).toBe(db.coinOrders[0].id);
  });

  it('buying coins does not book a call or spend the coins', async () => {
    db.usage.push({ memberId: MEMBER, type: 'tech_support' });
    db.pricing.tech_support = 120;
    const o = await order({ packageId: PKG });
    await verify(o.orderId, 'pay_A1');
    expect(db.bookings).toHaveLength(0);
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('rejects a bad signature without crediting', async () => {
    const o = await order();
    const r = await verify(o.orderId, 'pay_A1', MEMBER, 'f'.repeat(64));
    expect(r.status).toBe(400);
    expect(balanceOf(MEMBER)).toBe(0);
  });

  it('duplicate verify, and verify + webhook for the same payment, credit once', async () => {
    const o = await order({ packageId: PKG });
    await verify(o.orderId, 'pay_A1');
    const again = await verify(o.orderId, 'pay_A1');
    expect(again.body.data).toMatchObject({ coinsAdded: 0, alreadyProcessed: true });
    await webhook('payment.captured', { id: 'pay_A1', order_id: o.orderId, amount: 19900 });
    await webhook('payment.captured', { id: 'pay_A1', order_id: o.orderId, amount: 19900 });
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('webhook alone credits when the browser never called verify', async () => {
    const o = await order({ packageId: PKG });
    const r = await webhook('payment.captured', { id: 'pay_W1', order_id: o.orderId, amount: 19900 });
    expect(r.body).toEqual({ ok: true });
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('a failed payment marks the order failed and credits nothing; a later capture still credits', async () => {
    const o = await order({ packageId: PKG });
    await webhook('payment.failed', { id: 'pay_F1', order_id: o.orderId, error_description: 'card declined' });
    expect(db.coinOrders[0].status).toBe('failed');
    expect(balanceOf(MEMBER)).toBe(0);
    await webhook('payment.captured', { id: 'pay_F2', order_id: o.orderId, amount: 19900 });
    expect(balanceOf(MEMBER)).toBe(500);
  });

  it('a cancelled checkout (no payment) leaves the order uncredited', async () => {
    await order({ packageId: PKG });
    expect(db.coinOrders[0].status).toBe('created');
    expect(balanceOf(MEMBER)).toBe(0);
  });

  it('a webhook whose amount does not match the order is not credited', async () => {
    const o = await order({ packageId: PKG });
    await webhook('payment.captured', { id: 'pay_M1', order_id: o.orderId, amount: 100 });
    expect(balanceOf(MEMBER)).toBe(0);
  });

  it('a webhook with a bad signature is rejected', async () => {
    const o = await order({ packageId: PKG });
    const rawBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_X', order_id: o.orderId, amount: 19900 } } } });
    const r = await call(user.razorpayWebhookHandler, { rawBody, headers: { 'x-razorpay-signature': 'a'.repeat(64) } });
    expect(r.status).toBe(400);
    expect(balanceOf(MEMBER)).toBe(0);
  });

  it("another member cannot claim someone else's paid order", async () => {
    const o = await order({ packageId: PKG }, MEMBER);
    const r = await verify(o.orderId, 'pay_A1', OTHER);
    expect(r.status).toBe(404);
    expect(balanceOf(OTHER)).toBe(0);
    expect(db.coinOrders[0].status).toBe('created');
  });

  it('accepts an in-flight order created before coin_orders existed, only if Razorpay confirms it', async () => {
    rzp.fetched.order_OLD = { id: 'order_OLD', amount: 9900, notes: { type: 'coin_purchase', memberId: MEMBER, coins: '200' } };
    const r = await verify('order_OLD', 'pay_OLD');
    expect(r.body.data).toMatchObject({ coinsAdded: 200 });
    // …but not for a member it doesn't belong to
    rzp.fetched.order_OLD2 = { id: 'order_OLD2', amount: 9900, notes: { type: 'coin_purchase', memberId: MEMBER } };
    expect((await verify('order_OLD2', 'pay_OLD2', OTHER)).status).toBe(404);
    // …and not for a course-payment order
    rzp.fetched.order_COURSE = { id: 'order_COURSE', amount: 9900, notes: { type: 'course', memberId: MEMBER } };
    expect((await verify('order_COURSE', 'pay_C')).status).toBe(404);
    expect(balanceOf(MEMBER)).toBe(200);
  });

  describe('successful payments', () => {
    it('credits the ledger, the cached total and the order exactly once', async () => {
      const o = await order({ packageId: PKG });
      const r = await verify(o.orderId, 'pay_S1');
      expect(r.status).toBe(200);
      expect(db.ledger).toEqual([{ memberId: MEMBER, points: 500, source: 'coin_purchase', ref: db.coinOrders[0].id }]);
      expect(db.members[MEMBER].totalPoints).toBe(500);
      expect(db.coinOrders[0]).toMatchObject({ status: 'paid', paymentId: 'pay_S1' });
    });

    it('a webhook capture after verify does not move the cached total again', async () => {
      const o = await order({ packageId: PKG });
      await verify(o.orderId, 'pay_S2');
      await webhook('payment.captured', { id: 'pay_S2', order_id: o.orderId, amount: 19900 });
      expect(db.members[MEMBER].totalPoints).toBe(500);
    });

    it('two orders from the same member each credit their own coins', async () => {
      const a = await order({ packageId: PKG });
      const b = await order();
      await verify(a.orderId, 'pay_S3');
      await verify(b.orderId, 'pay_S4');
      expect(balanceOf(MEMBER)).toBe(700);
      expect(db.coinOrders.map((x) => x.status)).toEqual(['paid', 'paid']);
    });

    it('bought coins can then unlock an extra call at the admin price', async () => {
      db.usage.push({ memberId: MEMBER, type: 'tech_support' });
      db.pricing.tech_support = 120;
      const o = await order({ packageId: PKG });
      await verify(o.orderId, 'pay_S5');
      const r = await book(S1, { payWithCoins: true, expectedCoinCost: 120 });
      expect(r.status).toBe(201);
      expect(r.body.data).toMatchObject({ paidWithCoins: true, coinsSpent: 120, coinBalance: 380 });
      expect(balanceOf(MEMBER)).toBe(380);
    });
  });

  describe('failed payments', () => {
    it('payment.failed never downgrades an order that was already paid', async () => {
      const o = await order({ packageId: PKG });
      await verify(o.orderId, 'pay_P1');
      await webhook('payment.failed', { id: 'pay_P2', order_id: o.orderId, error_description: 'late failure event' });
      expect(db.coinOrders[0].status).toBe('paid');
      expect(balanceOf(MEMBER)).toBe(500);
    });

    it('after a failed attempt, a successful retry on the same order credits once via verify', async () => {
      const o = await order({ packageId: PKG });
      await webhook('payment.failed', { id: 'pay_R1', order_id: o.orderId, error_description: 'insufficient funds' });
      const r = await verify(o.orderId, 'pay_R2');
      expect(r.body.data).toMatchObject({ coinsAdded: 500, alreadyProcessed: false });
      await webhook('payment.captured', { id: 'pay_R2', order_id: o.orderId, amount: 19900 });
      expect(balanceOf(MEMBER)).toBe(500);
      expect(db.coinOrders[0]).toMatchObject({ status: 'paid', paymentId: 'pay_R2' });
    });

    it('a failure event for an unknown order changes nothing', async () => {
      const r = await webhook('payment.failed', { id: 'pay_U1', order_id: 'order_UNKNOWN', error_description: 'x' });
      expect(r.body).toEqual({ ok: true });
      expect(db.coinOrders).toHaveLength(0);
      expect(db.ledger).toHaveLength(0);
    });

    it('verify for an order that was never created is 404 and credits nothing', async () => {
      const r = await verify('order_NEVER', 'pay_N1');
      expect(r.status).toBe(404);
      expect(db.ledger).toHaveLength(0);
    });

    it('when Razorpay cannot create the order, no coin order is recorded', async () => {
      rzp.failCreate = true;
      const r = await call(user.createCoinOrderHandler, { memberId: MEMBER, body: { packageId: PKG } });
      expect(r.status).toBe(500);
      expect(r.body.error).toMatchObject({ message: 'ORDER_CREATE_FAILED' });
      expect(db.coinOrders).toHaveLength(0);
    });

    it('with Razorpay keys missing, create-order and verify refuse with 503', async () => {
      const saved = envMock.env.RAZORPAY_KEY_SECRET;
      envMock.env.RAZORPAY_KEY_SECRET = undefined;
      try {
        expect((await call(user.createCoinOrderHandler, { memberId: MEMBER, body: {} })).status).toBe(503);
        const r = await call(user.verifyCoinPaymentHandler, {
          memberId: MEMBER, body: { razorpayOrderId: 'order_T1', razorpayPaymentId: 'pay_1', razorpaySignature: sign('order_T1', 'pay_1') },
        });
        expect(r.status).toBe(503);
        expect(db.ledger).toHaveLength(0);
      } finally {
        envMock.env.RAZORPAY_KEY_SECRET = saved;
      }
    });
  });

  describe('invalid signatures', () => {
    const bodyFor = (orderId: string, paymentId: string, signature: unknown) =>
      ({ memberId: MEMBER, body: { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature } });

    it('verify rejects a signature made for a different payment id', async () => {
      const o = await order({ packageId: PKG });
      const r = await verify(o.orderId, 'pay_REAL', MEMBER, sign(o.orderId, 'pay_OTHER'));
      expect(r.status).toBe(400);
      expect(r.body.error).toMatchObject({ message: 'SIGNATURE_INVALID' });
      expect(db.coinOrders[0].status).toBe('created');
    });

    it('verify rejects a signature made for a different order id', async () => {
      const a = await order({ packageId: PKG });
      const b = await order({ packageId: PKG });
      const r = await verify(b.orderId, 'pay_1', MEMBER, sign(a.orderId, 'pay_1'));
      expect(r.status).toBe(400);
      expect(balanceOf(MEMBER)).toBe(0);
    });

    it('verify rejects a signature made with the wrong secret', async () => {
      const o = await order({ packageId: PKG });
      const forged = crypto.createHmac('sha256', 'attacker_secret').update(`${o.orderId}|pay_1`).digest('hex');
      expect((await verify(o.orderId, 'pay_1', MEMBER, forged)).status).toBe(400);
      expect(balanceOf(MEMBER)).toBe(0);
    });

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['not a string', 12345],
      ['truncated', 'abc123'],
      ['upper-cased', null],
      ['multi-byte characters of the right length', 'é'.repeat(64)],
    ])('verify rejects a %s signature with 400, never 500', async (_label, sig) => {
      const o = await order({ packageId: PKG });
      const signature = sig === null ? sign(o.orderId, 'pay_1').toUpperCase() : sig;
      const r = await call(user.verifyCoinPaymentHandler, bodyFor(o.orderId, 'pay_1', signature));
      expect(r.status).toBe(400);
      expect(db.ledger).toHaveLength(0);
      expect(db.coinOrders[0].status).toBe('created');
    });

    it('webhook without a signature header is rejected', async () => {
      const o = await order({ packageId: PKG });
      const rawBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_H', order_id: o.orderId, amount: 19900 } } } });
      expect((await call(user.razorpayWebhookHandler, { rawBody, headers: {} })).status).toBe(400);
      expect(balanceOf(MEMBER)).toBe(0);
    });

    it('webhook without the raw body is rejected', async () => {
      const r = await call(user.razorpayWebhookHandler, { headers: { 'x-razorpay-signature': 'a'.repeat(64) } });
      expect(r.status).toBe(400);
    });

    it('webhook body tampered after signing (amount raised) is rejected', async () => {
      const o = await order({ packageId: PKG });
      const signed = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_T', order_id: o.orderId, amount: 100 } } } });
      const signature = crypto.createHmac('sha256', WEBHOOK_SECRET).update(signed).digest('hex');
      const tampered = signed.replace('"amount":100', '"amount":19900');
      const r = await call(user.razorpayWebhookHandler, { rawBody: tampered, headers: { 'x-razorpay-signature': signature } });
      expect(r.status).toBe(400);
      expect(balanceOf(MEMBER)).toBe(0);
      expect(db.coinOrders[0].status).toBe('created');
    });

    it('webhook signed with the key secret instead of the webhook secret is rejected', async () => {
      const o = await order({ packageId: PKG });
      const rawBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_K', order_id: o.orderId, amount: 19900 } } } });
      const signature = crypto.createHmac('sha256', KEY_SECRET).update(rawBody).digest('hex');
      expect((await call(user.razorpayWebhookHandler, { rawBody, headers: { 'x-razorpay-signature': signature } })).status).toBe(400);
      expect(balanceOf(MEMBER)).toBe(0);
    });

    it('a forged payment.failed webhook cannot mark an order failed', async () => {
      const o = await order({ packageId: PKG });
      const rawBody = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_FF', order_id: o.orderId } } } });
      const r = await call(user.razorpayWebhookHandler, { rawBody, headers: { 'x-razorpay-signature': 'b'.repeat(64) } });
      expect(r.status).toBe(400);
      expect(db.coinOrders[0].status).toBe('created');
    });

    it('webhook with a multi-byte signature of the right length is rejected with 400, never 500', async () => {
      const o = await order({ packageId: PKG });
      const rawBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_MB', order_id: o.orderId, amount: 19900 } } } });
      const r = await call(user.razorpayWebhookHandler, { rawBody, headers: { 'x-razorpay-signature': 'é'.repeat(64) } });
      expect(r.status).toBe(400);
      expect(balanceOf(MEMBER)).toBe(0);
    });

    it('with no webhook secret configured, webhooks are acknowledged but never credit', async () => {
      const saved = envMock.env.RAZORPAY_WEBHOOK_SECRET;
      const o = await order({ packageId: PKG });
      envMock.env.RAZORPAY_WEBHOOK_SECRET = undefined;
      try {
        const rawBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_NS', order_id: o.orderId, amount: 19900 } } } });
        const r = await call(user.razorpayWebhookHandler, { rawBody, headers: { 'x-razorpay-signature': 'c'.repeat(64) } });
        expect(r.body).toEqual({ ok: true });
        expect(balanceOf(MEMBER)).toBe(0);
        expect(db.coinOrders[0].status).toBe('created');
      } finally {
        envMock.env.RAZORPAY_WEBHOOK_SECRET = saved;
      }
    });
  });
});

describe('admin configuration and authorization', () => {
  it('admin sets and clears the coin price; a mentor cannot', async () => {
    const mentor = await call(admin.updateCallCoinPricingHandler, { clerk: 'clerk_mentor', params: { category: 'tech_support' }, body: { coinCost: 1 } });
    expect(mentor.status).toBe(403);
    expect(db.pricing.tech_support).toBeUndefined();

    expect((await call(admin.updateCallCoinPricingHandler, { clerk: 'clerk_admin', params: { category: 'tech_support' }, body: { coinCost: 150 } })).status).toBe(200);
    expect(db.pricing.tech_support).toBe(150);
    expect((await call(admin.updateCallCoinPricingHandler, { clerk: 'clerk_admin', params: { category: 'tech_support' }, body: { coinCost: null } })).status).toBe(200);
    expect(db.pricing.tech_support).toBeNull();
  });

  it('rejects invalid prices and unknown categories', async () => {
    for (const coinCost of [0, -5, 1.5, '100']) {
      const r = await call(admin.updateCallCoinPricingHandler, { clerk: 'clerk_admin', params: { category: 'tech_support' }, body: { coinCost } });
      expect(r.status).toBe(400);
    }
    expect((await call(admin.updateCallCoinPricingHandler, { clerk: 'clerk_admin', params: { category: 'lifeline' }, body: { coinCost: 5 } })).status).toBe(404);
  });

  it('unknown Clerk users and mentors cannot change coin packages', async () => {
    const body = { label: 'Big', coins: 1000, priceInr: 399 };
    expect((await call(credits.createCoinPackageHandler, { clerk: 'clerk_mentor', body })).status).toBe(403);
    expect((await call(credits.createCoinPackageHandler, { clerk: 'nobody', body })).status).toBe(403);
    expect((await call(credits.deleteCoinPackageHandler, { clerk: 'clerk_mentor', params: { id: PKG } })).status).toBe(403);
    expect(db.packages).toHaveLength(1);
  });

  it('members have no route that takes another member id for quota or wallet changes', async () => {
    // The member handlers read identity only from request.memberId; a body
    // memberId is ignored, so a crafted request cannot touch another wallet.
    db.usage.push({ memberId: MEMBER, type: 'tech_support' });
    db.pricing.tech_support = 120;
    giveCoins(OTHER, 500);
    const r = await call(user.bookSupportCallHandler, { memberId: MEMBER, params: { id: S1 }, body: { payWithCoins: true, expectedCoinCost: 120, memberId: OTHER } });
    expect(r.status).toBe(402);
    expect(balanceOf(OTHER)).toBe(500);
  });
});

describe('admin-published availability and the member calendar', () => {
  const ADMIN_ID = '70000000-0000-4000-8000-000000000001';
  const MENTOR_ID = '70000000-0000-4000-8000-000000000002';
  const BASE = Math.ceil(Date.now() / 60_000) * 60_000; // one fixed, minute-aligned clock for the block
  const inHours = (h: number) => new Date(BASE + h * HOUR).toISOString();
  const slots = (startsAt: string[], over: Record<string, unknown> = {}) => ({
    category: 'group_call', title: 'Office hours', durationMinutes: 30, capacity: 1, startsAt, ...over,
  });
  const publish = (body: any, clerk = 'clerk_admin') => call(admin.publishSupportSlotsHandler, { clerk, body });
  const listMember = (memberId = MEMBER, category = 'group_call') =>
    call(user.listSupportCallsHandler, { memberId, query: { category } });

  beforeEach(() => {
    db.sessions = [];
    db.entitlements.premium.call_credit_count = 2;
    db.entitlements.premium.group_call_count = 2;
  });

  it('publishes several admin-chosen slots on different dates in one go', async () => {
    const r = await publish(slots([inHours(26), inHours(24), inHours(50)]));
    expect(r.status).toBe(201);
    expect(r.body.data.map((s: any) => s.startsAt)).toEqual([inHours(24), inHours(26), inHours(50)]);
    expect(r.body.data.every((s: any) => s.slotStatus === 'available' && s.canDelete)).toBe(true);
    expect(db.sessions).toHaveLength(3);
    expect(broadcasts).toContainEqual({ event: 'support_calls:changed', payload: { category: 'group_call' } });
  });

  it('is all-or-nothing: a past or overlapping time rejects the whole batch', async () => {
    expect((await publish(slots([inHours(24), inHours(-1)]))).status).toBe(400);
    expect((await publish(slots([inHours(24), new Date(BASE + 24 * HOUR + 10 * 60_000).toISOString()]))).status).toBe(400);
    expect(db.sessions).toHaveLength(0);
    await publish(slots([inHours(24)]));
    const clash = await publish(slots([new Date(BASE + 24 * HOUR + 15 * 60_000).toISOString()]));
    expect(clash.status).toBe(409);
    expect(db.sessions).toHaveLength(1);
  });

  it('allows at most five slots per host per IST date, counting slots already published', async () => {
    // 09:00 IST two days from now, so every slot below falls on the same IST date.
    const IST = 330 * 60_000;
    const day = Math.floor((BASE + IST) / (24 * HOUR)) * 24 * HOUR - IST + 2 * 24 * HOUR;
    const istAt = (h: number) => new Date(day + h * HOUR).toISOString();

    const six = await publish(slots([9, 10, 11, 12, 13, 14].map(istAt)));
    expect(six.status).toBe(400);
    expect(six.body.error).toMatch(/At most 5 slots per day/);
    expect(db.sessions).toHaveLength(0);

    expect((await publish(slots([9, 10, 11].map(istAt)))).status).toBe(201);
    expect((await publish(slots([12, 13].map(istAt)))).status).toBe(201);
    const sixth = await publish(slots([istAt(15)]));
    expect(sixth.status).toBe(409);
    expect(sixth.body.error).toMatch(/already has 5 slots\. At most 5 slots per day/);
    // A single New Session goes through the same rule.
    const single = await call(admin.createSupportSessionHandler, { clerk: 'clerk_admin', body: { ...slots([]), startsAt: istAt(16) } });
    expect(single.status).toBe(409);
    expect(db.sessions).toHaveLength(5);

    // Another host, or the next IST date, is unaffected.
    expect((await publish(slots([istAt(15)]), 'clerk_mentor')).status).toBe(201);
    expect((await publish(slots([istAt(24 + 9)]))).status).toBe(201);
  });

  it('a mentor always publishes as host, and only sees their own slots', async () => {
    // Nobody publishes for someone else.
    expect((await publish(slots([inHours(30)], { hostAdminId: ADMIN_ID }), 'clerk_mentor')).status).toBe(403);
    const r = await publish(slots([inHours(30)]), 'clerk_mentor');
    expect(r.status).toBe(201);
    expect(db.sessions[0].hostAdminId).toBe(MENTOR_ID);
    await publish(slots([inHours(40)]));
    const mine = await call(admin.listSupportSessionsHandler, { clerk: 'clerk_mentor', query: { scope: 'upcoming' } });
    expect(unhandled).toEqual([]);
    expect(mine.status).toBe(200);
  });

  it('every slot is assigned to a person: an admin who picks nobody gets it themselves', async () => {
    const r = await publish(slots([inHours(30)], { hostAdminId: null }));
    expect(r.status).toBe(201);
    expect(db.sessions[0]).toMatchObject({ hostAdminId: ADMIN_ID, hostName: 'Admin' });
  });

  it('an admin cannot publish slots for someone else', async () => {
    const AM_ID = '70000000-0000-4000-8000-000000000003';
    const r = await publish(slots([inHours(30)], { hostAdminId: AM_ID }));
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/only publish slots for yourself/);
    expect(db.sessions).toHaveLength(0);
    expect((await publish(slots([inHours(30)]), 'clerk_mod')).status).toBe(403);
  });

  it("an account manager's slots show their name and role to members", async () => {
    const AM_ID = '70000000-0000-4000-8000-000000000003';
    expect((await publish(slots([inHours(30)], { hostName: 'Someone Else' }), 'clerk_am')).status).toBe(201);
    expect(db.sessions[0]).toMatchObject({ hostAdminId: AM_ID, hostName: 'Karthik AM' });
    const view = await listMember();
    expect(view.body.data.sessions[0]).toMatchObject({ hostAdminId: AM_ID, hostName: 'Karthik AM', hostRoleLabel: 'Account Manager' });
  });

  it('an account manager publishes and manages only their own slots', async () => {
    const AM_ID = '70000000-0000-4000-8000-000000000003';
    expect((await publish(slots([inHours(30)]), 'clerk_am')).status).toBe(201);
    expect(db.sessions[0].hostAdminId).toBe(AM_ID);
    await publish(slots([inHours(40)]), 'clerk_mentor');
    const mine = await call(admin.listSupportSessionsHandler, { clerk: 'clerk_am', query: { scope: 'upcoming' } });
    expect(mine.body.data.map((x: any) => x.hostAdminId)).toEqual([AM_ID]);
    const hosts = await call(admin.listSupportCallHostsHandler, { clerk: 'clerk_am' });
    expect(hosts.body.data).toEqual([expect.objectContaining({ id: AM_ID, roleLabel: 'Account Manager' })]);
    expect((await call(admin.listSupportSessionsHandler, { clerk: 'clerk_mod' })).status).toBe(403);
  });

  it('admins list the people slots can be assigned to and filter slots by person', async () => {
    const hosts = await call(admin.listSupportCallHostsHandler, { clerk: 'clerk_admin' });
    expect(hosts.body.data.map((h: any) => h.roleLabel)).toEqual(['Admin', 'Account Manager', 'Mentor']);
    await publish(slots([inHours(30)]), 'clerk_mentor');
    await publish(slots([inHours(40)]));
    const byMentor = await call(admin.listSupportSessionsHandler, { clerk: 'clerk_admin', query: { scope: 'upcoming', host: MENTOR_ID } });
    expect(byMentor.body.data.map((x: any) => [x.hostAdminId, x.hostRoleLabel])).toEqual([[MENTOR_ID, 'Mentor']]);
    expect((await call(admin.listSupportSessionsHandler, { clerk: 'clerk_admin', query: { host: 'nope' } })).status).toBe(400);
  });

  it("only the slot's own person manages it: an admin cannot edit, cancel, take over or mark another person's slot", async () => {
    await publish(slots([inHours(30)]), 'clerk_mentor');
    const id = db.sessions[0].id;
    const b = await book(id);
    const asAdmin = (handler: any, body?: any) => call(handler, { clerk: 'clerk_admin', params: { id }, body });

    expect((await asAdmin(admin.updateSupportSessionHandler, { hostAdminId: ADMIN_ID })).status).toBe(403);
    const edit = await asAdmin(admin.updateSupportSessionHandler, { title: 'Hijacked' });
    expect(edit.status).toBe(403);
    expect(edit.body.error).toMatch(/assigned to Mentor\. Only they can manage it/);
    expect((await asAdmin(admin.cancelSupportSessionHandler)).status).toBe(403);
    expect((await asAdmin(admin.deleteSupportSessionHandler)).status).toBe(403);
    expect((await call(admin.markSupportBookingHandler, { clerk: 'clerk_admin', params: { id: b.body.data.id }, body: { status: 'attended' } })).status).toBe(403);
    expect(db.sessions[0]).toMatchObject({ hostAdminId: MENTOR_ID, title: 'Office hours', status: 'scheduled' });

    // Admins can still see it (read-only), with canManage=false.
    expect((await asAdmin(admin.listSupportSessionBookingsHandler)).status).toBe(200);
    const list = await call(admin.listSupportSessionsHandler, { clerk: 'clerk_admin', query: { scope: 'upcoming' } });
    expect(list.body.data[0]).toMatchObject({ hostAdminId: MENTOR_ID, canManage: false });
    // Another mentor or account manager cannot even see it.
    expect((await call(admin.listSupportSessionBookingsHandler, { clerk: 'clerk_am', params: { id } })).status).toBe(404);

    // The slot's own person manages it.
    expect((await call(admin.updateSupportSessionHandler, { clerk: 'clerk_mentor', params: { id }, body: { title: 'Pricing clinic' } })).status).toBe(200);
    const mine = await call(admin.listSupportSessionsHandler, { clerk: 'clerk_mentor', query: { scope: 'upcoming' } });
    expect(mine.body.data[0]).toMatchObject({ canManage: true });
  });

  it('an old unassigned slot can be taken by an admin for themselves, never given to someone else', async () => {
    db.sessions.push({ id: S2, category: 'group_call', title: 'Old', startsAt: new Date(Date.now() + 48 * HOUR), durationMinutes: 30, capacity: 1, status: 'scheduled', hostAdminId: null });
    const upd = (clerk: string, body: any) => call(admin.updateSupportSessionHandler, { clerk, params: { id: S2 }, body });
    expect((await upd('clerk_mentor', { hostAdminId: MENTOR_ID })).status).toBe(404); // mentors don't see it
    expect((await upd('clerk_admin', { hostAdminId: MENTOR_ID })).status).toBe(403);
    expect((await upd('clerk_admin', { hostAdminId: ADMIN_ID })).status).toBe(200);
    expect(sessionOf(S2).hostAdminId).toBe(ADMIN_ID);
  });

  it('Account Manager Calls: only Account Managers publish them, and members only see and book theirs', async () => {
    const AM_ID = '70000000-0000-4000-8000-000000000003';
    const am = { category: 'one_to_one', title: 'Account Manager Call' };
    // Admins and mentors cannot publish Account Manager Calls.
    for (const clerk of ['clerk_admin', 'clerk_mentor']) {
      const r = await publish(slots([inHours(30)], am), clerk);
      expect(r.status).toBe(403);
      expect(r.body.error).toMatch(/Only Account Managers/);
    }
    expect((await publish(slots([inHours(30)], am), 'clerk_am')).status).toBe(201);
    // An admin can't move their own slot into Account Manager Calls either.
    await publish(slots([inHours(40)]));
    const adminSlot = db.sessions.find((x) => x.hostAdminId === ADMIN_ID)!;
    expect((await call(admin.updateSupportSessionHandler, { clerk: 'clerk_admin', params: { id: adminSlot.id }, body: { category: 'one_to_one' } })).status).toBe(403);

    // An old Account Manager Call hosted by an admin is not offered, and can't be booked.
    db.sessions.push({ id: S2, category: 'one_to_one', title: 'Old 1:1', startsAt: new Date(BASE + 50 * HOUR), durationMinutes: 30, capacity: 1, status: 'scheduled', hostAdminId: ADMIN_ID });
    const view = await listMember(MEMBER, 'one_to_one');
    expect(view.body.data.sessions.map((x: any) => x.hostAdminId)).toEqual([AM_ID]);
    expect(view.body.data.sessions[0]).toMatchObject({ hostName: 'Karthik AM', hostRoleLabel: 'Account Manager' });
    const refused = await call(user.bookSupportCallHandler, { memberId: MEMBER, params: { id: S2 }, body: { expectedStartsAt: new Date(BASE + 50 * HOUR).toISOString() } });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('not_bookable');
    const amSlot = db.sessions.find((x) => x.hostAdminId === AM_ID)!;
    expect((await call(user.bookSupportCallHandler, { memberId: MEMBER, params: { id: amSlot.id }, body: { expectedStartsAt: inHours(30) } })).status).toBe(201);
  });

  it('an Admin who also holds the Account Manager role publishes Account Manager Calls, and members book them', async () => {
    db.admins.clerk_admin.isAccountManager = true;
    const am = { category: 'one_to_one', title: 'Account Manager Call' };
    expect((await publish(slots([inHours(30)], am), 'clerk_admin')).status).toBe(201);
    // Mentors still cannot, even with a stray flag.
    db.admins.clerk_mentor.isAccountManager = true;
    expect((await publish(slots([inHours(32)], am), 'clerk_mentor')).status).toBe(403);
    // The host picker marks them as an Account Manager.
    const hosts = await call(admin.listSupportCallHostsHandler, { clerk: 'clerk_admin' });
    expect(hosts.body.data.find((h: any) => h.id === ADMIN_ID)).toMatchObject({ roleLabel: 'Admin · Account Manager', isAccountManager: true });
    // Members see them as an Account Manager and can book.
    const view = await listMember(MEMBER, 'one_to_one');
    expect(view.body.data.sessions.map((x: any) => x.hostAdminId)).toEqual([ADMIN_ID]);
    expect(view.body.data.sessions[0]).toMatchObject({ hostName: 'Admin', hostRoleLabel: 'Account Manager' });
    const slot = db.sessions.find((x) => x.hostAdminId === ADMIN_ID)!;
    expect((await call(user.bookSupportCallHandler, { memberId: MEMBER, params: { id: slot.id }, body: { expectedStartsAt: inHours(30) } })).status).toBe(201);
  });

  it('a member keeps seeing an Account Manager Call they already booked with someone else', async () => {
    db.sessions.push({ id: S2, category: 'one_to_one', title: 'Old 1:1', startsAt: new Date(BASE + 50 * HOUR), durationMinutes: 30, capacity: 1, status: 'scheduled', hostAdminId: ADMIN_ID });
    db.bookings.push({ id: uuid(), sessionId: S2, memberId: MEMBER, status: 'booked', coinCost: null, bookedAt: new Date() });
    const view = await listMember(MEMBER, 'one_to_one');
    expect(view.body.data.sessions.map((x: any) => x.id)).toEqual([S2]);
    expect(view.body.data.sessions[0].myBooking).toBeTruthy();
  });

  it('members see which admin hosts each slot, so they can pick their account manager', async () => {
    await publish(slots([inHours(24)]), 'clerk_mentor');
    await publish(slots([inHours(48)]));
    const view = await listMember();
    expect(view.status).toBe(200);
    expect(view.body.data.sessions.map((s: any) => s.hostAdminId)).toEqual([MENTOR_ID, db.sessions[1].hostAdminId]);
    // The meeting link still never leaves the server in a list.
    expect(view.body.data.sessions.every((s: any) => !('meetingUrl' in s))).toBe(true);
  });

  it('members see exactly the published slots; once booked a slot is gone for everyone else', async () => {
    await publish(slots([inHours(24), inHours(48)]));
    const view = await listMember();
    expect(view.body.data.sessions.map((s: any) => s.seatsLeft)).toEqual([1, 1]);

    const [first] = view.body.data.sessions;
    expect((await book(first.id)).status).toBe(201);
    const other = await listMember(OTHER);
    expect(other.body.data.sessions.find((s: any) => s.id === first.id).seatsLeft).toBe(0);
    const late = await book(first.id, undefined, OTHER);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('session_full');
    expect(broadcasts.filter((b) => b.event === 'support_calls:changed').length).toBeGreaterThanOrEqual(2);
  });

  it('two members booking the same 1-seat slot at the same moment: exactly one wins', async () => {
    await publish(slots([inHours(24)]));
    const id = db.sessions[0].id;
    const results = await Promise.all([book(id, undefined, MEMBER), book(id, undefined, OTHER)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('session_full');
    expect(db.bookings.filter((b) => b.sessionId === id && b.status !== 'cancelled')).toHaveLength(1);
  });

  it('many simultaneous requests never overfill a group slot', async () => {
    db.entitlements.premium.group_call_count = 5;
    const extra = Array.from({ length: 6 }, (_, i) => `30000000-0000-4000-8000-00000000010${i}`);
    for (const m of extra) db.members[m] = { plan: 'premium', status: 'active', totalPoints: 0 };
    await publish(slots([inHours(24)], { category: 'group_call', title: 'Live Q&A', capacity: 3 }));
    const id = db.sessions[0].id;
    const results = await Promise.all(extra.map((m) => book(id, undefined, m)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(db.bookings.filter((b) => b.sessionId === id && b.status !== 'cancelled')).toHaveLength(3);
  });

  it('a slot moved after the member saw it is refused instead of booked at the new time', async () => {
    await publish(slots([inHours(24)]));
    const id = db.sessions[0].id;
    await call(admin.updateSupportSessionHandler, { clerk: 'clerk_admin', params: { id }, body: { startsAt: inHours(25) } });
    const r = await book(id, { expectedStartsAt: inHours(24) });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('slot_changed');
    expect(db.bookings).toHaveLength(0);
    expect((await book(id, { expectedStartsAt: inHours(25) })).status).toBe(201);
  });

  it('expired slots cannot be booked even if a stale calendar still shows them', async () => {
    db.sessions.push({ id: S1, category: 'group_call', title: 'Old', startsAt: new Date(Date.now() - 5 * 60_000), durationMinutes: 30, capacity: 1, status: 'scheduled', hostAdminId: ADMIN_ID });
    const r = await book(S1);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('session_started');
  });

  it('an unbooked slot can be edited or removed; the calendar updates', async () => {
    await publish(slots([inHours(24), inHours(48)]));
    const [a1, a2] = db.sessions;
    const moved = await call(admin.updateSupportSessionHandler, { clerk: 'clerk_admin', params: { id: a1.id }, body: { startsAt: inHours(30) } });
    expect(moved.status).toBe(200);
    expect(sessionOf(a1.id).startsAt.toISOString()).toBe(inHours(30));
    const del = await call(admin.deleteSupportSessionHandler, { clerk: 'clerk_admin', params: { id: a2.id } });
    expect(del.status).toBe(200);
    expect((await listMember()).body.data.sessions.map((s: any) => s.id)).toEqual([a1.id]);
  });

  it('a booked slot cannot be moved or removed; cancelling notifies and keeps history', async () => {
    await publish(slots([inHours(24)]));
    const id = db.sessions[0].id;
    await book(id);

    const move = await call(admin.updateSupportSessionHandler, { clerk: 'clerk_admin', params: { id }, body: { startsAt: inHours(30) } });
    expect(move.status).toBe(409);
    expect(sessionOf(id).startsAt.toISOString()).toBe(inHours(24));
    // Non-time edits (e.g. the meeting link) are still allowed.
    const link = await call(admin.updateSupportSessionHandler, { clerk: 'clerk_admin', params: { id }, body: { meetingUrl: 'https://meet.example/x' } });
    expect(link.status).toBe(200);

    const del = await call(admin.deleteSupportSessionHandler, { clerk: 'clerk_admin', params: { id } });
    expect(del.status).toBe(409);
    expect(db.sessions).toHaveLength(1);

    const cancelled = await call(admin.cancelSupportSessionHandler, { clerk: 'clerk_admin', params: { id } });
    expect(cancelled.body.data.cancelledBookings).toBe(1);
    expect(db.bookings[0].status).toBe('cancelled');
    // History survives, and the slot still can't be hard-deleted.
    expect((await call(admin.deleteSupportSessionHandler, { clerk: 'clerk_admin', params: { id } })).status).toBe(409);
    const hist = await listMember();
    expect(hist.body.data.sessions).toHaveLength(0);
    expect(hist.body.data.history[0].status).toBe('session_cancelled');
  });

  it('a member cancellation frees the seat for the next member', async () => {
    await publish(slots([inHours(24)]));
    const id = db.sessions[0].id;
    const mine = await book(id);
    await cancel(mine.body.data.id);
    expect((await listMember(OTHER)).body.data.sessions[0].seatsLeft).toBe(1);
    expect((await book(id, undefined, OTHER)).status).toBe(201);
  });

  it('the admin calendar lists a date range with each slot status', async () => {
    await publish(slots([inHours(24), inHours(48)]));
    await book(db.sessions[0].id);
    const today = new Date(Date.now() + 5.5 * HOUR).toISOString().slice(0, 10);
    const far = new Date(Date.now() + 5.5 * HOUR + 30 * 24 * HOUR).toISOString().slice(0, 10);
    const r = await call(admin.listSupportSessionsHandler, { clerk: 'clerk_admin', query: { from: today, to: far } });
    expect(r.status).toBe(200);
    expect(r.body.data.map((s: any) => s.slotStatus)).toEqual(['booked', 'available']);
    expect((await call(admin.listSupportSessionsHandler, { clerk: 'clerk_admin', query: { from: 'bad', to: far } })).status).toBe(400);
  });

  it('members cannot reach admin slot management', async () => {
    expect((await publish(slots([inHours(24)]), 'nobody')).status).toBe(403);
    expect(db.sessions).toHaveLength(0);
  });
});

describe('in-app audio call (no meeting link)', () => {
  const LK = { LIVEKIT_API_KEY: 'lk_test_key', LIVEKIT_API_SECRET: 'lk_test_secret_that_is_long_enough_32b', LIVEKIT_WS_URL: 'wss://lk.example.test' };
  const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  const join = (bookingId: string, memberId = MEMBER) => call(user.joinSupportCallHandler, { memberId, params: { id: bookingId } });
  const hostJoin = (clerk: string, id = S1) => call(admin.joinSupportSessionAudioHandler, { clerk, params: { id } });

  beforeEach(() => {
    Object.assign(envMock.env, LK);
    sessionOf(S1).startsAt = new Date(Date.now() + 5 * 60_000); // inside the 10-minute join window
  });
  afterEach(() => {
    for (const k of Object.keys(LK)) delete envMock.env[k];
  });

  it('gives the booked member an audio-only token for the session room and rings the host', async () => {
    const b = await book(S1);
    const list = await call(user.listSupportCallsHandler, { memberId: MEMBER, query: { category: 'tech_support' } });
    expect(list.body.data.sessions.find((x: any) => x.id === S1).myBooking).toMatchObject({ canJoin: true, callMode: 'audio', joinMessage: null });

    const r = await join(b.body.data.id);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ mode: 'audio', wsUrl: LK.LIVEKIT_WS_URL, roomName: `support-call-${S1}`, sessionId: S1 });
    expect(r.body.data.meetingUrl).toBeUndefined();
    const c = claims(r.body.data.token);
    expect(c.sub).toBe(`member:${MEMBER}`);
    expect(c.video).toMatchObject({ room: `support-call-${S1}`, roomJoin: true, canSubscribe: true });
    expect(c.video.roomAdmin).toBeFalsy();
    expect(c.video.canPublishSources).toEqual(['microphone']);
    expect(roomEmits).toContainEqual(expect.objectContaining({ room: 'admin', event: 'admin:support_call_waiting' }));
  });

  it('keeps the join window: too early is refused, and another member cannot use the booking', async () => {
    sessionOf(S1).startsAt = new Date(Date.now() + 30 * 60_000);
    const b = await book(S1);
    expect((await join(b.body.data.id)).body.error.code).toBe('too_early');
    sessionOf(S1).startsAt = new Date(Date.now() + 5 * 60_000);
    expect((await join(b.body.data.id, OTHER)).status).toBe(404);
  });

  it('without LiveKit configured a slot with no link still says the link is missing', async () => {
    for (const k of Object.keys(LK)) delete envMock.env[k];
    const b = await book(S1);
    expect((await join(b.body.data.id)).body.error.code).toBe('no_link');
  });

  it('lets the host join the same room as host, with the booked members listed', async () => {
    await book(S1);
    const r = await hostJoin('clerk_admin');
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ mode: 'audio', roomName: `support-call-${S1}`, memberNames: ['Test Member'] });
    const c = claims(r.body.data.token);
    expect(c.sub).toBe('host:70000000-0000-4000-8000-000000000001');
    expect(c.video).toMatchObject({ room: `support-call-${S1}`, roomAdmin: true });
  });

  it('lists a call as incoming while a member waits and no host is in the room', async () => {
    lkRooms.rooms = {};
    const incoming = () => call(admin.listIncomingSupportCallsHandler, { clerk: 'clerk_admin' });
    expect((await incoming()).body.data).toEqual([]); // nobody joined yet: the room does not exist
    lkRooms.rooms[`support-call-${S1}`] = [{ identity: `member:${MEMBER}`, name: 'Test Member', joinedAt: BigInt(Math.floor(Date.now() / 1000)) }];
    const r = await incoming();
    expect(r.body.data).toEqual([expect.objectContaining({ sessionId: S1, title: 'Tech 1', memberNames: ['Test Member'] })]);
    // A mentor is only rung for the slots they host.
    expect((await call(admin.listIncomingSupportCallsHandler, { clerk: 'clerk_mentor' })).body.data).toEqual([]);
    sessionOf(S1).hostAdminId = '70000000-0000-4000-8000-000000000002';
    expect((await call(admin.listIncomingSupportCallsHandler, { clerk: 'clerk_mentor' })).body.data).toHaveLength(1);
    // Once the host picks up, it stops ringing.
    lkRooms.rooms[`support-call-${S1}`].push({ identity: 'host:70000000-0000-4000-8000-000000000002', name: 'Mentor', joinedAt: 1n });
    expect((await incoming()).body.data).toEqual([]);
    expect((await call(admin.listIncomingSupportCallsHandler, { clerk: 'nobody' })).status).toBe(403);
  });

  it('scopes the host join: a mentor only joins their own slots, and only in the window', async () => {
    expect((await hostJoin('clerk_mentor')).status).toBe(404);
    sessionOf(S1).hostAdminId = '70000000-0000-4000-8000-000000000002';
    expect((await hostJoin('clerk_mentor')).status).toBe(200);
    sessionOf(S1).startsAt = new Date(Date.now() + 60 * 60_000);
    expect((await hostJoin('clerk_mentor')).status).toBe(403);
    expect((await hostJoin('nobody')).status).toBe(403);
  });
  it('records call legs: one per join, a re-join closes the earlier one, and only the owner can end it', async () => {
    const b = await book(S1);
    const first = await join(b.body.data.id);
    expect(first.body.data.legId).toBeTruthy();
    const second = await join(b.body.data.id);
    expect(db.legs.filter((l) => l.kind === 'member')).toHaveLength(2);
    expect(db.legs.find((l) => l.id === first.body.data.legId)).toMatchObject({ endReason: 'rejoined' });

    const end = (legId: string, memberId = MEMBER) => call(user.endSupportCallLegHandler, { memberId, params: { legId }, body: { reason: 'hangup' } });
    expect((await end(second.body.data.legId, OTHER)).body.data).toEqual({ closed: false });
    expect((await end(second.body.data.legId)).body.data).toEqual({ closed: true });
    expect((await end(second.body.data.legId)).body.data).toEqual({ closed: false }); // already closed

    const host = await hostJoin('clerk_admin');
    expect(db.legs.find((l) => l.id === host.body.data.legId)).toMatchObject({ kind: 'host', personId: '70000000-0000-4000-8000-000000000001' });
    const hostEnd = (clerk: string) => call(admin.endHostCallLegHandler, { clerk, params: { legId: host.body.data.legId } });
    expect((await hostEnd('clerk_mentor')).body.data).toEqual({ closed: false });
    expect((await hostEnd('clerk_admin')).body.data).toEqual({ closed: true });
  });

  it('raises a missed call once, only after a minute of ringing with no host on the call', async () => {
    const b = await book(S1);
    const missed = (memberId = MEMBER) => call(user.reportMissedSupportCallHandler, { memberId, params: { id: b.body.data.id } });
    await join(b.body.data.id);
    expect((await missed()).body.data).toEqual({ alerted: false, reason: 'too_early' });

    db.legs[0].joinedAt = new Date(Date.now() - 70_000); // rang for 70 s
    const r = await missed();
    expect(r.body.data).toEqual({ alerted: true, alreadyAlerted: false });
    expect(db.missed).toEqual([expect.objectContaining({ sessionId: S1, memberId: MEMBER })]);
    expect(roomEmits).toContainEqual(expect.objectContaining({ room: 'admin', event: 'admin:support_call_missed' }));
    expect((await missed()).body.data).toEqual({ alerted: true, alreadyAlerted: true });
    expect(db.missed).toHaveLength(1);
    expect((await missed(OTHER)).status).toBe(404);
  });

  it('does not raise a missed call while a host is on the call', async () => {
    const b = await book(S1);
    await join(b.body.data.id);
    db.legs[0].joinedAt = new Date(Date.now() - 70_000);
    await hostJoin('clerk_admin');
    const r = await call(user.reportMissedSupportCallHandler, { memberId: MEMBER, params: { id: b.body.data.id } });
    expect(r.body.data).toEqual({ alerted: false, reason: 'host_on_call' });
    expect(db.missed).toEqual([]);
  });
});
