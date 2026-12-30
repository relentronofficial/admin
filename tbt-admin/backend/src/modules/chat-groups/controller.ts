/**
 * Group chat controller — WhatsApp-inspired.
 *
 * Backing tables (raw SQL, NOT in schema.prisma):
 *   chat_groups                — group metadata (name, avatar, description)
 *   chat_group_members         — membership + per-member unread + last read
 *   chat_group_messages        — the actual messages (text/media/reply)
 *   chat_group_reactions       — emoji reactions per message
 *   chat_group_message_reads   — read receipts (WhatsApp blue tick)
 *   chat_group_poll_votes      — votes on a poll (the poll is on its message)
 *
 * Auth:
 *   Admin scope (Clerk)  — create/update/delete groups, manage members
 *   Member scope (JWT)   — list groups, send messages, react, read
 *
 * Real-time:
 *   Every group has a Socket.IO room `group:{id}`. Members join it when
 *   the chat screen opens (`join:chat_group`) and leave on close.
 *   Emitted events: group:poll · group:location · group:message:new · group:message:edited ·
 *   group:message:deleted · group:reaction · group:typing · group:read ·
 *   group:member_added · group:member_removed · group:updated
 */

import { mediaLabel } from '../../lib/mediaLabel.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getPresenceBulk, getPresenceBulkWithDb } from '../../plugins/socket.js';
import { notifyMembers, filterUnmutedMembers } from '../../lib/notifications.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import { canEditMessage, canRaiseTicketForMessage, isBlockingDuplicateStatus } from '../../lib/chatMessageActionRules.js';
import { parsePollInput, parsePollVote, pollBody, pollJson, type ChatPoll, type PollVoteRow } from '../../lib/chatPollLogic.js';
import { locationBody, locationFromBody, locationJson, type ChatLocation } from '../../lib/chatLocationLogic.js';
import { endGroupLiveLocations } from '../../lib/chatLocationHandlers.js';

type RawGroupRow = {
  id: string;
  name: string;
  avatar_url: string | null;
  description: string | null;
  created_at: Date;
  updated_at: Date;
  last_message_at: Date;
  is_deleted: boolean;
  announcement_only?: boolean;
  disappearing_duration_seconds?: number | null;
};

type RawMemberRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  profile_photo_url: string | null;
  business_name: string | null;
};

type RawMessageRow = {
  id: string;
  group_id: string;
  sender_member_id: string | null;
  sender_admin_id: string | null;
  body: string | null;
  media_url: string | null;
  media_type: string | null;
  reply_to_id: string | null;
  is_system: boolean;
  mentioned_member_ids: string[] | null;
  created_at: Date;
  edited_at: Date | null;
  deleted_at: Date | null;
  deleted_for_everyone: boolean;
  link_preview?: Record<string, unknown> | null;
  is_pinned?: boolean;
  poll?: ChatPoll | null;
  location?: ChatLocation | null;
};

// ── Link preview scraper (Sprint 3, 2026-08-19) ─────────────────────────────

interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
}

async function fetchLinkPreview(url: string): Promise<LinkPreview | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    let html = '';
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'TBTBot/1.0 (link preview)' },
      });
      clearTimeout(timeout);
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('text/html')) return null;
      // Read first 32 KB only — enough for <head> OG tags.
      const reader = res.body?.getReader();
      if (!reader) return null;
      const decoder = new TextDecoder();
      let bytes = 0;
      while (bytes < 32768) {
        const { done, value } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: !done });
        bytes += value.byteLength;
      }
      reader.cancel().catch(() => {});
    } finally {
      clearTimeout(timeout);
    }
    const og = (prop: string) => {
      const m = html.match(new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]+content=["']([^"']*?)["']`, 'i'))
             ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']*?)["'][^>]+property=["']og:${prop}["']`, 'i'));
      return m?.[1]?.trim() || null;
    };
    const title = og('title') ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? null;
    return {
      url,
      title,
      description: og('description'),
      imageUrl: og('image'),
      siteName: og('site_name'),
    };
  } catch {
    return null;
  }
}

// ── Shared helpers ──────────────────────────────────────────────────────────

function ok<T>(reply: FastifyReply, data: T, meta?: unknown) {
  return reply.send({ success: true, data, error: null, ...(meta ? { meta } : {}) });
}

function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.status(status).send({ success: false, data: null, error: { code, message } });
}

/**
 * Compact preview of a reply-to parent — enough to render the quoted
 * strip above a child message without a second fetch. Body is truncated
 * to ~120 chars server-side to keep payloads small; the client can
 * always open the full parent by tapping.
 */
interface ReplyPreview {
  id: string;
  body: string | null;
  mediaType: string | null;
  senderName: string | null;
  deletedForEveryone: boolean;
}

interface ReactionEntry {
  emoji: string;
  memberId: string;
  /** Full display name of the reactor — null if the member was deleted. */
  memberName: string | null;
  profilePhotoUrl: string | null;
}

type HydratedMessage = RawMessageRow & {
  /** Member sender, or — for an admin's post — the admin as a member-shaped row. */
  sender: (RawMemberRow & { is_admin?: boolean }) | null;
  reactions: ReactionEntry[];
  readByCount: number;
  readByMemberIds: string[];
  replyToPreview: ReplyPreview | null;
  pollVotes: PollVoteRow[];
};

/** Votes per poll message, oldest first. */
async function loadPollVotes(
  db: Pick<FastifyInstance['prisma'], '$queryRawUnsafe'>,
  messageIds: string[],
): Promise<Map<string, PollVoteRow[]>> {
  const byMessage = new Map<string, PollVoteRow[]>();
  if (messageIds.length === 0) return byMessage;
  const rows = await db.$queryRawUnsafe<Array<PollVoteRow & { message_id: string }>>(
    `SELECT v.message_id, v.option_id, v.member_id, m.first_name, m.last_name, m.profile_photo_url
     FROM chat_group_poll_votes v
     JOIN members m ON m.id = v.member_id
     WHERE v.message_id = ANY($1::uuid[])
     ORDER BY v.created_at ASC`,
    messageIds,
  );
  for (const r of rows) byMessage.set(r.message_id, [...(byMessage.get(r.message_id) ?? []), r]);
  return byMessage;
}

async function hydrateSenders(
  req: FastifyRequest,
  rows: RawMessageRow[],
): Promise<HydratedMessage[]> {
  if (rows.length === 0) return [];
  const messageIds = rows.map((r) => r.id);
  const replyParentIds = Array.from(
    new Set(rows.map((r) => r.reply_to_id).filter((v): v is string => !!v)),
  );
  const senderIds = new Set<string>();
  const adminIds = new Set<string>();
  for (const r of rows) {
    if (r.sender_member_id) senderIds.add(r.sender_member_id);
    else if (r.sender_admin_id) adminIds.add(r.sender_admin_id);
  }

  // Fetch reply parents in one round trip and add their sender ids to the
  // member fetch so we can attach senderName to every quote in one pass.
  const parentRows = replyParentIds.length > 0
    ? await req.server.prisma.$queryRawUnsafe<
        Array<Pick<RawMessageRow, 'id' | 'sender_member_id' | 'sender_admin_id' | 'body' | 'media_type' | 'deleted_for_everyone'>>
      >(
        `SELECT id, sender_member_id, sender_admin_id, body, media_type, deleted_for_everyone
         FROM chat_group_messages
         WHERE id = ANY($1::uuid[])`,
        replyParentIds,
      )
    : [];
  for (const p of parentRows) {
    if (p.sender_member_id) senderIds.add(p.sender_member_id);
    else if (p.sender_admin_id) adminIds.add(p.sender_admin_id);
  }

  // Fetch reactions early so reactor memberIds join the same member query
  // — avoids a second round trip just to enrich the "who reacted" sheet.
  const reactionRows = await req.server.prisma.$queryRawUnsafe<
    Array<{ message_id: string; emoji: string; member_id: string }>
  >(
    `SELECT message_id, emoji, member_id
     FROM chat_group_reactions
     WHERE message_id = ANY($1::uuid[])`,
    messageIds,
  );
  for (const r of reactionRows) senderIds.add(r.member_id);

  const senderIdArr = Array.from(senderIds);
  const senders = senderIdArr.length > 0
    ? await req.server.prisma.$queryRawUnsafe<RawMemberRow[]>(
        `SELECT id, first_name, last_name, profile_photo_url, business_name
         FROM members
         WHERE id = ANY($1::uuid[])`,
        senderIdArr,
      )
    : [];
  const senderMap = new Map(senders.map((s) => [s.id, s]));

  // Admin posts (e.g. scheduled messages) carry sender_admin_id instead of a
  // member — show them under the admin's name rather than "Member".
  const adminIdArr = Array.from(adminIds);
  const adminRows = adminIdArr.length > 0
    ? await req.server.prisma.$queryRawUnsafe<Array<{ id: string; full_name: string | null; profile_photo_url: string | null }>>(
        `SELECT id, full_name, profile_photo_url FROM admins WHERE id = ANY($1::uuid[])`,
        adminIdArr,
      ).catch(() => [])
    : [];
  const adminMap = new Map<string, RawMemberRow & { is_admin: boolean }>(
    adminRows.map((a) => [a.id, {
      id: a.id,
      first_name: a.full_name?.trim() || 'TBT Admin',
      last_name: null,
      profile_photo_url: a.profile_photo_url,
      business_name: null,
      is_admin: true,
    }]),
  );

  const parentMap = new Map<string, ReplyPreview>();
  for (const p of parentRows) {
    const sender = p.sender_member_id
      ? senderMap.get(p.sender_member_id)
      : p.sender_admin_id ? adminMap.get(p.sender_admin_id) : undefined;
    const senderName = sender
      ? [sender.first_name, sender.last_name].filter(Boolean).join(' ') || null
      : null;
    const body = p.deleted_for_everyone
      ? null
      : p.body && p.body.length > 120
        ? `${p.body.slice(0, 120)}…`
        : p.body;
    parentMap.set(p.id, {
      id: p.id,
      body,
      mediaType: p.deleted_for_everyone ? null : p.media_type,
      senderName,
      deletedForEveryone: p.deleted_for_everyone,
    });
  }

  // Enrich reactions with reactor name + avatar (senderMap contains every
  // reactor because we added their ids to senderIds above). Falls back to
  // null name/avatar for deleted members so the client can render "Deleted
  // member" or an empty avatar without crashing.
  const reactionMap = new Map<string, ReactionEntry[]>();
  for (const r of reactionRows) {
    const reactor = senderMap.get(r.member_id);
    const arr = reactionMap.get(r.message_id) ?? [];
    arr.push({
      emoji: r.emoji,
      memberId: r.member_id,
      memberName: reactor
        ? [reactor.first_name, reactor.last_name].filter(Boolean).join(' ') || null
        : null,
      profilePhotoUrl: reactor?.profile_photo_url ?? null,
    });
    reactionMap.set(r.message_id, arr);
  }

  // Read receipts — return each reader's id so the client can compute
  // WhatsApp-style tick state (single grey = sent, double blue = read by
  // every other group member).
  const reads = await req.server.prisma.$queryRawUnsafe<
    Array<{ message_id: string; member_id: string }>
  >(
    `SELECT message_id, member_id
     FROM chat_group_message_reads
     WHERE message_id = ANY($1::uuid[])`,
    messageIds,
  );
  const readMap = new Map<string, string[]>();
  for (const r of reads) {
    const arr = readMap.get(r.message_id) ?? [];
    arr.push(r.member_id);
    readMap.set(r.message_id, arr);
  }

  const pollVotes = await loadPollVotes(req.server.prisma, rows.filter((r) => r.poll).map((r) => r.id));

  return rows.map((row) => {
    const readByMemberIds = readMap.get(row.id) ?? [];
    return {
      ...row,
      sender: row.sender_member_id
        ? senderMap.get(row.sender_member_id) ?? null
        : row.sender_admin_id ? adminMap.get(row.sender_admin_id) ?? null : null,
      reactions: reactionMap.get(row.id) ?? [],
      readByCount: readByMemberIds.length,
      readByMemberIds,
      replyToPreview: row.reply_to_id ? parentMap.get(row.reply_to_id) ?? null : null,
      pollVotes: pollVotes.get(row.id) ?? [],
    };
  });
}

function messageJson(m: HydratedMessage) {
  return {
    id: m.id,
    groupId: m.group_id,
    senderMemberId: m.sender_member_id,
    senderAdminId: m.sender_admin_id,
    body: m.deleted_for_everyone ? null : m.body,
    mediaUrl: m.deleted_for_everyone ? null : m.media_url,
    mediaType: m.deleted_for_everyone ? null : m.media_type,
    replyToId: m.reply_to_id,
    replyTo: m.replyToPreview,
    isSystem: m.is_system,
    mentionedMemberIds: m.deleted_for_everyone ? [] : (m.mentioned_member_ids ?? []),
    createdAt: m.created_at,
    editedAt: m.edited_at,
    deletedAt: m.deleted_at,
    deletedForEveryone: m.deleted_for_everyone,
    sender: m.sender
      ? {
          id: m.sender.id,
          firstName: m.sender.first_name,
          lastName: m.sender.last_name,
          profilePhotoUrl: m.sender.profile_photo_url,
          isAdmin: !!m.sender.is_admin,
        }
      : null,
    reactions: m.reactions,
    readByCount: m.readByCount,
    readByMemberIds: m.readByMemberIds,
    linkPreview: m.deleted_for_everyone ? null : (m.link_preview ?? null),
    isPinned: !m.deleted_for_everyone && !!m.is_pinned,
    poll: m.deleted_for_everyone || !m.poll ? null : pollJson(m.poll, m.pollVotes),
    location: m.deleted_for_everyone || !m.location ? null : locationJson(m.location, m.deleted_at),
  };
}

async function requireMemberOfGroup(req: FastifyRequest, groupId: string): Promise<boolean> {
  const rows = await req.server.prisma.$queryRawUnsafe<Array<{ id: string; role: string }>>(
    `SELECT id, role FROM chat_group_members
     WHERE group_id = $1::uuid AND member_id = $2::uuid AND left_at IS NULL
     LIMIT 1`,
    groupId,
    (req as any).memberId,
  );
  return rows.length > 0;
}

// ── Admin: create/manage groups ─────────────────────────────────────────────

interface CreateGroupBody {
  name: string;
  avatarUrl?: string | null;
  description?: string | null;
  memberIds: string[];
}

export async function adminCreateGroupHandler(req: FastifyRequest<{ Body: CreateGroupBody }>, reply: FastifyReply) {
  const { name, avatarUrl, description, memberIds } = req.body;
  if (!name || name.trim().length < 2) return fail(reply, 400, 'BAD_REQUEST', 'Group name is required.');
  if (!Array.isArray(memberIds) || memberIds.length === 0) return fail(reply, 400, 'BAD_REQUEST', 'At least one member is required.');

  const prisma = req.server.prisma;
  const rows = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `INSERT INTO chat_groups (name, avatar_url, description)
     VALUES ($1, $2, $3)
     RETURNING id`,
    name.trim(),
    avatarUrl?.trim() || null,
    description?.trim() || null,
  );
  const groupId = rows[0].id;

  // Bulk-insert members. Cast to uuid[] to satisfy the FK type.
  await prisma.$executeRawUnsafe(
    `INSERT INTO chat_group_members (group_id, member_id)
     SELECT $1::uuid, UNNEST($2::uuid[])
     ON CONFLICT (group_id, member_id) DO NOTHING`,
    groupId,
    memberIds,
  );

  const group = await prisma.$queryRawUnsafe<RawGroupRow[]>(`SELECT * FROM chat_groups WHERE id = $1::uuid`, groupId);
  const io = (req.server as any).io;
  if (io) {
    // Notify every member so their group list refreshes.
    for (const mid of memberIds) io.to(`user:${mid}`).emit('group:added', { groupId });
  }
  return ok(reply, groupToJson(group[0]));
}

export async function adminListGroupsHandler(req: FastifyRequest, reply: FastifyReply) {
  const groups = await req.server.prisma.$queryRawUnsafe<Array<RawGroupRow & { member_count: bigint; message_count: bigint }>>(`
    SELECT g.*,
           (SELECT COUNT(*)::bigint FROM chat_group_members m WHERE m.group_id = g.id AND m.left_at IS NULL) AS member_count,
           (SELECT COUNT(*)::bigint FROM chat_group_messages msg WHERE msg.group_id = g.id AND msg.deleted_for_everyone = false) AS message_count
    FROM chat_groups g
    WHERE g.is_deleted = false
    ORDER BY g.last_message_at DESC
  `);
  return ok(
    reply,
    groups.map((g) => ({
      ...groupToJson(g),
      memberCount: Number(g.member_count),
      messageCount: Number(g.message_count),
    })),
  );
}

/**
 * Admin-scope: fetch a single group + its full member roster.
 * Used by the admin panel's edit-group modal to render the "Members"
 * tab and to seed the "already added" filter of the add-members picker.
 * No admin bypass required — Clerk auth already gate-keeps the route.
 */
export async function adminGetGroupHandler(
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  const groups = await req.server.prisma.$queryRawUnsafe<RawGroupRow[]>(
    `SELECT * FROM chat_groups WHERE id = $1::uuid AND is_deleted = false`,
    id,
  );
  if (groups.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Group not found.');

  const members = await req.server.prisma.$queryRawUnsafe<
    Array<RawMemberRow & { role: string; joined_at: Date }>
  >(
    `SELECT m.id, m.first_name, m.last_name, m.profile_photo_url, m.business_name,
            cgm.role, cgm.joined_at
     FROM chat_group_members cgm
     JOIN members m ON m.id = cgm.member_id
     WHERE cgm.group_id = $1::uuid AND cgm.left_at IS NULL
     ORDER BY cgm.joined_at ASC`,
    id,
  );

  return ok(reply, {
    ...groupToJson(groups[0]),
    members: members.map((m) => ({
      id: m.id,
      firstName: m.first_name,
      lastName: m.last_name,
      profilePhotoUrl: m.profile_photo_url,
      businessName: m.business_name,
      role: m.role,
      joinedAt: m.joined_at,
    })),
  });
}

interface UpdateGroupBody {
  name?: string;
  avatarUrl?: string | null;
  description?: string | null;
}

export async function adminUpdateGroupHandler(req: FastifyRequest<{ Params: { id: string }; Body: UpdateGroupBody }>, reply: FastifyReply) {
  const { id } = req.params;
  const { name, avatarUrl, description } = req.body;
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_groups
     SET name        = COALESCE($2, name),
         avatar_url  = COALESCE($3, avatar_url),
         description = COALESCE($4, description),
         updated_at  = NOW()
     WHERE id = $1::uuid AND is_deleted = false`,
    id,
    name ?? null,
    avatarUrl ?? null,
    description ?? null,
  );
  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:updated', { groupId: id });
  return ok(reply, { updated: true });
}

export async function adminDeleteGroupHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_groups SET is_deleted = true, updated_at = NOW() WHERE id = $1::uuid`,
    req.params.id,
  );
  const io = (req.server as any).io;
  if (io) io.to(`group:${req.params.id}`).emit('group:deleted', { groupId: req.params.id });
  return ok(reply, { deleted: true });
}

interface AddMembersBody {
  memberIds: string[];
}

export async function adminAddMembersHandler(req: FastifyRequest<{ Params: { id: string }; Body: AddMembersBody }>, reply: FastifyReply) {
  const { id } = req.params;
  const { memberIds } = req.body;
  if (!Array.isArray(memberIds) || memberIds.length === 0) return fail(reply, 400, 'BAD_REQUEST', 'memberIds required.');
  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO chat_group_members (group_id, member_id)
     SELECT $1::uuid, UNNEST($2::uuid[])
     ON CONFLICT (group_id, member_id) DO UPDATE SET left_at = NULL`,
    id,
    memberIds,
  );
  const io = (req.server as any).io;
  if (io) {
    for (const mid of memberIds) io.to(`user:${mid}`).emit('group:added', { groupId: id });
    io.to(`group:${id}`).emit('group:member_added', { groupId: id, memberIds });
  }
  return ok(reply, { added: memberIds.length });
}

export async function adminRemoveMemberHandler(req: FastifyRequest<{ Params: { id: string; memberId: string } }>, reply: FastifyReply) {
  const { id, memberId } = req.params;
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_group_members SET left_at = NOW()
     WHERE group_id = $1::uuid AND member_id = $2::uuid AND left_at IS NULL`,
    id,
    memberId,
  );
  await endGroupLiveLocations(req.server.prisma, id, memberId);
  const io = (req.server as any).io;
  if (io) {
    io.in(`user:${memberId}`).socketsLeave(`group:${id}`);
    io.to(`user:${memberId}`).emit('group:removed', { groupId: id });
    io.to(`group:${id}`).emit('group:member_removed', { groupId: id, memberId });
  }
  return ok(reply, { removed: true });
}

// ── Member scope ────────────────────────────────────────────────────────────

export async function memberListMyGroupsHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = (req as any).memberId as string;
  const rows = await req.server.prisma.$queryRawUnsafe<
    Array<RawGroupRow & { unread_count: number; last_message_body: string | null; last_message_at_actual: Date | null; last_sender_first_name: string | null; last_sender_last_name: string | null }>
  >(`
    SELECT g.*,
           m.unread_count,
           lm.body AS last_message_body,
           lm.created_at AS last_message_at_actual,
           ms.first_name AS last_sender_first_name,
           ms.last_name AS last_sender_last_name
    FROM chat_group_members m
    JOIN chat_groups g ON g.id = m.group_id
    LEFT JOIN LATERAL (
      SELECT body, created_at, sender_member_id
      FROM chat_group_messages
      WHERE group_id = g.id AND deleted_for_everyone = false
      ORDER BY created_at DESC
      LIMIT 1
    ) lm ON true
    LEFT JOIN members ms ON ms.id = lm.sender_member_id
    WHERE m.member_id = $1::uuid AND m.left_at IS NULL AND g.is_deleted = false
    ORDER BY g.last_message_at DESC
  `, memberId);

  return ok(
    reply,
    rows.map((r) => ({
      ...groupToJson(r),
      unreadCount: r.unread_count,
      lastMessage: r.last_message_body
        ? {
            body: r.last_message_body,
            createdAt: r.last_message_at_actual,
            senderName: [r.last_sender_first_name, r.last_sender_last_name].filter(Boolean).join(' ') || null,
          }
        : null,
    })),
  );
}

export async function memberGetGroupHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const { id } = req.params;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const groups = await req.server.prisma.$queryRawUnsafe<RawGroupRow[]>(
    `SELECT * FROM chat_groups WHERE id = $1::uuid AND is_deleted = false`,
    id,
  );
  if (groups.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Group not found.');

  const members = await req.server.prisma.$queryRawUnsafe<Array<RawMemberRow & { role: string; joined_at: Date }>>(
    `SELECT m.id, m.first_name, m.last_name, m.profile_photo_url, m.business_name,
            cgm.role, cgm.joined_at
     FROM chat_group_members cgm
     JOIN members m ON m.id = cgm.member_id
     WHERE cgm.group_id = $1::uuid AND cgm.left_at IS NULL
     ORDER BY cgm.joined_at ASC`,
    id,
  );

  return ok(reply, {
    ...groupToJson(groups[0]),
    members: members.map((m) => ({
      id: m.id,
      firstName: m.first_name,
      lastName: m.last_name,
      profilePhotoUrl: m.profile_photo_url,
      businessName: m.business_name,
      role: m.role,
      joinedAt: m.joined_at,
    })),
  });
}

export async function memberListMessagesHandler(req: FastifyRequest<{ Params: { id: string }; Querystring: { before?: string; limit?: string } }>, reply: FastifyReply) {
  const { id } = req.params;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const before = req.query.before ? new Date(req.query.before) : null;

  const rows = await req.server.prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages
     WHERE group_id = $1::uuid
       AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
     ORDER BY created_at DESC
     LIMIT $3`,
    id,
    before,
    limit,
  );

  const hydrated = await hydrateSenders(req, rows.reverse());
  return ok(reply, hydrated.map(messageJson));
}

interface SendMessageBody {
  body?: string;
  mediaUrl?: string;
  mediaType?: string;
  replyToId?: string;
  mentionedMemberIds?: string[];
  /** A poll: { question, options: string[], allowMultiple? }. Sent without text or media. */
  poll?: unknown;
  /** A location: { kind, latitude, longitude, accuracy, durationSeconds? }. Sent on its own. */
  location?: unknown;
}

/**
 * The poll in a send request (null when there is none). Its body replaces the
 * message text. `error` is set when the poll is invalid.
 */
function pollFromBody(b: SendMessageBody | undefined): { poll: ChatPoll | null; error?: string } {
  if (b?.poll == null) return { poll: null };
  if (b.mediaUrl || b.body?.trim()) return { poll: null, error: 'A poll is sent on its own.' };
  const parsed = parsePollInput(b.poll);
  return parsed.ok ? { poll: parsed.value } : { poll: null, error: parsed.message };
}

export async function memberSendMessageHandler(req: FastifyRequest<{ Params: { id: string }; Body: SendMessageBody }>, reply: FastifyReply) {
  const { id } = req.params;
  const { mediaUrl, mediaType, replyToId, mentionedMemberIds } = req.body;
  const memberId = (req as any).memberId as string;

  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");
  const { poll, error: pollError } = pollFromBody(req.body);
  if (pollError) return fail(reply, 400, 'BAD_REQUEST', pollError);
  const { location, error: locationError } = locationFromBody(req.body);
  if (locationError) return fail(reply, 400, 'BAD_REQUEST', locationError);
  const body = poll ? pollBody(poll) : location ? locationBody(location) : req.body.body;
  if (!body?.trim() && !mediaUrl) return fail(reply, 400, 'BAD_REQUEST', 'Message body or media required.');
  if (body && body.length > 5000) return fail(reply, 400, 'BAD_REQUEST', 'Message body too long.');

  const prisma = req.server.prisma;

  // Announcement-only enforcement: if the group is flagged
  // `announcement_only`, only members with role='admin' can send. Members
  // can still react + read; this is broadcast-style groups.
  const groupMeta = await prisma.$queryRawUnsafe<Array<{ announcement_only: boolean; role: string }>>(
    `SELECT g.announcement_only, cgm.role
     FROM chat_groups g
     JOIN chat_group_members cgm ON cgm.group_id = g.id AND cgm.member_id = $2::uuid AND cgm.left_at IS NULL
     WHERE g.id = $1::uuid`,
    id,
    memberId,
  );
  if (groupMeta.length > 0 && groupMeta[0].announcement_only && groupMeta[0].role !== 'admin') {
    return fail(reply, 403, 'ANNOUNCEMENT_ONLY', 'Only admins can post in this group.');
  }

  // Filter mentioned ids to those who are actually current group members
  // (defence-in-depth — client sends whatever it wants).
  let validatedMentions: string[] = [];
  if (Array.isArray(mentionedMemberIds) && mentionedMemberIds.length > 0) {
    const rows = await prisma.$queryRawUnsafe<Array<{ member_id: string }>>(
      `SELECT member_id FROM chat_group_members
       WHERE group_id = $1::uuid AND left_at IS NULL AND member_id = ANY($2::uuid[])`,
      id,
      mentionedMemberIds,
    );
    validatedMentions = rows.map((r) => r.member_id);
  }

  const inserted = await prisma.$queryRawUnsafe<RawMessageRow[]>(
    `INSERT INTO chat_group_messages
       (group_id, sender_member_id, body, media_url, media_type, reply_to_id, mentioned_member_ids${poll ? ', poll' : location ? ', location' : ''})
     VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7::uuid[]${poll || location ? ', $8::jsonb' : ''})
     RETURNING *`,
    id,
    memberId,
    body?.trim() || null,
    mediaUrl || null,
    mediaType || null,
    replyToId || null,
    validatedMentions,
    ...(poll || location ? [JSON.stringify(poll ?? location)] : []),
  );

  // Bump last_message_at + unread counts for everyone except the sender.
  await prisma.$executeRawUnsafe(
    `UPDATE chat_groups SET last_message_at = NOW() WHERE id = $1::uuid`,
    id,
  );
  await prisma.$executeRawUnsafe(
    `UPDATE chat_group_members
     SET unread_count = unread_count + 1
     WHERE group_id = $1::uuid AND member_id <> $2::uuid AND left_at IS NULL`,
    id,
    memberId,
  );

  const hydrated = await hydrateSenders(req, inserted);
  const messageJsonPayload = messageJson(hydrated[0]);

  const io = (req.server as any).io;
  if (io) {
    io.to(`group:${id}`).emit('group:message:new', messageJsonPayload);
    // Send stronger mention pings to every explicitly-@'d member so their
    // client can distinguish "someone talked in a group" from "someone
    // called me out by name". Fires per user room even if they're not
    // currently in the group room.
    for (const mid of validatedMentions) {
      if (mid === memberId) continue; // never ping self
      io.to(`user:${mid}`).emit('group:mention', {
        groupId: id,
        messageId: messageJsonPayload.id,
        sender: messageJsonPayload.sender,
        body: messageJsonPayload.body,
      });
    }
    // Also alert offline members via their user room so their group list updates.
    const otherMembers = await prisma.$queryRawUnsafe<Array<{ member_id: string }>>(
      `SELECT member_id FROM chat_group_members WHERE group_id = $1::uuid AND member_id <> $2::uuid AND left_at IS NULL`,
      id,
      memberId,
    );
    for (const om of otherMembers) io.to(`user:${om.member_id}`).emit('group:bumped', { groupId: id });
  }

  // Push + in-app notifications for every non-sender group member. Skip
  // muted members from FCM (they still see the socket badge in real time
  // but no lockscreen ping). @mentions get a stronger "You were mentioned"
  // notification instead of the plain "new message" one.
  const senderName = hydrated[0].sender
    ? [hydrated[0].sender.first_name, hydrated[0].sender.last_name].filter(Boolean).join(' ') || 'Someone'
    : 'Someone';
  const groupNameRow = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    `SELECT name FROM chat_groups WHERE id = $1::uuid`,
    id,
  );
  const groupName = groupNameRow[0]?.name ?? 'Group';

  const preview =
    body?.trim()
      ? body.trim().length > 120
        ? `${body.trim().slice(0, 120)}…`
        : body.trim()
      : mediaType
        ? mediaLabel(mediaType)
        : 'sent a message';

  const otherMemberRows = await prisma.$queryRawUnsafe<Array<{ member_id: string }>>(
    `SELECT member_id FROM chat_group_members
     WHERE group_id = $1::uuid AND member_id <> $2::uuid AND left_at IS NULL`,
    id,
    memberId,
  );
  const otherMemberIds = otherMemberRows.map((r) => r.member_id);
  const mentionedIds = validatedMentions.filter((m) => m !== memberId);
  const nonMentionedIds = otherMemberIds.filter((m) => !mentionedIds.includes(m));

  const unmutedMentioned = await filterUnmutedMembers(req.server, id, mentionedIds);
  const unmutedOthers = await filterUnmutedMembers(req.server, id, nonMentionedIds);

  // /messages/group/[id] reads the `message` query param and jumps straight
  // to (and highlights) this exact message via the existing jumpToMessage().
  const groupActionUrl = `/messages/group/${id}?message=${messageJsonPayload.id}`;
  if (unmutedMentioned.length > 0) {
    void notifyMembers(req.server, {
      memberIds: unmutedMentioned,
      title: `${senderName} mentioned you in ${groupName}`,
      body: preview,
      type: 'group_mention',
      actionUrl: groupActionUrl,
      data: { groupId: id, messageId: messageJsonPayload.id },
    });
  }
  if (unmutedOthers.length > 0) {
    void notifyMembers(req.server, {
      memberIds: unmutedOthers,
      title: `${senderName} in ${groupName}`,
      body: preview,
      type: 'group_message',
      actionUrl: groupActionUrl,
      data: { groupId: id, messageId: messageJsonPayload.id },
    });
  }

  // Fire link-preview scraping after the response is sent so the HTTP round
  // trip isn't blocked by the fetch. Emits group:message:edited once done so
  // the client can update the bubble without polling.
  const messageId = messageJsonPayload.id;
  if (body?.trim() && !poll) {
    const urlMatch = body.trim().match(/https?:\/\/[^\s]+/);
    if (urlMatch) {
      setImmediate(async () => {
        try {
          const preview = await fetchLinkPreview(urlMatch[0]);
          if (!preview) return;
          await prisma.$executeRawUnsafe(
            `UPDATE chat_group_messages SET link_preview = $1::jsonb WHERE id = $2::uuid`,
            JSON.stringify(preview),
            messageId,
          );
          const updated = await prisma.$queryRawUnsafe<RawMessageRow[]>(
            `SELECT * FROM chat_group_messages WHERE id = $1::uuid`,
            messageId,
          );
          if (updated.length > 0) {
            const hydrated = await hydrateSenders(req, updated);
            const io = (req.server as any).io;
            if (io) io.to(`group:${id}`).emit('group:message:edited', messageJson(hydrated[0]));
          }
        } catch { /* non-fatal */ }
      });
    }
  }

  return ok(reply, messageJsonPayload);
}

export async function memberEditMessageHandler(req: FastifyRequest<{ Params: { id: string; messageId: string }; Body: { body: string } }>, reply: FastifyReply) {
  const { id, messageId } = req.params;
  const { body } = req.body;
  const memberId = (req as any).memberId as string;

  if (!body?.trim()) return fail(reply, 400, 'BAD_REQUEST', 'Body required.');

  const rows = await req.server.prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
  if (rows[0].poll) return fail(reply, 400, 'BAD_REQUEST', 'A poll cannot be edited.');
  if (rows[0].location) return fail(reply, 400, 'BAD_REQUEST', 'A location cannot be edited.');

  const check = canEditMessage({
    senderMemberId: rows[0].sender_member_id,
    requesterMemberId: memberId,
    createdAt: new Date(rows[0].created_at),
    deletedAt: rows[0].deleted_at ? new Date(rows[0].deleted_at) : null,
    now: new Date(),
  });
  if (!check.allowed) {
    const status = check.code === 'FORBIDDEN' ? 403 : 400;
    return fail(reply, status, check.code ?? 'FORBIDDEN', check.message ?? 'Cannot edit this message.');
  }

  const updated = await req.server.prisma.$queryRawUnsafe<RawMessageRow[]>(
    `UPDATE chat_group_messages SET body = $1, edited_at = NOW() WHERE id = $2::uuid RETURNING *`,
    body.trim(),
    messageId,
  );

  const hydrated = await hydrateSenders(req, updated);
  const payload = messageJson(hydrated[0]);

  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:message:edited', payload);

  return ok(reply, payload);
}

export async function memberDeleteMessageHandler(req: FastifyRequest<{ Params: { id: string; messageId: string }; Querystring: { forEveryone?: string } }>, reply: FastifyReply) {
  const { id, messageId } = req.params;
  const forEveryone = req.query.forEveryone === 'true';
  const memberId = (req as any).memberId as string;

  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const rows = await req.server.prisma.$queryRawUnsafe<Array<{ sender_member_id: string | null }>>(
    `SELECT sender_member_id FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
  if (forEveryone && rows[0].sender_member_id !== memberId) return fail(reply, 403, 'FORBIDDEN', 'Only the sender can delete for everyone.');

  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_group_messages
     SET deleted_at = NOW(),
         deleted_for_everyone = $3
     WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
    forEveryone,
  );

  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:message:deleted', { messageId, forEveryone });

  return ok(reply, { deleted: true, forEveryone });
}

// ── Raise Ticket from a message (member + admin) ────────────────────────────
//
// Reuses the existing HelpdeskTicket model/infra (backend/src/modules/
// helpdesk) rather than a parallel ticket system. The message row is always
// re-read from the DB inside the handler — ownership/authorization is never
// derived from the request body.

interface RaiseTicketBody {
  subject?: string;
  message?: string;
  priority?: string;
  preferredContact?: string;
}

type RawTicketSourceRow = {
  sender_member_id: string | null;
  sender_admin_id: string | null;
  body: string | null;
  media_type: string | null;
  is_system: boolean;
  deleted_at: Date | null;
};

function validateRaiseTicketBody(
  body: RaiseTicketBody | undefined,
): { subject: string; message: string; priority: string; preferredContact: string | null } | null {
  const subject = typeof body?.subject === 'string' ? body.subject.trim() : '';
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!subject || subject.length > 255 || !message) return null;
  const priority = ['low', 'medium', 'high'].includes(body?.priority ?? '') ? (body!.priority as string) : 'medium';
  const preferredContact = ['email', 'whatsapp', 'phone'].includes(body?.preferredContact ?? '')
    ? (body!.preferredContact as string)
    : null;
  return { subject, message, priority, preferredContact };
}

function ticketMessageSnapshot(row: RawTicketSourceRow): string | null {
  return row.body ?? (row.media_type ? `[${row.media_type}]` : null);
}

/** Member scope — the caller may only raise a ticket for their own message. */
export async function memberRaiseTicketHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string }; Body: RaiseTicketBody }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const memberId = (req as any).memberId as string;

  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const parsed = validateRaiseTicketBody(req.body);
  if (!parsed) return fail(reply, 400, 'BAD_REQUEST', 'Subject and message are required.');

  const rows = await req.server.prisma.$queryRawUnsafe<RawTicketSourceRow[]>(
    `SELECT sender_member_id, sender_admin_id, body, media_type, is_system, deleted_at
     FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');

  const check = canRaiseTicketForMessage({
    senderMemberId: rows[0].sender_member_id,
    senderAdminId: rows[0].sender_admin_id,
    requesterMemberId: memberId,
    isSystem: rows[0].is_system,
    deletedAt: rows[0].deleted_at,
    isAdminCaller: false,
  });
  if (!check.allowed) {
    const status = check.code === 'NOT_OWN_MESSAGE' ? 403 : 400;
    return fail(reply, status, check.code ?? 'FORBIDDEN', check.message ?? 'Cannot raise a ticket for this message.');
  }

  const existing = await req.server.prisma.helpdeskTicket.findFirst({
    where: { chatMessageId: messageId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true },
  });
  if (existing && isBlockingDuplicateStatus(existing.status)) {
    return fail(reply, 409, 'DUPLICATE_TICKET', 'A ticket has already been raised for this message.');
  }

  const member = await req.server.prisma.member.findUnique({
    where: { id: memberId },
    select: { firstName: true, lastName: true, email: true, phone: true },
  });
  if (!member) return fail(reply, 404, 'NOT_FOUND', 'Member not found.');

  const created = await req.server.prisma.helpdeskTicket.create({
    data: {
      memberId,
      name: [member.firstName, member.lastName].filter(Boolean).join(' ') || 'Member',
      email: member.email,
      phone: member.phone,
      subject: parsed.subject,
      message: parsed.message,
      priority: parsed.priority,
      preferredContact: parsed.preferredContact,
      chatGroupId: id,
      chatMessageId: messageId,
      chatMessageSenderId: memberId,
      chatMessageSnapshot: ticketMessageSnapshot(rows[0]),
      status: 'new',
    },
  });

  const io = (req.server as any).io;
  if (io) {
    io.to('admin').emit('admin:helpdesk_ticket', {
      ticketId: created.id,
      subject: created.subject,
      submitterName: created.name,
      createdAt: created.createdAt,
      source: 'chat_group',
    });
  }
  void createAdminNotification(req.server.prisma, {
    title: 'New Support Ticket (from Group Chat)',
    body: `${created.name}: ${created.subject}`,
    type: 'helpdesk_ticket',
    metadata: { ticketId: created.id },
  });

  return reply.status(201).send({ success: true, data: created, error: null });
}

/** Admin scope (Clerk) — may raise a ticket from any accessible message. */
export async function adminRaiseTicketHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string }; Body: RaiseTicketBody }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;

  const parsed = validateRaiseTicketBody(req.body);
  if (!parsed) return fail(reply, 400, 'BAD_REQUEST', 'Subject and message are required.');

  const rows = await req.server.prisma.$queryRawUnsafe<RawTicketSourceRow[]>(
    `SELECT sender_member_id, sender_admin_id, body, media_type, is_system, deleted_at
     FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');

  const check = canRaiseTicketForMessage({
    senderMemberId: rows[0].sender_member_id,
    senderAdminId: rows[0].sender_admin_id,
    requesterMemberId: '',
    isSystem: rows[0].is_system,
    deletedAt: rows[0].deleted_at,
    isAdminCaller: true,
  });
  if (!check.allowed) {
    return fail(reply, 400, check.code ?? 'BAD_REQUEST', check.message ?? 'Cannot raise a ticket for this message.');
  }

  const existing = await req.server.prisma.helpdeskTicket.findFirst({
    where: { chatMessageId: messageId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true },
  });
  if (existing && isBlockingDuplicateStatus(existing.status)) {
    return fail(reply, 409, 'DUPLICATE_TICKET', 'A ticket has already been raised for this message.');
  }

  // Resolve the acting admin (Clerk-authed caller) for `raisedByAdminId`.
  const clerkId = req.user as string | undefined;
  const actingAdmin = clerkId
    ? await req.server.prisma.admin.findUnique({
        where: { clerkId },
        select: { id: true, fullName: true, email: true },
      })
    : null;

  // Ticket "name"/"email" identify who the ticket is ABOUT (the flagged
  // message's sender), not who filed it — the acting admin is tracked
  // separately via raisedByAdminId.
  let senderName = 'Group message';
  let senderEmail = actingAdmin?.email ?? 'support@internal';
  let senderPhone: string | null = null;
  if (rows[0].sender_member_id) {
    const senderMember = await req.server.prisma.member.findUnique({
      where: { id: rows[0].sender_member_id },
      select: { firstName: true, lastName: true, email: true, phone: true },
    });
    if (senderMember) {
      senderName = [senderMember.firstName, senderMember.lastName].filter(Boolean).join(' ') || 'Member';
      senderEmail = senderMember.email;
      senderPhone = senderMember.phone;
    }
  } else if (rows[0].sender_admin_id) {
    const senderAdmin = await req.server.prisma.admin.findUnique({
      where: { id: rows[0].sender_admin_id },
      select: { fullName: true, email: true },
    });
    if (senderAdmin) {
      senderName = senderAdmin.fullName || senderAdmin.email;
      senderEmail = senderAdmin.email;
    }
  }

  const created = await req.server.prisma.helpdeskTicket.create({
    data: {
      name: senderName,
      email: senderEmail,
      phone: senderPhone,
      subject: parsed.subject,
      message: parsed.message,
      priority: parsed.priority,
      preferredContact: parsed.preferredContact,
      chatGroupId: id,
      chatMessageId: messageId,
      chatMessageSenderId: rows[0].sender_member_id,
      chatMessageSnapshot: ticketMessageSnapshot(rows[0]),
      raisedByAdminId: actingAdmin?.id ?? null,
      status: 'new',
    },
  });

  return reply.status(201).send({ success: true, data: created, error: null });
}

/**
 * Admin scope (Clerk) — read-only recent messages for a group, so an admin
 * can pick a message to raise a ticket from. Admin panel has no live group-
 * chat viewer; this is a minimal reader, not a parity port of the member
 * chat screen. No membership check — Clerk auth already gates admin access.
 */
export async function adminListGroupMessagesHandler(
  req: FastifyRequest<{ Params: { id: string }; Querystring: { before?: string; limit?: string } }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const before = req.query.before ? new Date(req.query.before) : null;

  const rows = await req.server.prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages
     WHERE group_id = $1::uuid
       AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
     ORDER BY created_at DESC
     LIMIT $3`,
    id,
    before,
    limit,
  );

  const hydrated = await hydrateSenders(req, rows.reverse());
  // sentByMe lets the admin chat offer Edit only on the caller's own messages.
  const adminId = req.adminId ?? null;
  return ok(
    reply,
    hydrated.map((m) => ({ ...messageJson(m), sentByMe: !!adminId && m.sender_admin_id === adminId })),
  );
}

export async function memberToggleReactionHandler(req: FastifyRequest<{ Params: { id: string; messageId: string }; Body: { emoji: string } }>, reply: FastifyReply) {
  const { id, messageId } = req.params;
  const { emoji } = req.body;
  const memberId = (req as any).memberId as string;

  if (!emoji || emoji.length > 8) return fail(reply, 400, 'BAD_REQUEST', 'Invalid emoji.');
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  // Toggle: if the reaction exists, remove it; else add it.
  const existing = await req.server.prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM chat_group_reactions
     WHERE message_id = $1::uuid AND member_id = $2::uuid AND emoji = $3`,
    messageId,
    memberId,
    emoji,
  );

  let added: boolean;
  if (existing.length > 0) {
    await req.server.prisma.$executeRawUnsafe(
      `DELETE FROM chat_group_reactions WHERE id = $1::uuid`,
      existing[0].id,
    );
    added = false;
  } else {
    await req.server.prisma.$executeRawUnsafe(
      `INSERT INTO chat_group_reactions (message_id, member_id, emoji) VALUES ($1::uuid, $2::uuid, $3)`,
      messageId,
      memberId,
      emoji,
    );
    added = true;
  }

  // Fetch reactor's display name + avatar so the client can render the
  // "who reacted" sheet without a second round-trip.
  let memberName: string | null = null;
  let profilePhotoUrl: string | null = null;
  try {
    const rows = await req.server.prisma.$queryRawUnsafe<
      Array<{ first_name: string | null; last_name: string | null; profile_photo_url: string | null }>
    >(
      `SELECT first_name, last_name, profile_photo_url FROM members WHERE id = $1::uuid`,
      memberId,
    );
    if (rows[0]) {
      memberName = [rows[0].first_name, rows[0].last_name].filter(Boolean).join(' ') || null;
      profilePhotoUrl = rows[0].profile_photo_url;
    }
  } catch {
    // Best-effort — socket payload still fires with just memberId.
  }

  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:reaction', {
    messageId,
    memberId,
    memberName,
    profilePhotoUrl,
    emoji,
    added,
  });

  return ok(reply, { added, emoji });
}

/**
 * POST /api/chat-groups/:id/messages/:messageId/vote { optionIds } — replaces
 * the member's answer to a poll; an empty list withdraws it. Allowed in
 * announcement-only groups, like reactions. Everyone in the room gets the new
 * result as `group:poll`.
 */
export async function memberVotePollHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string }; Body: { optionIds?: unknown } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const memberId = (req as any).memberId as string;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const result = await req.server.prisma.$transaction(async (tx) => {
    // The row lock makes a member's quick repeat votes apply one after another.
    const rows = await tx.$queryRawUnsafe<Array<{ poll: ChatPoll | null }>>(
      `SELECT m.poll
       FROM chat_group_messages m
       JOIN chat_groups g ON g.id = m.group_id AND g.is_deleted = false
       WHERE m.id = $1::uuid AND m.group_id = $2::uuid
         AND m.deleted_at IS NULL AND m.deleted_for_everyone = false
       FOR NO KEY UPDATE OF m`,
      messageId,
      id,
    );
    const poll = rows[0]?.poll;
    if (!poll) return { status: 404, code: 'NOT_FOUND', message: 'This poll is no longer available.' } as const;
    const vote = parsePollVote(poll, req.body?.optionIds);
    if (!vote.ok) return { status: 400, code: 'BAD_REQUEST', message: vote.message } as const;

    await tx.$executeRawUnsafe(
      `DELETE FROM chat_group_poll_votes
       WHERE message_id = $1::uuid AND member_id = $2::uuid AND option_id <> ALL($3::text[])`,
      messageId,
      memberId,
      vote.value,
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO chat_group_poll_votes (message_id, member_id, option_id)
       SELECT $1::uuid, $2::uuid, UNNEST($3::text[])
       ON CONFLICT DO NOTHING`,
      messageId,
      memberId,
      vote.value,
    );
    const votes = await loadPollVotes(tx, [messageId]);
    return { poll: pollJson(poll, votes.get(messageId) ?? []) };
  });
  if (!('poll' in result)) return fail(reply, result.status, result.code, result.message);

  const payload = { groupId: id, messageId, poll: result.poll };
  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:poll', payload);
  return ok(reply, payload);
}

export async function memberMarkReadHandler(req: FastifyRequest<{ Params: { id: string }; Body: { messageId: string } }>, reply: FastifyReply) {
  const { id } = req.params;
  const { messageId } = req.body;
  const memberId = (req as any).memberId as string;

  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  // Every message up to and including the target is marked read. Matches WhatsApp semantics — opening a chat
  // reads everything up to (and including) the latest visible message.
  const target = await req.server.prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  if (target.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');

  // Insert reads for every message in this group up to and including
  // the target that the member hasn't already read AND that they didn't
  // send themselves. The timestamp is compared inside SQL: a JS Date drops
  // microseconds, which left the newest message itself out.
  const inserted = await req.server.prisma.$queryRawUnsafe<Array<{ message_id: string }>>(
    `INSERT INTO chat_group_message_reads (message_id, member_id)
     SELECT m.id, $2::uuid
     FROM chat_group_messages m
     WHERE m.group_id = $1::uuid
       AND m.created_at <= (SELECT t.created_at FROM chat_group_messages t WHERE t.id = $3::uuid)
       AND (m.sender_member_id IS NULL OR m.sender_member_id <> $2::uuid)
       AND NOT EXISTS (
         SELECT 1 FROM chat_group_message_reads r
         WHERE r.message_id = m.id AND r.member_id = $2::uuid
       )
     ON CONFLICT DO NOTHING
     RETURNING message_id`,
    id,
    memberId,
    messageId,
  );

  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_group_members
     SET unread_count = 0,
         last_read_message_id = $3::uuid,
         last_read_at = NOW()
     WHERE group_id = $1::uuid AND member_id = $2::uuid`,
    id,
    memberId,
    messageId,
  );

  const io = (req.server as any).io;
  if (io && inserted.length > 0) {
    // Emit one event per newly-read message so every sender's client can
    // update per-message tick state. Batching to a single array keeps
    // the payload compact even when catching up from a large unread.
    io.to(`group:${id}`).emit('group:read', {
      groupId: id,
      memberId,
      messageIds: inserted.map((r) => r.message_id),
      upToMessageId: messageId,
    });
  }

  return ok(reply, { marked: true, count: inserted.length });
}

export async function memberSearchMessagesHandler(req: FastifyRequest<{ Params: { id: string }; Querystring: { q?: string; limit?: string } }>, reply: FastifyReply) {
  const { id } = req.params;
  const q = req.query.q?.trim();
  if (!q) return ok(reply, []);
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

  const rows = await req.server.prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages
     WHERE group_id = $1::uuid
       AND deleted_for_everyone = false
       AND body ILIKE $2
     ORDER BY created_at DESC
     LIMIT $3`,
    id,
    `%${q}%`,
    limit,
  );

  const hydrated = await hydrateSenders(req, rows);
  return ok(reply, hydrated.map(messageJson));
}

export async function memberLeaveGroupHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const { id } = req.params;
  const memberId = (req as any).memberId as string;

  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_group_members SET left_at = NOW()
     WHERE group_id = $1::uuid AND member_id = $2::uuid AND left_at IS NULL`,
    id,
    memberId,
  );

  await endGroupLiveLocations(req.server.prisma, id, memberId);
  const io = (req.server as any).io;
  if (io) {
    io.in(`user:${memberId}`).socketsLeave(`group:${id}`);
    io.to(`group:${id}`).emit('group:member_removed', { groupId: id, memberId });
  }

  return ok(reply, { left: true });
}

/**
 * Presence snapshot for every active member of a group. Data comes from
 * the in-memory Map in plugins/socket.ts (kept fresh by Socket.IO
 * lifecycle events). Real-time updates flow via the presence:update
 * socket broadcast — this endpoint is the initial hydration.
 */
export async function memberGetGroupPresenceHandler(
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const memberRows = await req.server.prisma.$queryRawUnsafe<Array<{ member_id: string }>>(
    `SELECT member_id FROM chat_group_members WHERE group_id = $1::uuid AND left_at IS NULL`,
    id,
  );
  const memberIds = memberRows.map((r) => r.member_id);
  return ok(reply, await getPresenceBulkWithDb(req.server.prisma, memberIds));
}

// ── Forward, pin, star, mute (WhatsApp-parity Phase 5, 2026-08-06) ─────────

interface ForwardMessageBody {
  toGroupIds: string[];
  /** Multi-select bulk forward — overrides the single :messageId param when provided. */
  messageIds?: string[];
}

export async function memberForwardMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string }; Body: ForwardMessageBody }>,
  reply: FastifyReply,
) {
  const { id, messageId: paramMessageId } = req.params;
  const { toGroupIds, messageIds: bodyMessageIds } = req.body;
  const memberId = (req as any).memberId as string;

  if (!Array.isArray(toGroupIds) || toGroupIds.length === 0) {
    return fail(reply, 400, 'BAD_REQUEST', 'toGroupIds required.');
  }
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const prisma = req.server.prisma;

  // Accept either single-message (backward-compat) or multi-select bulk.
  const sourceIds = Array.isArray(bodyMessageIds) && bodyMessageIds.length > 0
    ? bodyMessageIds
    : [paramMessageId];

  // Load the source messages. Silently skip deleted-for-everyone ones.
  const source = await prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages
     WHERE id = ANY($1::uuid[]) AND group_id = $2::uuid`,
    sourceIds,
    id,
  );
  const validSources = source.filter((s) => !s.deleted_for_everyone);
  if (validSources.length === 0) return fail(reply, 404, 'NOT_FOUND', 'No forwardable messages found.');
  // Only the sender decides who can follow them live.
  if (validSources.some((s) => s.location?.kind === 'live')) {
    return fail(reply, 400, 'BAD_REQUEST', 'A live location cannot be forwarded.');
  }

  // Filter targets to groups the caller is actually a member of. Silently
  // drops anything they don't have access to — matches WhatsApp behaviour
  // (you can't forward to a group you aren't in).
  const validTargets = await prisma.$queryRawUnsafe<Array<{ group_id: string; announcement_only: boolean; role: string }>>(
    `SELECT cgm.group_id, g.announcement_only, cgm.role
     FROM chat_group_members cgm
     JOIN chat_groups g ON g.id = cgm.group_id AND g.is_deleted = false
     WHERE cgm.member_id = $1::uuid AND cgm.left_at IS NULL
       AND cgm.group_id = ANY($2::uuid[])`,
    memberId,
    toGroupIds,
  );
  // In announcement-only groups, only role='admin' can forward INTO them.
  const eligible = validTargets.filter((t) => !t.announcement_only || t.role === 'admin');
  if (eligible.length === 0) return fail(reply, 403, 'FORBIDDEN', 'No eligible target groups.');

  const insertedIds: Array<{ groupId: string; messageId: string }> = [];
  for (const t of eligible) {
    for (const src of validSources) {
    const rows = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `INSERT INTO chat_group_messages
         (group_id, sender_member_id, body, media_url, media_type, forwarded_from_message_id${src.poll ? ', poll' : src.location ? ', location' : ''})
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid${src.poll || src.location ? ', $7::jsonb' : ''})
       RETURNING id`,
      t.group_id,
      memberId,
      src.body,
      src.media_url,
      src.media_type,
      src.id,
      // A forwarded poll is a new poll: same question, no votes.
      ...(src.poll || src.location ? [JSON.stringify(src.poll ?? src.location)] : []),
    );
    if (rows[0]) {
      insertedIds.push({ groupId: t.group_id, messageId: rows[0].id });
      await prisma.$executeRawUnsafe(
        `UPDATE chat_groups SET last_message_at = NOW() WHERE id = $1::uuid`,
        t.group_id,
      );
      await prisma.$executeRawUnsafe(
        `UPDATE chat_group_members
         SET unread_count = unread_count + 1
         WHERE group_id = $1::uuid AND member_id <> $2::uuid AND left_at IS NULL`,
        t.group_id,
        memberId,
      );
    }
    } // end for src of validSources
  }

  const io = (req.server as any).io;
  if (io) {
    // Fan-out socket ping so target group members refresh their list.
    for (const inserted of insertedIds) {
      io.to(`group:${inserted.groupId}`).emit('group:message:new', { forwardedMessageId: inserted.messageId });
      // Non-sender members in each target group get a group:bumped ping.
      const others = await prisma.$queryRawUnsafe<Array<{ member_id: string }>>(
        `SELECT member_id FROM chat_group_members WHERE group_id = $1::uuid AND member_id <> $2::uuid AND left_at IS NULL`,
        inserted.groupId,
        memberId,
      );
      for (const om of others) io.to(`user:${om.member_id}`).emit('group:bumped', { groupId: inserted.groupId });
    }
  }

  return ok(reply, { forwardedTo: insertedIds.map((i) => i.groupId), count: insertedIds.length });
}

interface MuteGroupBody {
  /** ISO timestamp. Null / undefined = unmute. */
  until: string | null;
}

export async function memberMuteGroupHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: MuteGroupBody }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  const memberId = (req as any).memberId as string;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const until = req.body.until ? new Date(req.body.until) : null;
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_group_members
     SET muted_until = $3::timestamptz
     WHERE group_id = $1::uuid AND member_id = $2::uuid`,
    id,
    memberId,
    until,
  );
  return ok(reply, { mutedUntil: until });
}

export async function memberStarMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const memberId = (req as any).memberId as string;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  await req.server.prisma.$executeRawUnsafe(
    `INSERT INTO chat_group_starred_messages (member_id, message_id)
     VALUES ($1::uuid, $2::uuid)
     ON CONFLICT (member_id, message_id) DO NOTHING`,
    memberId,
    messageId,
  );
  return ok(reply, { starred: true });
}

export async function memberUnstarMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const memberId = (req as any).memberId as string;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  await req.server.prisma.$executeRawUnsafe(
    `DELETE FROM chat_group_starred_messages
     WHERE member_id = $1::uuid AND message_id = $2::uuid`,
    memberId,
    messageId,
  );
  return ok(reply, { starred: false });
}

/**
 * Global "Starred messages" across all groups the member is in. Mirrors
 * WhatsApp's "Starred messages" screen (Settings → Starred). Newest first.
 */
export async function memberListStarredHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = (req as any).memberId as string;
  try {
    const rows = await req.server.prisma.$queryRawUnsafe<
      Array<RawMessageRow & { starred_at: Date; group_name: string; group_id_out: string }>
    >(
      `SELECT m.*, s.starred_at, g.name AS group_name, g.id AS group_id_out
       FROM chat_group_starred_messages s
       JOIN chat_group_messages m ON m.id = s.message_id
       JOIN chat_groups g ON g.id = m.group_id
       WHERE s.member_id = $1::uuid
         AND m.deleted_for_everyone = false
         AND g.is_deleted = false
         AND EXISTS (
           SELECT 1 FROM chat_group_members cgm
           WHERE cgm.group_id = g.id AND cgm.member_id = $1::uuid AND cgm.left_at IS NULL
         )
       ORDER BY s.starred_at DESC
       LIMIT 200`,
      memberId,
    );

    const hydrated = await hydrateSenders(req, rows);
    return ok(
      reply,
      hydrated.map((h, i) => ({
        ...messageJson(h),
        starredAt: rows[i].starred_at,
        groupName: rows[i].group_name,
        groupId: rows[i].group_id_out,
      })),
    );
  } catch (err) {
    req.log.error({ err }, 'list chat group starred messages failed');
    return fail(reply, 503, 'SERVER_ERROR', 'Could not load starred messages. Please try again.');
  }
}

export async function adminPinMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const admin = await req.server.prisma.admin.findFirst({
    where: { clerkId: (req as any).user },
    select: { id: true },
  });

  const rows = await req.server.prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `UPDATE chat_group_messages
     SET is_pinned = true,
         pinned_at = NOW(),
         pinned_by_admin_id = $3::uuid
     WHERE id = $1::uuid AND group_id = $2::uuid AND deleted_for_everyone = false
     RETURNING id`,
    messageId,
    id,
    admin?.id ?? null,
  );
  if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');

  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:pinned', { groupId: id, messageId, pinned: true });
  return ok(reply, { pinned: true });
}

export async function adminUnpinMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_group_messages
     SET is_pinned = false,
         pinned_at = NULL,
         pinned_by_admin_id = NULL
     WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:pinned', { groupId: id, messageId, pinned: false });
  return ok(reply, { pinned: false });
}

/**
 * Members-visible list of currently-pinned messages for a group. Newest
 * pin first — matches WhatsApp's "1 pinned" strip.
 */
export async function memberListPinnedHandler(
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const rows = await req.server.prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages
     WHERE group_id = $1::uuid AND is_pinned = true AND deleted_for_everyone = false
     ORDER BY pinned_at DESC
     LIMIT 20`,
    id,
  );
  const hydrated = await hydrateSenders(req, rows);
  return ok(reply, hydrated.map(messageJson));
}

export async function memberPinMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const rows = await req.server.prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `UPDATE chat_group_messages
     SET is_pinned = true, pinned_at = NOW()
     WHERE id = $1::uuid AND group_id = $2::uuid AND deleted_for_everyone = false
     RETURNING id`,
    messageId,
    id,
  );
  if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');

  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:pinned', { groupId: id, messageId, pinned: true });
  return ok(reply, { pinned: true });
}

export async function memberUnpinMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_group_messages
     SET is_pinned = false, pinned_at = NULL
     WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:pinned', { groupId: id, messageId, pinned: false });
  return ok(reply, { pinned: false });
}

type MessageInfoPersonRow = {
  member_id: string;
  first_name: string | null;
  last_name: string | null;
  profile_photo_url: string | null;
};
type MessageInfoReadRow = MessageInfoPersonRow & { read_at: Date };

const messageInfoPerson = (r: MessageInfoPersonRow) => ({
  memberId: r.member_id,
  name: [r.first_name, r.last_name].filter(Boolean).join(' ') || 'Member',
  firstName: r.first_name,
  lastName: r.last_name,
  profilePhotoUrl: r.profile_photo_url,
});

/**
 * Message Info for one group message: sender, times, who has read it and who
 * has not. The sender is in neither list. `notReadBy` holds current members
 * who were already in the group when the message was sent.
 * Null when the message is not in this group.
 */
async function loadGroupMessageInfo(req: FastifyRequest, groupId: string, messageId: string) {
  const prisma = req.server.prisma;
  const found = await prisma.$queryRawUnsafe<Array<{
    created_at: Date;
    edited_at: Date | null;
    sender_first: string | null;
    sender_last: string | null;
    sender_member_id: string | null;
    admin_name: string | null;
  }>>(
    `SELECT msg.created_at, msg.edited_at, msg.sender_member_id,
            m.first_name AS sender_first, m.last_name AS sender_last, a.full_name AS admin_name
     FROM chat_group_messages msg
     LEFT JOIN members m ON m.id = msg.sender_member_id
     LEFT JOIN admins a ON a.id = msg.sender_admin_id
     WHERE msg.id = $1::uuid AND msg.group_id = $2::uuid`,
    messageId,
    groupId,
  );
  if (found.length === 0) return null;
  const msg = found[0];

  const [read, notRead] = await Promise.all([
    prisma.$queryRawUnsafe<MessageInfoReadRow[]>(
      `SELECT r.member_id, r.read_at, m.first_name, m.last_name, m.profile_photo_url
       FROM chat_group_message_reads r
       JOIN chat_group_messages msg ON msg.id = r.message_id
       JOIN members m ON m.id = r.member_id
       WHERE r.message_id = $1::uuid
         AND r.member_id IS DISTINCT FROM msg.sender_member_id
       ORDER BY r.read_at DESC`,
      messageId,
    ),
    prisma.$queryRawUnsafe<MessageInfoPersonRow[]>(
      `SELECT cgm.member_id, m.first_name, m.last_name, m.profile_photo_url
       FROM chat_group_members cgm
       JOIN chat_group_messages msg ON msg.id = $1::uuid
       JOIN members m ON m.id = cgm.member_id
       WHERE cgm.group_id = $2::uuid
         AND cgm.left_at IS NULL
         AND cgm.joined_at <= msg.created_at
         AND cgm.member_id IS DISTINCT FROM msg.sender_member_id
         AND NOT EXISTS (
           SELECT 1 FROM chat_group_message_reads r
           WHERE r.message_id = msg.id AND r.member_id = cgm.member_id
         )
       ORDER BY m.first_name ASC, m.last_name ASC`,
      messageId,
      groupId,
    ),
  ]);

  return {
    messageId,
    sentAt: msg.created_at,
    editedAt: msg.edited_at,
    senderName: msg.sender_member_id
      ? [msg.sender_first, msg.sender_last].filter(Boolean).join(' ') || 'Member'
      : msg.admin_name ?? 'TBT Team',
    readByCount: read.length,
    readBy: read.map((r) => ({ ...messageInfoPerson(r), readAt: r.read_at })),
    notReadByCount: notRead.length,
    notReadBy: notRead.map(messageInfoPerson),
  };
}

export async function memberMessageInfoHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const info = await loadGroupMessageInfo(req, id, messageId);
  if (!info) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
  return ok(reply, info);
}

interface SetAnnouncementOnlyBody {
  announcementOnly: boolean;
}

export async function adminSetAnnouncementOnlyHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: SetAnnouncementOnlyBody }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  const { announcementOnly } = req.body;
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_groups SET announcement_only = $2, updated_at = NOW() WHERE id = $1::uuid`,
    id,
    !!announcementOnly,
  );
  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:updated', { groupId: id, announcementOnly: !!announcementOnly });
  return ok(reply, { announcementOnly: !!announcementOnly });
}

// ── F-18: Set disappearing messages duration ──────────────────────────────────

interface SetDisappearingBody { durationSeconds: number | null; }

export async function adminSetDisappearingHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: SetDisappearingBody }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  const { durationSeconds } = req.body;
  const dur = durationSeconds === null || Number(durationSeconds) <= 0 ? null : Number(durationSeconds);
  await req.server.prisma.$executeRawUnsafe(
    `UPDATE chat_groups SET disappearing_duration_seconds = $2, updated_at = NOW() WHERE id = $1::uuid`,
    id,
    dur,
  );
  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:updated', { groupId: id, disappearingDurationSeconds: dur });
  return ok(reply, { disappearingDurationSeconds: dur });
}

/** Longest time limit a group admin may set: one year. */
const MAX_DISAPPEARING_SECONDS = 365 * 86_400;

/** The same setting from the member app. Only a member who is an admin of this group may change it. */
export async function memberSetDisappearingHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: SetDisappearingBody }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  const raw = req.body?.durationSeconds;
  if (raw !== null && !(Number.isInteger(raw) && Number(raw) >= 60 && Number(raw) <= MAX_DISAPPEARING_SECONDS)) {
    return fail(reply, 400, 'BAD_REQUEST', 'Choose how long messages stay, or turn this off.');
  }
  const rows = await req.server.prisma.$queryRawUnsafe<Array<{ role: string }>>(
    `SELECT role FROM chat_group_members
     WHERE group_id = $1::uuid AND member_id = $2::uuid AND left_at IS NULL
     LIMIT 1`,
    id,
    (req as any).memberId,
  );
  if (!rows.length) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");
  if (rows[0].role !== 'admin') return fail(reply, 403, 'FORBIDDEN', 'Only group admins can change this.');
  return adminSetDisappearingHandler(req, reply);
}

// ── F-15: Group media gallery ────────────────────────────────────────────────

export async function memberListGroupMediaHandler(
  req: FastifyRequest<{
    Params: { id: string };
    Querystring: { type?: string; limit?: string; before?: string };
  }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  if (!(await requireMemberOfGroup(req, id))) return fail(reply, 403, 'FORBIDDEN', "You aren't in this group.");

  const { type, before, limit: limitStr } = req.query;
  const limit = Math.min(50, Math.max(1, Number(limitStr) || 20));
  const beforeDate = before ? new Date(before) : null;

  const allTypes = ['image', 'video', 'document', 'audio'];
  const typeFilter = type && allTypes.includes(type) ? [type] : allTypes;

  const rows = await req.server.prisma.$queryRawUnsafe<
    Array<{
      id: string;
      media_url: string;
      media_type: string;
      created_at: Date;
      sender_member_id: string | null;
    }>
  >(
    `SELECT id, media_url, media_type, created_at, sender_member_id
     FROM chat_group_messages
     WHERE group_id = $1::uuid
       AND media_url IS NOT NULL
       AND media_type = ANY($2::text[])
       AND deleted_at IS NULL
       AND deleted_for_everyone = false
       AND ($3::timestamptz IS NULL OR created_at < $3::timestamptz)
     ORDER BY created_at DESC
     LIMIT $4`,
    id,
    typeFilter,
    beforeDate,
    limit,
  );

  return ok(reply, rows.map((r) => ({
    id: r.id,
    mediaUrl: r.media_url,
    mediaType: r.media_type,
    createdAt: r.created_at,
    senderMemberId: r.sender_member_id,
  })));
}

// ── Helpers ─────────────────────────────────────────────────────────────────

// ── Admin post (used by scheduled messages) ────────────────────────────────

/**
 * Post a text message into a group as an admin, with the same side effects
 * as a member's send: unread counts, `group:message:new` / `group:bumped`
 * socket events and push + in-app notifications (muted members skipped).
 * Admins may post even in announcement-only groups. Returns the message id.
 */
export async function postAdminGroupMessage(
  server: FastifyInstance,
  args: {
    groupId: string;
    adminId: string | null;
    body: string;
    mediaUrl?: string | null;
    mediaType?: string | null;
    replyToId?: string | null;
    /** Set when the admin forwards an existing message. */
    forwardedFromMessageId?: string | null;
    /** A poll; `body` is ignored. */
    poll?: ChatPoll | null;
    /** A location; `body` is ignored. */
    location?: ChatLocation | null;
  },
): Promise<string> {
  const { groupId, adminId, poll, location } = args;
  const body = poll ? pollBody(poll) : location ? locationBody(location) : args.body.trim();
  const mediaUrl = args.mediaUrl || null;
  const mediaType = mediaUrl ? args.mediaType || 'document' : null;
  const prisma = server.prisma;
  const req = { server } as unknown as FastifyRequest;

  const inserted = await prisma.$queryRawUnsafe<RawMessageRow[]>(
    `INSERT INTO chat_group_messages
       (group_id, sender_admin_id, body, media_url, media_type, reply_to_id, forwarded_from_message_id${poll ? ', poll' : location ? ', location' : ''})
     VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7::uuid${poll || location ? ', $8::jsonb' : ''})
     RETURNING *`,
    groupId,
    adminId,
    body || null,
    mediaUrl,
    mediaType,
    args.replyToId || null,
    args.forwardedFromMessageId || null,
    ...(poll || location ? [JSON.stringify(poll ?? location)] : []),
  );
  await prisma.$executeRawUnsafe(`UPDATE chat_groups SET last_message_at = NOW() WHERE id = $1::uuid`, groupId);
  await prisma.$executeRawUnsafe(
    `UPDATE chat_group_members SET unread_count = unread_count + 1
     WHERE group_id = $1::uuid AND left_at IS NULL`,
    groupId,
  );

  const hydrated = await hydrateSenders(req, inserted);
  const payload = messageJson(hydrated[0]);

  const memberRows = await prisma.$queryRawUnsafe<Array<{ member_id: string }>>(
    `SELECT member_id FROM chat_group_members WHERE group_id = $1::uuid AND left_at IS NULL`,
    groupId,
  );
  const memberIds = memberRows.map((r) => r.member_id);

  const io = (server as any).io;
  if (io) {
    io.to(`group:${groupId}`).emit('group:message:new', payload);
    for (const mid of memberIds) io.to(`user:${mid}`).emit('group:bumped', { groupId });
  }

  const groupNameRow = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    `SELECT name FROM chat_groups WHERE id = $1::uuid`,
    groupId,
  );
  const groupName = groupNameRow[0]?.name ?? 'Group';
  const senderName = hydrated[0].sender?.first_name || 'TBT Admin';
  const preview = body
    ? body.length > 120 ? `${body.slice(0, 120)}…` : body
    : mediaType ? mediaLabel(mediaType) : 'sent a message';
  const unmuted = await filterUnmutedMembers(server, groupId, memberIds);
  if (unmuted.length > 0) {
    void notifyMembers(server, {
      memberIds: unmuted,
      title: `${senderName} in ${groupName}`,
      body: preview,
      type: 'group_message',
      actionUrl: `/messages/group/${groupId}?message=${payload.id}`,
      data: { groupId, messageId: payload.id },
    });
  }
  return payload.id;
}

/**
 * POST /api/chat-groups/admin/:id/messages — an admin posts into a group
 * directly (text, an attachment, or both; optionally as a reply), with the
 * same unread counts, live socket events and push notifications a member's
 * message gets. Admins may post in announcement-only groups.
 */
export async function adminSendMessageHandler(
  req: FastifyRequest<{ Params: { id: string }; Body: SendMessageBody }>,
  reply: FastifyReply,
) {
  const { id } = req.params;
  const { body, mediaUrl, mediaType, replyToId } = req.body ?? {};
  const { poll, error: pollError } = pollFromBody(req.body);
  if (pollError) return fail(reply, 400, 'BAD_REQUEST', pollError);
  const { location, error: locationError } = locationFromBody(req.body);
  if (locationError) return fail(reply, 400, 'BAD_REQUEST', locationError);
  if (!poll && !location && !body?.trim() && !mediaUrl) return fail(reply, 400, 'BAD_REQUEST', 'Message body or media required.');
  if (body && body.length > 5000) return fail(reply, 400, 'BAD_REQUEST', 'Message body too long.');
  if (mediaType && !['image', 'video', 'audio', 'document'].includes(mediaType)) {
    return fail(reply, 400, 'BAD_REQUEST', 'Unsupported media type.');
  }

  const prisma = req.server.prisma;
  const groups = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM chat_groups WHERE id = $1::uuid AND is_deleted = false`,
    id,
  );
  if (groups.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Group not found.');
  if (replyToId) {
    const parent = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid`,
      replyToId,
      id,
    );
    if (parent.length === 0) return fail(reply, 400, 'BAD_REQUEST', 'The message you are replying to is not in this group.');
  }

  // Set by fastify.authenticate (the caller is always an active admin).
  const adminId = req.adminId ?? null;
  const messageId = await postAdminGroupMessage(req.server, {
    groupId: id,
    adminId,
    body: body ?? '',
    mediaUrl,
    mediaType,
    replyToId,
    poll,
    location,
  });
  const rows = await prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages WHERE id = $1::uuid`,
    messageId,
  );
  const hydrated = await hydrateSenders(req, rows);
  return ok(reply, messageJson(hydrated[0]));
}

function groupToJson(g: RawGroupRow) {
  return {
    id: g.id,
    name: g.name,
    avatarUrl: g.avatar_url,
    description: g.description,
    createdAt: g.created_at,
    updatedAt: g.updated_at,
    lastMessageAt: g.last_message_at,
    announcementOnly: (g as any).announcement_only ?? false,
    disappearingDurationSeconds: (g as any).disappearing_duration_seconds ?? null,
  };
}

// ── Admin message actions (hover menu in the admin group chat) ──────────────

/**
 * PUT /api/chat-groups/admin/:id/messages/:messageId — an admin edits a
 * message they posted, under the same 5-minute window members have.
 */
export async function adminEditMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string }; Body: { body?: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const body = req.body?.body?.trim();
  if (!body) return fail(reply, 400, 'BAD_REQUEST', 'Body required.');
  if (body.length > 5000) return fail(reply, 400, 'BAD_REQUEST', 'Message body too long.');
  const adminId = req.adminId;
  if (!adminId) return fail(reply, 403, 'FORBIDDEN', 'Only the sender can edit.');

  const rows = await req.server.prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
  if (rows[0].poll) return fail(reply, 400, 'BAD_REQUEST', 'A poll cannot be edited.');
  if (rows[0].location) return fail(reply, 400, 'BAD_REQUEST', 'A location cannot be edited.');
  const check = canEditMessage({
    senderMemberId: rows[0].sender_admin_id,
    requesterMemberId: adminId,
    createdAt: new Date(rows[0].created_at),
    deletedAt: rows[0].deleted_at ? new Date(rows[0].deleted_at) : null,
    now: new Date(),
  });
  if (!check.allowed) {
    return fail(reply, check.code === 'FORBIDDEN' ? 403 : 400, check.code ?? 'FORBIDDEN', check.message ?? 'Cannot edit this message.');
  }

  const updated = await req.server.prisma.$queryRawUnsafe<RawMessageRow[]>(
    `UPDATE chat_group_messages SET body = $1, edited_at = NOW() WHERE id = $2::uuid RETURNING *`,
    body,
    messageId,
  );
  const hydrated = await hydrateSenders(req, updated);
  const payload = messageJson(hydrated[0]);
  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:message:edited', payload);
  return ok(reply, payload);
}

/**
 * DELETE /api/chat-groups/admin/:id/messages/:messageId — moderation: an
 * admin removes any message for everyone in the group.
 */
export async function adminDeleteMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const rows = await req.server.prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `UPDATE chat_group_messages
     SET deleted_at = COALESCE(deleted_at, NOW()),
         deleted_for_everyone = true,
         is_pinned = false,
         pinned_at = NULL
     WHERE id = $1::uuid AND group_id = $2::uuid
     RETURNING id`,
    messageId,
    id,
  );
  if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
  const io = (req.server as any).io;
  if (io) io.to(`group:${id}`).emit('group:message:deleted', { messageId, forEveryone: true });
  return ok(reply, { deleted: true, forEveryone: true });
}

/**
 * POST /api/chat-groups/admin/:id/messages/:messageId/forward — an admin
 * forwards a message into other groups. Each copy is posted as the admin,
 * like any admin message (unread counts, socket events, push).
 */
export async function adminForwardMessageHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string }; Body: { toGroupIds?: string[] } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const raw = req.body?.toGroupIds;
  const toGroupIds = Array.isArray(raw) ? raw.filter((g): g is string => typeof g === 'string') : [];
  if (toGroupIds.length === 0) return fail(reply, 400, 'BAD_REQUEST', 'toGroupIds required.');
  if (toGroupIds.length > 20) return fail(reply, 400, 'BAD_REQUEST', 'Forward to at most 20 groups at a time.');
  const prisma = req.server.prisma;

  const source = await prisma.$queryRawUnsafe<RawMessageRow[]>(
    `SELECT * FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid`,
    messageId,
    id,
  );
  const src = source[0];
  if (!src || src.deleted_for_everyone || src.is_system || (!src.body && !src.media_url)) {
    return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
  }
  if (src.location?.kind === 'live') return fail(reply, 400, 'BAD_REQUEST', 'A live location cannot be forwarded.');

  const targets = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM chat_groups WHERE id = ANY($1::uuid[]) AND is_deleted = false`,
    toGroupIds,
  );
  if (targets.length === 0) return fail(reply, 404, 'NOT_FOUND', 'No target groups found.');

  const adminId = req.adminId ?? null;
  const forwardedTo: string[] = [];
  for (const t of targets) {
    await postAdminGroupMessage(req.server, {
      groupId: t.id,
      adminId,
      body: src.body ?? '',
      mediaUrl: src.media_url,
      mediaType: src.media_type,
      forwardedFromMessageId: src.id,
      poll: src.poll,
      location: src.location,
    });
    forwardedTo.push(t.id);
  }
  return ok(reply, { forwardedTo, count: forwardedTo.length });
}

/** GET /api/chat-groups/admin/:id/messages/:messageId/info — who has read a message. */
export async function adminMessageInfoHandler(
  req: FastifyRequest<{ Params: { id: string; messageId: string } }>,
  reply: FastifyReply,
) {
  const { id, messageId } = req.params;
  const info = await loadGroupMessageInfo(req, id, messageId);
  if (!info) return fail(reply, 404, 'NOT_FOUND', 'Message not found.');
  return ok(reply, info);
}
