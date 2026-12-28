import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

// In-app Voice Broadcast calls against a REAL PostgreSQL. Opt-in and LOCAL
// ONLY: set VOICE_CALL_PG_TEST_URL to a throwaway local database. Everything
// runs in its own schema. Skipped in CI.
vi.mock('../config/env.js', () => ({ env: {} }));

const RAW_URL = process.env.VOICE_CALL_PG_TEST_URL ?? '';
if (RAW_URL && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(RAW_URL).hostname)) {
  throw new Error('VOICE_CALL_PG_TEST_URL must point at localhost.');
}

const { VOICE_BROADCAST_DDL } = await import('../plugins/prisma.js');
const { answerVoiceCall, declineVoiceCall, endVoiceCall, incomingVoiceCall, markVoiceCallRang, runInAppVoiceBroadcasts } = await import('./inAppVoiceCalls.js');
const { sqlVoiceBroadcastStore } = await import('./voiceBroadcastData.js');

const SCHEMA = 'voice_calls_it';
const BATCH = '30000000-0000-4000-8000-000000000001';
const M = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
/** Noon IST today: inside calling hours whenever the suite runs. */
const noon = () => new Date(`${new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)}T12:00:00+05:30`);

describe.skipIf(!RAW_URL)('in-app voice calls on Postgres', () => {
  let db: PrismaClient;
  let rooms: string[];
  const io = { to: (room: string) => ({ emit: () => rooms.push(room) }) } as never;
  const exec = (sql: string, ...v: unknown[]) => db.$executeRawUnsafe(sql, ...v);
  const statuses = async () =>
    Object.fromEntries((await db.$queryRawUnsafe<Array<{ m: string; status: string }>>(
      `SELECT member_id::text AS m, status FROM voice_broadcast_calls`)).map((r) => [Number(r.m.slice(-1)), r.status]));
  const broadcast = async (at: Date, channel = 'in_app') =>
    (await db.$queryRawUnsafe<Array<{ id: string; status: string }>>(
      `INSERT INTO voice_broadcasts (title, batch_id, audio_url, audio_seconds, scheduled_at, channel)
       VALUES ('Kick-off', $1::uuid, 'https://cdn/x.mp3', 30, $2::timestamptz, $3) RETURNING id::text, status`, BATCH, at, channel))[0].id;
  const state = async (id: string) => (await db.$queryRawUnsafe<Array<{ status: string }>>(`SELECT status FROM voice_broadcasts WHERE id = $1::uuid`, id))[0].status;
  const age = (seconds: number) => exec(`UPDATE voice_broadcast_calls SET placed_at = placed_at - make_interval(secs => $1::int)`, seconds);

  beforeAll(async () => {
    const url = new URL(RAW_URL);
    url.searchParams.set('schema', SCHEMA);
    url.searchParams.set('connection_limit', '1');
    db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await exec(`CREATE SCHEMA ${SCHEMA}`);
    await exec(`SET search_path TO ${SCHEMA}`);
    await exec(`CREATE TABLE admins (id UUID PRIMARY KEY)`);
    await exec(`CREATE TABLE batches (id UUID PRIMARY KEY)`);
    await exec(`CREATE TABLE members (id UUID PRIMARY KEY, first_name TEXT, last_name TEXT, member_id TEXT, phone TEXT, batch_id UUID, status TEXT, deleted_at TIMESTAMPTZ)`);
    for (let i = 0; i < 2; i++) for (const sql of VOICE_BROADCAST_DDL) await exec(sql); // twice: every startup re-runs it
    await exec(`INSERT INTO batches VALUES ($1::uuid)`, BATCH);
    // 1-3 active (1 and 2 share a number, 3 has none); 4 inactive, 5 deleted, 6 another batch.
    await exec(`INSERT INTO members VALUES
      ('${M(1)}', 'A', 'One', 'T1', '9000000001', '${BATCH}', 'active', NULL), ('${M(2)}', 'B', NULL, 'T2', '9000000001', '${BATCH}', 'active', NULL),
      ('${M(3)}', NULL, NULL, 'T3', NULL, '${BATCH}', 'active', NULL), ('${M(4)}', 'D', NULL, 'T4', '9', '${BATCH}', 'paused', NULL),
      ('${M(5)}', 'E', NULL, 'T5', '9', '${BATCH}', 'active', NOW()), ('${M(6)}', 'F', NULL, 'T6', '9', NULL, 'active', NULL)`);
  });
  beforeEach(async () => { rooms = []; await exec(`DELETE FROM voice_broadcasts`); });
  afterAll(async () => { await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await db.$disconnect(); });

  it('rings every active member of the batch once, phone number or not', async () => {
    const id = await broadcast(noon());
    expect(await runInAppVoiceBroadcasts(db, io, noon())).toMatchObject({ started: 1, ringing: 3, completed: 0 });
    expect(rooms.sort()).toEqual([1, 2, 3].map((n) => `user:${M(n)}`));
    expect(await runInAppVoiceBroadcasts(db, io, noon())).toMatchObject({ started: 0, ringing: 0 });
    expect(await statuses()).toEqual({ 1: 'ringing', 2: 'ringing', 3: 'ringing' });
    expect((await incomingVoiceCall(db, M(1))).call).toMatchObject({ title: 'Kick-off', audioUrl: 'https://cdn/x.mp3', audioSeconds: 30 });
    expect((await incomingVoiceCall(db, M(6))).call).toBeNull();
    expect(await state(id)).toBe('in_progress');
  });

  it('records answered, declined, not answered and app not open, then completes', async () => {
    const id = await broadcast(noon());
    await runInAppVoiceBroadcasts(db, io, noon());
    const one = (await incomingVoiceCall(db, M(1))).call!.id;
    const two = (await incomingVoiceCall(db, M(2))).call!.id;
    expect(await answerVoiceCall(db, M(2), one)).toBe(false); // someone else's call
    expect(await answerVoiceCall(db, M(1), one)).toBe(true);
    expect(await answerVoiceCall(db, M(1), one)).toBe(false); // second device
    expect((await incomingVoiceCall(db, M(1))).call).toBeNull();
    expect(await markVoiceCallRang(db, M(2), two)).toBe(true);
    await age(76);
    expect(await answerVoiceCall(db, M(2), two)).toBe(false); // rang out
    await runInAppVoiceBroadcasts(db, io, noon());
    expect(await statuses()).toEqual({ 1: 'in_progress', 2: 'no_answer', 3: 'not_open' });
    expect(await endVoiceCall(db, M(1), one, 999)).toBe(true);
    const [row] = await db.$queryRawUnsafe<Array<{ d: number }>>(`SELECT duration_seconds AS d FROM voice_broadcast_calls WHERE id = $1::uuid`, one);
    expect(row.d).toBe(30); // never longer than the recording
    expect(await runInAppVoiceBroadcasts(db, io, noon())).toMatchObject({ completed: 1 });
    expect(await state(id)).toBe('completed');
  });

  it('a declined call stays declined; an answered call left open is closed', async () => {
    await broadcast(noon());
    await runInAppVoiceBroadcasts(db, io, noon());
    const one = (await incomingVoiceCall(db, M(1))).call!.id;
    const two = (await incomingVoiceCall(db, M(2))).call!.id;
    expect(await declineVoiceCall(db, M(1), one)).toBe(true);
    expect(await answerVoiceCall(db, M(1), one)).toBe(false);
    await answerVoiceCall(db, M(2), two);
    await exec(`UPDATE voice_broadcast_calls SET answered_at = NOW() - INTERVAL '151 seconds' WHERE id = $1::uuid`, two);
    await runInAppVoiceBroadcasts(db, io, noon());
    expect(await statuses()).toMatchObject({ 1: 'declined', 2: 'answered' });
  });

  it('starts nothing late, early or outside calling hours', async () => {
    const late = await broadcast(new Date(noon().getTime() - 61 * 60_000));
    const early = await broadcast(new Date(noon().getTime() + 60_000));
    expect(await runInAppVoiceBroadcasts(db, io, noon())).toMatchObject({ missed: 1, started: 0 });
    expect([await state(late), await state(early)]).toEqual(['missed', 'scheduled']);
    const night = new Date(noon().getTime() + 10 * 3_600_000);
    await broadcast(night);
    expect(await runInAppVoiceBroadcasts(db, io, night)).toMatchObject({ started: 0, ringing: 0 });
  });

  it('tells the app to be asking when the next broadcast starts', async () => {
    expect((await incomingVoiceCall(db, M(1))).checkInSeconds).toBe(240);
    const id = await broadcast(new Date(Date.now() + 90_000));
    const s = (await incomingVoiceCall(db, M(1))).checkInSeconds;
    expect(s).toBeGreaterThan(80); expect(s).toBeLessThanOrEqual(92);
    expect((await incomingVoiceCall(db, M(6))).checkInSeconds).toBe(240);
    await exec(`UPDATE voice_broadcasts SET scheduled_at = NOW() - INTERVAL '20 seconds' WHERE id = $1::uuid`, id);
    expect((await incomingVoiceCall(db, M(1))).checkInSeconds).toBe(10);
  });

  it('the phone path and the in-app path never touch each other\'s broadcasts', async () => {
    const phone = await broadcast(noon(), 'phone');
    expect(await runInAppVoiceBroadcasts(db, io, noon())).toMatchObject({ started: 0 });
    const store = sqlVoiceBroadcastStore(db as never);
    const app = await broadcast(noon());
    expect((await store.claimDue(noon(), 60)).map((b) => b.id)).toEqual([phone]);
    expect(await store.completeFinished(noon())).toBe(1);
    await runInAppVoiceBroadcasts(db, io, noon());
    await age(60);
    expect(await store.inFlightCalls(10)).toEqual([]);
    expect(await store.markMissed(new Date(noon().getTime() + 86_400_000), 60)).toBe(0);
    expect(await state(app)).toBe('in_progress');
  });
});
