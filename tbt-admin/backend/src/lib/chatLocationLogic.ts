// Pure rules for location messages in group and direct chats (WhatsApp-style).
// A location is stored on its message (chat_group_messages.location /
// direct_messages.location). No Prisma/config imports, so it is unit-tested
// without a database. DB work lives in lib/chatLocationHandlers.ts and the
// send handlers of each chat.

/** A fix vaguer than this is a network guess, not a position. */
export const MAX_ACCURACY_METERS = 5000;
/** WhatsApp's choices: 15 minutes, 1 hour, 8 hours. */
export const LIVE_DURATIONS_SECONDS = [900, 3600, 28800];

export interface GeoFix {
  latitude: number;
  longitude: number;
  /** Radius in metres the device reports for this fix. */
  accuracy: number;
}

export interface ChatLocation extends GeoFix {
  kind: 'current' | 'live';
  updatedAt: string;
  /** Live only. */
  expiresAt?: string;
  /** Live only: set when the sender stops sharing before it expires. */
  endedAt?: string;
}

type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate a position reported by a device. */
export function parseGeoFix(raw: unknown): Result<GeoFix> {
  const { latitude, longitude, accuracy } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!isNumber(latitude) || !isNumber(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return { ok: false, message: 'That is not a valid location.' };
  }
  if (!isNumber(accuracy) || accuracy <= 0) return { ok: false, message: 'The accuracy of the location is missing.' };
  if (accuracy > MAX_ACCURACY_METERS) {
    return { ok: false, message: 'Your location is not precise enough to share. Turn on GPS and try again.' };
  }
  // 7 decimals is about 1 cm. Accuracy is rounded up, never flattered.
  const round = (n: number) => Math.round(n * 1e7) / 1e7;
  return {
    ok: true,
    value: { latitude: round(latitude), longitude: round(longitude), accuracy: Math.ceil(accuracy * 10) / 10 },
  };
}

/** Validate a location sent as a new message. */
export function parseLocationInput(raw: unknown, now: Date): Result<ChatLocation> {
  const fix = parseGeoFix(raw);
  if (!fix.ok) return fix;
  const { kind, durationSeconds } = raw as Record<string, unknown>;
  if (kind === 'current') return { ok: true, value: { kind, ...fix.value, updatedAt: now.toISOString() } };
  if (kind !== 'live') return { ok: false, message: 'Unknown kind of location.' };
  if (!LIVE_DURATIONS_SECONDS.includes(durationSeconds as number)) {
    return { ok: false, message: 'Choose how long to share your live location.' };
  }
  return {
    ok: true,
    value: {
      kind,
      ...fix.value,
      updatedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + (durationSeconds as number) * 1000).toISOString(),
    },
  };
}

/**
 * The location in a send request (null when there is none). It is sent on its
 * own: no text, attachment or poll.
 */
export function locationFromBody(
  b: { location?: unknown; body?: string; mediaUrl?: string; poll?: unknown } | undefined,
  now = new Date(),
): { location: ChatLocation | null; error?: string } {
  if (b?.location == null) return { location: null };
  if (b.mediaUrl || b.body?.trim() || b.poll != null) return { location: null, error: 'A location is sent on its own.' };
  const parsed = parseLocationInput(b.location, now);
  return parsed.ok ? { location: parsed.value } : { location: null, error: parsed.message };
}

export function isLive(loc: ChatLocation, now: Date): boolean {
  return loc.kind === 'live' && !loc.endedAt && !!loc.expiresAt && new Date(loc.expiresAt) > now;
}

/**
 * The message text stored with a location. Chat lists, quotes, pins,
 * notifications and app versions without locations all show it. It never
 * holds coordinates, so an ended live location cannot be read from it.
 */
export const locationBody = (loc: ChatLocation): string => (loc.kind === 'live' ? '📍 Live location' : '📍 Location');

/** Location as sent to clients. The place is withheld once a live location has ended. */
export function locationJson(loc: ChatLocation, deletedAt: Date | null = null, now = new Date()) {
  const live = !deletedAt && isLive(loc, now);
  const visible = loc.kind === 'current' || live;
  return {
    kind: loc.kind,
    live,
    latitude: visible ? loc.latitude : null,
    longitude: visible ? loc.longitude : null,
    accuracy: visible ? loc.accuracy : null,
    updatedAt: loc.updatedAt,
    expiresAt: loc.expiresAt ?? null,
    endedAt: loc.endedAt ?? null,
  };
}
