"use client";

// Top-bar "● N online" pill: how many members and users are online right now
// (active in the web or app in the last 3 minutes — backend lib/onlinePresence.ts),
// with a dropdown listing them. Refreshes every 30 s and when a member's socket
// connects or disconnects.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { User } from "lucide-react";
import { useOnlineMembers } from "@/lib/hooks/useMembers";
import { getAdminSocket } from "@/lib/socket/client";
import { lastSeenExact, lastSeenLabel } from "@/lib/utils/presence";
import type { OnlineMember } from "@/lib/hooks/useMembers";

function activeAgo(iso: string | null): string {
  if (!iso) return "";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? "active now" : `active ${Math.floor(s / 60)}m ago`;
}

export function OnlineNowIndicator() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"all" | "members" | "users">("all");
  const { data } = useOnlineMembers(undefined, 200);
  const qc = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);

  // A connect/disconnect anywhere → refresh soon (at most every 5 s).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let socket: Awaited<ReturnType<typeof getAdminSocket>> | null = null;
    const onPresence = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void qc.invalidateQueries({ queryKey: ["members", "online"] });
      }, 5_000);
    };
    void getAdminSocket().then((s) => {
      socket = s;
      s.on("presence:update", onPresence);
    });
    return () => {
      socket?.off("presence:update", onPresence);
      if (timer) clearTimeout(timer);
    };
  }, [qc]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const total = data?.total ?? 0;
  const list = (data?.list ?? []).filter((m) => tab === "all" || m.audience === tab);
  const recent = data?.recent?.[tab] ?? [];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="h-8 px-2.5 bg-[#1f1f1f] border border-[#2a2a2a] rounded-md flex items-center gap-1.5 text-[#a0a0a0] hover:bg-[#2a2a2a] hover:text-[#f0f0f0] transition-all"
        aria-label={`${total} online now`}
        title="Members and users active in the last 3 minutes"
      >
        <span className="relative flex w-2 h-2">
          {total > 0 && <span className="absolute inline-flex w-full h-full rounded-full bg-[#22c55e] opacity-60 animate-ping" />}
          <span className={`relative inline-flex w-2 h-2 rounded-full ${total > 0 ? "bg-[#22c55e]" : "bg-[#525252]"}`} />
        </span>
        <span className="text-[12px] font-bold font-rajdhani tracking-wider text-[#f0f0f0]">{total}</span>
        <span className="hidden sm:inline text-[11px] font-rajdhani uppercase tracking-widest">online</span>
      </button>

      {open && (
        <div className="absolute right-0 top-10 z-[200] w-[360px] max-w-[calc(100vw-24px)] bg-[#141414] border border-[#2a2a2a] rounded-xl shadow-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#2a2a2a] bg-[#1a1a1a]">
            <div className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">Online now</div>
            <div className="text-[12px] text-[#a0a0a0] mt-0.5">
              {data?.members ?? 0} members · {data?.users ?? 0} users · active in the last {data?.windowMinutes ?? 3} min
            </div>
            <div className="flex gap-1 mt-2">
              {(["all", "members", "users"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`px-2.5 h-6 rounded text-[10px] font-bold uppercase tracking-widest font-rajdhani ${tab === t ? "bg-[#dc2626] text-white" : "text-[#888] hover:text-[#f0f0f0]"}`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="max-h-[440px] overflow-y-auto">
            {list.length === 0 ? (
              <p className="text-center text-[12px] text-[#606060] py-4">Nobody online right now.</p>
            ) : (
              list.map((m) => (
                <Link
                  key={m.id}
                  href={`/members/${m.id}`}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 px-4 py-2.5 border-b border-[#1f1f1f] hover:bg-[#1a1a1a]"
                  title={`Last activity ${lastSeenExact(m.lastActiveAt)}`}
                >
                  <div className="relative w-8 h-8 flex-shrink-0">
                    <div className="w-8 h-8 rounded-full bg-[#1f1f1f] border border-[#333] overflow-hidden flex items-center justify-center text-[#666]">
                      {m.profilePhotoUrl ? <img src={m.profilePhotoUrl} alt="" className="w-full h-full object-cover" /> : <User size={14} />}
                    </div>
                    <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#22c55e] border-2 border-[#141414]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] text-[#f0f0f0] truncate">{m.name}</div>
                    <div className="text-[11px] text-[#22c55e]">{activeAgo(m.lastActiveAt)}</div>
                  </div>
                  <span className="text-[9px] font-bold uppercase tracking-widest font-rajdhani text-[#606060]">
                    {m.audience === "users" ? "User" : "Member"}
                  </span>
                </Link>
              ))
            )}
            <div className="px-4 pt-3 pb-1.5 text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani border-t border-[#2a2a2a] bg-[#161616]">
              Last {recent.length || 10} active
            </div>
            {recent.length === 0 ? (
              <p className="text-center text-[12px] text-[#606060] py-4">No activity recorded yet.</p>
            ) : (
              recent.map((m) => <RecentRow key={m.id} m={m} onPick={() => setOpen(false)} />)
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function RecentRow({ m, onPick }: { m: OnlineMember; onPick: () => void }) {
  const online = !!m.onlineNow;
  const when = m.lastActiveAt ?? m.lastSeenAt;
  return (
    <Link
      href={`/members/${m.id}`}
      onClick={onPick}
      className="flex items-center gap-3 px-4 py-2 border-b border-[#1f1f1f] hover:bg-[#1a1a1a]"
    >
      <div className="relative w-7 h-7 flex-shrink-0">
        <div className="w-7 h-7 rounded-full bg-[#1f1f1f] border border-[#333] overflow-hidden flex items-center justify-center text-[#666]">
          {m.profilePhotoUrl ? <img src={m.profilePhotoUrl} alt="" className="w-full h-full object-cover" /> : <User size={12} />}
        </div>
        <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#141414] ${online ? "bg-[#22c55e]" : "bg-[#525252]"}`} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[12.5px] text-[#f0f0f0] truncate">{m.name}</span>
          <span className="text-[9px] font-bold uppercase tracking-widest font-rajdhani text-[#606060] flex-shrink-0">
            {m.audience === "users" ? "User" : "Member"}
          </span>
        </div>
        <div className={`text-[11px] ${online ? "text-[#22c55e] font-semibold" : "text-[#888]"}`}>
          {online ? "Active now" : lastSeenLabel(when).replace("Last seen", "Last active")}
        </div>
      </div>
      <span className="text-[10px] text-[#606060] text-right flex-shrink-0 leading-tight max-w-[92px]">
        {lastSeenExact(when).replace(" IST", "")}
      </span>
    </Link>
  );
}
