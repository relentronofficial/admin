import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

// ZRM workshop handlers against a REAL PostgreSQL. Opt-in and LOCAL ONLY: set
// ZRM_PG_TEST_URL to a throwaway local database. Runs in its own schema.

let signedIn: string | null = '+919800000001';
vi.mock('./controller.js', () => ({
  requirePerson: async (_req: unknown, reply: any) => {
    if (!signedIn) {
      reply.status(401).send({ success: false, error: 'Please sign in again.' });
      return null;
    }
    return { phone: signedIn, memberId: null };
  },
}));
vi.mock('../../config/env.js', () => ({ env: {} }));

const RAW_URL = process.env.ZRM_PG_TEST_URL ?? '';
if (RAW_URL && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(RAW_URL).hostname)) {
  throw new Error('ZRM_PG_TEST_URL must point at localhost.');
}

const { ZRM_DDL } = await import('../../plugins/prisma.js');
const zrm = await import('./zrm.controller.js');

const SCHEMA = 'zrm_it';
const P1 = '+919800000001';
const P2 = '+919800000002';

function reply() {
  const r: any = { code: 200, body: null };
  r.header = () => r;
  r.status = (c: number) => { r.code = c; return r; };
  r.send = (b: unknown) => { r.body = b; return r; };
  return r;
}

// A run whose 3 days are relative to now: Day 1 ended an hour ago, Day 2 is live, Day 3 tomorrow.
function runBody(now = Date.now()) {
  const ist = (ms: number) => {
    const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', ...o }).format(new Date(ms));
    return { date: f({ year: 'numeric', month: '2-digit', day: '2-digit' }), time: f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) };
  };
  const day = (n: number, startMs: number, endMs: number) => {
    const s = ist(startMs), e = ist(endMs);
    return {
      title: `Day ${n}`, date: s.date, startTime: s.time, endTime: e.time,
      zoomJoinUrl: `https://zoom.us/j/${n}`, zoomRecordingUrl: `https://zoom.us/rec/${n}`,
      recordingEmbedUrl: n === 1 ? 'https://iframe.mediadelivery.net/embed/1/abc' : '',
      tasks: n === 1 ? [{ title: 'Post one reel' }, { title: 'Message 10 customers', detail: 'Use the script.' }, { title: 'Share in the group' }] : [],
    };
  };
  const H = 3_600_000;
  const M = 60_000;
  // Day 2 is live now; kept inside today's IST date so its start and end share it.
  const istMidnight = Date.parse(`${ist(now).date}T00:00:00+05:30`);
  const start2 = Math.max(istMidnight, now - 30 * M);
  const end2 = Math.min(istMidnight + 24 * H - M, now + 30 * M);
  return {
    title: 'ZRM Test',
    days: [
      day(1, istMidnight - 15 * H, istMidnight - 13 * H), // yesterday 09:00–11:00 IST
      day(2, start2, end2),
      day(3, istMidnight + 33 * H, istMidnight + 35 * H), // tomorrow 09:00–11:00 IST
    ],
  };
}

describe.skipIf(!RAW_URL)('ZRM workshop on Postgres', () => {
  let db: PrismaClient;
  const run = (sql: string, ...v: unknown[]) => db.$executeRawUnsafe(sql, ...v);
  const req = (over: Record<string, unknown> = {}) => ({ server: { prisma: db }, query: {}, params: {}, body: {}, ...over }) as never;

  beforeAll(async () => {
    const admin = new PrismaClient({ datasources: { db: { url: RAW_URL } } });
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.$executeRawUnsafe(`CREATE SCHEMA ${SCHEMA}`);
    await admin.$disconnect();
    const url = new URL(RAW_URL);
    url.searchParams.set('schema', SCHEMA);
    db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    await run(`CREATE TABLE admins (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), clerk_id TEXT)`);
    await run(`CREATE TABLE home_signups (phone_e164 VARCHAR(20) PRIMARY KEY, full_name TEXT, city TEXT, email TEXT,
                 survey_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await run(`INSERT INTO home_signups (phone_e164, full_name, city, survey_at) VALUES ('${P1}', 'Priya', 'Chennai', NOW()),
                 ('${P2}', 'Kumar', 'Madurai', NOW())`);
    await run(`INSERT INTO admins (clerk_id) VALUES ('user_1')`);
    for (let i = 0; i < 2; i++) for (const sql of ZRM_DDL) await run(sql); // idempotent
  });
  beforeEach(async () => {
    signedIn = P1;
    await run(`TRUNCATE zrm_runs CASCADE`);
  });
  afterAll(async () => {
    await run(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await db.$disconnect();
  });

  async function createLiveRun() {
    const r = reply();
    await zrm.zrmAdminCreateRunHandler(req({ body: runBody() }), r);
    expect(r.body.success).toBe(true);
    const runId = r.body.data.id;
    await zrm.zrmAdminSetLiveHandler(req({ params: { id: runId }, body: { live: true } }), reply());
    return r.body.data;
  }
  async function view() {
    const r = reply();
    await zrm.zrmGetHandler(req(), r);
    return r.body.data;
  }

  it('shows nothing without a live run, and only one run can be live', async () => {
    expect((await view()).run).toBeNull();
    const a = await createLiveRun();
    const b = await createLiveRun();
    const live = await db.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM zrm_runs WHERE is_live`);
    expect(live.map((x) => x.id)).toEqual([b.id]);
    expect(a.id).not.toBe(b.id);
  });

  it('unlocks the next day on an answer and never sends locked links', async () => {
    await createLiveRun();
    let v = await view();
    expect(v.days.map((d: any) => d.state)).toEqual(['ask', 'locked', 'locked']);
    expect(v.days[1].zoomJoinUrl).toBeNull();
    expect(v.days[0].recordingEmbedUrl).toBeNull();
    expect(v.days[0].tasks).toEqual([]); // not before answering

    let r = reply();
    await zrm.zrmAnswerHandler(req({ params: { dayNumber: '2' }, body: { attended: true } }), r);
    expect(r.code).toBe(403); // Day 2 locked

    r = reply();
    await zrm.zrmAnswerHandler(req({ params: { dayNumber: '1' }, body: { attended: true } }), r);
    v = r.body.data;
    expect(v.days[0]).toMatchObject({ state: 'done', answer: 'yes', recordingEmbedUrl: 'https://iframe.mediadelivery.net/embed/1/abc', zoomRecordingUrl: null });
    expect(v.days[1].state).toBe('live');
    expect(v.days[1].zoomJoinUrl).toBe('https://zoom.us/j/2');
    expect(v.days[0].tasks.map((t: any) => t.title)).toEqual(['Post one reel', 'Message 10 customers', 'Share in the group']);
    expect(v.days[0].tasks[1].detail).toBe('Use the script.');

    r = reply();
    await zrm.zrmAnswerHandler(req({ params: { dayNumber: '2' }, body: { attended: false } }), r);
    expect(r.code).toBe(409); // Day 2 not ended

    // "No" on Day 1 shows the Zoom recording link too.
    r = reply();
    await zrm.zrmAnswerHandler(req({ params: { dayNumber: '1' }, body: { attended: false } }), r);
    expect(r.body.data.days[0].zoomRecordingUrl).toBe('https://zoom.us/rec/1');
    expect(r.body.data.days[0].tasks).toEqual([]); // "No" sees no tasks
  });

  it('shows bonus videos only to people an admin marked attended', async () => {
    const created = await createLiveRun();
    const day1 = created.days[0].id;
    await zrm.zrmAdminAddBonusHandler(
      req({ params: { dayId: day1 }, body: { title: 'Bonus 1', embedUrl: 'https://iframe.mediadelivery.net/embed/1/b1' } }), reply(),
    );
    expect((await view()).days[0].bonusVideos).toEqual([]);

    const mark = reply();
    await zrm.zrmAdminMarkAttendanceHandler(
      { ...(req({ params: { dayId: day1 }, body: { phones: [P1], verified: true } }) as object), user: 'user_1' } as never, mark,
    );
    expect(mark.body.data.changed).toBe(1);
    const v = await view();
    expect(v.days[0]).toMatchObject({ verified: true, state: 'done' });
    expect(v.days[0].bonusVideos.map((b: any) => b.title)).toEqual(['Bonus 1']);
    expect(v.days[0].tasks).toHaveLength(3); // marked attended sees the tasks
    expect(v.days[1].state).toBe('live'); // marking attended completes Day 1

    signedIn = P2;
    expect((await view()).days[0].bonusVideos).toEqual([]);

    const list = reply();
    await zrm.zrmAdminAttendanceHandler(req({ params: { id: created.id }, query: {} }), list);
    const priya = list.body.data.find((x: any) => x.phone === P1);
    expect(priya.days[0]).toMatchObject({ verified: true, completed: true, answer: null });
    expect(list.body.meta.total).toBe(2);

    const del = reply();
    await zrm.zrmAdminDeleteRunHandler(req({ params: { id: created.id } }), del);
    expect(del.code).toBe(409); // attendance exists
  });

  it('refuses a signed-out request', async () => {
    signedIn = null;
    const r = reply();
    await zrm.zrmGetHandler(req(), r);
    expect(r.code).toBe(401);
  });
});
