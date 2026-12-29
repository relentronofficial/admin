// Milestone map (admin Tasks → Milestone Map): one row per member, one column
// per active Weekly Graph milestone of the program. Pure — the controller loads
// each member's graph with loadMemberWeeklyGraph (the same graph the member
// sees), so the map and the member's own graph always agree.
import type { GraphMilestoneStatus } from './weeklyGraphLogic.js';

export interface MapMilestone { id: string | null; label: string; kind: 'activity' | 'revenue'; threshold: number | null }
/** Statuses an admin/mentor marks on a milestone that is not reached (member_milestone_progress). */
export type MarkStatus = 'in_progress' | 'yet_to_start' | 'skipped';
/** completed = reached (as the member's graph shows it); a mark if one is set; else not_started. */
export type MapStatus = 'completed' | MarkStatus | 'not_started';
export const MAP_STATUSES: MapStatus[] = ['completed', 'in_progress', 'yet_to_start', 'skipped', 'not_started'];
/** One mark; `reason` is always there for Skipped. */
export interface MilestoneMark { status: MarkStatus; reason: string | null; voiceUrl?: string | null; by: string | null; at: Date | string | null }
export const MAX_SKIP_REASON = 500;

/** The reason a milestone was skipped: some text (at most MAX_SKIP_REASON characters), a voice note, or both. */
export function parseSkipReason(input: unknown, voiceUrl: string | null = null): { ok: true; reason: string | null } | { ok: false; error: string } {
  const reason = typeof input === 'string' ? input.trim() : '';
  if (!reason) return voiceUrl ? { ok: true, reason: null } : { ok: false, error: 'Enter a reason for skipping this milestone' };
  if (reason.length > MAX_SKIP_REASON) return { ok: false, error: `Keep the reason to ${MAX_SKIP_REASON} characters or fewer` };
  return { ok: true, reason };
}
export interface MapCell { reached: boolean; reachedBy: GraphMilestoneStatus['reachedBy']; status: MapStatus; skip?: { reason: string | null; voiceUrl: string | null; by: string | null; at: Date | string | null } }
export interface MapMemberRow {
  memberId: string; name: string; memberCode: string | null; batchId: string | null; batchName: string | null;
  /** Highest milestone position reached (1-based); 0 = none reached. */
  level: number;
  reachedCount: number;
  cells: MapCell[];
}

export const MAX_MAP_MEMBERS = 1000;
export const MAX_MAPPED_MILESTONES = 20;

/**
 * The cells for one member, in the order of `milestones` (matched by id, else label).
 * `marks`: this member's admin/mentor marks by milestone id
 * (member_milestone_progress) — only shown while the milestone is not reached.
 */
export function memberCells(
  milestones: MapMilestone[],
  statuses: GraphMilestoneStatus[] | null | undefined,
  marks?: ReadonlyMap<string, MilestoneMark>,
): MapCell[] {
  const list = statuses ?? [];
  return milestones.map((m) => {
    const s = list.find((x) => (m.id && x.id ? x.id === m.id : x.label.trim().toLowerCase() === m.label.trim().toLowerCase()));
    const reached = !!s?.reached;
    return markedCell(reached, reached ? s!.reachedBy : null, m.id ? marks?.get(m.id) : undefined);
  });
}

/** One cell from whether the milestone is reached and its mark, if any. */
export function markedCell(reached: boolean, reachedBy: MapCell['reachedBy'], mark: MilestoneMark | null | undefined): MapCell {
  if (reached) return { reached, reachedBy, status: 'completed' };
  const cell: MapCell = { reached, reachedBy: null, status: mark?.status ?? 'not_started' };
  if (mark?.status === 'skipped') cell.skip = { reason: mark.reason, voiceUrl: mark.voiceUrl ?? null, by: mark.by, at: mark.at };
  return cell;
}

/**
 * What setting one map cell to `target` writes. Completed = an admin/mentor
 * record (member_graph_milestone_records, so the member's own graph shows it
 * too); In progress, Yet to start and Skipped = a member_milestone_progress row;
 * Not started = neither.
 * A milestone reached by an approved task or reported revenue is not the
 * admin's record to undo here — it can only stay Completed.
 */
export function planCellStatus(
  current: Pick<MapCell, 'reached' | 'reachedBy'>,
  target: MapStatus,
): { ok: true; record: 'add' | 'remove' | 'keep'; progress: 'set' | 'clear' } | { ok: false; error: string } {
  const lockedBy = current.reached && current.reachedBy !== 'record' ? current.reachedBy : null;
  if (lockedBy && target !== 'completed') {
    return {
      ok: false,
      error: lockedBy === 'revenue'
        ? "This milestone was reached from the member's reported revenue, so it stays Completed."
        : 'This milestone was reached by an approved task, so it stays Completed. Change the task review to undo it.',
    };
  }
  if (target === 'completed') return { ok: true, record: lockedBy ? 'keep' : 'add', progress: 'clear' };
  return { ok: true, record: 'remove', progress: target === 'not_started' ? 'clear' : 'set' };
}

/** Level = the highest milestone position reached (1-based); 0 when none. */
export function milestoneLevel(cells: MapCell[]): number {
  for (let i = cells.length - 1; i >= 0; i--) if (cells[i].reached) return i + 1;
  return 0;
}

/** How many members reached each milestone, and how many sit at each level (0..N). */
export function summarizeMap(milestoneCount: number, rows: Array<{ cells: MapCell[]; level: number }>) {
  const reachedPerMilestone = Array.from({ length: milestoneCount }, (_, i) => rows.filter((r) => r.cells[i]?.reached).length);
  const inProgressPerMilestone = Array.from({ length: milestoneCount }, (_, i) => rows.filter((r) => r.cells[i]?.status === 'in_progress').length);
  const skippedPerMilestone = Array.from({ length: milestoneCount }, (_, i) => rows.filter((r) => r.cells[i]?.status === 'skipped').length);
  const membersPerLevel = Array.from({ length: milestoneCount + 1 }, (_, lvl) => rows.filter((r) => r.level === lvl).length);
  return { reachedPerMilestone, inProgressPerMilestone, skippedPerMilestone, membersPerLevel };
}

/**
 * The change that sets a program to exactly `target` active milestones, keeping
 * every existing milestone row (so linked tasks and member records survive):
 * disable the trailing active ones, or re-enable disabled ones in order, then
 * add new activity milestones named "Milestone k" for whatever is still short.
 */
export function planMilestoneCount(
  rows: Array<{ id: string; label: string; sortOrder: number; isActive: boolean }>,
  target: number,
): { enable: string[]; disable: string[]; create: string[] } {
  const sorted = [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
  const active = sorted.filter((r) => r.isActive);
  if (target <= active.length) return { enable: [], disable: active.slice(target).map((r) => r.id), create: [] };
  let short = target - active.length;
  const enable = sorted.filter((r) => !r.isActive).slice(0, short).map((r) => r.id);
  short -= enable.length;
  const taken = new Set(rows.map((r) => r.label.trim().toLowerCase()));
  const create: string[] = [];
  for (let k = 1; create.length < short; k++) {
    const label = `Milestone ${k}`;
    if (!taken.has(label.toLowerCase())) { create.push(label); taken.add(label.toLowerCase()); }
  }
  return { enable, disable: [], create };
}

/** Runs `fn` over `items` with at most `limit` in flight; results keep input order. */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  });
  await Promise.all(workers);
  return out;
}
