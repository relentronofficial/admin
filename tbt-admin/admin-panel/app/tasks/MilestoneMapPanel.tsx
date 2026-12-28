"use client";

// Tasks → Milestone Map: one row per member, one column per Weekly Graph
// milestone of the program. A cell is filled when the member reached that
// milestone exactly as their own graph shows it (approved linked task, reported
// revenue, or an admin/mentor record). Level = highest milestone reached.
// Admin / Super Admin can set how many milestones the program maps; the server
// disables or adds milestones and never deletes one.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Loader2, Search, Map as MapIcon, Save, Check, Trophy } from "lucide-react";
import { toast } from "react-hot-toast";
import { cn } from "@/lib/utils";
import { useMilestoneMap, useSetMilestoneCount, type MilestoneMapCell } from "@/lib/hooks/useTbt";

const DEFAULT_SCOPE = "default";
const MAX_COUNT = 20;
const errMsg = (e: any, fallback: string) => e?.response?.data?.error || e?.error || e?.message || fallback;

const REACHED_BY: Record<string, string> = {
  activity: "Approved task",
  revenue: "Reported revenue",
  record: "Recorded by admin / mentor",
};

const selectCls =
  "bg-[#181818] border border-[#2a2a2a] rounded-lg h-10 pl-4 pr-9 text-sm text-white outline-none focus:border-[#dc2626] appearance-none cursor-pointer";

function Cell({ cell, label }: { cell: MilestoneMapCell; label: string }) {
  return (
    <div
      title={cell.reached ? `${label}: reached (${REACHED_BY[cell.reachedBy ?? ""] ?? "reached"})` : `${label}: not reached`}
      className={cn(
        "mx-auto w-7 h-7 rounded-md flex items-center justify-center",
        cell.reached ? "bg-[#16a34a]/20 border border-[#16a34a]/60" : "bg-[#141414] border border-[#262626]",
      )}
    >
      {cell.reached && <Check size={14} className="text-[#22c55e]" strokeWidth={3} />}
    </div>
  );
}

export function MilestoneMapPanel({ programs, batches }: { programs: any[]; batches: any[] }) {
  const [programId, setProgramId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [search, setSearch] = useState("");
  const [levelFilter, setLevelFilter] = useState<number | null>(null);
  const [countDraft, setCountDraft] = useState<string>("");

  // Default to the first program once programs load.
  useEffect(() => {
    if (!programId && programs.length) setProgramId(programs[0].id);
  }, [programs, programId]);

  const { data, isLoading, isError, error, isFetching } = useMilestoneMap(programId, batchId || undefined);
  const setCount = useSetMilestoneCount(programId);

  const milestones = data?.milestones ?? [];
  useEffect(() => { setCountDraft(data ? String(data.milestones.length) : ""); }, [data]);
  useEffect(() => { setBatchId(""); setLevelFilter(null); }, [programId]);

  const programBatches = useMemo(
    () => batches.filter((b: any) => (programId === DEFAULT_SCOPE ? !b.programId : b.programId === programId)),
    [batches, programId],
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.members ?? [])
      .filter((m) => levelFilter === null || m.level === levelFilter)
      .filter((m) => !q || m.name.toLowerCase().includes(q) || (m.memberCode ?? "").toLowerCase().includes(q))
      .sort((a, b) => b.level - a.level || b.reachedCount - a.reachedCount || a.name.localeCompare(b.name));
  }, [data, search, levelFilter]);

  const total = data?.members.length ?? 0;
  const draftNum = Number(countDraft);
  const countValid = Number.isInteger(draftNum) && draftNum >= 1 && draftNum <= MAX_COUNT;
  const countChanged = !!data && countValid && draftNum !== milestones.length;

  async function saveCount() {
    if (!countValid) { toast.error(`Enter a number from 1 to ${MAX_COUNT}`); return; }
    const fewer = draftNum < milestones.length;
    if (fewer && !window.confirm(
      `Map ${draftNum} milestones instead of ${milestones.length}? The last ${milestones.length - draftNum} will be disabled (not deleted) — they leave every member's graph until you raise the number again.`,
    )) return;
    try {
      await setCount.mutateAsync(draftNum);
      toast.success(`Program now maps ${draftNum} milestones`);
    } catch (e) {
      toast.error(errMsg(e, "Could not change the number of milestones"));
    }
  }

  return (
    <div className="space-y-5">
      {/* Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end gap-3 flex-wrap">
        <div className="relative">
          <select value={programId} onChange={(e) => setProgramId(e.target.value)} className={selectCls}>
            {programs.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value={DEFAULT_SCOPE}>Default graph (batches with no program)</option>
          </select>
          <ChevronDown size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#666] pointer-events-none" />
        </div>
        <div className="relative">
          <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className={selectCls}>
            <option value="">All batches</option>
            {programBatches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <ChevronDown size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#666] pointer-events-none" />
        </div>
        <div className="relative flex-1 max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#666]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search members…"
            className="w-full bg-[#181818] border border-[#2a2a2a] rounded-lg h-10 pl-9 pr-4 text-sm text-white outline-none focus:border-[#dc2626]"
          />
        </div>

        {/* Number of milestones to map */}
        <div className="lg:ml-auto flex items-end gap-2">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Milestones to map</label>
            <input
              type="number" min={1} max={MAX_COUNT}
              value={countDraft}
              onChange={(e) => setCountDraft(e.target.value)}
              disabled={!data}
              className="w-24 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-3 text-white outline-none focus:border-[#dc2626] text-sm disabled:opacity-50"
            />
          </div>
          <button
            onClick={saveCount}
            disabled={!countChanged || setCount.isPending}
            className="flex items-center gap-2 h-10 px-4 rounded-lg bg-[#dc2626] text-white text-[12px] font-bold font-rajdhani uppercase tracking-widest hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {setCount.isPending ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save
          </button>
        </div>
      </div>
      <p className="text-[11px] text-[#666] -mt-2">
        Milestones come from the program&apos;s <Link href="/weekly-graph" className="text-[#dc2626] hover:underline">Weekly Graph</Link> — rename them, map tasks to them or set revenue thresholds there.
        Lowering the number disables the last milestones (nothing is deleted); raising it re-enables them, then adds new ones.
      </p>

      {isLoading || (!data && !isError) ? (
        <div className="flex items-center justify-center py-20"><Loader2 size={32} className="animate-spin text-[#dc2626]" /></div>
      ) : isError ? (
        <p className="text-[13px] text-[#ef4444] py-10 text-center">{errMsg(error, "Could not load the milestone map")}</p>
      ) : data && (
        <>
          {/* Level summary: members at each level; click to filter */}
          <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <Trophy size={14} className="text-yellow-400" />
              <span className="text-[11px] font-bold uppercase tracking-widest text-[#a0a0a0] font-rajdhani">
                Members by level · {total} member{total === 1 ? "" : "s"}
              </span>
              {isFetching && <Loader2 size={12} className="animate-spin text-[#666]" />}
              {levelFilter !== null && (
                <button onClick={() => setLevelFilter(null)} className="ml-auto text-[11px] text-[#dc2626] font-bold font-rajdhani uppercase tracking-widest hover:underline">Show all levels</button>
              )}
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {data.membersPerLevel.map((n, lvl) => (
                <button
                  key={lvl}
                  onClick={() => setLevelFilter(levelFilter === lvl ? null : lvl)}
                  className={cn(
                    "shrink-0 min-w-[92px] rounded-lg border px-3 py-2 text-left transition-all",
                    levelFilter === lvl ? "border-[#dc2626] bg-[#dc2626]/10" : "border-[#2a2a2a] bg-[#141414] hover:border-[#444]",
                  )}
                >
                  <div className="text-[10px] uppercase tracking-widest text-[#666] font-rajdhani font-bold">Level {lvl}</div>
                  <div className="text-[11px] text-[#888] truncate max-w-[120px]">{lvl === 0 ? "Not started" : milestones[lvl - 1]?.label}</div>
                  <div className="text-lg font-bold text-[#f0f0f0]">{n}</div>
                </button>
              ))}
            </div>
          </div>

          {data.truncated && (
            <p className="text-[12px] text-yellow-500">Showing the first 1000 members. Pick a batch to see everyone in it.</p>
          )}

          {/* The map */}
          <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-x-auto">
            {milestones.length === 0 ? (
              <div className="py-16 text-center text-[#555] text-sm">This program maps no milestones. Set a number above.</div>
            ) : total === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3">
                <MapIcon size={32} className="text-[#333]" />
                <p className="text-[#555] font-rajdhani font-bold uppercase tracking-widest text-sm">No active members in this {batchId ? "batch" : "program"}</p>
              </div>
            ) : (
              <table className="w-full min-w-max">
                <thead>
                  <tr className="border-b border-[#222]">
                    <th className="sticky left-0 bg-[#181818] px-4 py-3 text-left text-[10px] uppercase tracking-[2px] text-[#666] font-bold font-rajdhani">Member</th>
                    <th className="px-3 py-3 text-center text-[10px] uppercase tracking-[2px] text-[#666] font-bold font-rajdhani">Level</th>
                    {milestones.map((m, i) => (
                      <th key={m.id ?? m.label} className="px-2 py-3 text-center align-bottom">
                        <div className="text-[10px] text-[#555] font-bold font-rajdhani">{i + 1}</div>
                        <div className="text-[11px] text-[#a0a0a0] font-bold font-rajdhani uppercase tracking-wider max-w-[96px] truncate mx-auto" title={m.label}>{m.label}</div>
                        <div className="text-[10px] text-[#22c55e]">{data.reachedPerMilestone[i]}/{total}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m) => (
                    <tr key={m.memberId} className="border-b border-[#1e1e1e] last:border-b-0 hover:bg-[#1f1f1f]">
                      <td className="sticky left-0 bg-[#181818] px-4 py-2.5">
                        <Link href={`/members/${m.memberId}`} className="text-[13px] text-[#f0f0f0] font-medium hover:text-[#dc2626]">{m.name}</Link>
                        <div className="text-[11px] text-[#666]">{[m.memberCode, m.batchName].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span className={cn(
                          "inline-flex items-center justify-center min-w-[32px] h-7 px-2 rounded-lg text-[12px] font-bold font-rajdhani",
                          m.level > 0 ? "bg-yellow-500/10 text-yellow-400" : "bg-[#222] text-[#666]",
                        )}>
                          {m.level}/{milestones.length}
                        </span>
                      </td>
                      {m.cells.map((c, i) => (
                        <td key={i} className="px-2 py-2.5"><Cell cell={c} label={milestones[i]?.label ?? ""} /></td>
                      ))}
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr><td colSpan={milestones.length + 2} className="py-10 text-center text-[#555] text-sm">No members match.</td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
