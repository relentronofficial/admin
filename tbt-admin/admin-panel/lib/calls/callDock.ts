/**
 * The call dock: one live call at a time, kept alive outside the page that
 * started it, so it continues while the admin moves around the panel. The
 * call can be full screen or minimized to a small floating window.
 *
 * The page that joins a call renders <DockedCall>, which hands the call's
 * element to this store; <CallDockHost> (mounted once, in the root
 * Providers) renders it. Leaving that page does not end the call, only
 * `end(id)` does: call it from the call's own leave handler.
 *
 * Pure (no React, no DOM), a copy of tbt-user-web/lib/calls/callDock.ts (unit-tested there): keep the two in step.
 */

export type CallKind = "audio" | "video";

export interface DockedCallEntry<Node = unknown> {
  /** Which call this is, e.g. `workshop-live:<liveCallId>`. */
  id: string;
  /** The <DockedCall> instance that registered it. */
  instance: number;
  title: string;
  kind: CallKind;
  node: Node;
}

export interface CallDockSnapshot<Node = unknown> {
  entry: DockedCallEntry<Node> | null;
  minimized: boolean;
}

export type RegisterResult = "ok" | "busy" | "ended";

export function createCallDock<Node = unknown>() {
  let snap: CallDockSnapshot<Node> = { entry: null, minimized: false };
  const listeners = new Set<() => void>();
  // Instances whose call has ended: a re-render of their page must not restart it.
  const ended = new Set<number>();

  const set = (next: CallDockSnapshot<Node>) => {
    snap = next;
    listeners.forEach((l) => l());
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snap,

    /**
     * Show (or refresh) a call. Refused with "busy" while a different call is
     * live. A new page instance taking over a live call (the admin came back
     * and pressed Join again) brings it back to full screen.
     */
    register(entry: DockedCallEntry<Node>): RegisterResult {
      if (ended.has(entry.instance)) return "ended";
      const cur = snap.entry;
      if (cur && cur.id !== entry.id) return "busy";
      const takeover = !!cur && cur.instance !== entry.instance;
      if (cur && !takeover && cur.node === entry.node && cur.title === entry.title && cur.kind === entry.kind) return "ok";
      set({ entry, minimized: takeover ? false : snap.minimized });
      return "ok";
    },

    /** The call ended: remove it. A no-op for any other id. */
    end(id: string) {
      const cur = snap.entry;
      if (!cur || cur.id !== id) return;
      ended.add(cur.instance);
      set({ entry: null, minimized: false });
    },

    minimize() {
      if (snap.entry && !snap.minimized) set({ ...snap, minimized: true });
    },
    expand() {
      if (snap.entry && snap.minimized) set({ ...snap, minimized: false });
    },
  };
}

export type CallDock<Node = unknown> = ReturnType<typeof createCallDock<Node>>;

// ── Floating window position ─────────────────────────────────────────────────

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }

/** Gap kept between the floating window and the screen edge. */
export const CALL_WINDOW_MARGIN = 12;

/** Keeps the whole window on screen (top-left wins when the screen is smaller than the window). */
export function clampCallWindow(pos: Point, size: Size, viewport: Size, margin = CALL_WINDOW_MARGIN): Point {
  const maxX = Math.max(margin, viewport.width - size.width - margin);
  const maxY = Math.max(margin, viewport.height - size.height - margin);
  return {
    x: Math.round(Math.min(Math.max(pos.x, margin), maxX)),
    y: Math.round(Math.min(Math.max(pos.y, margin), maxY)),
  };
}

/** Bottom-right corner; higher up on phones, clear of the bottom navigation. */
export function defaultCallWindowPosition(size: Size, viewport: Size): Point {
  const bottom = viewport.width < 768 ? 88 : 20;
  return clampCallWindow(
    { x: viewport.width - size.width - 20, y: viewport.height - size.height - bottom },
    size,
    viewport,
  );
}

/** Reads a saved position, or null when there is none or it is not a valid point. */
export function parseSavedPosition(raw: string | null | undefined): Point | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return typeof p?.x === "number" && typeof p?.y === "number" && Number.isFinite(p.x) && Number.isFinite(p.y)
      ? { x: p.x, y: p.y }
      : null;
  } catch {
    return null;
  }
}

// ── Which video the mini window shows ────────────────────────────────────────

export interface TrackLike {
  participant: { identity: string; isLocal: boolean };
  source: string;
  publication?: { isMuted: boolean } | null;
}

const isOn = (t: TrackLike) => !!t.publication && !t.publication.isMuted;

/**
 * The one track worth showing in a small window: someone's screen share,
 * else the speaking person's camera, else any other person's camera, else
 * another person (their placeholder), else yourself.
 */
export function pickMainTrack<T extends TrackLike>(tracks: T[], speakingIdentities: string[] = []): T | null {
  const remote = tracks.filter((t) => !t.participant.isLocal);
  const screen = remote.find((t) => t.source === "screen_share" && isOn(t));
  if (screen) return screen;
  const cams = remote.filter((t) => t.source === "camera");
  const speaking = speakingIdentities
    .map((id) => cams.find((t) => t.participant.identity === id && isOn(t)))
    .find(Boolean);
  if (speaking) return speaking;
  const anyCam = cams.find(isOn);
  if (anyCam) return anyCam;
  const someone = speakingIdentities.map((id) => cams.find((t) => t.participant.identity === id)).find(Boolean) ?? cams[0];
  if (someone) return someone;
  return tracks.find((t) => t.participant.isLocal && t.source === "camera") ?? null;
}
