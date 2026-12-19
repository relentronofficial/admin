import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Every provider is fake: global fetch is replaced and Twilio is mocked, so
// nothing here can reach a real phone.
const env = vi.hoisted(() => ({
  NODE_ENV: 'production',
  WABA_ACCESS_TOKEN: 'fake-waba-token', WABA_FROM_NUMBER: '910000000000', WABA_TEMPLATE_NAME: 'otp',
  WABA_TEMPLATE_LANGUAGE: 'en', WABA_API_BASE_URL: 'https://waba.invalid',
  MSG91_AUTH_KEY: 'fake-msg91-key', MSG91_SENDER_ID: 'TBT', MSG91_TEMPLATE_ID: 't1',
  TWILIO_ACCOUNT_SID: 'fake', TWILIO_AUTH_TOKEN: 'fake', TWILIO_PHONE_NUMBER: '+15005550006',
  STAGING_MESSAGE_ALLOWLIST: undefined as string | undefined,
}));
vi.mock('../config/env.js', () => ({ env }));
const twilioCreate = vi.hoisted(() => vi.fn(async (_msg: { to: string }) => ({})));
vi.mock('twilio', () => ({ default: () => ({ messages: { create: twilioCreate } }) }));
vi.mock('./notifications.js', async (original) => ({ ...(await original<object>()), notifyMembers: async () => {} }));

import { MESSAGE_BLOCKED, parseAllowlist, recipientVerdict } from './messageAllowlist.js';
import { sendOtp } from './msg91.js';
import {
  sendOtpWhatsapp, sendOtpWhatsappDiagnostic, sendWhatsappMessage, sendWhatsappTemplateDetailed, sendWhatsappTemplateMessage,
} from './whatsapp.js';
import { sendCodeHandler } from '../modules/home/controller.js';
import { sendRemindersHandler } from '../modules/workshops/controller.js';

const STAGING = 'tbt-backend-staging';
const APPROVED = '+919876543210';
const STRANGER = '+919876543211';

const fetchMock = vi.fn(async (_url: unknown, _init?: { body?: string }) =>
  new Response(JSON.stringify({ status: 'success', data: { messageId: 'm1' } }), { status: 200 }));
const logs: string[] = [];

/** Every WhatsApp / SMS send function, and whether it says the message went out. */
const senders: Array<[string, (phone: string) => Promise<boolean>]> = [
  ['WhatsApp code', (p) => sendOtpWhatsapp(p, '482913')],
  ['WhatsApp test message', async (p) => (await sendOtpWhatsappDiagnostic(p, '482913')).response.ok],
  ['WhatsApp text', (p) => sendWhatsappMessage(p, 'hello')],
  ['WhatsApp report template', (p) => sendWhatsappTemplateMessage(p, ['a'], 'weekly')],
  ['WhatsApp group copy', async (p) => (await sendWhatsappTemplateDetailed(p, ['a'], 'copy')).ok],
  ['MSG91 SMS code', (p) => sendOtp(p, '482913')],
];

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  twilioCreate.mockClear();
  logs.length = 0;
  for (const m of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(JSON.stringify(a)); });
  }
  vi.stubEnv('K_SERVICE', STAGING);
  env.STAGING_MESSAGE_ALLOWLIST = APPROVED;
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each(senders)('%s', (_name, send) => {
  it('reaches an approved test phone on staging', async () => {
    expect(await send(APPROVED)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.body).toContain('919876543210');
  });

  it.each([
    ['an unapproved phone', APPROVED, STRANGER],
    ['an empty allowlist', '', APPROVED],
    ['a blank allowlist', ' , ', APPROVED],
    ['a missing allowlist', undefined, APPROVED],
    ['a malformed phone', APPROVED, 'not-a-phone'],
    ['an empty phone', APPROVED, ''],
  ])('never calls the provider for %s', async (_case, list, phone) => {
    env.STAGING_MESSAGE_ALLOWLIST = list;
    expect(await send(phone)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['tbt-backend-stg', 'tbt-backend-preview', 'TBT-BACKEND', 'tbt-backend ', '', undefined])(
    'is enforced on service %j', async (service) => {
      vi.stubEnv('K_SERVICE', service);
      expect(await send(STRANGER)).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await send(APPROVED)).toBe(true);
    });

  it.each([undefined, '', APPROVED])('production sends to anyone, allowlist %j', async (list) => {
    vi.stubEnv('K_SERVICE', 'tbt-backend');
    env.STAGING_MESSAGE_ALLOWLIST = list;
    expect(await send(STRANGER)).toBe(true);
    expect(await send('9876543211')).toBe(true);
    for (const call of fetchMock.mock.calls) expect(call[1]?.body).toContain('919876543211');
    expect(logs).toEqual([]);
  });

  it('logs the reason and service, never the phone, code or credentials', async () => {
    await send(STRANGER);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('not_allowlisted');
    expect(logs[0]).toContain(STAGING);
    expect(logs[0]).not.toMatch(/98765|482913|fake-/);
  });
});

describe('phone matching', () => {
  it.each(['+919876543210', '9876543210', '919876543210', '+91 98765-43210', '00919876543210', ' +91 (98765) 43210 '])(
    'reads %j as the approved phone', (p) => {
      expect(recipientVerdict(p, STAGING, APPROVED)).toEqual({ allowed: true, to: APPROVED });
    });

  it('accepts spacing in the list, and several phones', () => {
    expect([...parseAllowlist(' +91 98765 43210 ,, +447911123456 ')]).toEqual([APPROVED, '+447911123456']);
  });

  it.each(['9876543210', '919876543210', '+91987654321', '+9198765432100', '+0919876543210', '*', '+*', 'all', '+91'])(
    'ignores the list entry %j, which is not a full E.164 number', (entry) => {
      expect(parseAllowlist(entry).size).toBe(0);
      expect(recipientVerdict(APPROVED, STAGING, entry)).toEqual({ allowed: false, reason: 'allowlist_empty' });
    });

  it.each(['987654321', '+9198765432101', '+919876543210,+919876543211', '12345', '+'])(
    'blocks the malformed recipient %j', (p) => {
      expect(recipientVerdict(p, STAGING, APPROVED)).toEqual({ allowed: false, reason: 'invalid_recipient' });
    });

  it('keeps another country’s number apart from an Indian one', () => {
    expect(recipientVerdict('+6591234567', STAGING, '+916591234567').allowed).toBe(false);
  });

  it('blocks when the check itself throws', async () => {
    Object.defineProperty(env, 'STAGING_MESSAGE_ALLOWLIST', { configurable: true, get() { throw new Error('boom'); } });
    try {
      expect(await sendOtpWhatsapp(APPROVED, '482913')).toBe(false);
      expect(await sendOtp(undefined as unknown as string, '482913')).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(logs[0]).toContain('check_failed');
    } finally {
      Object.defineProperty(env, 'STAGING_MESSAGE_ALLOWLIST', { configurable: true, writable: true, enumerable: true, value: APPROVED });
    }
  });
});

it('tells the group-copy job and the test endpoint why nothing was sent', async () => {
  expect(await sendWhatsappTemplateDetailed(STRANGER, [], 'copy')).toEqual({ ok: false, error: MESSAGE_BLOCKED });
  expect((await sendOtpWhatsappDiagnostic(STRANGER, '482913')).interpreted).toBe('blocked');
});

// The public "send me a code" endpoint, with the real OTP and rate-limit code.
describe('POST /api/home/code on staging', () => {
  const workingRedis = () => {
    const kv = new Map<string, string>();
    return {
      get: async (k: string) => kv.get(k) ?? null,
      set: async (k: string, v: string, ...a: unknown[]) => (a.includes('NX') && kv.has(k) ? null : (kv.set(k, v), 'OK')),
      del: async (k: string) => Number(kv.delete(k)),
      incr: async (k: string) => { const n = Number(kv.get(k) ?? 0) + 1; kv.set(k, String(n)); return n; },
      expire: async () => 1,
    };
  };
  const down = async () => { throw new Error('redis down'); };
  const redisStates: Array<[string, unknown]> = [
    ['available', workingRedis()],
    ['failing', { get: down, set: down, del: down, incr: down, expire: down }],
    ['missing', undefined],
  ];
  const call = async (redis: unknown, phone: string) => {
    let status = 200; let body: unknown;
    const reply: any = { header: () => reply, status(s: number) { status = s; return reply; }, code(s: number) { status = s; return reply; }, send(b: unknown) { body = b; return reply; } };
    const log = { info() {}, warn() {}, error() {} };
    // No prisma on purpose: the block must not depend on the database.
    await sendCodeHandler({
      body: { phone, approved: true }, headers: { 'x-allow-message': 'true', k_service: 'tbt-backend' }, ip: '1.1.1.1', log, server: { redis },
    } as any, reply);
    return { status, body };
  };

  it.each(redisStates)('Redis %s: a stranger gets a safe 503 and no message', async (_s, redis) => {
    const r = await call(redis, STRANGER);
    expect(r.status).toBe(503);
    expect(JSON.stringify(r.body)).not.toMatch(/\d{6}|allowlist/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(redisStates)('Redis %s: an approved phone still gets its code', async (_s, redis) => {
    expect((await call(redis, APPROVED)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// Workshop "send reminder" texts through Twilio directly, not through msg91.ts.
describe('workshop reminder SMS (Twilio)', () => {
  const remind = async () => {
    const prisma = {
      liveCall: { findUnique: async () => ({ id: 'l1', title: 'Call', scheduledAt: null, workshopId: 'w1', workshop: { slug: 'w' } }) },
      workshopEnrollment: {
        findMany: async () => ['9876543210', STRANGER].map((phone, i) => ({ member: { id: `m${i}`, firstName: 'A', email: null, phone } })),
      },
    };
    const reply: any = { status: () => reply, send: (b: any) => b };
    return sendRemindersHandler({ params: { lcid: 'l1' }, server: { prisma } } as any, reply) as any;
  };
  it('staging texts only the approved phone', async () => {
    expect((await remind()).data.smsSent).toBe(1);
    expect(twilioCreate.mock.calls.map((c) => c[0].to)).toEqual([APPROVED]);
  });
  it('production texts everyone, numbers untouched', async () => {
    vi.stubEnv('K_SERVICE', 'tbt-backend');
    expect((await remind()).data.smsSent).toBe(2);
    expect(twilioCreate.mock.calls.map((c) => c[0].to)).toEqual(['9876543210', STRANGER]);
  });
});

it('no other backend file talks to a WhatsApp / SMS provider', () => {
  const src = join(import.meta.dirname, '..');
  const files = (readdirSync(src, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const talks = files.filter((f) => /\/message\/send|control\.msg91\.com|messages\.create\(\{\s*body:|import\(['"]twilio|from ['"]twilio/.test(readFileSync(join(src, f), 'utf8')));
  expect(talks.sort()).toEqual(['lib/msg91.ts', 'lib/whatsapp.ts', 'modules/workshops/controller.ts']);
  // Each provider call in whatsapp.ts sits in a function that asks first.
  const wa = readFileSync(join(src, 'lib/whatsapp.ts'), 'utf8');
  const sends = wa.split(/export async function /).filter((f) => f.includes('/message/send'));
  expect(sends).toHaveLength(5);
  for (const f of sends) expect(f.indexOf('checkRecipient(phone)')).toBeGreaterThan(-1);
});
