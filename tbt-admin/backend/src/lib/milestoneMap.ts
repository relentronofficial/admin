// Milestone map (admin Tasks → Milestone Map): one row per member, one column
// per active Weekly Graph milestone of the program. Pure — the controller loads
// each member's graph with loadMemberWeeklyGraph (the same graph the member
// sees), so the map and the member's own graph always agree.
import type { GraphMilestoneStatus } from './weeklyGraphLogic.js';

export interface MapMilestone { id: string | null; label: string; kind: 'activity' | 'revenue'; threshold: number | null }
/** completed = reached (as the member's graph shows it); in_progress = admin/mentor-set; else not_started. */
export type MapStatus = 'completed' | 'in_progress' | 'not_started';
export const MAP_STATUSES: MapStatus[] = ['completed', 'in_progress', 'not_started'];
export interface MapCell { reached: boolean; reachedBy: GraphMilestoneStatus['reachedBy']; status: MapStatus }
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
 * `inProgressIds`: milestone ids an admin/mentor marked In progress for this
 * member (member_milestone_progress) — only shown while the milestone is not reached.
 */
export function memberCells(
  milestones: MapMilestone[],
  statuses: GraphMilestoneStatus[] | null | undefined,
  inProgressIds?: ReadonlySet<string>,
): MapCell[] {
  const list = statuses ?? [];
  return milestones.map((m) => {
    const s = list.find((x) => (m.id && x.id ? x.id === m.id : x.label.trim().toLowerCase() === m.label.trim().toLowerCase()));
    const reached = !!s?.reached;
    const status: MapStatus = reached ? 'completed' : m.id && inProgressIds?.has(m.id) ? 'in_progress' : 'not_started';
    return { reached, reachedBy: reached ? s!.reachedBy : null, status };
  });
}

/**
 * What setting one map cell to `target` writes. Completed = an admin/mentor
 * record (member_graph_milestone_records, so the member's own graph shows it
 * too); In progress = a member_milestone_progress row; Not started = neither.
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
  return { ok: true, record: 'remove', progress: target === 'in_progress' ? 'set' : 'clear' };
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
  const membersPerLevel = Array.from({ length: milestoneCount + 1 }, (_, lvl) => rows.filter((r) => r.level === lvl).length);
  return { reachedPerMilestone, inProgressPerMilestone, membersPerLevel };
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
