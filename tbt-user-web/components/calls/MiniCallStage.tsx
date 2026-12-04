"use client";

/**
 * What a minimized video call shows: one video (a screen share, else whoever
 * is speaking) and the essential controls. Must be rendered inside the call's
 * <LiveKitRoom>. The full call view stays mounted (hidden) next to it, so
 * chat, polls and the rest are as they were when the call is opened again.
 */
import { useEffect, useRef, useState } from "react";
import {
  VideoTrack,
  isTrackReference,
  useConnectionState,
  useLocalParticipant,
  useRemoteParticipants,
  useSpeakingParticipants,
  useTracks,
} from "@livekit/components-react";
import { ConnectionState, Track } from "livekit-client";
import { Mic, MicOff, PhoneOff, PictureInPicture2, Users, Video, VideoOff } from "lucide-react";
import { pickMainTrack } from "@/lib/calls/callDock";

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

function RoundBtn({
  label, onClick, danger, off, disabled, children,
}: { label: string; onClick: () => void; danger?: boolean; off?: boolean; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex items-center justify-center w-9 h-9 rounded-full text-white transition-opacity hover:opacity-90 disabled:opacity-40"
      style={{ background: danger ? "#e53935" : off ? "#ffffff" : "rgba(255,255,255,0.14)", color: off && !danger ? "#111" : "#fff" }}
    >
      {children}
    </button>
  );
}

export function MiniCallStage({ onHangUp, camera = true }: { onHangUp: () => void; camera?: boolean }) {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const speaking = useSpeakingParticipants();
  const remotes = useRemoteParticipants();
  const state = useConnectionState();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();

  const main = pickMainTrack(tracks, speaking.map((p) => p.identity));
  const showVideo = !!main && isTrackReference(main) && !main.publication.isMuted;
  const name = main ? (main.participant.isLocal ? "You" : main.participant.name || main.participant.identity) : "";

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [pipSupported, setPipSupported] = useState(false);
  useEffect(() => {
    setPipSupported(typeof document !== "undefined" && !!(document as any).pictureInPictureEnabled);
  }, []);
  const popOut = async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if ((document as any).pictureInPictureElement === v) await (document as any).exitPictureInPicture();
      else await (v as any).requestPictureInPicture();
    } catch { /* the browser refused (e.g. no video yet) */ }
  };

  const connected = state === ConnectionState.Connected;

  return (
    <div className="flex flex-col text-white" data-testid="mini-call">
      <div className="relative w-full bg-black" style={{ aspectRatio: "16 / 9" }}>
        {showVideo && main && isTrackReference(main) ? (
          <VideoTrack
            ref={videoRef}
            trackRef={main}
            className="absolute inset-0 w-full h-full"
            style={{ objectFit: main.source === Track.Source.ScreenShare ? "contain" : "cover" }}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <span
              className="flex items-center justify-center w-16 h-16 rounded-full text-xl font-semibold"
              style={{ background: "#1f2937" }}
              aria-hidden
            >
              {name ? initials(name) : <Users size={22} />}
            </span>
          </div>
        )}
        <div className="absolute left-2 bottom-2 right-2 flex items-center gap-1.5 text-[11px]">
          {name && <span className="px-1.5 py-0.5 rounded bg-black/60 truncate max-w-[60%]">{name}</span>}
          <span className="ml-auto flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/60" title="People on the call">
            <Users size={11} /> {remotes.length + 1}
          </span>
        </div>
        {!connected && (
          <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/70 text-[11px]" role="status">
            {state === ConnectionState.Reconnecting ? "Reconnecting…" : "Connecting…"}
          </div>
        )}
      </div>
      <div className="flex items-center justify-center gap-3 py-2" style={{ background: "#111" }}>
        <RoundBtn
          label={isMicrophoneEnabled ? "Mute" : "Unmute"}
          off={!isMicrophoneEnabled}
          disabled={!connected}
          onClick={() => void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
        >
          {isMicrophoneEnabled ? <Mic size={16} /> : <MicOff size={16} />}
        </RoundBtn>
        {camera && (
          <RoundBtn
            label={isCameraEnabled ? "Turn camera off" : "Turn camera on"}
            off={!isCameraEnabled}
            disabled={!connected}
            onClick={() => void localParticipant.setCameraEnabled(!isCameraEnabled)}
          >
            {isCameraEnabled ? <Video size={16} /> : <VideoOff size={16} />}
          </RoundBtn>
        )}
        {pipSupported && showVideo && (
          <RoundBtn label="Picture-in-picture — float the video over other apps" onClick={() => void popOut()}>
            <PictureInPicture2 size={16} />
          </RoundBtn>
        )}
        <RoundBtn label="Leave the call" danger onClick={onHangUp}>
          <PhoneOff size={16} />
        </RoundBtn>
      </div>
    </div>
  );
}
