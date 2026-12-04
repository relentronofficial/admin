"use client";

/**
 * Puts the Member 360 panel beside a call (MEMBER_CALL_PROFILE_SPECKIT.md §3).
 *
 *   <CallWindow …>
 *     <CallMemberSidebar members={[{ id, name }]} context="call:…">
 *       {the call}
 *     </CallMemberSidebar>
 *   </CallWindow>
 *
 * Full screen: the call on the left, the member panel on the right (420 px),
 * which can be hidden; the choice is remembered. Under 1024 px wide the two
 * are tabs ("Call" | "Member"). Minimized: no panel; the floating window's
 * drag bar gets a "Member" button (<OpenMemberPanelButton/>) that opens the
 * call full screen with the panel showing.
 *
 * The call element keeps the same place in the tree in every state, so
 * toggling the panel never reconnects the call.
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { User, UserRound } from "lucide-react";
import { useCallWindow } from "@/components/calls/CallDock";
import { MemberOverviewPanel } from "@/components/members/MemberOverviewPanel";
import { cn } from "@/lib/utils";

export interface CallMember { id: string; name: string }

const KEY = "tbt_call_member_panel";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Open/closed, shared by every call screen and remembered between calls.
let panelOpen = true;
let loaded = false;
const listeners = new Set<() => void>();
function readOpen() {
  if (!loaded && typeof window !== "undefined") {
    loaded = true;
    try { panelOpen = localStorage.getItem(KEY) !== "closed"; } catch { /* private mode */ }
  }
  return panelOpen;
}
export function setMemberPanelOpen(v: boolean) {
  panelOpen = v;
  loaded = true;
  try { localStorage.setItem(KEY, v ? "open" : "closed"); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
function useMemberPanelOpen(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, readOpen, () => true);
}

/** Keeps only real member ids (a LiveKit host identity like "user_…" is not one). */
export function callMembers(list: Array<{ id?: string | null; identity?: string | null; name?: string | null }> | null | undefined): CallMember[] {
  const out: CallMember[] = [];
  for (const p of list ?? []) {
    const raw = String(p.id ?? p.identity ?? "").replace(/^member:/, "");
    if (UUID_RE.test(raw) && !out.some((m) => m.id === raw)) out.push({ id: raw, name: p.name || "Member" });
  }
  return out;
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** For the minimized window's drag bar: opens the call full screen with the member panel. */
export function OpenMemberPanelButton() {
  const win = useCallWindow();
  return (
    <button
      type="button"
      onClick={() => { setMemberPanelOpen(true); win.expand(); }}
      aria-label="Open the call with the member's details"
      title="Member details"
      className="shrink-0 flex items-center justify-center gap-1 h-7 px-1.5 rounded-md hover:bg-white/15 text-[11px] font-semibold"
    >
      <User size={13} /> Member
    </button>
  );
}

export function CallMemberSidebar({
  members,
  context,
  sessionId = null,
  selectedId,
  onSelect,
  children,
}: {
  members: CallMember[];
  /** e.g. "call:support-session:<id>" — this call's notes are saved under it. */
  context: string;
  sessionId?: string | null;
  /** Controlled selection (e.g. a participant clicked in a live call). */
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  children: ReactNode;
}) {
  const win = useCallWindow();
  const mini = win.docked && win.minimized;
  const open = useMemberPanelOpen();
  const narrow = useNarrow();
  const [tab, setTab] = useState<"call" | "member">("call");
  const [ownSel, setOwnSel] = useState<string | null>(members[0]?.id ?? null);
  const sel = selectedId !== undefined ? selectedId : ownSel;
  const current = members.find((m) => m.id === sel) ?? members[0] ?? null;

  useEffect(() => {
    if (selectedId === undefined && (!ownSel || !members.some((m) => m.id === ownSel))) setOwnSel(members[0]?.id ?? null);
  }, [members, ownSel, selectedId]);
  // A participant picked from a live call: show the panel (and its tab on phones).
  useEffect(() => {
    if (selectedId) { setMemberPanelOpen(true); setTab("member"); }
  }, [selectedId]);

  const has = !!current;
  const showPanel = has && !mini && open && (!narrow || tab === "member");
  const hideCall = has && !mini && open && narrow && tab === "member";
  const pick = (id: string) => (onSelect ? onSelect(id) : setOwnSel(id));

  return (
    <div className={mini ? undefined : "flex h-full w-full min-h-0"} data-member-sidebar={showPanel ? "open" : "closed"}>
      <div
        className={mini ? undefined : "relative flex-1 min-w-0 h-full flex flex-col"}
        style={hideCall ? { display: "none" } : undefined}
      >
        {children}
        {has && !mini && (!open || narrow) && (
          <button
            type="button"
            onClick={() => { setMemberPanelOpen(true); setTab("member"); }}
            className={cn(
              "absolute z-[60] flex items-center gap-1.5 text-[11px] font-bold text-white shadow-lg",
              narrow ? "top-16 right-3 h-8 px-3 rounded-full" : "top-1/2 -translate-y-1/2 right-0 h-24 w-8 rounded-l-xl flex-col justify-center",
            )}
            style={{ background: "#dc2626" }}
            aria-label={`Show ${current!.name}'s details`}
            data-testid="show-member-panel"
          >
            <UserRound size={14} />
            <span className={narrow ? "" : "[writing-mode:vertical-rl] rotate-180"}>Member</span>
          </button>
        )}
      </div>
      {showPanel && (
        <aside
          className={cn("h-full flex flex-col shrink-0 border-l border-[#222] bg-[#0f0f0f]", narrow ? "w-full" : "w-[420px]")}
          aria-label={`${current!.name}'s details`}
        >
          {narrow && (
            <div className="flex shrink-0 border-b border-[#222]" role="tablist">
              <button type="button" role="tab" aria-selected={false} onClick={() => setTab("call")} className="flex-1 h-10 text-[12px] font-bold text-[#a0a0a0]">Call</button>
              <button type="button" role="tab" aria-selected className="flex-1 h-10 text-[12px] font-bold text-white border-b-2 border-[#dc2626]">Member</button>
            </div>
          )}
          {members.length > 1 && (
            <div className="shrink-0 px-3 py-2 border-b border-[#222]">
              <select
                value={current!.id}
                onChange={(e) => pick(e.target.value)}
                aria-label="Which member"
                className="w-full h-8 px-2 rounded-lg bg-[#1a1a1a] border border-[#2a2a2a] text-[12px] text-white outline-none"
              >
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
          )}
          <div className="flex-1 min-h-0">
            <MemberOverviewPanel
              key={current!.id}
              memberId={current!.id}
              context={context}
              sessionId={sessionId}
              layout="call"
              onClose={() => { setMemberPanelOpen(false); setTab("call"); }}
            />
          </div>
        </aside>
      )}
    </div>
  );
}
