// Tasks tab: pivot-style filters and group-by (pure, client-side over the
// already-loaded task list).

export interface TaskFilters {
  dayFrom: string;
  dayTo: string;
  proof: string;
  /** "" = all, "__any" = has a milestone, "__none" = no milestone, else a milestone name. */
  milestone: string;
  assigned: "" | "global" | "member";
  /** What the task is attached to; "none" = nothing, so no member can see it. */
  owner: "" | TaskOwner;
}

export type TaskOwner = "program" | "batch" | "lesson" | "none";

export function taskOwner(t: any): TaskOwner {
  if (t?.batchId) return "batch";
  if (t?.programId) return "program";
  if (t?.courseEpisodeId) return "lesson";
  return "none";
}

export const EMPTY_TASK_FILTERS: TaskFilters = { dayFrom: "", dayTo: "", proof: "", milestone: "", assigned: "", owner: "" };

export type TaskGroupBy = "" | "title" | "day" | "program" | "proof" | "milestone" | "assigned";

export const TASK_GROUP_BY_OPTIONS: Array<{ value: TaskGroupBy; label: string }> = [
  { value: "", label: "No grouping" },
  { value: "title", label: "Title" },
  { value: "day", label: "Day" },
  { value: "program", label: "Program" },
  { value: "proof", label: "Proof type" },
  { value: "milestone", label: "Milestone" },
  { value: "assigned", label: "Assigned to" },
];

/** The milestone a task counts toward: its Weekly Graph milestone, else the legacy milestone tick + label. */
export function taskMilestoneName(t: any): string | null {
  if (t?.graphMilestoneLabel) return t.graphMilestoneLabel;
  if (t?.isMilestone) return (t.milestoneLabel || "").trim() || "Milestone";
  return null;
}

const num = (s: string) => (s.trim() === "" ? null : Number(s));

export function applyTaskFilters(tasks: any[], search: string, f: TaskFilters): any[] {
  const q = search.trim().toLowerCase();
  const from = num(f.dayFrom);
  const to = num(f.dayTo);
  return tasks.filter((t) => {
    if (q && !t.title?.toLowerCase().includes(q) && !t.description?.toLowerCase().includes(q)) return false;
    if (from !== null && Number.isFinite(from) && t.dayNumber < from) return false;
    if (to !== null && Number.isFinite(to) && t.dayNumber > to) return false;
    if (f.proof && t.proofType !== f.proof) return false;
    const ms = taskMilestoneName(t);
    if (f.milestone === "__any" && !ms) return false;
    if (f.milestone === "__none" && ms) return false;
    if (f.milestone && f.milestone !== "__any" && f.milestone !== "__none" && ms !== f.milestone) return false;
    if (f.owner && taskOwner(t) !== f.owner) return false;
    if (f.assigned === "global" && t.memberId) return false;
    if (f.assigned === "member" && !t.memberId) return false;
    return true;
  });
}

export interface TaskGroup { key: string; label: string; tasks: any[]; points: number }

function groupOf(t: any, by: TaskGroupBy): { key: string; label: string; sort: string | number } {
  switch (by) {
    case "title": { const n = (t.title || "").trim() || "Untitled"; return { key: `t${n}`, label: n, sort: n }; }
    case "day": return { key: `d${t.dayNumber}`, label: `Day ${t.dayNumber}`, sort: t.dayNumber ?? 0 };
    case "program": { const n = t.program?.name || "No program"; return { key: `p${n}`, label: n, sort: n }; }
    case "proof": { const n = t.proofType || "—"; return { key: `f${n}`, label: n, sort: n }; }
    case "milestone": {
      const n = taskMilestoneName(t);
      return n ? { key: `m${n}`, label: n, sort: `0${n}` } : { key: "m__none", label: "No milestone", sort: "1" };
    }
    case "assigned":
      return t.memberId
        ? { key: `a${t.memberId}`, label: `Only ${(t.memberName || "").trim() || "one member"}`, sort: `1${t.memberName ?? ""}` }
        : { key: "a__all", label: "All members", sort: "0" };
    default: return { key: "all", label: "", sort: 0 };
  }
}

/** Groups in a stable order (days numerically, others alphabetically; "none" buckets last). Task order inside a group is kept. */
export function groupTasks(tasks: any[], by: TaskGroupBy): TaskGroup[] {
  const map = new Map<string, TaskGroup & { sort: string | number }>();
  for (const t of tasks) {
    const g = groupOf(t, by);
    let entry = map.get(g.key);
    if (!entry) { entry = { key: g.key, label: g.label, tasks: [], points: 0, sort: g.sort }; map.set(g.key, entry); }
    entry.tasks.push(t);
    entry.points += (Number(t.basePoints) || 0) + (Number(t.bonusPoints) || 0);
  }
  return [...map.values()]
    .sort((a, b) => (typeof a.sort === "number" && typeof b.sort === "number" ? a.sort - b.sort : String(a.sort).localeCompare(String(b.sort))))
    .map(({ sort: _sort, ...g }) => g);
}
