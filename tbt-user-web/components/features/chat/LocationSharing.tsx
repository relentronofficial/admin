"use client";

// WhatsApp-style location sharing: the dialog that finds and sends this
// device's position, and the map card shown on a location message.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Loader2, MapPin, Radio, RotateCcw, X } from "lucide-react";
import {
  LIVE_DURATIONS,
  SEARCH_MS,
  TARGET_ACCURACY_METERS,
  accuracyText,
  fixPhase,
  isLocationLive,
  mapView,
  mapsUrl,
  pickFix,
  resumeLiveShare,
  startLiveShare,
  stopLiveShare,
  toFix,
  type ChatLocation,
  type GeoFix,
} from "@/lib/chat/location";
import { getServerNow } from "@/lib/api/client";
import { locationApi } from "@/lib/api/services/chatLocation.service";

const T = {
  surface: "var(--color-modal-bg)",
  border: "var(--color-border-medium)",
  text: "var(--color-text-normal)",
  muted: "var(--color-text-secondary)",
  accent: "var(--color-accent)",
  success: "var(--color-success)",
  warn: "var(--color-alert)",
};

const WIDTH = 260;
const HEIGHT = 150;

/** Map centred on a position, with a circle as wide as its accuracy. */
function MapPreview({ point }: { point: { latitude: number; longitude: number; accuracy: number } }) {
  const { tiles, radius } = mapView(point, WIDTH, HEIGHT);
  return (
    <div
      role="img"
      aria-label={`Map, accurate to ${accuracyText(point.accuracy)}`}
      className="relative overflow-hidden rounded-lg max-w-full"
      style={{ width: WIDTH, height: HEIGHT, background: "#dfe5e8" }}
    >
      {tiles.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={t.url} src={t.url} alt="" draggable={false} className="absolute max-w-none" style={{ left: t.left, top: t.top, width: 256, height: 256 }} />
      ))}
      <span
        className="absolute rounded-full"
        style={{
          left: WIDTH / 2 - radius,
          top: HEIGHT / 2 - radius,
          width: radius * 2,
          height: radius * 2,
          background: "rgba(37,99,235,0.18)",
          border: "1px solid rgba(37,99,235,0.55)",
        }}
      />
      <MapPin size={28} fill="#dc2626" color="#fff" className="absolute" style={{ left: WIDTH / 2 - 14, top: HEIGHT / 2 - 26 }} />
      <span className="absolute bottom-0 right-0 px-1 text-[9px]" style={{ background: "rgba(255,255,255,0.8)", color: "#333" }}>
        © OpenStreetMap
      </span>
    </div>
  );
}

const timeText = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The card on a location message. The sender of a live one can stop it. */
export function LocationBubble({
  location,
  messageId,
  basePath,
  mine,
  onChange,
}: {
  location: ChatLocation;
  messageId: string;
  /** e.g. /api/chat-groups/{id}/messages */
  basePath: string;
  mine: boolean;
  onChange: (location: ChatLocation) => void;
}) {
  const [now, setNow] = useState(() => getServerNow());
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = isLocationLive(location, now);

  // End on time even when no update arrives.
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNow(getServerNow()), 10_000);
    return () => clearInterval(id);
  }, [live]);

  useEffect(() => {
    if (!mine || location.kind !== "live") return;
    if (live) resumeLiveShare(messageId, locationApi.update);
    else stopLiveShare(messageId);
  }, [mine, live, location.kind, messageId]);

  async function stop() {
    setStopping(true);
    setFailed(false);
    stopLiveShare(messageId);
    try {
      const res = await locationApi.stop(`${basePath}/${messageId}/location/stop`);
      if (res.data) onChange(res.data.location);
    } catch {
      setFailed(true);
    } finally {
      setStopping(false);
    }
  }

  const point =
    (location.kind === "current" || live) && location.latitude != null && location.longitude != null && location.accuracy != null
      ? { latitude: location.latitude, longitude: location.longitude, accuracy: location.accuracy }
      : null;

  if (!point) {
    return (
      <div className="flex items-center gap-2 px-3.5 py-2.5 text-sm" style={{ color: T.muted }}>
        <MapPin size={16} /> Live location ended
      </div>
    );
  }
  const vague = point.accuracy > TARGET_ACCURACY_METERS;
  return (
    <div className="p-1.5 max-w-full" style={{ width: WIDTH + 12 }}>
      <a href={mapsUrl(point)} target="_blank" rel="noreferrer" aria-label="Open in Google Maps" className="block">
        <MapPreview point={point} />
      </a>
      <div className="px-2 pt-2 pb-1">
        <p className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: T.text }}>
          {live ? <Radio size={14} color={T.success} /> : <MapPin size={14} color={T.accent} />}
          {live ? "Live location" : "Location"}
        </p>
        <p className="text-[11px]" style={{ color: vague ? T.warn : T.muted }}>
          Accurate to {accuracyText(point.accuracy)}
        </p>
        {live && location.expiresAt && (
          <p className="text-[11px]" style={{ color: T.muted }}>
            Live until {timeText(location.expiresAt)} · updated {timeText(location.updatedAt)}
          </p>
        )}
        {live && mine && (
          <button
            type="button"
            onClick={() => void stop()}
            disabled={stopping}
            className="mt-2 w-full border-t pt-2 text-xs font-bold disabled:opacity-50"
            style={{ borderColor: T.border, color: T.accent }}
          >
            {stopping ? "Stopping…" : "Stop sharing"}
          </button>
        )}
        {failed && (
          <p role="alert" className="text-[11px]" style={{ color: T.warn }}>
            Could not stop sharing. Try again.
          </p>
        )}
      </div>
    </div>
  );
}

/** Finds this device's position, then sends it once or shares it live. */
export function LocationPicker({
  basePath,
  replyToId,
  onSent,
  onClose,
}: {
  basePath: string;
  replyToId?: string;
  onSent: () => void;
  onClose: () => void;
}) {
  const [fix, setFix] = useState<GeoFix | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(0);

  useEffect(() => {
    setFix(null);
    setElapsed(0);
    setBlocked(null);
    if (!navigator.geolocation) {
      setBlocked("This browser cannot read your location.");
      return;
    }
    started.current = Date.now();
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        setBlocked(null);
        setFix((prev) => pickFix(prev, toFix(pos)));
      },
      (err) =>
        setBlocked(
          err.code === 1
            ? "Location access is turned off. Allow location for this site in your browser settings, with precise location on, then try again."
            : "Your location is not available right now. Check that location or GPS is on, then try again.",
        ),
      { enableHighAccuracy: true, maximumAge: 0 },
    );
    const timer = setInterval(() => setElapsed(Date.now() - started.current), 500);
    return () => {
      navigator.geolocation.clearWatch(watch);
      clearInterval(timer);
    };
  }, [attempt]);

  const phase = fixPhase(fix, elapsed);
  const canSend = !!fix && !sending && (phase === "ready" || phase === "vague");

  async function send(kind: "current" | "live", durationSeconds?: number) {
    if (!fix || !canSend) return;
    setSending(true);
    setError(null);
    const { latitude, longitude, accuracy } = fix;
    try {
      const res = await locationApi.send(basePath, { location: { kind, latitude, longitude, accuracy, durationSeconds }, replyToId });
      const id = res.data?.id;
      if (kind === "live" && id && durationSeconds) {
        startLiveShare(
          id,
          { path: `${basePath}/${id}/location`, expiresAt: new Date(Date.now() + durationSeconds * 1000).toISOString() },
          locationApi.update,
        );
      }
      onSent();
      onClose();
    } catch (err: any) {
      setError(err?.message ?? "Could not send your location.");
      setSending(false);
    }
  }

  const status =
    phase === "ready"
      ? `Accurate to ${accuracyText(fix!.accuracy)}`
      : phase === "vague"
        ? `This device could only place you within ${accuracyText(fix!.accuracy)}, not ${TARGET_ACCURACY_METERS} m. Others will see this accuracy. You can share it anyway, or try again outdoors or on a phone.`
        : phase === "refining"
          ? `Improving accuracy… now within ${accuracyText(fix!.accuracy)}`
          : elapsed >= SEARCH_MS
            ? "Still looking. Check that location or GPS is on."
            : "Finding your location…";

  return createPortal(
    <div className="fixed inset-0 z-[210] flex items-end sm:items-center justify-center" style={{ background: "rgba(0,0,0,0.6)" }}>
      <div
        role="dialog"
        aria-label="Share location"
        className="w-full sm:max-w-sm max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl"
        style={{ background: T.surface, border: `1px solid ${T.border}`, color: T.text }}
      >
        <div className="flex items-center justify-between px-5 py-4">
          <h2 className="text-base font-bold">Share location</h2>
          <button type="button" onClick={onClose} aria-label="Close" style={{ color: T.muted }}>
            <X size={20} />
          </button>
        </div>
        <div className="px-5 pb-5 space-y-3">
          {blocked && !fix ? (
            <p role="alert" className="flex gap-2 text-sm" style={{ color: T.warn }}>
              <AlertTriangle size={18} className="flex-shrink-0" /> {blocked}
            </p>
          ) : (
            <>
              <div className="flex justify-center">
                {fix ? (
                  <MapPreview point={fix} />
                ) : (
                  <div className="flex items-center justify-center rounded-lg" style={{ width: WIDTH, height: HEIGHT, border: `1px solid ${T.border}` }}>
                    <Loader2 size={24} className="animate-spin" style={{ color: T.muted }} />
                  </div>
                )}
              </div>
              <p
                role="status"
                className="flex items-start gap-2 text-sm"
                style={{ color: phase === "ready" ? T.success : phase === "vague" ? T.warn : T.muted }}
              >
                {phase === "vague" && <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />}
                {phase === "refining" && <Loader2 size={16} className="animate-spin flex-shrink-0 mt-0.5" />}
                {status}
              </p>
            </>
          )}
          {(phase === "vague" || (blocked && !fix)) && (
            <button
              type="button"
              onClick={() => setAttempt((a) => a + 1)}
              className="inline-flex items-center gap-1.5 text-sm font-semibold"
              style={{ color: T.accent }}
            >
              <RotateCcw size={14} /> Try again
            </button>
          )}
          <button
            type="button"
            disabled={!canSend}
            onClick={() => void send("current")}
            className="w-full h-11 flex items-center justify-center gap-2 rounded-xl text-sm font-bold disabled:opacity-40"
            style={{ background: T.accent, color: "#fff" }}
          >
            {sending ? <Loader2 size={16} className="animate-spin" /> : <MapPin size={16} />}
            {phase === "vague" ? "Share current location anyway" : "Send current location"}
          </button>
          <div>
            <p className="mb-1.5 text-xs" style={{ color: T.muted }}>
              {phase === "vague" ? "Or share live location anyway for" : "Or share live location for"}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {LIVE_DURATIONS.map((d) => (
                <button
                  key={d.seconds}
                  type="button"
                  disabled={!canSend}
                  onClick={() => void send("live", d.seconds)}
                  className="h-10 rounded-xl text-xs font-semibold disabled:opacity-40"
                  style={{ border: `1px solid ${T.border}`, color: T.text }}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px]" style={{ color: T.muted }}>
              Everyone in this chat can see it. Live location updates while TBT is open in this browser.
            </p>
          </div>
          {error && (
            <p role="alert" className="text-sm" style={{ color: T.warn }}>
              {error}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
