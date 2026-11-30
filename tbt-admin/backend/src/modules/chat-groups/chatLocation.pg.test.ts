import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

// Location messages against a REAL PostgreSQL, through the group and direct
// chat handlers. Opt-in and LOCAL ONLY: set CHAT_LOCATION_PG_TEST_URL to a
// throwaway local database. Everything runs in its own schema, dropped at the
// end. Skipped without the variable (CI has no database).

vi.mock('../../config/env.js', () => ({ env: { PROGRAM_TIMEZONE: 'Asia/Kolkata' } }));
vi.mock('../../lib/notifications.js', () => ({
  notifyMembers: vi.fn(),
  filterUnmutedMembers: async (_s: unknown, _g: string, ids: string[]) => ids,
}));
vi.mock('../../lib/adminNotifications.js', () => ({ createAdminNotification: vi.fn() }));
vi.mock('../../lib/memberNotifications.js', () => ({ notifyMember: vi.fn() }));
vi.mock('../../plugins/socket.js', () => ({ getPresenceBulk: vi.fn(), getPresenceBulkWithDb: vi.fn() }));

const g = await import('./controller.js');
const dmAdmin = await import('../conversations/controller.js');
const dmMember = await import('../user/controller.js');
const dmActions = await import('../user/conversationMessageActions.js');
const { liveLocationHandlers } = await import('../../lib/chatLocationHandlers.js');
const { CHAT_LOCATION_DDL, CHAT_POLL_DDL } = await import('../../plugins/prisma.js');

const RAW_URL = process.env.CHAT_LOCATION_PG_TEST_URL ?? '';
if (RAW_URL && !['localhost', '127.0.0.1'].includes(new URL(RAW_URL).hostname)) {
  throw new Error('CHAT_LOCATION_PG_TEST_URL must point at localhost.');
}
const SCHEMA = 'chat_location_it';
const [A, B] = [1, 2].map((n) => `30000000-0000-4000-8000-00000000000${n}`);
const [G, G2] = [1, 2].map((n) => `90000000-0000-4000-8000-00000000000${n}`);
const [C, C2, C_B] = [1, 2, 3].map((n) => `70000000-0000-4000-8000-00000000000${n}`);
const ADMIN = '60000000-0000-4000-8000-000000000001';
const FIX = { latitude: 13.0827, longitude: 80.2707, accuracy: 4.2 };
const MOVED = { latitude: 13.0829, longitude: 80.2709, accuracy: 3 };
const CURRENT = { location: { kind: 'current', ...FIX } };
const LIVE = { location: { kind: 'live', durationSeconds: 3600, ...FIX } };

let prisma: PrismaClient;
let emitted: Array<[string, string, any]>;
let left: Array<[string, string]>;

async function call(handler: any, who: string, params: object, body: object = {}) {
  let status = 200;
  let sent: any;
  const reply: any = { status: (s: number) => ((status = s), reply), send: (b: any) => ((sent = b), reply) };
  const io = {
    to: (room: string) => ({ emit: (e: string, d: any) => emitted.push([room, e, d]) }),
    in: (room: string) => ({ socketsLeave: (r: string) => left.push([room, r]) }),
  };
  const auth = who === ADMIN ? { adminId: who, user: 'clerk_1' } : { memberId: who };
  await handler({ server: { prisma, io, log: console }, params, body, query: {}, log: console, ...auth }, reply);
  return { status, data: sent.data, message: sent.error?.message ?? sent.error };
}

/** The same four calls in each of the four chats. */
const CHATS = {
  groupMember: { who: A, id: G, send: g.memberSendMessageHandler, list: g.adminListGroupMessagesHandler, viewer: ADMIN, room: `group:${G}`, event: 'group:location' },
  groupAdmin: { who: ADMIN, id: G, send: g.adminSendMessageHandler, list: g.memberListMessagesHandler, viewer: B, room: `group:${G}`, event: 'group:location' },
  directMember: { who: A, id: C, send: dmMember.sendMemberChatMessageHandler, list: dmAdmin.getAdminConversationMessagesHandler, viewer: ADMIN, room: `conversation:${C}`, event: 'chat:location' },
  directAdmin: { who: ADMIN, id: C, send: dmAdmin.sendAdminChatMessageHandler, list: dmMember.getMemberConversationMessagesHandler, viewer: A, room: `conversation:${C}`, event: 'chat:location' },
} as const;
type Chat = keyof typeof CHATS;
const NAMES = Object.keys(CHATS) as Chat[];
const table = (chat: Chat) => (chat.startsWith('group') ? 'chat_group_messages' : 'direct_messages');

const send = (chat: Chat, body: object) => call(CHATS[chat].send, CHATS[chat].who, { id: CHATS[chat].id }, body);
const update = (chat: Chat, messageId: string, body: object, who: string = CHATS[chat].who) =>
  call(liveLocationHandlers(chat).update, who, { id: CHATS[chat].id, messageId }, body);
const stop = (chat: Chat, messageId: string, who: string = CHATS[chat].who) =>
  call(liveLocationHandlers(chat).stop, who, { id: CHATS[chat].id, messageId });
async function seen(chat: Chat, messageId: string) {
  const { list, viewer, id } = CHATS[chat];
  const { data } = await call(list, viewer, { id });
  return ((Array.isArray(data) ? data : data.messages) as any[]).find((m) => m.id === messageId);
}

describe.skipIf(!RAW_URL)('location messages — real PostgreSQL', () => {
  beforeAll(async () => {
    const url = new URL(RAW_URL);
    url.searchParams.set('schema', SCHEMA);
    prisma = new PrismaClient({ datasourceUrl: url.toString() });
    for (const sql of [
      `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`,
      `CREATE SCHEMA ${SCHEMA}`,
      `CREATE TYPE "SenderType" AS ENUM ('admin','member')`,
      `CREATE TYPE "ConversationStatus" AS ENUM ('open','closed')`,
      `CREATE TABLE members (id UUID PRIMARY KEY, first_name TEXT, last_name TEXT, profile_photo_url TEXT, business_name TEXT)`,
      `CREATE TABLE admins (id UUID PRIMARY KEY, full_name TEXT, profile_photo_url TEXT, clerk_id TEXT)`,
      `CREATE TABLE chat_groups (id UUID PRIMARY KEY, name TEXT, avatar_url TEXT, description TEXT, is_deleted BOOLEAN DEFAULT false, announcement_only BOOLEAN DEFAULT false, last_message_at TIMESTAMPTZ)`,
      `CREATE TABLE chat_group_members (group_id UUID, member_id UUID, role TEXT DEFAULT 'member', left_at TIMESTAMPTZ, unread_count INT DEFAULT 0, id UUID DEFAULT gen_random_uuid())`,
      `CREATE TABLE chat_group_messages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), group_id UUID, sender_member_id UUID, sender_admin_id UUID,
         body TEXT, media_url TEXT, media_type TEXT CHECK (media_type IS NULL OR media_type IN ('image','video','document','audio')), reply_to_id UUID,
         is_system BOOLEAN DEFAULT false, created_at TIMESTAMPTZ DEFAULT clock_timestamp(), edited_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ,
         deleted_for_everyone BOOLEAN DEFAULT false, mentioned_member_ids UUID[] DEFAULT '{}', is_pinned BOOLEAN DEFAULT false, pinned_at TIMESTAMPTZ,
         forwarded_from_message_id UUID, link_preview JSONB)`,
      `CREATE TABLE chat_group_reactions (message_id UUID, member_id UUID, emoji TEXT)`,
      `CREATE TABLE chat_group_message_reads (message_id UUID, member_id UUID)`,
      `CREATE TABLE conversations (id UUID PRIMARY KEY, member_id UUID, subject TEXT, status "ConversationStatus" DEFAULT 'open', member_unread_count INT DEFAULT 0,
         admin_unread_count INT DEFAULT 0, member_hidden BOOLEAN DEFAULT false, last_message_at TIMESTAMPTZ DEFAULT NOW(), created_at TIMESTAMPTZ DEFAULT NOW())`,
      `CREATE TABLE direct_messages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id UUID, member_id UUID, sender_id UUID, sender_type "SenderType",
         subject TEXT, body TEXT, media_url TEXT, media_type VARCHAR(20), reply_to_id UUID, edited_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ,
         deleted_for_everyone BOOLEAN NOT NULL DEFAULT false, read_by_admin_at TIMESTAMPTZ, read_by_member_at TIMESTAMPTZ, forwarded_from_message_id UUID,
         is_read BOOLEAN DEFAULT false, read_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(), is_pinned BOOLEAN DEFAULT false, pinned_at TIMESTAMPTZ)`,
      `CREATE TABLE direct_message_reactions (message_id UUID, sender_type TEXT, sender_id UUID, emoji TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`,
      `CREATE TABLE dm_admin_stars (admin_id UUID, message_id UUID)`,
      ...CHAT_POLL_DDL,
      ...CHAT_LOCATION_DDL,
      ...CHAT_LOCATION_DDL, // runs on every boot
      `INSERT INTO members (id, first_name) VALUES ('${A}','Asha'), ('${B}','Bala')`,
      `INSERT INTO admins VALUES ('${ADMIN}','Dinesh', NULL, 'clerk_1')`,
      `INSERT INTO chat_groups (id, name) VALUES ('${G}','Batch 56'), ('${G2}','Other')`,
      `INSERT INTO conversations (id, member_id, subject) VALUES ('${C}','${A}','Help'), ('${C2}','${A}','Other'), ('${C_B}','${B}','Hers')`,
    ]) await prisma.$executeRawUnsafe(sql);
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    emitted = [];
    left = [];
    for (const sql of [
      `DELETE FROM chat_group_messages`, `DELETE FROM direct_messages`, `DELETE FROM chat_group_members`,
      `UPDATE chat_groups SET is_deleted = false`,
      `INSERT INTO chat_group_members (group_id, member_id) VALUES ('${G}','${A}'), ('${G}','${B}'), ('${G2}','${A}')`,
    ]) await prisma.$executeRawUnsafe(sql);
  });

  describe.each(NAMES)('%s', (chat) => {
    it('current location: delivered with its accuracy', async () => {
      const r = await send(chat, CURRENT);
      expect(r.status).toBeLessThan(300);
      const m = await seen(chat, r.data.id);
      expect(m.body).toBe('📍 Location');
      expect(m.location).toMatchObject({ kind: 'current', live: false, ...FIX });
      expect(emitted.find(([room, e]) => room === CHATS[chat].room && /message/.test(e))).toBeTruthy();
      expect((await update(chat, r.data.id, MOVED)).status).toBe(409);
      expect((await stop(chat, r.data.id)).status).toBe(404);
    });

    it('live location: moves, reaches the room, and stops', async () => {
      const { data } = await send(chat, LIVE);
      expect((await seen(chat, data.id)).location).toMatchObject({ kind: 'live', live: true, ...FIX });
      emitted = [];
      const moved = await update(chat, data.id, MOVED);
      expect(moved.status).toBe(200);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject([CHATS[chat].room, CHATS[chat].event, { messageId: data.id, location: { live: true, ...MOVED } }]);
      const before = (await seen(chat, data.id)).location;
      expect(before).toMatchObject(MOVED);
      expect((await stop(chat, data.id)).data.location).toMatchObject({ live: false, latitude: null });
      expect((await seen(chat, data.id)).location).toMatchObject({ live: false, latitude: null, expiresAt: before.expiresAt });
      expect((await update(chat, data.id, MOVED)).status).toBe(409);
      const first = (await seen(chat, data.id)).location.endedAt;
      expect((await stop(chat, data.id)).data.location.endedAt).toBe(first);
    });

    it('only the sender can move or stop it', async () => {
      const { data } = await send(chat, LIVE);
      for (const other of [A, B, ADMIN].filter((w) => w !== CHATS[chat].who)) {
        expect((await update(chat, data.id, MOVED, other)).status).not.toBe(200);
        expect((await stop(chat, data.id, other)).status).toBe(404);
      }
      expect((await seen(chat, data.id)).location).toMatchObject({ live: true, ...FIX });
    });

    it('ends by itself, and when the message is deleted', async () => {
      const { data } = await send(chat, LIVE);
      await prisma.$executeRawUnsafe(
        `UPDATE ${table(chat)} SET location = location || '{"expiresAt":"2020-01-01T00:00:00.000Z"}' WHERE id = $1::uuid`, data.id);
      expect((await update(chat, data.id, MOVED)).status).toBe(409);
      expect((await seen(chat, data.id)).location).toMatchObject({ live: false, latitude: null });

      const second = (await send(chat, LIVE)).data.id;
      await prisma.$executeRawUnsafe(`UPDATE ${table(chat)} SET deleted_at = NOW(), deleted_for_everyone = true WHERE id = $1::uuid`, second);
      expect((await update(chat, second, MOVED)).status).toBe(409);
      expect((await seen(chat, second)).location).toBeNull();
    });

    it('refuses bad input', async () => {
      expect((await send(chat, { location: { kind: 'current', latitude: 1, longitude: 1 } })).status).toBe(400);
      expect((await send(chat, { ...CURRENT, body: 'hi' })).status).toBe(400);
      const { data } = await send(chat, LIVE);
      expect((await update(chat, data.id, { latitude: 200, longitude: 1, accuracy: 1 })).status).toBe(400);
      expect((await update(chat, 'x', MOVED)).status).toBe(404);
      expect((await send(chat, { body: 'plain' })).status).toBeLessThan(300);
    });
  });

  it('leaving or being removed ends the share, and the socket leaves the room', async () => {
    const one = (await send('groupMember', LIVE)).data.id;
    await call(g.adminRemoveMemberHandler, ADMIN, { id: G, memberId: A });
    expect((await update('groupMember', one, MOVED)).status).toBe(409);
    expect((await seen('groupMember', one)).location.live).toBe(false);
    expect(left).toEqual([[`user:${A}`, `group:${G}`]]);
    await prisma.$executeRawUnsafe(`UPDATE chat_group_members SET left_at = NULL`);
    const two = (await send('groupMember', LIVE)).data.id;
    await call(g.memberLeaveGroupHandler, A, { id: G });
    expect((await seen('groupMember', two)).location.live).toBe(false);
  });

  it('groups: cannot be edited; only a current location can be forwarded', async () => {
    const live = (await send('groupMember', LIVE)).data.id;
    const current = (await send('groupMember', CURRENT)).data.id;
    expect((await call(g.memberEditMessageHandler, A, { id: G, messageId: current }, { body: 'x' })).status).toBe(400);
    for (const [handler, who] of [[g.memberForwardMessageHandler, A], [g.adminForwardMessageHandler, ADMIN]] as const) {
      expect((await call(handler, who, { id: G, messageId: live }, { toGroupIds: [G2] })).status).toBe(400);
      expect((await call(handler, who, { id: G, messageId: current }, { toGroupIds: [G2] })).status).toBe(200);
    }
    const { data } = await call(g.memberListMessagesHandler, A, { id: G2 });
    expect(data.map((m: any) => m.location)).toMatchObject([FIX, FIX]);
  });

  it('direct: cannot be edited; only a current location can be forwarded', async () => {
    const live = (await send('directMember', LIVE)).data.id;
    const current = (await send('directMember', CURRENT)).data.id;
    const mine = (await send('directAdmin', CURRENT)).data.id;
    expect((await call(dmActions.editConversationMessageHandler, A, { id: C, messageId: current }, { body: 'x' })).status).toBe(400);
    expect((await call(dmAdmin.editAdminChatMessageHandler, ADMIN, { id: C, messageId: mine }, { body: 'x' })).status).toBe(400);
    const forward = (messageId: string) =>
      call(dmActions.forwardConversationMessageHandler, A, { id: C, messageId }, { toConversationIds: [C2], toGroupIds: [G2] });
    expect((await forward(live)).status).toBe(400);
    expect((await forward(current)).status).toBe(201);
    expect((await call(dmAdmin.forwardDmMessageHandler, ADMIN, { id: C, messageId: live }, { conversationIds: [C_B] })).status).toBe(400);
    expect((await call(dmAdmin.forwardDmMessageHandler, ADMIN, { id: C, messageId: mine }, { conversationIds: [C_B] })).status).toBe(200);
    const dm = async (id: string, who: string) =>
      (await call(dmMember.getMemberConversationMessagesHandler, who, { id })).data.map((m: any) => m.location);
    expect(await dm(C2, A)).toMatchObject([FIX]);
    expect(await dm(C_B, B)).toMatchObject([FIX]);
    expect((await call(g.memberListMessagesHandler, A, { id: G2 })).data.map((m: any) => m.location)).toMatchObject([FIX]);
  });
});
