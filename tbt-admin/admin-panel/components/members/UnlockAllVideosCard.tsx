"use client";

/** Member page: test switch that unlocks every course and mentorship video for this member only. */
import { Loader2, Unlock } from "lucide-react";
import { toast } from "react-hot-toast";
import { useSetUnlockAllVideos, useUnlockAllVideos } from "@/lib/hooks/useMembers";

export function UnlockAllVideosCard({ memberId }: { memberId: string }) {
  const { data: on, isLoading } = useUnlockAllVideos(memberId);
  const set = useSetUnlockAllVideos(memberId);
  const toggle = async () => {
    try {
      await set.mutateAsync(!on);
      toast.success(!on ? "All videos unlocked for this member" : "Normal video locks are back for this member");
    } catch (e: any) {
      toast.error(e?.response?.data?.error || e?.error || e?.message || "Could not update");
    }
  };
  return (
    <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-3">
      <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani flex items-center gap-2">
        <Unlock size={13} /> Unlock all videos (testing)
      </p>
      <p className="text-[12px] text-[#a0a0a0]">
        When on, this member can watch every course and mentorship video: no purchase, module, tier or category limits, no step-by-step order,
        no &quot;not available yet&quot; sets, no weekly-report or setup-form hold, and no focus timer. Nothing changes for other members.
      </p>
      {isLoading ? (
        <Loader2 size={16} className="animate-spin text-[#606060]" />
      ) : (
        <button type="button" role="switch" aria-checked={!!on} onClick={toggle} disabled={set.isPending}
          className={`inline-flex items-center gap-2 h-9 px-4 rounded-lg text-[12px] font-semibold disabled:opacity-50 ${on ? "bg-green-600 text-white hover:bg-green-700" : "border border-[#2a2a2a] text-[#d0d0d0] hover:text-white"}`}>
          {set.isPending && <Loader2 size={13} className="animate-spin" />}
          {on ? "On — all videos unlocked (click to turn off)" : "Off — turn on"}
        </button>
      )}
    </div>
  );
}
