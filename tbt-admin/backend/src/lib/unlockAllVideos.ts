// Per-member "unlock all videos" switch (members.unlock_all_videos, startup DDL in
// plugins/prisma.ts). For test accounts: when on, the member can watch every course
// and mentorship video — every course counts as granted (so access, module, tier,
// category and publish gates give way), lessons are not sequential, scheduled
// ("not available yet") lessons are open, the weekly-report and setup-form gates
// do not hold back video, and there is no focus timer. Off by default; nothing
// changes for anyone else. Turn on/off in the admin member page.

const TTL_MS = 30_000;
const cache = new Map<string, { on: boolean; at: number }>();

/** True when this member has unlock-all-videos on. A lookup error counts as off. */
export async function isUnlockAllMember(prisma: any, memberId: string | null | undefined): Promise<boolean> {
  if (!memberId) return false;
  const hit = cache.get(memberId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.on;
  let on = false;
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT unlock_all_videos AS on FROM members WHERE id = $1::uuid`, memberId,
    ) as { on: boolean | null }[];
    on = rows[0]?.on === true;
  } catch {
    on = false;
  }
  cache.set(memberId, { on, at: Date.now() });
  return on;
}

/** Forget a cached value after the switch changes (this instance only; others catch up within 30 s). */
export function forgetUnlockAllMember(memberId: string): void {
  cache.delete(memberId);
}

/** A lifetime access record, standing in for a real grant while the switch is on. */
export const UNLOCK_ALL_ACCESS = Object.freeze({
  id: null as string | null,
  isActive: true,
  accessType: 'lifetime',
  expiresAt: null as Date | null,
  grantedAt: null as Date | null,
  payment: null,
});
