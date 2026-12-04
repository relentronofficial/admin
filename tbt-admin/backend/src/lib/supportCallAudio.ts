// In-app audio for Expert Support Calls: a WhatsApp-style voice call between
// the booked member(s) and the admin hosting the slot, with no meeting link.
// Each session gets its own LiveKit room; tokens grant audio only (microphone)
// and are minted per join, inside the same join window as a meeting link.
// Same LiveKit plumbing as onboardingLiveKit.ts (dynamic import, env-driven).

export const SUPPORT_CALL_ROOM_PREFIX = 'support-call-';

export function supportCallRoomName(sessionId: string): string {
  return `${SUPPORT_CALL_ROOM_PREFIX}${sessionId}`;
}

type LiveKitEnv = { LIVEKIT_API_KEY?: string; LIVEKIT_API_SECRET?: string; LIVEKIT_WS_URL?: string };

export function isSupportCallAudioConfigured(env: LiveKitEnv): boolean {
  return !!(env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET && env.LIVEKIT_WS_URL);
}

/** Identities are prefixed so each side can tell the host from members in the room. */
export function supportCallIdentity(kind: 'member' | 'host', id: string): string {
  return `${kind}:${id}`;
}

export interface SupportCallAudioJoin {
  mode: 'audio';
  token: string;
  wsUrl: string;
  roomName: string;
}

/**
 * Mint an audio-only token for a support-call room. The host also gets
 * roomAdmin (so they can mute or remove a member); members only publish
 * their microphone and listen. TTL is the remaining call time plus slack.
 */
export async function mintSupportCallAudioToken(
  env: Required<LiveKitEnv>,
  params: { sessionId: string; identity: string; name: string; role: 'host' | 'member'; ttlSeconds: number },
): Promise<SupportCallAudioJoin> {
  const { AccessToken, TrackSource } = await import('livekit-server-sdk');
  const at = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    identity: params.identity,
    name: params.name,
    ttl: Math.max(600, Math.round(params.ttlSeconds)),
    metadata: JSON.stringify({ role: params.role }),
  });
  const roomName = supportCallRoomName(params.sessionId);
  at.addGrant({
    room: roomName,
    roomJoin: true,
    roomAdmin: params.role === 'host',
    canPublish: true,
    canPublishSources: [TrackSource.MICROPHONE],
    canSubscribe: true,
    canPublishData: false,
  });
  return { mode: 'audio', token: await at.toJwt(), wsUrl: env.LIVEKIT_WS_URL, roomName };
}
