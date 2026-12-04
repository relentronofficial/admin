"use client";

// Host side of the in-app support-call voice call (no meeting link) — the same
// WhatsApp-style screen members get in tbt-user-web
// (components/features/support-calls/SupportAudioCall.tsx); keep the two in step.
// The host waits for the booked member(s), then a call timer runs.
// Once connected the call can be minimized to a floating window and keeps
// going while the admin uses the rest of the panel (see CallDock).
import { useEffect, useMemo, useRef, useState } from "react";
import {
  useIsRecording,
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  useConnectionState,
  useIsSpeaking,
  useLocalParticipant,
  useRemoteParticipants,
  useRoomContext,
} from "@livekit/components-react";
import { ConnectionState, type Participant } from "livekit-client";
import { Circle, Mic, MicOff, PhoneOff, Square } from "lucide-react";
import { CallWindow, MinimizeCallButton, useCallWindow } from "@/components/calls/CallDock";
import { CallMemberSidebar, OpenMemberPanelButton, callMembers } from "@/components/calls/CallMemberSidebar";
import { toast } from "react-hot-toast";
import apiClient from "@/lib/api/apiClient";
import {
  ConnectionBadge,
  InCallDeviceMenu,
  PreCallCheck,
  RecordingNotice,
  loadDevicePrefs,
  useOnce,
  type CallDevicePrefs,
} from "./CallDevices";

export interface AudioCallJoin {
  token: string;
  wsUrl: string;
  title: string;
  /** The booked member(s); shown until someone joins. */
  peerName: string | null;
  endsAt: string;
  sessionId: string;
  /** Call-history leg, closed when the host hangs up. */
  legId?: string | null;
  /** Recording to private storage is available on this server. */
  canRecord?: boolean;
  /** Booked members (id + name), for the member panel beside the call. */
  members?: Array<{ id: string; name: string }>;
}

const BG = "linear-gradient(180deg, #0b3d36 0%, #062a25 55%, #041c19 100%)";

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "T";
}

function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${m}:${sec}` : `${m}:${sec}`;
}

function Avatar({ name, ringing, speaking }: { name: string; ringing: boolean; speaking: boolean }) {
  return (
    <div className="relative flex items-center justify-center" style={{ width: 168, height: 168 }}>
      {ringing && (
        <>
          <span className="absolute inset-0 rounded-full animate-ping" style={{ background: "rgba(37,211,102,0.18)" }} />
          <span className="absolute inset-4 rounded-full animate-pulse" style={{ background: "rgba(37,211,102,0.12)" }} />
        </>
      )}
      <div
        className="relative flex items-center justify-center rounded-full text-4xl font-semibold text-white transition-shadow"
        style={{
          width: 128,
          height: 128,
          background: "#128c7e",
          boxShadow: speaking ? "0 0 0 6px rgba(37,211,102,0.55)" : "0 0 0 2px rgba(255,255,255,0.12)",
        }}
        aria-hidden
      >
        {initials(name)}
      </div>
    </div>
  );
}

function SpeakingAvatar({ participant, name }: { participant: Participant; name: string }) {
  const speaking = useIsSpeaking(participant);
  return <Avatar name={name} ringing={false} speaking={speaking} />;
}

function CallBody({ join, onHangUp }: { join: AudioCallJoin; onHangUp: () => void }) {
  const room = useRoomContext();
  const state = useConnectionState();
  const remotes = useRemoteParticipants();
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const [answeredAt, setAnsweredAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const peer = remotes[0] ?? null;
  const connected = state === ConnectionState.Connected;

  useEffect(() => {
    if (peer && answeredAt == null) setAnsweredAt(Date.now());
    if (!peer && answeredAt != null) setAnsweredAt(null);
  }, [peer, answeredAt]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // The slot's time is up: end the call for this side.
  const endsAtMs = new Date(join.endsAt).getTime();
  useEffect(() => {
    if (now >= endsAtMs) {
      toast("The call time is over");
      onHangUp();
    }
  }, [now, endsAtMs, onHangUp]);

  // Recording: the room's own flag (seen by everyone) once LiveKit starts it.
  const isRecording = useIsRecording();
  const [recPending, setRecPending] = useState(false);
  const toggleRecording = async () => {
    if (recPending) return;
    if (!isRecording && !window.confirm("Record this call? Everyone on the call will see that it is being recorded.")) return;
    setRecPending(true);
    try {
      await apiClient.post(`/api/support-entitlements/sessions/${join.sessionId}/recording/${isRecording ? "stop" : "start"}`);
      toast.success(isRecording ? "Recording stopped — find it in Call History" : "Recording started");
    } catch (err: any) {
      toast.error(err?.message || err?.error || "Could not change the recording");
    } finally {
      // LiveKit flips the room's recording flag a moment after the request.
      setTimeout(() => setRecPending(false), 2500);
    }
  };

  const peerName = peer?.name || join.peerName || "Member";
  const others = remotes.length > 1 ? ` +${remotes.length - 1}` : "";

  let status: string;
  if (!connected) status = state === ConnectionState.Reconnecting ? "Reconnecting…" : "Connecting…";
  else if (!peer) status = `Waiting for ${join.peerName || "the member"} to join…`;
  else status = mmss((now - (answeredAt ?? now)) / 1000);

  const hangUp = () => {
    void room.disconnect();
    onHangUp();
  };

  // Minimized: a compact strip; the call (timer, recording) runs on unchanged.
  const { minimized } = useCallWindow();
  if (minimized) {
    return (
      <div className="flex items-center gap-3 px-3 py-3 text-white" data-testid="mini-call">
        <span
          className="flex items-center justify-center w-11 h-11 shrink-0 rounded-full text-sm font-semibold"
          style={{ background: "#128c7e", boxShadow: peer ? "0 0 0 2px rgba(37,211,102,0.55)" : undefined }}
          aria-hidden
        >
          {initials(peer ? peerName : join.peerName || "Member")}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold truncate">{peer ? `${peerName}${others}` : join.peerName || "Member"}</p>
          <p className="text-[11px] text-white/75 font-mono truncate" aria-live="polite">
            {isRecording ? "● Rec · " : ""}{!isMicrophoneEnabled && connected ? "Muted · " : ""}{status}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
          disabled={!connected}
          aria-label={isMicrophoneEnabled ? "Mute" : "Unmute"}
          aria-pressed={!isMicrophoneEnabled}
          className="flex items-center justify-center w-9 h-9 shrink-0 rounded-full disabled:opacity-40"
          style={{ background: isMicrophoneEnabled ? "rgba(255,255,255,0.14)" : "#ffffff" }}
        >
          {isMicrophoneEnabled ? <Mic size={16} /> : <MicOff size={16} color="#062a25" />}
        </button>
        <button
          type="button"
          onClick={hangUp}
          aria-label="End call"
          className="flex items-center justify-center w-9 h-9 shrink-0 rounded-full"
          style={{ background: "#e53935" }}
        >
          <PhoneOff size={16} />
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-between h-full w-full px-6 pt-[max(3rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))] text-white">
      <div className="relative w-full flex flex-col items-center text-center gap-1">
        <div className="absolute left-0 top-0"><MinimizeCallButton style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }} className="flex items-center justify-center w-9 h-9 rounded-full" /></div>
        <div className="absolute right-0 top-0"><InCallDeviceMenu /></div>
        <p className="text-[11px] uppercase tracking-widest text-white/60">🔒 TBT voice call</p>
        <p className="text-xs text-white/70 max-w-[70%] truncate">{join.title}</p>
        {connected && <ConnectionBadge />}
        <div className="mt-1"><RecordingNotice /></div>
      </div>

      <div className="flex flex-col items-center gap-5">
        {peer ? <SpeakingAvatar participant={peer} name={peerName} /> : <Avatar name={join.peerName || "Member"} ringing={connected} speaking={false} />}
        <div className="text-center">
          <h2 className="text-2xl font-semibold">{peer ? `${peerName}${others}` : join.peerName || "Member"}</h2>
          <p className="mt-1 text-sm text-white/75 font-mono" aria-live="polite" data-testid="call-status">{status}</p>
          {!isMicrophoneEnabled && connected && <p className="mt-2 text-xs text-white/60">You are muted</p>}
        </div>
        <StartAudio label="Tap to turn on call audio" className="text-xs font-semibold px-4 py-2 rounded-full bg-white/15 text-white" />
      </div>

      <div className="flex items-center gap-8 sm:gap-10">
        <button
          type="button"
          onClick={() => void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
          disabled={!connected}
          aria-label={isMicrophoneEnabled ? "Mute" : "Unmute"}
          aria-pressed={!isMicrophoneEnabled}
          className="flex flex-col items-center gap-2 disabled:opacity-40"
        >
          <span className="flex items-center justify-center w-16 h-16 rounded-full" style={{ background: isMicrophoneEnabled ? "rgba(255,255,255,0.14)" : "#ffffff" }}>
            {isMicrophoneEnabled ? <Mic size={26} /> : <MicOff size={26} color="#062a25" />}
          </span>
          <span className="text-[11px] text-white/70">{isMicrophoneEnabled ? "Mute" : "Unmute"}</span>
        </button>
        {join.canRecord && (
          <button
            type="button"
            onClick={() => void toggleRecording()}
            disabled={!connected || recPending}
            aria-label={isRecording ? "Stop recording" : "Record call"}
            aria-pressed={isRecording}
            className="flex flex-col items-center gap-2 disabled:opacity-40"
          >
            <span className="flex items-center justify-center w-16 h-16 rounded-full" style={{ background: isRecording ? "#ffffff" : "rgba(255,255,255,0.14)" }}>
              {isRecording ? <Square size={22} color="#e53935" fill="#e53935" /> : <Circle size={24} color="#ff5252" fill="#ff5252" />}
            </span>
            <span className="text-[11px] text-white/70">{recPending ? "…" : isRecording ? "Stop rec" : "Record"}</span>
          </button>
        )}
        <button type="button" onClick={hangUp} aria-label="End call" className="flex flex-col items-center gap-2">
          <span className="flex items-center justify-center w-16 h-16 rounded-full" style={{ background: "#e53935" }}>
            <PhoneOff size={26} />
          </span>
          <span className="text-[11px] text-white/70">End</span>
        </button>
      </div>
    </div>
  );
}

interface Connected {
  join: AudioCallJoin;
  prefs: CallDevicePrefs;
  micOn: boolean;
}

function InRoom({ call, onClose }: { call: Connected; onClose: () => void }) {
  const { join, prefs, micOn } = call;
  // Close this side's call-history leg exactly once: hang-up, time over, drop or tab close.
  const leave = useOnce((reason) => {
    if (join.legId) void apiClient.post(`/api/support-entitlements/calls/legs/${join.legId}/end`, { reason }).catch(() => {});
  });
  const hangUp = (reason: string) => { leave(reason); onClose(); };
  return (
    <LiveKitRoom
      serverUrl={join.wsUrl}
      token={join.token}
      connect
      audio={micOn ? (prefs.micId ? { deviceId: prefs.micId } : true) : false}
      video={false}
      options={{ adaptiveStream: false, dynacast: false, ...(prefs.speakerId ? { audioOutput: { deviceId: prefs.speakerId } } : {}) }}
      onDisconnected={() => hangUp("disconnected")}
      onMediaDeviceFailure={() => toast.error("Allow microphone access to talk on the call")}
      onError={(e) => toast.error(e?.message || "The call could not connect")}
      className="h-full w-full"
    >
      <RoomAudioRenderer />
      <CallBody join={join} onHangUp={() => hangUp("hangup")} />
    </LiveKitRoom>
  );
}

/**
 * Audio call: microphone check first (skipped when answering a ringing call
 * on a browser that already passed it), then the call. `start` joins the
 * session only once the host taps Join. Full screen; once connected it can be
 * minimized to a floating window (render it inside <DockedCall>).
 */
export function AdminSupportAudioCall({
  title,
  peerName,
  start,
  skipCheck = false,
  onClose,
}: {
  title: string;
  peerName: string | null;
  start: () => Promise<AudioCallJoin>;
  skipCheck?: boolean;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [call, setCall] = useState<Connected | null>(null);
  const autoStarted = useRef(false);
  // The member panel shows once the call is joined (the join names the booked members).
  const members = useMemo(() => (call ? callMembers(call.join.members) : []), [call]);

  const onJoin = async (prefs: CallDevicePrefs, micOn: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      setCall({ join: await start(), prefs, micOn });
    } catch (err: any) {
      toast.error(err?.message || err?.error || "Could not start the call");
      if (skipCheck) onClose();
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (skipCheck && !autoStarted.current) {
      autoStarted.current = true;
      void onJoin(loadDevicePrefs(), true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <CallWindow
      label="Voice call"
      canMinimize={!!call}
      className="overflow-y-auto"
      fullZIndex={10000}
      style={{ background: BG }}
      miniActions={members.length ? <OpenMemberPanelButton /> : undefined}
    >
      <CallMemberSidebar members={members} context={`call:support-session:${call?.join.sessionId ?? ""}`} sessionId={call?.join.sessionId ?? null}>
        {call ? (
          <InRoom call={call} onClose={onClose} />
        ) : skipCheck ? (
          <div className="h-full flex items-center justify-center text-white/80 text-sm">Connecting…</div>
        ) : (
          <PreCallCheck title={title} peerName={peerName} busy={busy} onJoin={onJoin} onCancel={onClose} />
        )}
      </CallMemberSidebar>
    </CallWindow>
  );
}
