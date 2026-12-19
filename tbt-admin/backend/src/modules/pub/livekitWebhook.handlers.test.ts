import crypto from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { AccessToken } from 'livekit-server-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Dummy credentials, an in-memory database and a fake socket. The signatures are
// real ones (made and checked by the LiveKit SDK); `receive` is replaced only in
// the tests about the SDK itself failing.
const KEY = 'dummy-key';
const SECRET = 'dummy-secret-dummy-secret-dummy-secret';
const env = vi.hoisted(() => ({ NODE_ENV: 'production' } as Record<string, string | undefined>));
vi.mock('../../config/env.js', () => ({ env }));
const fakeReceive = vi.hoisted(() => ({ fn: null as null | (() => unknown) }));
vi.mock('livekit-server-sdk', async (original) => {
  const sdk = await original<typeof import('livekit-server-sdk')>();
  return {
    ...sdk,
    WebhookReceiver: class extends sdk.WebhookReceiver {
      receive(...args: Parameters<InstanceType<typeof sdk.WebhookReceiver>['receive']>) {
        return fakeReceive.fn ? (fakeReceive.fn() as ReturnType<typeof this.receive>) : super.receive(...args);
      }
    },
  };
});
const summary = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../workshops/controller.js', () => ({ generateLiveCallSummary: summary }));

import { pubRoutes } from './routes.js';

const CALL = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const URL = '/api/pub/workshops/livekit/webhook';
const event = (name: string, room = `workshop-live-${CALL}`, identity = MEMBER, extra: object = {}) =>
  JSON.stringify({ event: name, id: 'EV_1', createdAt: '1766000000', room: { name: room }, participant: { identity }, ...extra });

async function sign(body: string, opts: { key?: string; secret?: string; ttl?: number } = {}): Promise<string> {
  const t = new AccessToken(opts.key ?? KEY, opts.secret ?? SECRET, { ttl: opts.ttl ?? 300 });
  t.sha256 = crypto.createHash('sha256').update(body).digest('base64');
  return t.toJwt();
}

type Row = { id: number; liveCallId: string; memberId: string | null; identity: string; joinedAt: Date; leftAt: Date | null; durationSec?: number };
let app: FastifyInstance;
let rows: Row[];
let dbError: unknown;
let emitted: unknown[][];
let logged: string;
const unhandled: unknown[] = [];
const onUnhandled = (e: unknown) => { unhandled.push(e); };
const db = <A extends unknown[], R>(fn: (...a: A) => R) => vi.fn(async (...a: A) => { if (dbError) throw dbError; return fn(...a); });

function makePrisma() {
  return {
    liveCallAttendance: {
      create: db(({ data }: any) => { rows.push({ id: rows.length + 1, leftAt: null, ...data }); }),
      findFirst: db(({ where }: any) => [...rows].reverse().find((r) => r.liveCallId === where.liveCallId && r.identity === where.identity && !r.leftAt) ?? null),
      update: db(({ where, data }: any) => { Object.assign(rows.find((r) => r.id === where.id)!, data); }),
    },
    liveCall: { update: db((_a: any) => ({})) },
    onboardingMeetingParticipant: {
      updateMany: db((_a: any) => ({ count: 1 })),
      findFirst: db((_a: any) => ({ id: 'p1', joinedAt: new Date(Date.now() - 60_000) })),
      update: db((_a: any) => ({})),
    },
  };
}
let prisma: ReturnType<typeof makePrisma>;
const dbCalls = () => Object.values(prisma).flatMap((m) => Object.values(m)).reduce((n, f) => n + f.mock.calls.length, 0);

const post = (body: string, authorization?: string, contentType = 'application/webhook+json') =>
  app.inject({ method: 'POST', url: URL, payload: body, headers: { 'content-type': contentType, ...(authorization === undefined ? {} : { authorization }) } });
const postSigned = async (body: string, contentType?: string) => post(body, await sign(body), contentType);

beforeEach(async () => {
  Object.assign(env, { LIVEKIT_API_KEY: KEY, LIVEKIT_API_SECRET: SECRET, ANTHROPIC_API_KEY: undefined });
  fakeReceive.fn = null; rows = []; dbError = undefined; emitted = []; logged = ''; unhandled.length = 0;
  summary.mockReset().mockResolvedValue(undefined);
  process.on('unhandledRejection', onUnhandled);
  app = Fastify({ logger: { stream: { write: (m: string) => { logged += m; } } } });
  // Same parser as server.ts.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as any).rawBody = body;
    try { done(null, JSON.parse(body as string)); } catch { done(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }), undefined); }
  });
  prisma = makePrisma();
  app.decorate('prisma', prisma as any);
  app.decorate('io', { to: (room: string) => ({ emit: (...a: unknown[]) => { emitted.push([room, ...a]); } }) } as any);
  await app.register(pubRoutes, { prefix: '/api/pub' });
});
afterEach(async () => {
  // Every rejection must be handled.
  await new Promise((r) => setTimeout(r, 10));
  process.removeListener('unhandledRejection', onUnhandled);
  await app.close();
  expect(unhandled).toEqual([]);
});

describe('refused requests change nothing', () => {
  const body = event('participant_joined');
  const other = event('participant_joined', undefined, '33333333-3333-4333-8333-333333333333');
  const cases: Array<[string, number, string, () => Promise<string | undefined>]> = [
    ['no authorization header', 401, body, async () => undefined],
    ['empty authorization header', 401, body, async () => ''],
    ['signed with another secret', 401, body, () => sign(body, { secret: 'another-secret-another-secret-another' })],
    ['signed with another API key', 401, body, () => sign(body, { key: 'another-key' })],
    ['signature of a different body', 401, body, () => sign(other)],
    ['a token without a body checksum', 401, body, () => new AccessToken(KEY, SECRET).toJwt()],
    ['expired token', 401, body, () => sign(body, { ttl: -3600 })],
    ['malformed token', 401, body, async () => 'not-a-token'],
    ['unsigned (alg none) token', 401, body, async () => `${btoa('{"alg":"none"}')}.${btoa(JSON.stringify({ iss: KEY }))}.`],
    ['unsigned unreadable body', 401, '{oops', async () => undefined],
    ['signed, not JSON', 400, '{oops', () => sign('{oops')],
    ['signed, empty body', 400, '', () => sign('')],
    ['signed, JSON of the wrong shape', 400, '[1]', () => sign('[1]')],
    ['signed, field of the wrong type', 400, '{"event":5}', () => sign('{"event":5}')],
  ];
  it.each(cases)('%s → %i', async (_name, status, payload, auth) => {
    const token = await auth();
    const res = await post(payload, token);
    expect(res.statusCode).toBe(status);
    expect(res.json()).toEqual({ success: false });
    expect(dbCalls()).toBe(0);
    expect(emitted).toEqual([]);
    if (token) expect(logged).not.toContain(token);
    expect(logged).not.toContain(SECRET);
  });

  it.each([
    ['rejects', async () => { throw new Error('verification failed'); }],
    ['rejects with nothing', async () => { throw undefined; }],
    ['throws', () => { throw new Error('verifier broke'); }],
  ])('the SDK %s → 401', async (_n, fn) => {
    fakeReceive.fn = fn;
    expect((await postSigned(body)).statusCode).toBe(401);
    expect(dbCalls()).toBe(0);
  });

  it('does not touch the database while the check is still running', async () => {
    let finish!: (v: unknown) => void;
    fakeReceive.fn = () => new Promise((r) => { finish = r; });
    const res = postSigned(body);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(dbCalls()).toBe(0);
    finish(JSON.parse(body));
    expect((await res).statusCode).toBe(200);
    expect(rows).toHaveLength(1);
  });

  it.each(['LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'])('%s missing → 503, never trusted', async (name) => {
    env[name] = undefined;
    expect((await post(body)).statusCode).toBe(503);
    expect((await postSigned(body)).statusCode).toBe(503);
    expect(dbCalls()).toBe(0);
  });
});

describe('signed events', () => {
  it.each(['application/webhook+json', 'application/json'])('records a member joining (%s)', async (type) => {
    // Spacing that JSON.stringify would not reproduce: the check is on the bytes sent.
    const res = await postSigned(event('participant_joined').replace(/,/g, ' ,  '), type);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true });
    expect(rows).toMatchObject([{ liveCallId: CALL, memberId: MEMBER, identity: MEMBER, leftAt: null }]);
  });

  it('records a host without a member id', async () => {
    await postSigned(event('participant_joined', undefined, 'user_abc'));
    expect(rows).toMatchObject([{ memberId: null, identity: 'user_abc' }]);
  });

  it('closes the attendance on leaving; a repeated leave changes nothing', async () => {
    await postSigned(event('participant_joined'));
    rows[0].joinedAt = new Date(Date.now() - 90_000);
    await postSigned(event('participant_left'));
    expect(rows[0].leftAt).toBeInstanceOf(Date);
    expect(rows[0].durationSec).toBe(90);
    const leftAt = rows[0].leftAt;
    expect((await postSigned(event('participant_left'))).statusCode).toBe(200);
    expect(rows[0].leftAt).toBe(leftAt);
    expect(prisma.liveCallAttendance.update).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['room_started', `workshop-live-${CALL}`], ['room_finished', `workshop-live-${CALL}`], ['track_published', `workshop-live-${CALL}`],
    ['participant_joined', 'some-other-room'],
  ])('%s in %s is accepted and writes nothing', async (name, room) => {
    expect((await postSigned(event(name, room))).statusCode).toBe(200);
    expect(dbCalls()).toBe(0);
  });

  it.each(['participant_joined', 'participant_left', 'room_finished'])('support call: %s refreshes the incoming-call list', async (name) => {
    const { SUPPORT_CALL_ROOM_PREFIX } = await import('../../lib/supportCallAudio.js');
    expect((await postSigned(event(name, `${SUPPORT_CALL_ROOM_PREFIX}s1`))).statusCode).toBe(200);
    expect(emitted[0]).toMatchObject(['admin', expect.any(String), { sessionId: 's1', reason: name }]);
    expect(dbCalls()).toBe(0);
  });

  it('onboarding meeting: joining and leaving update the participant', async () => {
    await postSigned(event('participant_joined', 'onboarding-live-m1'));
    expect(prisma.onboardingMeetingParticipant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { meetingId: 'm1', identity: MEMBER } }));
    await postSigned(event('participant_left', 'onboarding-live-m1'));
    expect(prisma.onboardingMeetingParticipant.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: expect.objectContaining({ status: 'left', durationSec: 60 }) });
    expect(rows).toEqual([]);
  });

  it('a failing call summary does not fail the webhook or escape', async () => {
    env.ANTHROPIC_API_KEY = 'dummy';
    summary.mockRejectedValue(new Error('database down'));
    expect((await postSigned(event('egress_ended'))).statusCode).toBe(200);
    expect(summary).toHaveBeenCalledOnce();
  });
});

describe('processing failures', () => {
  it.each(['participant_joined', 'participant_left'])('database failure on %s → 500 without details', async (name) => {
    dbError = new Error('connect ECONNREFUSED 10.0.0.5');
    for (const room of [undefined, 'onboarding-live-m1']) {
      const res = await postSigned(event(name, room));
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ success: false });
    }
  });

  it.each(['P2003', 'P2023', 'P2025'])('a call or member that no longer exists (%s) → 200, not retried', async (code) => {
    dbError = Object.assign(new Error('gone'), { code });
    expect((await postSigned(event('participant_joined'))).statusCode).toBe(200);
    expect((await postSigned(event('participant_left'))).statusCode).toBe(200);
  });

  it('keeps serving through a burst of bad and good requests', async () => {
    const good = event('participant_joined');
    const bad = await sign(good, { secret: 'another-secret-another-secret-another' });
    const codes = await Promise.all(Array.from({ length: 60 }, async (_, i) =>
      (await [() => post(good), () => post(good, bad), () => postSigned(good)][i % 3]()).statusCode));
    expect(codes.filter((c) => c === 401)).toHaveLength(40);
    expect(codes.filter((c) => c === 200)).toHaveLength(20);
    expect(rows).toHaveLength(20);
    expect((await app.inject({ method: 'GET', url: '/api/pub/nope' })).statusCode).toBe(404);
  });
});
