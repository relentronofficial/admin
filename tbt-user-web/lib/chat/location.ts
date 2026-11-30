// Location sharing in chats: reading the device position, deciding when it is
// precise enough, sending live updates, and the map maths.
// Kept identical in tbt-user-web (lib/chat) and tbt-admin/admin-panel (lib/utils).

/** Positions at least this precise are shared without a warning. */
export const TARGET_ACCURACY_METERS = 5;
/** How long to wait for that before offering what we have. */
export const SEARCH_MS = 30_000;

export const LIVE_DURATIONS = [
  { seconds: 900, label: "15 minutes" },
  { seconds: 3600, label: "1 hour" },
  { seconds: 28800, label: "8 hours" },
];

/** A location on a message. Coordinates are null once a live one has ended. */
export interface ChatLocation {
  kind: "current" | "live";
  live: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  updatedAt: string;
  expiresAt: string | null;
  endedAt: string | null;
}

export interface GeoFix {
  latitude: number;
  longitude: number;
  /** Metres. */
  accuracy: number;
  /** Device time it was measured, ms. */
  at: number;
}

export interface NewLocation {
  kind: "current" | "live";
  latitude: number;
  longitude: number;
  accuracy: number;
  durationSeconds?: number;
}

export const toFix = (p: GeolocationPosition): GeoFix => ({
  latitude: p.coords.latitude,
  longitude: p.coords.longitude,
  accuracy: p.coords.accuracy,
  at: Date.now(),
});

/** Keep the most precise recent position while searching. */
export function pickFix(prev: GeoFix | null, next: GeoFix): GeoFix {
  if (!prev || next.accuracy <= TARGET_ACCURACY_METERS || next.accuracy <= prev.accuracy) return next;
  return next.at - prev.at > 15_000 ? next : prev;
}

/** ready: within 5 m · refining: still improving · vague: gave up improving. */
export function fixPhase(fix: GeoFix | null, elapsedMs: number): "searching" | "refining" | "ready" | "vague" {
  if (fix && fix.accuracy <= TARGET_ACCURACY_METERS) return "ready";
  if (elapsedMs < SEARCH_MS) return fix ? "refining" : "searching";
  return fix ? "vague" : "searching";
}

/** Rounded up, so it never claims more than the device reported. */
export const accuracyText = (meters: number): string =>
  meters >= 1000 ? `${(Math.ceil(meters / 100) / 10).toFixed(1)} km` : `${Math.ceil(meters)} m`;

const rad = (d: number) => (d * Math.PI) / 180;

export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Whether a live position is worth sending: precise ones at once (at most every
 * 4 s, when moved 5 m or every 30 s), vaguer ones only when nothing has been
 * sent for 20 s, so they don't replace a precise position.
 */
export function shouldSendFix(last: GeoFix | null, next: GeoFix): boolean {
  if (!last) return true;
  const waited = next.at - last.at;
  if (next.accuracy > TARGET_ACCURACY_METERS) return waited >= 20_000;
  if (waited < 4_000) return false;
  return last.accuracy > TARGET_ACCURACY_METERS || distanceMeters(last, next) >= TARGET_ACCURACY_METERS || waited >= 30_000;
}

export function isLocationLive(loc: ChatLocation, now: number): boolean {
  return loc.kind === "live" && loc.live && !!loc.expiresAt && new Date(loc.expiresAt).getTime() > now;
}

export const mapsUrl = (loc: { latitude: number; longitude: number }) =>
  `https://www.google.com/maps/search/?api=1&query=${loc.latitude},${loc.longitude}`;

// ── Map preview (OpenStreetMap tiles) ───────────────────────────────────────

const TILE = 256;

/** Tiles that cover a width × height preview centred on the point, and the accuracy circle's radius in pixels. */
export function mapView(p: { latitude: number; longitude: number; accuracy: number }, width: number, height: number) {
  const lat = Math.max(-85, Math.min(85, p.latitude));
  let zoom = 17;
  const metersPerPixel = (z: number) => (156543.03392 * Math.cos(rad(lat))) / 2 ** z;
  while (zoom > 3 && p.accuracy / metersPerPixel(zoom) > height * 0.4) zoom--;
  const size = TILE * 2 ** zoom;
  const x = ((p.longitude + 180) / 360) * size;
  const y = ((1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2) * size;
  const left = x - width / 2;
  const top = y - height / 2;
  const tiles: Array<{ url: string; left: number; top: number }> = [];
  for (let tx = Math.floor(left / TILE); tx * TILE < left + width; tx++) {
    for (let ty = Math.floor(top / TILE); ty * TILE < top + height; ty++) {
      const n = 2 ** zoom;
      if (ty < 0 || ty >= n) continue;
      tiles.push({
        url: `https://tile.openstreetmap.org/${zoom}/${((tx % n) + n) % n}/${ty}.png`,
        left: Math.round(tx * TILE - left),
        top: Math.round(ty * TILE - top),
      });
    }
  }
  return { tiles, radius: p.accuracy / metersPerPixel(zoom) };
}

// ── Live sharing from this browser ──────────────────────────────────────────
// Runs while a page of the app is open. Shares started here are remembered, so
// a reload picks them up again when their message is next on screen.

type Send = (path: string, fix: Omit<GeoFix, "at">) => Promise<unknown>;
interface Share {
  path: string;
  expiresAt: string;
}

const STORE = "tbt_live_locations";
const active = new Map<string, () => void>();

function readStore(): Record<string, Share> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function writeStore(change: (s: Record<string, Share>) => void) {
  try {
    const s = readStore();
    change(s);
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    /* storage unavailable — the share still runs until reload */
  }
}

/** The share is over (ended elsewhere, deleted, or no longer allowed). User web only gets the message. */
const isOver = (err: any): boolean =>
  [403, 404, 409].includes(err?.response?.status) ||
  ["This live location has ended.", "Message not found."].includes(err?.message);

/** Send this device's position to a live-location message until it ends. */
export function startLiveShare(messageId: string, share: Share, send: Send) {
  const msLeft = new Date(share.expiresAt).getTime() - Date.now();
  if (active.has(messageId) || msLeft <= 0 || !navigator.geolocation) return;
  let last: GeoFix | null = null;
  let sending = false;
  const watch = navigator.geolocation.watchPosition(
    (pos) => {
      const fix = toFix(pos);
      if (sending || !shouldSendFix(last, fix)) return;
      sending = true;
      const { at: _at, ...body } = fix;
      send(share.path, body)
        .then(() => {
          last = fix;
        })
        .catch((err) => {
          if (isOver(err)) stopLiveShare(messageId); // anything else is retried with the next position
        })
        .finally(() => {
          sending = false;
        });
    },
    (err) => {
      if (err.code === 1) stopLiveShare(messageId); // permission withdrawn
    },
    { enableHighAccuracy: true, maximumAge: 0 },
  );
  const timer = setTimeout(() => stopLiveShare(messageId), msLeft);
  active.set(messageId, () => {
    navigator.geolocation.clearWatch(watch);
    clearTimeout(timer);
  });
  writeStore((s) => {
    s[messageId] = share;
  });
}

/** Stop sending from this device (the server is told separately). */
export function stopLiveShare(messageId: string) {
  active.get(messageId)?.();
  active.delete(messageId);
  writeStore((s) => {
    delete s[messageId];
  });
}

/** Continue a share this browser started, e.g. after a reload. */
export function resumeLiveShare(messageId: string, send: Send) {
  const share = readStore()[messageId];
  if (share && !active.has(messageId)) startLiveShare(messageId, share, send);
}
