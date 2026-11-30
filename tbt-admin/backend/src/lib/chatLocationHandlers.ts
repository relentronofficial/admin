import type { FastifyReply, FastifyRequest } from 'fastify';
import { locationJson, parseGeoFix, type ChatLocation } from './chatLocationLogic.js';

// Live-location updates for both kinds of chat:
//   PATCH …/messages/:messageId/location       the sender's new position
//   POST  …/messages/:messageId/location/stop  stop sharing
// Only the sender may call either. An update is refused once the share has
// ended, expired or been deleted, or the sender is no longer in the group.
// Viewers get `group:location` / `chat:location` with the new position.

type Params = { id: string; messageId: string };
type Db = {
  $queryRawUnsafe<T>(sql: string, ...args: any[]): Promise<T>;
  $executeRawUnsafe(sql: string, ...args: any[]): Promise<number>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.status(status).send({ success: false, data: null, error: { code, message } });
}

const member = (req: FastifyRequest): string | null => req.memberId ?? null;
const admin = (req: FastifyRequest): string | null => req.adminId ?? null;

const CHATS = {
  groupMember: {
    table: 'chat_group_messages',
    owner: 'group_id = $2::uuid AND sender_member_id = $3::uuid',
    active: `AND EXISTS (SELECT 1 FROM chat_group_members gm
                           JOIN chat_groups g ON g.id = gm.group_id AND g.is_deleted = false
                          WHERE gm.group_id = $2::uuid AND gm.member_id = $3::uuid AND gm.left_at IS NULL)`,
    sender: member,
    group: true,
  },
  groupAdmin: {
    table: 'chat_group_messages',
    owner: 'group_id = $2::uuid AND sender_admin_id = $3::uuid',
    active: `AND EXISTS (SELECT 1 FROM chat_groups g WHERE g.id = $2::uuid AND g.is_deleted = false)`,
    sender: admin,
    group: true,
  },
  directMember: {
    table: 'direct_messages',
    owner: `conversation_id = $2::uuid AND sender_type = 'member' AND sender_id = $3::uuid`,
    active: '',
    sender: member,
    group: false,
  },
  directAdmin: {
    table: 'direct_messages',
    owner: `conversation_id = $2::uuid AND sender_type = 'admin' AND sender_id = $3::uuid`,
    active: '',
    sender: admin,
    group: false,
  },
};

const STILL_LIVE = `location->>'kind' = 'live' AND location->>'endedAt' IS NULL AND (location->>'expiresAt')::timestamptz > NOW()`;

export function liveLocationHandlers(chat: keyof typeof CHATS) {
  const c = CHATS[chat];

  function done(req: FastifyRequest, reply: FastifyReply, stored: ChatLocation) {
    const { id, messageId } = req.params as Params;
    const location = locationJson(stored);
    const payload = c.group ? { groupId: id, messageId, location } : { conversationId: id, messageId, location };
    (req.server as any).io
      ?.to(c.group ? `group:${id}` : `conversation:${id}`)
      .emit(c.group ? 'group:location' : 'chat:location', payload);
    return reply.send({ success: true, data: payload, error: null });
  }

  async function update(req: FastifyRequest, reply: FastifyReply) {
    const { id, messageId } = req.params as Params;
    const senderId = c.sender(req);
    if (!UUID.test(id) || !UUID.test(messageId) || !senderId) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
    const fix = parseGeoFix(req.body);
    if (!fix.ok) return fail(reply, 400, 'BAD_REQUEST', fix.message);
    const rows = await (req.server.prisma as Db).$queryRawUnsafe<Array<{ location: ChatLocation }>>(
      `UPDATE ${c.table} SET location = location || $4::jsonb
        WHERE id = $1::uuid AND ${c.owner}
          AND deleted_at IS NULL AND deleted_for_everyone = false
          AND ${STILL_LIVE} ${c.active}
        RETURNING location`,
      messageId,
      id,
      senderId,
      JSON.stringify({ ...fix.value, updatedAt: new Date().toISOString() }),
    );
    if (!rows[0]) return fail(reply, 409, 'ENDED', 'This live location has ended.');
    return done(req, reply, rows[0].location);
  }

  async function stop(req: FastifyRequest, reply: FastifyReply) {
    const { id, messageId } = req.params as Params;
    const senderId = c.sender(req);
    if (!UUID.test(id) || !UUID.test(messageId) || !senderId) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
    const rows = await (req.server.prisma as Db).$queryRawUnsafe<Array<{ location: ChatLocation }>>(
      `UPDATE ${c.table}
          SET location = CASE WHEN ${STILL_LIVE} THEN location || $4::jsonb ELSE location END
        WHERE id = $1::uuid AND ${c.owner} AND location->>'kind' = 'live'
        RETURNING location`,
      messageId,
      id,
      senderId,
      JSON.stringify({ endedAt: new Date().toISOString() }),
    );
    if (!rows[0]) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
    return done(req, reply, rows[0].location);
  }

  return { update, stop };
}

/** Ends what a member was sharing in a group they have left or been removed from. */
export async function endGroupLiveLocations(prisma: unknown, groupId: string, memberId: string): Promise<void> {
  await (prisma as Db).$executeRawUnsafe(
    `UPDATE chat_group_messages SET location = location || $3::jsonb
      WHERE group_id = $1::uuid AND sender_member_id = $2::uuid AND ${STILL_LIVE}`,
    groupId,
    memberId,
    JSON.stringify({ endedAt: new Date().toISOString() }),
  );
}

/** direct_messages.location is a raw column (no Prisma field): read it separately. */
export async function loadDirectLocations(prisma: unknown, messageIds: string[]): Promise<Map<string, ChatLocation>> {
  if (messageIds.length === 0) return new Map();
  const rows = await (prisma as Db).$queryRawUnsafe<Array<{ id: string; location: ChatLocation }>>(
    `SELECT id::text AS id, location FROM direct_messages WHERE id = ANY($1::uuid[]) AND location IS NOT NULL`,
    messageIds,
  );
  return new Map(rows.map((r) => [r.id, r.location]));
}

export async function saveDirectLocation(tx: unknown, messageId: string, location: ChatLocation): Promise<void> {
  await (tx as Db).$executeRawUnsafe(
    `UPDATE direct_messages SET location = $2::jsonb WHERE id = $1::uuid`,
    messageId,
    JSON.stringify(location),
  );
}
