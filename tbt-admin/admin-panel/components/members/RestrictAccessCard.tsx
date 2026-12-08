"use client";

/**
 * Restrict Access — admin-only. When on, this member's mentorship course videos
 * are released in sets (chapters are put in sets on the Courses page). Set 1
 * opens straight away; each later set opens only when an admin unlocks it here,
 * normally once a month has passed ("Ready"), or early after a confirm.
 * The member is never told about it.
 */
import { useState } from "react";
import { Loader2, Lock, LockOpen, ShieldAlert } from "lucide-react";
import { toast } from "react-hot-toast";
import { format } from "date-fns";
import { useMemberRestrictAccess, useSetMemberRestrictAccess, useUnlockNextVideoSet } from "@/lib/hooks/useMembers";

type CourseSet = {
  courseId: string; title: string; hasAccess: boolean; totalSets: number; unlockedSet: number;
  nextSet: number | null; currentSetSince: string | null; readyForNext: boolean; daysUntilNext: number;
  lastUnlockedBy: string | null;
};

const fmt = (d: string | null) => (d ? format(new Date(d), "d MMM yyyy") : "—");

export function RestrictAccessCard({ memberId }: { memberId: string }) {
  const { data, isLoading } = useMemberRestrictAccess(memberId);
  const setRestrict = useSetMemberRestrictAccess(memberId);
  const unlockNext = useUnlockNextVideoSet(memberId);
  const [confirm, setConfirm] = useState<null | { kind: "toggle"; enabled: boolean } | { kind: "early"; course: CourseSet }>(null);

  const enabled = !!data?.enabled;
  const courses: CourseSet[] = data?.courses ?? [];
  const shown = courses.filter((c) => c.hasAccess || c.unlockedSet > 1);
  const hidden = courses.length - shown.length;

  const doToggle = async (next: boolean) => {
    try {
      await setRestrict.mutateAsync(next);
      toast.success(next ? "Restrict Access turned on" : "Restrict Access turned off");
    } catch (e: any) { toast.error(e.message || "Failed"); }
    setConfirm(null);
  };

  const doUnlock = async (c: CourseSet) => {
    try {
      await unlockNext.mutateAsync({ courseId: c.courseId, fromSet: c.unlockedSet });
      toast.success(`Set ${c.nextSet} of ${c.title} unlocked`);
    } catch (e: any) { toast.error(e.message || "Failed"); }
    setConfirm(null);
  };

  const row = (c: CourseSet) => (
    <div key={c.courseId} className="flex flex-wrap items-center gap-3 py-3 border-t border-[#222] first:border-t-0">
      <div className="flex-1 min-w-[200px]">
        <p className="text-sm text-[#f0f0f0] font-medium">{c.title}</p>
        <p className="text-[11px] text-[#888] mt-0.5">
          Set {c.unlockedSet} of {c.totalSets} open
          {c.totalSets > 1 && <> · since {fmt(c.currentSetSince)}</>}
          {c.lastUnlockedBy && <> · last unlocked by {c.lastUnlockedBy}</>}
          {!c.hasAccess && <> · <span className="text-[#606060]">no course access</span></>}
        </p>
      </div>
      {c.totalSets <= 1 ? (
        <span className="text-[10px] text-[#606060] font-rajdhani uppercase tracking-widest">One set — put chapters in sets on the Courses page</span>
      ) : !c.nextSet ? (
        <span className="text-[10px] text-green-400 font-rajdhani font-bold uppercase tracking-widest flex items-center gap-1"><LockOpen size={11} /> All sets open</span>
      ) : (
        <>
          {c.readyForNext ? (
            <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 font-rajdhani font-bold uppercase tracking-widest">Ready for Set {c.nextSet}</span>
          ) : (
            <span className="text-[10px] text-[#888] font-rajdhani uppercase tracking-widest">Set {c.nextSet} ready in {c.daysUntilNext} day{c.daysUntilNext === 1 ? "" : "s"}</span>
          )}
          <button
            disabled={!enabled || unlockNext.isPending}
            onClick={() => (c.readyForNext ? doUnlock(c) : setConfirm({ kind: "early", course: c }))}
            className={`px-3 h-8 rounded text-[11px] font-rajdhani font-bold uppercase tracking-widest flex items-center gap-1 disabled:opacity-50 ${c.readyForNext ? "bg-[#dc2626] hover:bg-red-700 text-white" : "border border-[#333] text-[#a0a0a0] hover:text-white"}`}>
            {unlockNext.isPending && unlockNext.variables?.courseId === c.courseId ? <Loader2 size={11} className="animate-spin" /> : <LockOpen size={11} />}
            Unlock Set {c.nextSet}{c.readyForNext ? "" : " early"}
          </button>
        </>
      )}
    </div>
  );

  return (
    <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani flex items-center gap-2"><Lock size={13} /> Restrict Access <span className="text-[9px] text-[#606060] normal-case tracking-normal font-normal">admin only — the member is never told</span></p>
          <p className="text-[11px] text-[#888] mt-1 max-w-xl">
            When on, this member gets mentorship videos in monthly sets: Set 1 straight away, then each next set only when you unlock it here.
            {data?.enabledAt && enabled && <> On since {fmt(data.enabledAt)}.</>}
          </p>
        </div>
        <button
          role="switch" aria-checked={enabled} aria-label="Restrict Access"
          disabled={isLoading || setRestrict.isPending}
          onClick={() => setConfirm({ kind: "toggle", enabled: !enabled })}
          className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50 ${enabled ? "bg-[#dc2626]" : "bg-[#333]"}`}>
          <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${enabled ? "translate-x-5" : ""}`} />
        </button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-4"><Loader2 size={16} className="animate-spin text-[#606060]" /></div>
      ) : enabled ? (
        <div>
          {shown.length ? shown.map(row) : <p className="text-[11px] text-[#606060]">This member has no mentorship course access yet. Sets apply as soon as they get access.</p>}
          {hidden > 0 && <p className="text-[10px] text-[#606060] mt-2">{hidden} other mentorship course{hidden === 1 ? "" : "s"} without access not shown — they start at Set 1 if access is granted.</p>}
        </div>
      ) : (
        <p className="text-[11px] text-[#606060]">Off — this member sees every video of the mentorship courses they have access to.</p>
      )}

      {confirm && (
        <div className="fixed inset-0 bg-black/80 z-[300] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-sm rounded-xl p-6 text-center shadow-2xl">
            <ShieldAlert className="text-amber-400 mx-auto mb-3" size={28} />
            {confirm.kind === "toggle" ? (
              <>
                <p className="font-rajdhani font-bold uppercase text-[#f0f0f0] mb-1">{confirm.enabled ? "Turn on Restrict Access?" : "Turn off Restrict Access?"}</p>
                <p className="text-[11px] text-[#888] mb-4">
                  {confirm.enabled
                    ? "Only Set 1 of each mentorship course stays playable for this member; later sets lock until you unlock them. Month 1 starts today."
                    : "This member will see every video of their mentorship courses again. The sets you unlocked are kept if you turn it back on."}
                </p>
              </>
            ) : (
              <>
                <p className="font-rajdhani font-bold uppercase text-[#f0f0f0] mb-1">Unlock Set {confirm.course.nextSet} early?</p>
                <p className="text-[11px] text-[#888] mb-4">
                  The month for Set {confirm.course.unlockedSet} of {confirm.course.title} isn’t up yet ({confirm.course.daysUntilNext} day{confirm.course.daysUntilNext === 1 ? "" : "s"} left). The next month starts from today.
                </p>
              </>
            )}
            <div className="flex gap-2">
              <button onClick={() => setConfirm(null)} className="flex-1 py-2 bg-[#1a1a1a] border border-[#333] rounded text-[#a0a0a0] font-rajdhani font-bold text-[11px] uppercase">Cancel</button>
              <button
                disabled={setRestrict.isPending || unlockNext.isPending}
                onClick={() => (confirm.kind === "toggle" ? doToggle(confirm.enabled) : doUnlock(confirm.course))}
                className="flex-1 py-2 bg-[#dc2626] hover:bg-red-700 rounded text-white font-rajdhani font-bold text-[11px] uppercase flex items-center justify-center gap-1 disabled:opacity-60">
                {(setRestrict.isPending || unlockNext.isPending) && <Loader2 size={11} className="animate-spin" />} Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
