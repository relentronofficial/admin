import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

// WhatsApp copies of group scheduled messages against a REAL PostgreSQL, with
// a fake zacx. Opt-in and LOCAL ONLY: set WHATSAPP_COPY_PG_TEST_URL to a
// throwaway local database. Everything runs in its own schema. Skipped in CI.

vi.mock('../config/env.js', () => ({ env: { WABA_ACCESS_TOKEN: 't', WABA_FROM_NUMBER: '91000' } }));
vi.mock('../lib/whatsapp.js', () => ({
  createWhatsappTemplate: async () => ({ ok: false, error: 'not used' }),
  findWhatsappTemplate: async () => ({ ok: false, error: 'not used' }),
  sendWhatsappTemplateDetailed: async () => ({ ok: false, error: 'not used' }),
  getWhatsappMessageStatus: async () => ({ ok: false, error: 'not used' }),
}));

const RAW_URL = process.env.WHATSAPP_COPY_PG_TEST_URL ?? '';
if (RAW_URL && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(RAW_URL).hostname)) {
  throw new Error('WHATSAPP_COPY_PG_TEST_URL must point at localhost.');
}

const { WHATSAPP_GROUP_COPY_DDL } = await import('../plugins/prisma.js');
const { checkDelivery, countWhatsappRecipients, queueCopiesIfOn, queueWhatsappCopies, sendQueued, syncTemplates } = await import(
  './whatsappGroupCopy.js'
);

const SCHEMA = 'whatsapp_copy_it';
const BATCH = '30000000-0000-4000-8000-000000000001';
const OTHER_BATCH = '30000000-0000-4000-8000-000000000002';
const G = '20000000-0000-4000-8000-000000000001';
const S = '40000000-0000-4000-8000-000000000001';
const M = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
const NOW = new Date('2026-12-02T06:00:00Z'); // 11:30 IST
const TODAY = '2026-12-02';

function fakeApi() {
  const calls = { create: [] as string[], find: [] as string[], send: [] as Array<{ phone: string; vars: string[]; name: string }> };
  const state = { approve: false, failPhone: '', delivery: {} as Record<string, string> };
  const api = {
    create: async (name: string) => {
      calls.create.push(name);
      return { ok: true as const, data: { templateStatus: 'PENDING' } };
    },
    find: async (name: string) => {
      calls.find.push(name);
      return { ok: true as const, data: { status: state.approve ? 'APPROVED' : 'PENDING', reason: null, category: 'MARKETING' } };
    },
    send: async (phone: string, vars: string[], name: string) => {
      calls.send.push({ phone, vars, name });
      return phone === state.failPhone
        ? { ok: false as const, error: 'boom' }
        : { ok: true as const, data: { messageId: `msg-${phone}` } };
    },
    status: async (messageId: string) =>
      state.delivery[messageId] ? { ok: true as const, data: { status: state.delivery[messageId] } } : { ok: false as const, error: 'x' },
  };
  return { api: api as never, calls, state };
}

describe.skipIf(!RAW_URL)('WhatsApp group copies on Postgres', () => {
  let db: PrismaClient;
  const run = (sql: string, ...v: unknown[]) => db.$executeRawUnsafe(sql, ...v);
  const sends = () =>
    db.$queryRawUnsafe<Array<{ phone: string; status: string; error: string | null }>>(
      `SELECT phone, status, error FROM whatsapp_group_sends ORDER BY phone`,
    );

  beforeAll(async () => {
    const admin = new PrismaClient({ datasources: { db: { url: RAW_URL } } });
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.$executeRawUnsafe(`CREATE SCHEMA ${SCHEMA}`);
    await admin.$disconnect();
    const url = new URL(RAW_URL);
    url.searchParams.set('schema', SCHEMA);
    db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    await run(`CREATE TABLE chat_groups (id UUID PRIMARY KEY, is_deleted BOOLEAN NOT NULL DEFAULT false, schedule_batch_id UUID)`);
    await run(`CREATE TABLE members (id UUID PRIMARY KEY, phone TEXT, first_name TEXT, last_name TEXT, batch_id UUID,
                 status TEXT NOT NULL DEFAULT 'active', deleted_at TIMESTAMPTZ)`);
    await run(`CREATE TABLE chat_group_members (group_id UUID, member_id UUID, left_at TIMESTAMPTZ)`);
    await run(`CREATE TABLE chat_group_scheduled_messages (id UUID PRIMARY KEY, group_id UUID, body TEXT,
                 status TEXT, next_run_at TIMESTAMPTZ)`);
    for (let i = 0; i < 2; i++) for (const sql of WHATSAPP_GROUP_COPY_DDL) await run(sql); // idempotent
    await run(`INSERT INTO chat_groups (id, schedule_batch_id) VALUES ('${G}', '${BATCH}')`);
    await run(`INSERT INTO members (id, phone, first_name, batch_id, status, deleted_at) VALUES
      ('${M(1)}', '911', 'Priya', '${BATCH}', 'active', NULL),
      ('${M(2)}', '912', NULL, '${BATCH}', 'pending', NULL),
      ('${M(3)}', '913', 'Gone', '${BATCH}', 'active', NOW()),
      ('${M(4)}', '914', 'Paused', '${BATCH}', 'paused', NULL),
      ('${M(5)}', '', 'NoPhone', '${BATCH}', 'active', NULL),
      ('${M(6)}', '916', 'Other', '${OTHER_BATCH}', 'active', NULL)`);
    await run(`INSERT INTO chat_group_scheduled_messages VALUES ('${S}', '${G}', '*Day 17*\nPost your reel.', 'active', NOW())`);
  });
  beforeEach(async () => {
    await run(`TRUNCATE whatsapp_group_sends, whatsapp_group_templates`);
    await run(`UPDATE chat_groups SET whatsapp_copy = false`);
  });
  afterAll(async () => {
    await run(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await db.$disconnect();
  });

  it('sends only to live batch members with a phone, once per day', async () => {
    expect(await countWhatsappRecipients(db, G)).toBe(2);
    // A group member from another batch counts too, once; one who left does not.
    await run(`INSERT INTO chat_group_members VALUES ('${G}', '${M(6)}', NULL), ('${G}', '${M(1)}', NULL)`);
    expect(await countWhatsappRecipients(db, G)).toBe(3);
    await run(`UPDATE chat_group_members SET left_at = NOW() WHERE member_id = '${M(6)}'`);
    expect(await countWhatsappRecipients(db, G)).toBe(2);
    await run(`DELETE FROM chat_group_members`);
    expect(await queueCopiesIfOn(db, S, G, TODAY)).toBe(0); // copies off
    await run(`UPDATE chat_groups SET whatsapp_copy = true`);
    expect(await queueCopiesIfOn(db, S, G, TODAY)).toBe(2);
    expect(await queueWhatsappCopies(db, S, G, TODAY)).toBe(0); // same day again: nobody twice
    expect((await sends()).map((r) => r.phone)).toEqual(['911', '912']);
  });

  it('makes the template, waits for approval, then sends with each first name', async () => {
    const { api, calls, state } = fakeApi();
    await run(`UPDATE chat_groups SET whatsapp_copy = true`);
    await queueWhatsappCopies(db, S, G, TODAY);

    await syncTemplates(db, NOW, api);
    expect(calls.create).toHaveLength(1);
    await syncTemplates(db, NOW, api); // same wording: not made again
    expect(calls.create).toHaveLength(1);

    expect(await sendQueued(db, NOW, api)).toBe(0); // pending: waits
    expect((await sends()).every((r) => r.status === 'queued')).toBe(true);

    state.approve = true;
    state.failPhone = '912';
    await syncTemplates(db, new Date(NOW.getTime() + 3 * 60_000), api); // status read after 2 min
    expect(calls.find).toHaveLength(1);
    expect(await sendQueued(db, NOW, api)).toBe(1);
    expect(calls.send.map((c) => c.vars[0])).toEqual(['Priya', 'Friend']);
    expect(calls.send[0].name).toBe(calls.create[0]);
    const rows = await sends();
    expect(rows.map((r) => r.status)).toEqual(['sent', 'failed']);
    expect(rows[1].error).toBe('boom');

    expect(await sendQueued(db, NOW, api)).toBe(0); // nothing sent twice
    expect(calls.send).toHaveLength(2);
    const cat = await db.$queryRawUnsafe<Array<{ category: string }>>(`SELECT category FROM whatsapp_group_templates`);
    expect(cat[0].category).toBe('MARKETING');

    // What WhatsApp did with it, read again only after a few minutes, until read or failed.
    state.delivery['msg-911'] = 'failed';
    expect(await checkDelivery(db, NOW, api)).toBe(1);
    expect(await checkDelivery(db, new Date(NOW.getTime() + 60_000), api)).toBe(0); // too soon
    state.delivery['msg-911'] = 'read';
    expect(await checkDelivery(db, new Date(NOW.getTime() + 10 * 60_000), api)).toBe(0); // failed is final
    const d = await db.$queryRawUnsafe<Array<{ delivery_status: string }>>(
      `SELECT delivery_status FROM whatsapp_group_sends WHERE phone = '911'`,
    );
    expect(d[0].delivery_status).toBe('failed');
    // The admin list: the member it did not reach comes first.
    const { adminListWhatsappSendsHandler } = await import('../modules/chat-groups/whatsappCopy.controller.js');
    let body: any = null;
    const reply = { send: (b: unknown) => { body = b; return reply; }, status: () => reply } as never;
    await adminListWhatsappSendsHandler({ params: { id: G, scheduleId: S }, query: {}, server: { prisma: db } } as never, reply);
    expect(body.data.map((r: any) => [r.name, r.result])).toEqual([['Priya', 'not_delivered'], [null, 'failed']]);
  });

  it('makes a new template when the wording changes', async () => {
    const { api, calls } = fakeApi();
    await run(`UPDATE chat_groups SET whatsapp_copy = true`);
    await syncTemplates(db, NOW, api);
    await run(`UPDATE chat_group_scheduled_messages SET body = 'Edited' WHERE id = '${S}'`);
    await syncTemplates(db, NOW, api);
    expect(calls.create).toHaveLength(2);
    expect(calls.create[0]).not.toBe(calls.create[1]);
    await run(`UPDATE chat_group_scheduled_messages SET body = '*Day 17*\nPost your reel.' WHERE id = '${S}'`);
  });

  it('counts a copy still unapproved after its day as missed', async () => {
    const { api } = fakeApi();
    await run(`UPDATE chat_groups SET whatsapp_copy = true`);
    await queueWhatsappCopies(db, S, G, '2026-12-01');
    await syncTemplates(db, NOW, api);
    await sendQueued(db, NOW, api);
    expect((await sends()).map((r) => r.status)).toEqual(['missed', 'missed']);
  });
});
