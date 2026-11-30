import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

// Group-chat polls against a REAL PostgreSQL: create, vote, forward, edit and
// delete through the handlers. Opt-in and LOCAL ONLY: set CHAT_POLL_PG_TEST_URL
// to a throwaway local database. Everything runs in its own schema, dropped at
// the end. Skipped without the variable (CI has no database).

vi.mock('../../config/env.js', () => ({ env: {} }));
vi.mock('../../lib/notifications.js', () => ({
  notifyMembers: vi.fn(),
  filterUnmutedMembers: async (_s: unknown, _g: string, ids: string[]) => ids,
}));
vi.mock('../../lib/adminNotifications.js', () => ({ createAdminNotification: vi.fn() }));
vi.mock('../../plugins/socket.js', () => ({ getPresenceBulk: vi.fn(), getPresenceBulkWithDb: vi.fn() }));

const c = await import('./controller.js');
const { CHAT_POLL_DDL } = await import('../../plugins/prisma.js');
const { notifyMembers } = await import('../../lib/notifications.js');

const RAW_URL = process.env.CHAT_POLL_PG_TEST_URL ?? '';
if (RAW_URL && !['localhost', '127.0.0.1'].includes(new URL(RAW_URL).hostname)) {
  throw new Error('CHAT_POLL_PG_TEST_URL must point at localhost.');
}
const SCHEMA = 'chat_poll_it';
const [A, B, OUT] = [1, 2, 3].map((n) => `30000000-0000-4000-8000-00000000000${n}`);
const [G, G2] = [1, 2].map((n) => `90000000-0000-4000-8000-00000000000${n}`);
const ADMIN = '60000000-0000-4000-8000-000000000001';
const POLL = { question: 'Call time?', options: ['Morning', 'Evening', 'Night'], allowMultiple: false };

let prisma: PrismaClient;
let emitted: Array<[string, string, any]>;

async function call(handler: any, who: string | { admin: string }, params: object, body: object = {}) {
  let status = 200;
  let sent: any;
  const reply: any = { status: (s: number) => ((status = s), reply), send: (b: any) => ((sent = b), reply) };
  const io = { to: (room: string) => ({ emit: (e: string, d: any) => emitted.push([room, e, d]) }) };
  const auth = typeof who === 'string' ? { memberId: who } : { adminId: who.admin };
  await handler({ server: { prisma, io, log: console }, params, body, query: {}, log: console, ...auth }, reply);
  return { status, data: sent.data, message: sent.error?.message };
}
const send = (who: any, body: object, id = G) =>
  call(typeof who === 'string' ? c.memberSendMessageHandler : c.adminSendMessageHandler, who, { id }, body);
const vote = (who: string, messageId: string, optionIds: unknown, id = G) =>
  call(c.memberVotePollHandler, who, { id, messageId }, { optionIds } as object);
const list = async (id = G) => (await call(c.memberListMessagesHandler, A, { id })).data as any[];
const voters = (poll: any) => poll.options.map((o: any) => o.voters.map((v: any) => v.memberId));

describe.skipIf(!RAW_URL)('group chat polls — real PostgreSQL', () => {
  beforeAll(async () => {
    const url = new URL(RAW_URL);
    url.searchParams.set('schema', SCHEMA);
    prisma = new PrismaClient({ datasourceUrl: url.toString() });
    for (const sql of [
      `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`,
      `CREATE SCHEMA ${SCHEMA}`,
      `CREATE TABLE members (id UUID PRIMARY KEY, first_name TEXT, last_name TEXT, profile_photo_url TEXT, business_name TEXT)`,
      `CREATE TABLE admins (id UUID PRIMARY KEY, full_name TEXT, profile_photo_url TEXT)`,
      `CREATE TABLE chat_groups (id UUID PRIMARY KEY, name TEXT, is_deleted BOOLEAN DEFAULT false, announcement_only BOOLEAN DEFAULT false, last_message_at TIMESTAMPTZ)`,
      `CREATE TABLE chat_group_members (group_id UUID, member_id UUID, role TEXT DEFAULT 'member', left_at TIMESTAMPTZ, unread_count INT DEFAULT 0, id UUID DEFAULT gen_random_uuid())`,
      `CREATE TABLE chat_group_messages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), group_id UUID, sender_member_id UUID, sender_admin_id UUID,
         body TEXT, media_url TEXT, media_type TEXT CHECK (media_type IS NULL OR media_type IN ('image','video','document','audio')), reply_to_id UUID,
         is_system BOOLEAN DEFAULT false, created_at TIMESTAMPTZ DEFAULT clock_timestamp(), edited_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ,
         deleted_for_everyone BOOLEAN DEFAULT false, mentioned_member_ids UUID[] DEFAULT '{}', is_pinned BOOLEAN DEFAULT false, pinned_at TIMESTAMPTZ,
         forwarded_from_message_id UUID, link_preview JSONB)`,
      `CREATE TABLE chat_group_reactions (message_id UUID, member_id UUID, emoji TEXT)`,
      `CREATE TABLE chat_group_message_reads (message_id UUID, member_id UUID)`,
      ...CHAT_POLL_DDL,
      ...CHAT_POLL_DDL, // runs on every boot
      `INSERT INTO members (id, first_name) VALUES ('${A}','Asha'), ('${B}','Bala'), ('${OUT}','Out')`,
      `INSERT INTO admins VALUES ('${ADMIN}','Dinesh')`,
      `INSERT INTO chat_groups (id, name) VALUES ('${G}','Batch 56'), ('${G2}','Other')`,
      `INSERT INTO chat_group_members (group_id, member_id) VALUES ('${G}','${A}'), ('${G}','${B}'), ('${G2}','${A}')`,
    ]) await prisma.$executeRawUnsafe(sql);
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    emitted = [];
    vi.mocked(notifyMembers).mockClear();
    await prisma.$executeRawUnsafe(`DELETE FROM chat_group_messages`);
    await prisma.$executeRawUnsafe(`UPDATE chat_groups SET announcement_only = false, is_deleted = false`);
  });

  it('an admin posts a poll; members get it live, with a notification', async () => {
    const r = await send({ admin: ADMIN }, { poll: POLL });
    expect(r.data).toMatchObject({
      body: '📊 Call time?', mediaType: null, sender: { firstName: 'Dinesh' },
      poll: { question: 'Call time?', allowMultiple: false, totalVoters: 0, options: [{ id: '1', text: 'Morning' }, { id: '2' }, { id: '3' }] },
    });
    expect(emitted.find(([, e]) => e === 'group:message:new')?.[2].poll.question).toBe('Call time?');
    expect(vi.mocked(notifyMembers).mock.calls[0][1]).toMatchObject({ body: '📊 Call time?', memberIds: [A, B] });
  });

  it('a member posts a poll; plain messages carry none', async () => {
    expect((await send(A, { poll: POLL })).data.poll.options).toHaveLength(3);
    expect((await send(A, { body: 'hi' })).data.poll).toBeNull();
    expect((await list()).map((m) => !!m.poll)).toEqual([true, false]);
  });

  it('rejects an invalid poll, one mixed with text or media, and non-admins in announcement groups', async () => {
    expect(await send(A, { poll: { question: 'Q', options: ['a'] } })).toMatchObject({ status: 400, message: 'Add at least 2 options.' });
    expect((await send({ admin: ADMIN }, { poll: POLL, body: 'x' })).status).toBe(400);
    expect((await send(A, { poll: POLL, mediaUrl: 'https://x/y.png' })).status).toBe(400);
    await prisma.$executeRawUnsafe(`UPDATE chat_groups SET announcement_only = true`);
    expect((await send(A, { poll: POLL })).status).toBe(403);
    expect(await list()).toHaveLength(0);
  });

  it('votes, changes and withdraws; the result is broadcast and listed', async () => {
    const { id } = (await send({ admin: ADMIN }, { poll: POLL })).data;
    await vote(B, id, ['2']);
    const changed = await vote(A, id, ['1']);
    expect(voters(changed.data.poll)).toEqual([[A], [B], []]);
    expect(emitted.at(-1)).toMatchObject([`group:${G}`, 'group:poll', { groupId: G, messageId: id, poll: { totalVoters: 2 } }]);
    await vote(A, id, ['2']);
    expect(voters((await list())[0].poll)).toEqual([[], [B, A], []]);
    await vote(A, id, []);
    expect(voters((await list())[0].poll)).toEqual([[], [B], []]);
  });

  it('voting works in announcement-only groups', async () => {
    const { id } = (await send({ admin: ADMIN }, { poll: POLL })).data;
    await prisma.$executeRawUnsafe(`UPDATE chat_groups SET announcement_only = true`);
    expect((await vote(A, id, ['1'])).status).toBe(200);
  });

  it('refuses outsiders, wrong groups, plain messages, unknown options and several answers', async () => {
    const { id } = (await send(A, { poll: POLL })).data;
    const plain = (await send(A, { body: 'hi' })).data.id;
    expect((await vote(OUT, id, ['1'])).status).toBe(403);
    expect((await vote(A, id, ['1'], G2)).status).toBe(404);
    expect((await vote(A, plain, ['1'])).status).toBe(404);
    expect((await vote(A, id, ['7'])).status).toBe(400);
    expect((await vote(A, id, ['1', '2'])).status).toBe(400);
    expect((await vote(A, id, undefined)).status).toBe(400);
    expect((await list())[0].poll.totalVoters).toBe(0);
  });

  it('concurrent votes by one member in a one-answer poll leave one answer', async () => {
    const { id } = (await send(A, { poll: POLL })).data;
    await Promise.all(['1', '2', '3', '1', '2', '3'].map((o) => vote(A, id, [o])));
    expect(voters((await list())[0].poll).flat()).toEqual([A]);
  });

  it('a poll cannot be edited; a deleted one shows nothing and takes no votes', async () => {
    const { id } = (await send(A, { poll: POLL })).data;
    const adminPoll = (await send({ admin: ADMIN }, { poll: POLL })).data.id;
    expect(await call(c.memberEditMessageHandler, A, { id: G, messageId: id }, { body: 'x' })).toMatchObject({ status: 400, message: 'A poll cannot be edited.' });
    expect((await call(c.adminEditMessageHandler, { admin: ADMIN }, { id: G, messageId: adminPoll }, { body: 'x' })).status).toBe(400);
    await call(c.adminDeleteMessageHandler, { admin: ADMIN }, { id: G, messageId: id });
    expect((await list())[0]).toMatchObject({ poll: null, body: null });
    expect((await vote(A, id, ['1'])).status).toBe(404);
  });

  it('forwarding copies the poll without its votes', async () => {
    const { id } = (await send(A, { poll: POLL })).data;
    await vote(A, id, ['1']);
    await call(c.memberForwardMessageHandler, A, { id: G, messageId: id }, { toGroupIds: [G2] });
    await call(c.adminForwardMessageHandler, { admin: ADMIN }, { id: G, messageId: id }, { toGroupIds: [G2] });
    const copies = await list(G2);
    expect(copies.map((m) => [m.poll.question, m.poll.totalVoters])).toEqual([['Call time?', 0], ['Call time?', 0]]);
    expect((await vote(A, copies[0].id, ['3'], G2)).status).toBe(200);
  });

  it('text edits and plain forwards still work', async () => {
    const { id } = (await send(A, { body: 'hi' })).data;
    expect((await call(c.memberEditMessageHandler, A, { id: G, messageId: id }, { body: 'hello' })).data.body).toBe('hello');
    await call(c.memberForwardMessageHandler, A, { id: G, messageId: id }, { toGroupIds: [G2] });
    expect((await list(G2))[0]).toMatchObject({ body: 'hello', poll: null });
  });
});
