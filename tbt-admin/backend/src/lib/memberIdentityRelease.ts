/**
 * Lets a deleted member's mobile number and email be used again for a new member.
 *
 * Two things can still hold them after a delete:
 *  1. A member removed before Delete became permanent (#46) is still a row with
 *     `deleted_at` set. It is hidden from the members list, but the unique
 *     indexes on `members.phone` / `members.email` still count it.
 *  2. A Clerk user with that email that no member or admin is linked to (its
 *     delete failed, or the link was lost). Clerk then refuses the email as taken.
 */
import { phoneLookupVariants } from './phoneNumber.js';

type Db = {
  $queryRawUnsafe: <T = unknown>(query: string, ...values: unknown[]) => Promise<T>;
  $executeRawUnsafe: (query: string, ...values: unknown[]) => Promise<number>;
};

type ClerkUsers = {
  getUserList: (params: { emailAddress: string[]; limit?: number }) => Promise<unknown>;
  deleteUser: (userId: string) => Promise<unknown>;
};

/** The values a removed member keeps once its phone and email are given up: unique, and never a real number or address. */
export function releasedIdentity(memberRowId: string): { email: string; phone: string } {
  return { email: `removed+${memberRowId}@removed.invalid`, phone: `removed:${memberRowId}` };
}

/**
 * Frees `email` / `phone` from removed (soft-deleted) members. Their history
 * stays; only these two fields (and the Clerk link) change. Returns the Clerk
 * ids they held, so the caller can delete those Clerk users.
 */
export async function releaseFromRemovedMembers(
  db: Db,
  { email, phone }: { email: string; phone: string },
): Promise<{ released: number; clerkIds: string[] }> {
  const rows = await db.$queryRawUnsafe<{ id: string; clerk_id: string | null }[]>(
    `SELECT id::text AS id, clerk_id FROM members
      WHERE deleted_at IS NOT NULL AND (LOWER(email) = LOWER($1) OR phone = $2)`,
    email, phone,
  );
  for (const row of rows) {
    const freed = releasedIdentity(row.id);
    await db.$executeRawUnsafe(
      `UPDATE members SET email = $2, phone = $3, clerk_id = NULL, updated_at = NOW()
        WHERE id = $1::uuid AND deleted_at IS NOT NULL`,
      row.id, freed.email, freed.phone,
    );
  }
  return { released: rows.length, clerkIds: rows.map((r) => r.clerk_id).filter((id): id is string => !!id) };
}

function userIdsOf(list: unknown): string[] {
  const items = Array.isArray(list) ? list : ((list as { data?: unknown[] })?.data ?? []);
  return items.map((u) => (u as { id?: string })?.id).filter((id): id is string => typeof id === 'string');
}

export type ClerkEmailCheck =
  | { ok: true; deleted: number }
  | { ok: false; reason: 'admin' | 'member' };

/**
 * Before creating a Clerk user for `email`: deletes any Clerk user with that
 * email that nobody is linked to. A Clerk user linked to an admin or a live
 * member is never touched; the caller reports the clash instead.
 */
export async function freeClerkEmail(db: Db, users: ClerkUsers, email: string): Promise<ClerkEmailCheck> {
  const ids = userIdsOf(await users.getUserList({ emailAddress: [email], limit: 10 }));
  let deleted = 0;
  for (const id of ids) {
    const [admin] = await db.$queryRawUnsafe<{ n: number }[]>(
      `SELECT COUNT(*)::int AS n FROM admins WHERE clerk_id = $1`, id,
    );
    if (admin?.n) return { ok: false, reason: 'admin' };
    const [member] = await db.$queryRawUnsafe<{ n: number }[]>(
      `SELECT COUNT(*)::int AS n FROM members WHERE clerk_id = $1`, id,
    );
    if (member?.n) return { ok: false, reason: 'member' };
    try {
      await users.deleteUser(id);
      deleted++;
    } catch (err: any) {
      if (err?.status !== 404) throw err;
    }
  }
  return { ok: true, deleted };
}

/** Deletes Clerk users by id; one already gone (404) counts as done. Never throws. */
export async function deleteClerkUsers(users: ClerkUsers, ids: string[]): Promise<void> {
  for (const id of ids) await users.deleteUser(id).catch(() => {});
}

/**
 * Data kept by mobile number (not by member id), so a member delete's cascade
 * misses it. Left behind, the same number signing in on /home is treated as
 * someone who already answered the questions: /home quietly makes a new
 * account from the old answers and signs them in, with their old ZRM progress.
 * Deleting it makes the number a new user again. Payment records
 * (trym_zrm_payments) are kept.
 */
export function phoneDataDeletes(memberRowId: string, phone: string): { sql: string; params: unknown[] }[] {
  const phones = phoneLookupVariants(phone);
  const byPhone = (table: string) => ({ sql: `DELETE FROM ${table} WHERE phone_e164 = ANY($1::text[])`, params: [phones] });
  return [
    { sql: `DELETE FROM home_signups WHERE phone_e164 = ANY($1::text[]) OR member_id = $2::uuid`, params: [phones, memberRowId] },
    byPhone('home_sessions'),
    byPhone('zrm_progress'),
    byPhone('zrm_task_done'),
    byPhone('zrm_prep'),
    byPhone('pending_registrations'),
  ];
}
