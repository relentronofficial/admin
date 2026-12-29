/**
 * Voice note on a batch day review: member_day_progress.review_voice_url, a
 * raw-SQL column (startup DDL in plugins/prisma.ts), so Prisma reads don't carry it.
 */
import type { PrismaClient } from '@prisma/client';

type Db = Pick<PrismaClient, '$queryRawUnsafe' | '$executeRawUnsafe'>;

export async function setReviewVoice(db: Db, progressId: string, url: string | null): Promise<void> {
  await db.$executeRawUnsafe(`UPDATE member_day_progress SET review_voice_url = $1 WHERE id = $2::uuid`, url, progressId);
}

/** Adds reviewVoiceUrl to day records of one batch. A failed lookup only costs the player, never the page. */
export async function withReviewVoice<T extends { memberId: string; dayNumber: number }>(
  db: Db, batchId: string, rows: T[],
): Promise<Array<T & { reviewVoiceUrl: string | null }>> {
  if (!rows.length) return [];
  const found = await db.$queryRawUnsafe<Array<{ memberId: string; dayNumber: number; url: string }>>(
    `SELECT member_id::text AS "memberId", day_number AS "dayNumber", review_voice_url AS url
       FROM member_day_progress
      WHERE batch_id = $1::uuid AND member_id = ANY($2::uuid[]) AND review_voice_url IS NOT NULL`,
    batchId, [...new Set(rows.map((r) => r.memberId))],
  ).catch(() => []);
  const byKey = new Map(found.map((f) => [`${f.memberId}:${f.dayNumber}`, f.url]));
  return rows.map((r) => ({ ...r, reviewVoiceUrl: byKey.get(`${r.memberId}:${r.dayNumber}`) ?? null }));
}
