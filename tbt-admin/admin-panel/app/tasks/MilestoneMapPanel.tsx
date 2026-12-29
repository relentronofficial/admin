"use client";

// Tasks → Milestone Map: one row per member, one column per Weekly Graph
// milestone of the program. Each cell is a status — Completed, In progress, Yet
// to start, Skipped or Not started — that Admin / Super Admin / Mentor change
// from a dropdown. Skipped needs a reason; clicking a Skipped cell shows it.
// Completed means the member reached it exactly as their own graph shows it
// (approved linked task, reported revenue, or an admin/mentor record — choosing
// Completed saves such a record). A milestone reached by a task or revenue is
// locked at Completed. Level = highest milestone completed.
// Admin / Super Admin can set how many milestones the program maps; the server
// disables or adds milestones and never deletes one.

import { uploadReviewVoiceNote, type RecordedVoice } from "@/lib/api/voiceNotes";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, Loader2, Search, Map as MapIcon, Save, Trophy, CheckCircle2, Clock, Circle, CircleDashed, SkipForward, MessageSquareText, Lock } from "lucide-react";
import { toast } from "react-hot-toast";
import { cn } from "@/lib/utils";
import { SkipMilestoneDialog } from "./SkipMilestoneDialog";
import {
  useMilestoneMap, useSetMilestoneCount, useSetMemberMilestoneStatus,
  type MilestoneMapCell, type MilestoneMapStatus,
} from "@/lib/hooks/useTbt";

const NEEDS_GRAPH = "Save this program's Weekly Graph first, then set statuses.";
const DEFAULT_SCOPE = "default";
const MAX_COUNT = 20;
const errMsg = (e: any, fallback: string) => e?.response?.data?.error || e?.error || e?.message || fallback;

const REACHED_BY: Record<string, string> = {
  activity: "Approved task",
  revenue: "Reported revenue",
  record: "Recorded by admin / mentor",
};

const STATUS: Record<MilestoneMapStatus, { label: string; Icon: typeof Circle; cls: string }> = {
  completed: { label: "Completed", Icon: CheckCircle2, cls: "bg-[#16a34a]/15 border-[#16a34a]/50 text-[#22c55e]" },
  in_progress: { label: "In progress", Icon: Clock, cls: "bg-[#f59e0b]/10 border-[#f59e0b]/50 text-[#fbbf24]" },
  yet_to_start: { label: "Yet to start", Icon: CircleDashed, cls: "bg-[#3b82f6]/10 border-[#3b82f6]/50 text-[#60a5fa]" },
  skipped: { label: "Skipped", Icon: SkipForward, cls: "bg-[#a855f7]/10 border-[#a855f7]/50 text-[#c084fc]" },
  not_started: { label: "Not started", Icon: Circle, cls: "bg-[#141414] border-[#2a2a2a] text-[#777]" },
};
const STATUS_ORDER: MilestoneMapStatus[] = ["completed", "in_progress", "yet_to_start", "skipped", "not_started"];

/** A selectable filter badge (program / batch). */
function Badge({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "shrink-0 h-8 px-3 rounded-full border text-[12px] font-semibold transition-all whitespace-nowrap",
        active ? "border-[#dc2626] bg-[#dc2626]/15 text-[#f0f0f0]" : "border-[#2a2a2a] bg-[#181818] text-[#a0a0a0] hover:border-[#444] hover:text-[#f0f0f0]",
      )}
    >
      {children}
    </button>
  );
}

/** One member × milestone status: a coloured dropdown, or a locked pill when reached by a task / revenue. */
function StatusCell({
  cell, label, saving, onChange, onOpenSkip,
}: { cell: MilestoneMapCell; label: string; saving: boolean; onChange: (s: MilestoneMapStatus) => void; onOpenSkip: () => void }) {
  const st = STATUS[cell.status];
  const locked = cell.reached && cell.reachedBy !== "record";
  if (locked) {
    return (
      <div
        title={`${label}: Completed (${REACHED_BY[cell.reachedBy ?? ""] ?? "reached"}) — set by the member's progress, not editable here`}
        className={cn("mx-auto w-[124px] h-8 rounded-full border flex items-center justify-center gap-1.5 text-[11px] font-bold", st.cls)}
      >
        <st.Icon size={13} /> {st.label} <Lock size={10} className="opacity-60" />
      </div>
    );
  }
  if (cell.status === "skipped") {
    return (
      <button
        type="button"
        onClick={onOpenSkip}
        disabled={saving}
        aria-label={`${label}: Skipped. Show reason`}
        title={cell.skip?.reason ? `Skipped: ${cell.skip.reason}` : cell.skip?.voiceUrl ? "Skipped: voice note" : "Skipped"}
        className={cn("mx-auto w-[124px] h-8 rounded-full border flex items-center gap-1.5 px-2.5 text-[11px] font-bold hover:brightness-125 disabled:cursor-wait", st.cls, saving && "opacity-60")}
      >
        {saving ? <Loader2 size={13} className="animate-spin" /> : <st.Icon size={13} />} {st.label}
        <MessageSquareText size={12} className="ml-auto" />
      </button>
    );
  }
  return (
    <div className={cn("relative mx-auto w-[124px] h-8 rounded-full border flex items-center", st.cls, saving && "opacity-60")}>
      <span className="pointer-events-none absolute left-2.5 flex items-center">
        {saving ? <Loader2 size={13} className="animate-spin" /> : <st.Icon size={13} />}
      </span>
      <select
        value={cell.status}
        disabled={saving}
        onChange={(e) => onChange(e.target.value as MilestoneMapStatus)}
        aria-label={`${label} status`}
        title={cell.status === "completed" ? `${label}: Completed (${REACHED_BY.record})` : `${label}: ${st.label}`}
        className="w-full h-full bg-transparent appearance-none cursor-pointer outline-none pl-7 pr-6 text-[11px] font-bold rounded-full focus:ring-1 focus:ring-[#dc2626] disabled:cursor-wait"
      >
        {STATUS_ORDER.map((s) => (
          <option key={s} value={s} className="bg-[#1a1a1a] text-[#f0f0f0]">{STATUS[s].label}</option>
        ))}
      </select>
      <ChevronDown size={11} className="pointer-events-none absolute right-2.5" />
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
  const setStatus = useSetMemberMilestoneStatus();
  const [savingCell, setSavingCell] = useState<string | null>(null);
  const [skipDialog, setSkipDialog] = useState<{ memberId: string; memberName: string; milestoneId: string; label: string; cell: MilestoneMapCell } | null>(null);

  async function changeStatus(memberId: string, milestoneId: string | null, label: string, status: MilestoneMapStatus, skip?: { reason: string; voice: RecordedVoice | null; keepVoiceUrl: string | null }) {
    if (!milestoneId) { toast.error(NEEDS_GRAPH); return; }
    const key = `${memberId}:${milestoneId}`;
    setSavingCell(key);
    try {
      const reasonVoiceUrl = (skip?.voice ? await uploadReviewVoiceNote(skip.voice) : skip?.keepVoiceUrl) ?? undefined;
      await setStatus.mutateAsync({ memberId, milestoneId, status, reason: skip?.reason, reasonVoiceUrl });
      toast.success(`${label}: ${STATUS[status].label}`);
      setSkipDialog(null);
    } catch (e) {
      toast.error(errMsg(e, "Could not update the status"));
    } finally {
      setSavingCell(null);
    }
  }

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
      <div className="space-y-2">
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani w-16">Program</span>
          {programs.map((p: any) => (
            <Badge key={p.id} active={programId === p.id} onClick={() => setProgramId(p.id)}>{p.name}</Badge>
          ))}
          <Badge active={programId === DEFAULT_SCOPE} onClick={() => setProgramId(DEFAULT_SCOPE)}>Default graph</Badge>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani w-16">Batch</span>
          <Badge active={batchId === ""} onClick={() => setBatchId("")}>All batches</Badge>
          {programBatches.map((b: any) => (
            <Badge key={b.id} active={batchId === b.id} onClick={() => setBatchId(b.id)}>{b.name}</Badge>
          ))}
        </div>
      </div>
      <div className="flex flex-col lg:flex-row lg:items-end gap-3 flex-wrap">
        <div className="relative lg:flex-1 sm:max-w-xs">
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
                    <th className="sticky left-0 z-10 bg-[#181818] px-4 py-3 text-left text-[10px] uppercase tracking-[2px] text-[#666] font-bold font-rajdhani">Member</th>
                    <th className="px-3 py-3 text-center text-[10px] uppercase tracking-[2px] text-[#666] font-bold font-rajdhani">Level</th>
                    {milestones.map((m, i) => (
                      <th key={m.id ?? m.label} className="px-2 py-3 text-center align-bottom min-w-[140px]">
                        <div className="text-[10px] text-[#555] font-bold font-rajdhani">{i + 1}</div>
                        <div className="text-[11px] text-[#a0a0a0] font-bold font-rajdhani uppercase tracking-wider max-w-[130px] truncate mx-auto" title={m.label}>{m.label}</div>
                        <div className="text-[10px] text-[#22c55e]" title="Completed">{data.reachedPerMilestone[i]}/{total}</div>
                        {(data.inProgressPerMilestone?.[i] ?? 0) > 0 && (
                          <div className="text-[10px] text-[#fbbf24]" title="In progress">{data.inProgressPerMilestone[i]} in progress</div>
                        )}
                        {(data.skippedPerMilestone?.[i] ?? 0) > 0 && (
                          <div className="text-[10px] text-[#c084fc]" title="Skipped">{data.skippedPerMilestone[i]} skipped</div>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m) => (
                    <tr key={m.memberId} className="border-b border-[#1e1e1e] last:border-b-0 hover:bg-[#1f1f1f]">
                      <td className="sticky left-0 z-10 bg-[#181818] px-3 sm:px-4 py-2.5">
                        <div className="w-[112px] sm:w-auto whitespace-normal break-words">
                        <Link href={`/members/${m.memberId}`} className="text-[13px] text-[#f0f0f0] font-medium hover:text-[#dc2626]">{m.name}</Link>
                        <div className="text-[11px] text-[#666]">{[m.memberCode, m.batchName].filter(Boolean).join(" · ")}</div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span className={cn(
                          "inline-flex items-center justify-center min-w-[32px] h-7 px-2 rounded-lg text-[12px] font-bold font-rajdhani",
                          m.level > 0 ? "bg-yellow-500/10 text-yellow-400" : "bg-[#222] text-[#666]",
                        )}>
                          {m.level}/{milestones.length}
                        </span>
                      </td>
                      {m.cells.map((c, i) => {
                        const ms = milestones[i];
                        const openSkip = () => ms?.id
                          ? setSkipDialog({ memberId: m.memberId, memberName: m.name, milestoneId: ms.id, label: ms.label, cell: c })
                          : toast.error(NEEDS_GRAPH);
                        return (
                          <td key={i} className="px-2 py-2.5">
                            <StatusCell
                              cell={c}
                              label={ms?.label ?? ""}
                              saving={savingCell === `${m.memberId}:${ms?.id}`}
                              onChange={(s) => (s === "skipped" ? openSkip() : changeStatus(m.memberId, ms?.id ?? null, ms?.label ?? "", s))}
                              onOpenSkip={openSkip}
                            />
                          </td>
                        );
                      })}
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

      {skipDialog && (
        <SkipMilestoneDialog
          label={skipDialog.label}
          memberName={skipDialog.memberName}
          skip={skipDialog.cell.status === "skipped" ? skipDialog.cell.skip ?? { reason: null, by: null, at: null } : null}
          statuses={STATUS_ORDER.filter((s) => s !== "skipped").map((s) => ({ value: s, label: STATUS[s].label }))}
          saving={savingCell !== null}
          onClose={() => setSkipDialog(null)}
          onSkip={(reason, voice, keepVoiceUrl) => changeStatus(skipDialog.memberId, skipDialog.milestoneId, skipDialog.label, "skipped", { reason, voice, keepVoiceUrl })}
          onChangeStatus={(s) => changeStatus(skipDialog.memberId, skipDialog.milestoneId, skipDialog.label, s)}
        />
      )}
    </div>
  );
}
