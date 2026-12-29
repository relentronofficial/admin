"use client";

import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Loader2 } from "lucide-react";
import { groupTasks, taskOwner } from "./taskPivot";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Shows exactly which tasks will be archived or restored before anything changes. */
export function ArchiveTasksDialog({ tasks, restore, pending, onClose, onConfirm }: {
  tasks: any[];
  restore: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: (ids: string[]) => void;
}) {
  const [skipSubmitted, setSkipSubmitted] = useState(false);
  const submitted = tasks.filter((t) => t.submissionCount > 0).length;
  const list = useMemo(() => (skipSubmitted ? tasks.filter((t) => !(t.submissionCount > 0)) : tasks), [tasks, skipSubmitted]);
  const linked = list.filter((t) => taskOwner(t) !== "none" && t.isActive !== false).length;
  const Icon = restore ? ArchiveRestore : Archive;

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label={restore ? "Restore tasks" : "Archive tasks"}
        className="bg-[#141414] border border-[#2a2a2a] rounded-2xl p-5 sm:p-7 max-w-lg w-full max-h-[90vh] flex flex-col gap-4 shadow-2xl">
        <h3 className="font-rajdhani text-lg font-bold uppercase tracking-widest flex items-center gap-2">
          <Icon size={18} className="text-[#dc2626]" /> {restore ? "Restore" : "Archive"} {plural(list.length, "task")}?
        </h3>
        <p className="text-[13px] text-[#a0a0a0]">
          {restore
            ? "They go back to the task list. Tasks linked to a program, batch or lesson show to members again if they were active before."
            : "They are hidden from this list and from members. Submissions and points are kept, and you can restore them from Archived."}
        </p>
        {!restore && linked > 0 && (
          <p className="text-[13px] text-yellow-400">{plural(linked, "task")} may be visible to members now, through a program, batch or lesson.</p>
        )}
        {!restore && submitted > 0 && (
          <label className="flex items-center gap-2 text-[13px] text-[#f0f0f0] cursor-pointer">
            <input type="checkbox" checked={skipSubmitted} onChange={(e) => setSkipSubmitted(e.target.checked)} className="w-4 h-4 accent-[#dc2626] shrink-0" />
            Leave out {plural(submitted, "task")} with member submissions
          </label>
        )}
        <ul className="flex-1 min-h-0 overflow-y-auto border border-[#2a2a2a] rounded-lg divide-y divide-[#222]">
          {groupTasks(list, "title").map((g) => (
            <li key={g.key} className="flex items-start justify-between gap-3 px-3 py-2 text-[13px]">
              <span className="text-[#f0f0f0] min-w-0 break-words">{g.label}</span>
              <span className="text-[#888] shrink-0">× {g.tasks.length}</span>
            </li>
          ))}
        </ul>
        <div className="flex gap-3">
          <button onClick={onClose} disabled={pending} className="flex-1 py-2.5 rounded-lg border border-[#333] text-[#888] hover:text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider transition-all">Cancel</button>
          <button onClick={() => onConfirm(list.map((t) => t.id))} disabled={pending || list.length === 0}
            className="flex-1 py-2.5 rounded-lg bg-[#dc2626] text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider hover:bg-red-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
            {pending && <Loader2 size={13} className="animate-spin" />} {restore ? "Restore" : "Archive"}
          </button>
        </div>
      </div>
    </div>
  );
}
