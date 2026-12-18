"use client";

// Global incoming-call ringer for in-app support voice calls. Mounted once in
// Providers so a member's call rings on every admin page, like a phone call:
// ringtone + Accept / Decline. The waiting list is server-derived (LiveKit room
// state via GET /api/support-entitlements/calls/incoming). The backend pushes
// admin:support_call_waiting / admin:support_incoming_calls_changed whenever that
// list may have changed, and the ringer refetches then. A slow poll stays as a
// safety net: every 60 s while the socket is up, every 30 s while it is down.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { useQueryClient } from "@tanstack/react-query";
import { Phone, PhoneOff } from "lucide-react";
import { toast } from "react-hot-toast";
import { getAdminSocket } from "@/lib/socket/client";
import { useMe } from "@/lib/hooks/useAdmin";
import { useIncomingSupportCalls, useJoinSupportSessionAudio, type IncomingSupportCall } from "@/lib/hooks/useTbt";
import { AdminSupportAudioCall, type AudioCallJoin } from "./AdminSupportAudioCall";
import { loadDevicePrefs } from "./CallDevices";
import { DockedCall, callDock } from "@/components/calls/CallDock";

const CALL_ROLES = new Set(["admin", "super_admin", "mentor"]);

const CATEGORY: Record<string, string> = {
  sales_support: "Sales Call",
  tech_support: "Tech Call",
  content_support: "Content Call",
  ad_support: "Marketing Call",
  one_to_one: "Account Manager Calls",
  group_call: "Group Q&A",
};

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "M";
}

function callerLabel(c: IncomingSupportCall) {
  const [first, ...rest] = c.memberNames;
  return rest.length ? `${first ?? "Member"} +${rest.length}` : first ?? "Member";
}

/** Two-tone ring, repeated while ringing. Web Audio, no asset (same approach as the helpdesk alarm). */
function useRingtone(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const Ctor: typeof AudioContext | undefined = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const ring = () => {
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      [0, 0.45].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = offset === 0 ? 440 : 480;
        const t = ctx.currentTime + offset;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.2, t + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.42);
      });
    };
    ring();
    const id = setInterval(ring, 2500);
    return () => {
      clearInterval(id);
      void ctx.close().catch(() => {});
    };
  }, [on]);
}

export function IncomingCallRinger() {
  const { isLoaded, isSignedIn } = useAuth();
  const { data: me } = useMe();
  const enabled = !!(isLoaded && isSignedIn && me?.role && CALL_ROLES.has(me.role));
  const qc = useQueryClient();
  const [socketUp, setSocketUp] = useState(false);
  const { data: incoming = [] } = useIncomingSupportCalls(enabled, socketUp ? 60_000 : 30_000);
  const join = useJoinSupportSessionAudio();
  const [declined, setDeclined] = useState<Set<string>>(() => new Set());
  const [active, setActive] = useState<IncomingSupportCall | null>(null);
  const notifiedRef = useRef<Set<string>>(new Set());

  // Refetch when the backend says the incoming list may have changed (a member
  // started or left a call, a host picked up or hung up, a slot changed), and
  // catch up after a reconnect, since pushes sent while offline are lost.
  useEffect(() => {
    if (!enabled) return;
    let off: (() => void) | undefined;
    let cancelled = false;
    void getAdminSocket()
      .then((socket) => {
        if (cancelled) return;
        const refetch = () => void qc.invalidateQueries({ queryKey: ["support-calls-incoming"] });
        const onConnect = () => { setSocketUp(true); refetch(); };
        const onDisconnect = () => setSocketUp(false);
        setSocketUp(socket.connected);
        socket.on("admin:support_call_waiting", refetch);
        socket.on("admin:support_incoming_calls_changed", refetch);
        socket.on("connect", onConnect);
        socket.on("disconnect", onDisconnect);
        off = () => {
          socket.off("admin:support_call_waiting", refetch);
          socket.off("admin:support_incoming_calls_changed", refetch);
          socket.off("connect", onConnect);
          socket.off("disconnect", onDisconnect);
        };
      })
      .catch(() => setSocketUp(false));
    return () => { cancelled = true; off?.(); };
  }, [enabled, qc]);

  // A declined call rings again only if it is no longer waiting and comes back (member re-dials).
  useEffect(() => {
    setDeclined((prev) => {
      const waiting = new Set(incoming.map((c) => c.sessionId));
      const next = new Set([...prev].filter((id) => waiting.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [incoming]);

  const ringing = useMemo(
    () => (active ? null : incoming.find((c) => !declined.has(c.sessionId)) ?? null),
    [active, incoming, declined],
  );
  useRingtone(!!ringing);

  // Desktop notification (only if the admin already allowed them) for a tab in the background.
  useEffect(() => {
    if (!ringing || notifiedRef.current.has(ringing.sessionId)) return;
    notifiedRef.current.add(ringing.sessionId);
    if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
      try {
        new Notification(`📞 ${callerLabel(ringing)} is calling`, { body: ringing.title, tag: `support-call-${ringing.sessionId}` });
      } catch { /* not supported */ }
    }
  }, [ringing]);

  // Accept opens the call; a browser that already passed the microphone check
  // connects straight away (the member is waiting), otherwise the check shows first.
  const accept = useCallback((c: IncomingSupportCall) => setActive(c), []);
  const joinCall = useCallback(async (c: IncomingSupportCall): Promise<AudioCallJoin> => {
    const r = await join.mutateAsync(c.sessionId);
    const names = r.memberNames.filter(Boolean);
    return {
      token: r.token,
      wsUrl: r.wsUrl,
      title: r.title,
      peerName: names.length === 0 ? callerLabel(c) : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`,
      endsAt: r.endsAt,
      sessionId: r.sessionId,
      legId: r.legId,
      canRecord: r.canRecord,
      members: r.members ?? [],
    };
  }, [join]);

  if (!enabled) return null;

  return (
    <>
      {ringing && (
        <div
          role="alertdialog"
          aria-label="Incoming voice call"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[9998] w-[min(92vw,380px)] rounded-2xl p-4 shadow-2xl border border-[#1f4d45]"
          style={{ background: "linear-gradient(180deg,#0b3d36,#062a25)" }}
        >
          <div className="flex items-center gap-3">
            <div className="relative shrink-0">
              <span className="absolute inset-0 rounded-full animate-ping" style={{ background: "rgba(37,211,102,0.35)" }} />
              <div className="relative w-12 h-12 rounded-full flex items-center justify-center text-white font-semibold" style={{ background: "#128c7e" }}>
                {initials(ringing.memberNames[0] ?? "Member")}
              </div>
            </div>
            <div className="min-w-0 flex-1 text-white">
              <p className="text-[11px] uppercase tracking-widest text-white/60">Incoming voice call</p>
              <p className="text-base font-semibold truncate">{callerLabel(ringing)}</p>
              <p className="text-xs text-white/70 truncate">{CATEGORY[ringing.category] ?? "Support call"} · {ringing.title}</p>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setDeclined((prev) => new Set(prev).add(ringing.sessionId))}
              className="flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-semibold text-white"
              style={{ background: "#e53935" }}
            >
              <PhoneOff size={16} /> Decline
            </button>
            <button
              type="button"
              onClick={() => accept(ringing)}
              disabled={join.isPending}
              className="flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-semibold text-white disabled:opacity-60"
              style={{ background: "#22c55e" }}
            >
              <Phone size={16} /> {join.isPending ? "Connecting…" : "Accept"}
            </button>
          </div>
        </div>
      )}
      {active && (
        // Runs in the call dock: it can be minimized while the admin works in other pages.
        <DockedCall
          id={`support-session:${active.sessionId}`}
          title={active.title}
          kind="audio"
          onBusy={() => { setActive(null); toast("You're already on another call — end it first"); }}
        >
          <AdminSupportAudioCall
            title={active.title}
            peerName={callerLabel(active)}
            start={() => joinCall(active)}
            skipCheck={!!loadDevicePrefs().checked}
            onClose={() => {
              callDock.end(`support-session:${active.sessionId}`);
              setActive(null);
              void qc.invalidateQueries({ queryKey: ["support-calls-incoming"] });
            }}
          />
        </DockedCall>
      )}
    </>
  );
}
