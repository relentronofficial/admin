// "Send this once" claims for scheduled jobs: the row is inserted before the
// message goes out, so two instances can never both send it.
import type { PrismaClient } from '@prisma/client';

type Db = Pick<PrismaClient, '$queryRawUnsafe' | '$executeRawUnsafe'>;

export async function claimSend(db: Db, jobKey: string, dedupeKey: string): Promise<boolean> {
  const rows = await db.$queryRawUnsafe<unknown[]>(
    `INSERT INTO scheduled_message_sends (job_key, dedupe_key) VALUES ($1, $2)
     ON CONFLICT (job_key, dedupe_key) DO NOTHING RETURNING job_key`,
    jobKey, dedupeKey,
  );
  return rows.length > 0;
}

/** The message did not go out: let a later run try again. */
export async function releaseSend(db: Db, jobKey: string, dedupeKey: string): Promise<void> {
  await db.$executeRawUnsafe(
    `DELETE FROM scheduled_message_sends WHERE job_key = $1 AND dedupe_key = $2`, jobKey, dedupeKey,
  );
}
