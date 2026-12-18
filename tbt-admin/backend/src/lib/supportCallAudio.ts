// In-app audio for Expert Support Calls: a WhatsApp-style voice call between
// the booked member(s) and the admin hosting the slot, with no meeting link.
// Each session gets its own LiveKit room; tokens grant audio only (microphone)
// and are minted per join, inside the same join window as a meeting link.
// Same LiveKit plumbing as onboardingLiveKit.ts (dynamic import, env-driven).

export const SUPPORT_CALL_ROOM_PREFIX = 'support-call-';

export function supportCallRoomName(sessionId: string): string {
  return `${SUPPORT_CALL_ROOM_PREFIX}${sessionId}`;
}

/** The session id inside a support-call room name, or null for any other room. */
export function supportCallSessionIdFromRoom(roomName: string): string | null {
  if (typeof roomName !== 'string' || !roomName.startsWith(SUPPORT_CALL_ROOM_PREFIX)) return null;
  const id = roomName.slice(SUPPORT_CALL_ROOM_PREFIX.length);
  return id ? id : null;
}

/**
 * Admin-only socket event: the list behind GET /support-entitlements/calls/incoming
 * may have changed (someone joined or left a call room, a host picked up or hung
 * up, a slot changed). Admin panels refetch that list when it arrives instead of
 * polling every few seconds. Carries no member data.
 */
export const ADMIN_INCOMING_CALLS_EVENT = 'admin:support_incoming_calls_changed';

/** How long after a join/hang-up request to announce again: the LiveKit room
 * itself changes a moment after the API call, when the client (dis)connects. */
export const INCOMING_CALLS_RECHECK_MS = 4_000;

type AdminEmitter = { to: (room: string) => { emit: (event: string, payload: unknown) => unknown } } | null | undefined;

export function notifyIncomingCallsChanged(
  io: AdminEmitter,
  change: { sessionId?: string | null; reason: string },
  opts: { recheckAfterMs?: number } = {},
): void {
  const send = () => {
    try {
      io?.to('admin').emit(ADMIN_INCOMING_CALLS_EVENT, { sessionId: change.sessionId ?? null, reason: change.reason });
    } catch { /* a missed push is covered by the panel's slow fallback poll */ }
  };
  send();
  if (opts.recheckAfterMs && opts.recheckAfterMs > 0) {
    const t = setTimeout(send, opts.recheckAfterMs);
    (t as any)?.unref?.();
  }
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

export async function getSupportCallRoomService(env: Required<LiveKitEnv>) {
  const { RoomServiceClient } = await import('livekit-server-sdk');
  return new RoomServiceClient(env.LIVEKIT_WS_URL.replace(/^wss?:\/\//, 'https://'), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
}

export interface RoomPerson {
  identity: string;
  name?: string;
  /** Unix seconds (LiveKit ParticipantInfo.joinedAt). */
  joinedAt?: number | bigint;
}

export interface IncomingSupportCall {
  sessionId: string;
  title: string;
  category: string;
  startsAt: string;
  endsAt: string;
  hostAdminId: string | null;
  memberNames: string[];
  /** The waiting members (ids from their `member:<id>` room identity), for the Member 360 panel. */
  members: Array<{ id: string; name: string }>;
  /** When the first member still in the room joined (ISO). */
  waitingSince: string | null;
}

/**
 * A call is "incoming" for the host side while at least one booked member is
 * in the session's room and no host has picked up yet. Pure: callers pass the
 * room members they read from LiveKit.
 */
export function incomingCalls(
  sessions: Array<{ id: string; title: string; category: string; startsAt: Date; endsAt: Date; hostAdminId: string | null }>,
  peopleBySession: Map<string, RoomPerson[]>,
): IncomingSupportCall[] {
  const out: IncomingSupportCall[] = [];
  for (const s of sessions) {
    const people = peopleBySession.get(s.id) ?? [];
    const members = people.filter((p) => p.identity.startsWith('member:'));
    const hostIn = people.some((p) => p.identity.startsWith('host:'));
    if (members.length === 0 || hostIn) continue;
    const firstJoin = members.reduce<number | null>((min, p) => {
      const t = p.joinedAt == null ? null : Number(p.joinedAt);
      return t && (min == null || t < min) ? t : min;
    }, null);
    out.push({
      sessionId: s.id,
      title: s.title,
      category: s.category,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      hostAdminId: s.hostAdminId,
      memberNames: members.map((m) => m.name || 'Member'),
      members: members.map((m) => ({ id: m.identity.slice('member:'.length), name: m.name || 'Member' })),
      waitingSince: firstJoin ? new Date(firstJoin * 1000).toISOString() : null,
    });
  }
  return out.sort((a, b) => (a.waitingSince ?? '').localeCompare(b.waitingSince ?? ''));
}
