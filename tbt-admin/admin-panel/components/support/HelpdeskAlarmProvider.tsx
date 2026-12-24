"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { useQueryClient } from "@tanstack/react-query";
import { getAdminSocket } from "@/lib/socket/client";
import { useListAdmins, useMe } from "@/lib/hooks/useAdmin";
import {
  useListHelpdeskTickets,
  useGetHelpdeskSettings,
  useAcknowledgeTicket,
  useAssignTicket,
  type HelpdeskTicket,
} from "@/lib/hooks/useHelpdesk";

// ── Alarm sound ──────────────────────────────────────────────────
// One shared AudioContext for the tab's lifetime. Browsers only let audio
// start once the page has had a user gesture, so we resume the context on
// the first click/key press anywhere in the admin panel (admins always click
// around, so in practice it is unlocked long before a ticket arrives). After
// that every alarm plays by itself — no click on the banner needed.
let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (sharedCtx) return sharedCtx;
  const Ctor: typeof AudioContext | undefined =
    window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedCtx = new Ctor();
  } catch {
    sharedCtx = null;
  }
  return sharedCtx;
}

function isAudioRunning(): boolean {
  return getAudioContext()?.state === "running";
}

/** Loud three-pulse alarm (two tones, compressed to near full volume). */
function playAlarm() {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  try {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 4;
    const master = ctx.createGain();
    master.gain.value = 1;
    comp.connect(master).connect(ctx.destination);

    const t0 = ctx.currentTime + 0.02;
    const pulses = [0, 0.3, 0.6];
    pulses.forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.value = i % 2 === 0 ? 1050 : 1400;
      const start = t0 + offset;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.9, start + 0.01);
      gain.gain.setValueAtTime(0.9, start + 0.2);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      osc.connect(gain).connect(comp);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  } catch {
    /* audio unsupported — the visual banner still works */
  }
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

const PRIORITY_COLORS: Record<string, string> = {
  low: "#4ade80",
  medium: "#facc15",
  high: "#fb923c",
  urgent: "#dc2626",
};

type ViewerMode = "unassigned" | "assigned_to_me" | "assigned_to_other";

/** Mirrors alarmViewerMode() in backend/src/lib/helpdeskTicketRules.ts. */
function viewerMode(assignedTo: string | null | undefined, viewerId: string | null | undefined): ViewerMode {
  if (!assignedTo) return "unassigned";
  return viewerId && viewerId === assignedTo ? "assigned_to_me" : "assigned_to_other";
}

/** Mirrors ticketRingsAlarm() in backend/src/lib/helpdeskTicketRules.ts. */
function ringsAlarm(t: HelpdeskTicket) {
  return t.status === "new" && !t.assignedTo;
}

function ticketLabel(t: HelpdeskTicket) {
  return `#TBT-${t.displayNumber ?? t.id.slice(0, 8)}`;
}

function errMsg(err: any, fallback: string) {
  return err?.response?.data?.error?.message ?? err?.message ?? fallback;
}

/**
 * Global, always-mounted alarm for unacknowledged support tickets.
 *
 * The unacknowledged set is always server-derived (`status: 'new'`); socket
 * events only trigger a refetch, so every tab and every admin converge on
 * the same truth.
 *
 * Only unassigned new tickets ring. Assigning a ticket silences the alarm
 * for every admin at once — no acknowledgement needed for that.
 *
 * For each still-new ticket, what an admin sees depends on assignment:
 *  - unassigned        → ringing popup row with an "Assign to" dropdown.
 *                        Picking an admin assigns it and the alarm stops.
 *  - assigned to me    → silent row: reassign it to anyone, or acknowledge it.
 *  - assigned to other → slim silent "assigned to X" line (a Super Admin can
 *                        acknowledge for them).
 * Every row shows the raising member's account manager.
 */
export function HelpdeskAlarmProvider() {
  const router = useRouter();
  const qc = useQueryClient();
  const [audioReady, setAudioReady] = useState(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const acknowledge = useAcknowledgeTicket();
  const assign = useAssignTicket();
  const [assigningId, setAssigningId] = useState<string | null>(null);

  const { data: me } = useMe();
  const myId: string | undefined = me?.id;
  const isSuperAdmin = me?.role === "super_admin";
  const { data: settings } = useGetHelpdeskSettings();
  const { data: ticketsRes } = useListHelpdeskTickets({ status: "new", limit: 50 });
  const unacknowledged: HelpdeskTicket[] = ticketsRes?.data ?? [];
  const ringing = unacknowledged.filter(ringsAlarm);
  const { data: adminsRes } = useListAdmins({ limit: 100 });
  const admins: { id: string; fullName: string; status?: string }[] = (adminsRes?.data ?? []).filter(
    (a: any) => !a.status || a.status === "active",
  );

  // Unlock audio on the first gesture anywhere in the page, then keep the
  // "audio ready" flag in sync with the context's real state.
  useEffect(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    const sync = () => setAudioReady(ctx.state === "running");
    const unlock = () => {
      void ctx.resume().then(sync).catch(() => {});
    };
    void ctx.resume().then(sync).catch(() => {}); // succeeds if the tab already had a gesture
    ctx.addEventListener("statechange", sync);
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    sync();
    return () => {
      ctx.removeEventListener("statechange", sync);
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, []);

  // Desktop notification for genuinely new, unassigned tickets (diffed
  // against what this tab has already seen), and an immediate alarm the
  // moment one arrives.
  useEffect(() => {
    let fresh = false;
    for (const t of ringing) {
      if (seenIdsRef.current.has(t.id)) continue;
      seenIdsRef.current.add(t.id);
      fresh = true;
      const title =
        t.priority === "urgent"
          ? `🚨 URGENT TBT SUPPORT TICKET ${ticketLabel(t)}`
          : `TBT Support - New Ticket ${ticketLabel(t)}`;
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          new Notification(title, { body: t.subject, requireInteraction: true });
        } catch {}
      }
    }
    if (fresh) playAlarm();
  }, [ringing]);

  // Repeating alarm while any new ticket is still unassigned. Assigning the
  // last one clears the interval straight away.
  useEffect(() => {
    if (ringing.length === 0) return;
    const intervalMs = Math.max(5, settings?.alarmRepeatIntervalSeconds ?? 30) * 1000;
    const id = setInterval(playAlarm, intervalMs);
    return () => clearInterval(id);
  }, [ringing.length, settings?.alarmRepeatIntervalSeconds]);

  // Socket-driven refetch. The query itself is the source of truth.
  useEffect(() => {
    let mounted = true;
    const invalidate = () => qc.invalidateQueries({ queryKey: ["helpdesk"] });
    const onEscalated = (data: { subject: string; submitterName: string }) => {
      invalidate();
      toast.error(`⚠️ Escalated: ${data.submitterName} — ${data.subject}`, { duration: 10000 });
    };
    getAdminSocket().then((socket) => {
      if (!mounted) return;
      socket.on("admin:helpdesk_ticket", invalidate);
      socket.on("admin:helpdesk_ticket_acknowledged", invalidate);
      socket.on("admin:helpdesk_ticket_escalated", onEscalated);
      socket.on("admin:helpdesk_ticket_updated", invalidate);
    });
    return () => {
      mounted = false;
      getAdminSocket().then((s) => {
        s.off("admin:helpdesk_ticket", invalidate);
        s.off("admin:helpdesk_ticket_acknowledged", invalidate);
        s.off("admin:helpdesk_ticket_escalated", onEscalated);
        s.off("admin:helpdesk_ticket_updated", invalidate);
      });
    };
  }, [qc]);

  function enableAlerts() {
    const ctx = getAudioContext();
    void ctx?.resume().then(() => {
      setAudioReady(isAudioRunning());
      playAlarm();
    });
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission();
    }
  }

  async function onAssign(t: HelpdeskTicket, adminId: string) {
    if (!adminId) return;
    setAssigningId(t.id);
    try {
      await assign.mutateAsync({ id: t.id, assignedTo: adminId });
      const name = adminId === myId ? "you" : admins.find((a) => a.id === adminId)?.fullName ?? "admin";
      toast.success(`${ticketLabel(t)} assigned to ${name} — alarm stopped`);
    } catch (err: any) {
      toast.error(errMsg(err, "Assign failed"));
    } finally {
      setAssigningId(null);
    }
  }

  async function onAcknowledge(t: HelpdeskTicket) {
    try {
      await acknowledge.mutateAsync(t.id);
      toast.success(`${ticketLabel(t)} acknowledged`);
    } catch (err: any) {
      toast.error(errMsg(err, "Acknowledge failed"));
    }
  }

  // Push page content down by the banner's height so it never overlaps the
  // sticky Topbar/Sidebar chrome.
  const bannerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (unacknowledged.length === 0) {
      document.body.style.paddingTop = "";
      return;
    }
    const el = bannerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      document.body.style.paddingTop = `${el.offsetHeight}px`;
    });
    ro.observe(el);
    document.body.style.paddingTop = `${el.offsetHeight}px`;
    return () => {
      ro.disconnect();
      document.body.style.paddingTop = "";
    };
  }, [unacknowledged.length]);

  if (unacknowledged.length === 0) return null;

  const withMode = unacknowledged.map((t) => ({ t, mode: viewerMode(t.assignedTo, myId) }));
  const popupRows = withMode.filter((r) => r.mode !== "assigned_to_other");
  const waitingRows = withMode.filter((r) => r.mode === "assigned_to_other");

  const assignSelect = (t: HelpdeskTicket, placeholder: string) => (
    <select
      aria-label={`${placeholder.replace("…", "")} ${ticketLabel(t)}`}
      value=""
      disabled={assigningId === t.id}
      onChange={(e) => onAssign(t, e.target.value)}
      className="bg-[#1a1a1a] border border-[#dc2626] rounded-lg h-8 px-3 text-[12px] text-white outline-none focus:border-red-400 flex-shrink-0 disabled:opacity-50"
    >
      <option value="">{assigningId === t.id ? "Assigning…" : placeholder}</option>
      {admins
        .filter((a) => a.id !== t.assignedTo)
        .map((a) => (
          <option key={a.id} value={a.id}>
            {a.fullName}
          </option>
        ))}
    </select>
  );

  const accountManagerLine = (t: HelpdeskTicket) => {
    const am = t.member?.accountManager?.fullName;
    return (
      <>
        {" · "}Account Manager:{" "}
        <span className={am ? "text-[#f0f0f0]" : "text-[#606060]"}>{am ?? (t.member ? "Not assigned" : "—")}</span>
      </>
    );
  };

  const btn = "text-[11px] font-bold uppercase tracking-widest font-rajdhani rounded-lg px-3 py-1.5 flex-shrink-0";

  return (
    <div
      ref={bannerRef}
      className="fixed top-0 left-0 right-0 z-[9999] bg-[#181818] border-b-2 border-[#dc2626] shadow-[0_2px_20px_rgba(220,38,38,0.4)]"
    >
      {!audioReady && ringing.length > 0 && (
        <button
          onClick={enableAlerts}
          className="w-full bg-[#dc2626] hover:bg-red-700 text-white text-[12px] font-bold uppercase tracking-widest font-rajdhani py-1.5"
        >
          🔇 Your browser blocked the alarm sound — click anywhere to turn it on
        </button>
      )}
      <div className="max-h-[260px] overflow-y-auto divide-y divide-[#2a2a2a]">
        {popupRows.map(({ t, mode }) => (
          <div key={t.id} className="flex items-center gap-4 px-5 py-2.5 flex-wrap">
            <span
              className="w-2.5 h-2.5 rounded-full flex-shrink-0 animate-pulse"
              style={{ background: PRIORITY_COLORS[t.priority] ?? "#facc15" }}
            />
            <div className="flex-1 min-w-[220px]">
              <div className="text-[13px] font-bold text-[#f0f0f0] truncate">
                {mode === "assigned_to_me" ? "🔔 ASSIGNED TO YOU" : "🔔 NEW TICKET"} {ticketLabel(t)} — {t.subject}
              </div>
              <div className="text-[11px] text-[#a0a0a0] uppercase tracking-widest font-rajdhani">
                {t.category?.name ?? "General"} · Priority: {t.priority.toUpperCase()} · {formatTime(t.createdAt)}
                {accountManagerLine(t)}
              </div>
            </div>
            <button
              onClick={() => router.push(`/support?tab=tickets&id=${t.id}`)}
              className={`${btn} border border-[#333] hover:border-[#dc2626] text-[#f0f0f0]`}
            >
              View Ticket
            </button>
            {mode === "unassigned" ? (
              assignSelect(t, "Assign to…")
            ) : (
              <>
                {assignSelect(t, "Reassign to…")}
                <button
                  onClick={() => onAcknowledge(t)}
                  disabled={acknowledge.isPending}
                  className={`${btn} bg-[#dc2626] hover:bg-red-700 disabled:opacity-50 text-white`}
                >
                  Acknowledge
                </button>
              </>
            )}
          </div>
        ))}
        {waitingRows.map(({ t }) => (
          <div key={t.id} className="flex items-center gap-3 px-5 py-1.5">
            <span className="w-2 h-2 rounded-full flex-shrink-0 bg-[#fb923c]" />
            <div className="flex-1 min-w-0 text-[12px] text-[#a0a0a0] truncate">
              {ticketLabel(t)} — {t.subject} · assigned to{" "}
              <span className="text-[#f0f0f0] font-semibold">{t.assignedToAdmin?.fullName ?? "another admin"}</span>
              {accountManagerLine(t)}
            </div>
            {isSuperAdmin && (
              <button
                onClick={() => onAcknowledge(t)}
                disabled={acknowledge.isPending}
                className={`${btn} border border-[#333] hover:border-[#dc2626] text-[#a0a0a0] disabled:opacity-50`}
              >
                Acknowledge for them
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Unacknowledged-ticket count for the Topbar's pulsing badge. */
export function useUnacknowledgedTicketsCount(): number {
  const { data } = useListHelpdeskTickets({ status: "new", limit: 50 });
  return data?.meta?.total ?? data?.data?.length ?? 0;
}
