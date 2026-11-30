import type { PrismaClient } from '@prisma/client';

type Io = { to: (room: string) => { emit: (event: string, data: unknown) => void } } | null;

const BATCH = 500;
/** The rest waits for the next hour. */
const MAX_BATCHES = 10;

const EXPIRED_FROM = `
  FROM chat_group_messages m
  JOIN chat_groups g ON g.id = m.group_id
 WHERE g.disappearing_duration_seconds IS NOT NULL
   AND m.deleted_for_everyone = false
   AND m.deleted_at IS NULL
   AND m.created_at < NOW() - make_interval(secs => g.disappearing_duration_seconds)`;

export async function runDisappearingSweep(prisma: PrismaClient, io: Io, shouldStop: () => Promise<boolean>) {
  let deleted = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    if (await shouldStop()) return { deleted, stoppedEarly: true };
    const rows = await prisma.$queryRawUnsafe<Array<{ id: string; group_id: string }>>(
      `UPDATE chat_group_messages SET deleted_for_everyone = true, deleted_at = NOW()
        WHERE id IN (SELECT m.id ${EXPIRED_FROM} ORDER BY m.created_at LIMIT ${BATCH} FOR UPDATE OF m SKIP LOCKED)
        RETURNING id::text AS id, group_id::text AS group_id`,
    );
    deleted += rows.length;
    for (const { id, group_id: groupId } of rows) {
      io?.to(`group:${groupId}`).emit('group:message:deleted', { groupId, messageId: id, forEveryone: true });
    }
    if (rows.length < BATCH) break;
  }
  return { deleted };
}

export async function previewDisappearingSweep(prisma: PrismaClient) {
  const groups = await prisma.$queryRawUnsafe<Array<{ name: string; n: number }>>(
    `SELECT g.name, COUNT(*)::int AS n ${EXPIRED_FROM} GROUP BY g.id, g.name ORDER BY n DESC`,
  );
  return {
    count: groups.reduce((sum, g) => sum + g.n, 0),
    unit: 'messages to delete',
    notes: groups.map((g) => `${g.name}: ${g.n}`),
  };
}
