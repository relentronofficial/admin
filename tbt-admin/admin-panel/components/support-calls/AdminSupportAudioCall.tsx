"use client";

// Host side of the in-app support-call voice call (no meeting link) — the same
// WhatsApp-style screen members get in tbt-user-web
// (components/features/support-calls/SupportAudioCall.tsx); keep the two in step.
// The host waits for the booked member(s), then a call timer runs.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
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
import { toast } from "react-hot-toast";

export interface AudioCallJoin {
  token: string;
  wsUrl: string;
  title: string;
  /** The booked member(s); shown until someone joins. */
  peerName: string | null;
  endsAt: string;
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

  return (
    <div className="flex flex-col items-center justify-between h-full w-full px-6 pt-[max(3rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))] text-white">
      <div className="flex flex-col items-center text-center gap-1">
        <p className="text-[11px] uppercase tracking-widest text-white/60">🔒 TBT voice call</p>
        <p className="text-xs text-white/70 max-w-xs truncate">{join.title}</p>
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

/** Full-screen audio call. Rendered in a portal so it covers dialogs and the app shell. */
export function AdminSupportAudioCall({ join, onClose }: { join: AudioCallJoin; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
  if (!mounted) return null;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Voice call" className="fixed inset-0 z-[10000]" style={{ background: BG }}>
      <LiveKitRoom
        serverUrl={join.wsUrl}
        token={join.token}
        connect
        audio
        video={false}
        options={{ adaptiveStream: false, dynacast: false }}
        onDisconnected={onClose}
        onMediaDeviceFailure={() => toast.error("Allow microphone access to talk on the call")}
        onError={(e) => toast.error(e?.message || "The call could not connect")}
        className="h-full w-full"
      >
        <RoomAudioRenderer />
        <CallBody join={join} onHangUp={onClose} />
      </LiveKitRoom>
    </div>,
    document.body,
  );
}
