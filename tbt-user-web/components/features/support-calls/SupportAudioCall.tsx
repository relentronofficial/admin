"use client";

// In-app voice call for a booked support call — WhatsApp-style: no meeting
// link, audio only, full screen. Both sides join the session's LiveKit room;
// the member sees "Ringing…" until the host picks up, then a call timer.
// Before connecting, a microphone check lets them pick mic + speaker.
// Once connected the call can be minimized to a small floating window and
// keeps going while the member uses the rest of the app (see CallDock).
import { useEffect, useRef, useState } from "react";
import {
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
import { Mic, MicOff, PhoneOff } from "lucide-react";
import { CallWindow, MinimizeCallButton, useCallWindow } from "@/components/calls/CallDock";
import { toast } from "react-hot-toast";
import { supportCallsService } from "@/lib/api/services/supportCalls.service";
import {
  ConnectionBadge,
  InCallDeviceMenu,
  PreCallCheck,
  RecordingNotice,
  useOnce,
  type CallDevicePrefs,
} from "./CallDevices";

export interface AudioCallJoin {
  token: string;
  wsUrl: string;
  title: string;
  /** Who the member is calling (the slot's host); shown until they pick up. */
  peerName: string | null;
  endsAt: string;
  /** Call-history leg, closed when this side hangs up. */
  legId?: string | null;
  /** The member's booking: used to raise a missed-call alert. */
  bookingId?: string;
}

/** How long the member rings with nobody picking up before the team is alerted. */
export const MISSED_CALL_AFTER_MS = 60_000;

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

  // Nobody picked up for a minute: alert the team (once), and say so.
  const [alerted, setAlerted] = useState(false);
  const ringingSince = useRef<number | null>(null);
  const reporting = useRef(false);
  const nextTryAt = useRef(0);
  useEffect(() => {
    if (!connected || peer) { ringingSince.current = null; return; }
    if (ringingSince.current == null) ringingSince.current = now;
    if (!join.bookingId || alerted || reporting.current) return;
    if (now - ringingSince.current < MISSED_CALL_AFTER_MS || now < nextTryAt.current) return;
    reporting.current = true;
    supportCallsService.reportMissed(join.bookingId)
      .then((r) => { if (r?.data?.alerted) setAlerted(true); else nextTryAt.current = Date.now() + 15_000; })
      .catch(() => { nextTryAt.current = Date.now() + 30_000; })
      .finally(() => { reporting.current = false; });
  }, [connected, peer, now, join.bookingId, alerted]);

  const peerName = peer?.name || join.peerName || "TBT Team";
  const others = remotes.length > 1 ? ` +${remotes.length - 1}` : "";

  let status: string;
  if (!connected) status = state === ConnectionState.Reconnecting ? "Reconnecting…" : "Connecting…";
  else if (!peer) status = `Ringing… waiting for ${join.peerName || "the host"} to join`;
  else status = mmss((now - (answeredAt ?? now)) / 1000);

  const hangUp = () => {
    void room.disconnect();
    onHangUp();
  };

  // Minimized: a compact strip; the call (timers, missed-call alert) runs on unchanged.
  const { minimized } = useCallWindow();
  if (minimized) {
    return (
      <div className="flex items-center gap-3 px-3 py-3 text-white" data-testid="mini-call">
        <span
          className="flex items-center justify-center w-11 h-11 shrink-0 rounded-full text-sm font-semibold"
          style={{ background: "#128c7e", boxShadow: peer ? "0 0 0 2px rgba(37,211,102,0.55)" : undefined }}
          aria-hidden
        >
          {initials(peer ? peerName : join.peerName || "TBT")}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold truncate">{peer ? `${peerName}${others}` : join.peerName || "TBT Team"}</p>
          <p className="text-[11px] text-white/75 font-mono truncate" aria-live="polite" data-testid="call-status">
            {!isMicrophoneEnabled && connected ? "Muted · " : ""}{status}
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
        {peer ? <SpeakingAvatar participant={peer} name={peerName} /> : <Avatar name={join.peerName || "TBT"} ringing={connected} speaking={false} />}
        <div className="text-center">
          <h2 className="text-2xl font-semibold">{peer ? `${peerName}${others}` : join.peerName || "TBT Team"}</h2>
          <p className="mt-1 text-sm text-white/75 font-mono" aria-live="polite" data-testid="call-status">{status}</p>
          {!isMicrophoneEnabled && connected && <p className="mt-2 text-xs text-white/60">You are muted</p>}
          {alerted && !peer && (
            <p className="mt-3 text-xs text-white/85 max-w-xs" role="status" data-testid="missed-call-notice">
              No one has picked up yet — we've alerted the team. Stay on the line, or they will call you back.
            </p>
          )}
        </div>
        <StartAudio label="Tap to turn on call audio" className="text-xs font-semibold px-4 py-2 rounded-full bg-white/15 text-white" />
      </div>

      <div className="flex items-center gap-10">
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
    if (join.legId) void supportCallsService.endLeg(join.legId, reason, reason === "closed").catch(() => {});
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
 * Audio call: microphone check first, then the call. `start` joins the
 * booking (mints the token) only once the member taps Join, so time spent on
 * the check never counts as ringing. Full screen; once connected it can be
 * minimized to a floating window (render it inside <DockedCall>).
 */
export function SupportAudioCall({
  title,
  peerName,
  start,
  onClose,
}: {
  title: string;
  peerName: string | null;
  start: () => Promise<AudioCallJoin>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [call, setCall] = useState<Connected | null>(null);

  const onJoin = async (prefs: CallDevicePrefs, micOn: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      setCall({ join: await start(), prefs, micOn });
    } catch (err: any) {
      toast.error(err?.message || "Could not start the call");
    } finally {
      setBusy(false);
    }
  };

  return (
    <CallWindow label="Voice call" canMinimize={!!call} className="overflow-y-auto" fullZIndex={10000} style={{ background: BG }}>
      {call ? (
        <InRoom call={call} onClose={onClose} />
      ) : (
        <PreCallCheck title={title} peerName={peerName} busy={busy} onJoin={onJoin} onCancel={onClose} />
      )}
    </CallWindow>
  );
}
