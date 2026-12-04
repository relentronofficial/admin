"use client";

/**
 * Keeps a live call running while the admin uses the rest of the panel.
 *
 *   <CallDockHost />   once, in the root Providers: renders the live call.
 *   <DockedCall>       where a page joins a call: hands the call to the host.
 *   <CallWindow>       the call's outer frame: full screen, or a small
 *                      draggable floating window when minimized.
 *   <MinimizeCallButton/> goes in the call's own toolbar.
 *
 * A call ends only when its leave handler calls `callDock.end(id)`; leaving
 * the page that started it does not end it. See lib/calls/callDock.ts.
 */
import {
  Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
} from "react";
import { GripHorizontal, Maximize2, Minimize2 } from "lucide-react";
import {
  clampCallWindow, createCallDock, defaultCallWindowPosition, parseSavedPosition, type CallDockSnapshot, type CallKind, type Point,
} from "@/lib/calls/callDock";

/** The app's single call dock. */
export const callDock = createCallDock<ReactNode>();

const EMPTY: CallDockSnapshot<ReactNode> = { entry: null, minimized: false };
const POSITION_KEY = "tbt_call_window_pos";

interface CallWindowState {
  /** Rendered by the dock (so it can be minimized). */
  docked: boolean;
  minimized: boolean;
  kind: CallKind;
  title: string;
  minimize: () => void;
  expand: () => void;
}

const CallWindowContext = createContext<CallWindowState>({
  docked: false,
  minimized: false,
  kind: "video",
  title: "",
  minimize: () => {},
  expand: () => {},
});

export const useCallWindow = () => useContext(CallWindowContext);

/** The id of the live call, or null. Lets a page show "Return to call". */
export function useActiveCallId(): string | null {
  return useSyncExternalStore(callDock.subscribe, () => callDock.getSnapshot().entry?.id ?? null, () => null);
}

let nextInstance = 1;

/**
 * Hands a call to the dock. Render it where the call used to be rendered;
 * the call keeps running after this component (and its page) unmount.
 * `onBusy` runs when another call is already live: that call is shown instead.
 */
export function DockedCall({
  id,
  title,
  kind,
  onBusy,
  children,
}: {
  id: string;
  title: string;
  kind: CallKind;
  onBusy?: () => void;
  children: ReactNode;
}) {
  const [instance] = useState(() => nextInstance++);
  const busyNotified = useRef(false);
  useEffect(() => {
    const result = callDock.register({ id, instance, title, kind, node: children });
    if (result === "busy" && !busyNotified.current) {
      busyNotified.current = true;
      callDock.expand();
      onBusy?.();
    }
  });
  return null;
}

/** Renders the live call. Mount once, inside the app's providers. */
export function CallDockHost() {
  const { entry, minimized } = useSyncExternalStore(callDock.subscribe, callDock.getSnapshot, () => EMPTY);

  // The full-screen call owns the page: stop the page behind it scrolling.
  const full = !!entry && !minimized;
  useEffect(() => {
    if (!full) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [full]);

  const value = useMemo<CallWindowState>(() => ({
    docked: true,
    minimized,
    kind: entry?.kind ?? "video",
    title: entry?.title ?? "",
    minimize: callDock.minimize,
    expand: callDock.expand,
  }), [minimized, entry?.kind, entry?.title]);

  if (!entry) return null;
  return (
    <CallWindowContext.Provider value={value}>
      <Fragment key={entry.id}>{entry.node}</Fragment>
    </CallWindowContext.Provider>
  );
}

function viewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Position of the floating window: dragged with the pointer or the arrow keys, kept on screen, remembered. */
function useFloatingPosition(active: boolean, ref: React.RefObject<HTMLDivElement | null>) {
  const [pos, setPos] = useState<Point | null>(null);
  const posRef = useRef<Point | null>(null);
  posRef.current = pos;

  const size = useCallback(() => {
    const r = ref.current?.getBoundingClientRect();
    return { width: r?.width ?? 320, height: r?.height ?? 240 };
  }, [ref]);

  const save = (p: Point) => {
    try { localStorage.setItem(POSITION_KEY, JSON.stringify(p)); } catch { /* private mode */ }
  };

  // Place it when it opens (saved spot, else bottom-right) and keep it on screen.
  useLayoutEffect(() => {
    if (!active) return;
    let saved: Point | null = null;
    try { saved = parseSavedPosition(localStorage.getItem(POSITION_KEY)); } catch { /* ignore */ }
    const s = size();
    setPos(saved ? clampCallWindow(saved, s, viewport()) : defaultCallWindowPosition(s, viewport()));

    const refit = () => {
      if (posRef.current) setPos(clampCallWindow(posRef.current, size(), viewport()));
    };
    // The window's height changes with its content (e.g. a video arriving).
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(refit) : null;
    if (ref.current && ro) ro.observe(ref.current);
    window.addEventListener("resize", refit);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", refit);
    };
  }, [active, ref, size]);

  const drag = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !posRef.current) return;
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { dx: e.clientX - posRef.current.x, dy: e.clientY - posRef.current.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    d.moved = true;
    setPos(clampCallWindow({ x: e.clientX - d.dx, y: e.clientY - d.dy }, size(), viewport()));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d?.moved && posRef.current) save(posRef.current);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? 80 : 24;
    const delta: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step },
    };
    const d = delta[e.key];
    if (!d || !posRef.current) return;
    e.preventDefault();
    const next = clampCallWindow({ x: posRef.current.x + d.x, y: posRef.current.y + d.y }, size(), viewport());
    setPos(next);
    save(next);
  };

  return { pos, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp }, onKeyDown };
}

/**
 * The call's outer frame. Full screen normally; when the call is minimized,
 * the same element becomes a small floating window with a drag bar, so
 * nothing inside it (the LiveKit room, chat, timers) is torn down.
 * `canMinimize` is false on screens that make no sense small (device check, call ended).
 */
export function CallWindow({
  label,
  className = "",
  style,
  miniWidth,
  status,
  canMinimize = true,
  fullZIndex = 9999,
  lkTheme = false,
  miniActions,
  children,
}: {
  /** Extra buttons for the minimized window's drag bar (e.g. open the member panel). */
  miniActions?: ReactNode;
  /** Sets LiveKit's default theme on the frame (for LiveKit's own components inside). */
  lkTheme?: boolean;
  label: string;
  /** Stacking of the full-screen call (the floating window sits just below app dialogs' toasts). */
  fullZIndex?: number;
  className?: string;
  style?: CSSProperties;
  /** Width of the floating window, px. Default 320 (video) / 290 (audio). */
  miniWidth?: number;
  /** Short status shown in the floating window's drag bar, e.g. "Live". */
  status?: ReactNode;
  canMinimize?: boolean;
  children: ReactNode;
}) {
  const win = useCallWindow();
  const mini = win.docked && win.minimized && canMinimize;
  const ref = useRef<HTMLDivElement | null>(null);
  const { pos, handlers, onKeyDown } = useFloatingPosition(mini, ref);
  const width = miniWidth ?? (win.kind === "audio" ? 290 : 320);

  // A screen that can't be small (call ended, device check) shows full screen.
  useEffect(() => {
    if (win.docked && win.minimized && !canMinimize) win.expand();
  }, [win, canMinimize]);

  return (
    <div
      ref={ref}
      role={mini ? "region" : "dialog"}
      aria-modal={mini ? undefined : true}
      aria-label={mini ? `${label} (minimized)` : label}
      data-call-window={mini ? "mini" : "full"}
      data-lk-theme={lkTheme ? "default" : undefined}
      className={mini ? "fixed flex flex-col overflow-hidden rounded-2xl" : `fixed inset-0 ${className}`}
      style={
        mini
          ? {
              ...style,
              zIndex: 9990,
              left: pos?.x ?? -9999,
              top: pos?.y ?? -9999,
              width: `min(${width}px, calc(100vw - 24px))`,
              boxShadow: "0 18px 50px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.08)",
              background: style?.background ?? "#0a0a0a",
            }
          : { zIndex: fullZIndex, ...style }
      }
    >
      {mini && (
        <div
          {...handlers}
          onKeyDown={onKeyDown}
          onDoubleClick={win.expand}
          tabIndex={0}
          role="toolbar"
          aria-label="Call window — drag or use arrow keys to move"
          className="flex items-center gap-2 h-9 px-2.5 shrink-0 cursor-grab active:cursor-grabbing select-none touch-none text-white"
          style={{ background: "rgba(0,0,0,0.55)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}
        >
          <GripHorizontal size={14} className="shrink-0 opacity-60" aria-hidden />
          <span className="flex-1 min-w-0 truncate text-[12px] font-semibold">{win.title || label}</span>
          {status && <span className="shrink-0 text-[10px] font-mono opacity-80">{status}</span>}
          {miniActions}
          <button
            type="button"
            onClick={win.expand}
            aria-label="Open the call full screen"
            title="Full screen"
            className="shrink-0 flex items-center justify-center w-7 h-7 rounded-md hover:bg-white/15"
          >
            <Maximize2 size={14} />
          </button>
        </div>
      )}
      {children}
    </div>
  );
}

/** "Minimize" for a call's toolbar. Renders nothing outside the dock. */
export function MinimizeCallButton({ className, style, showLabel = false }: { className?: string; style?: CSSProperties; showLabel?: boolean }) {
  const win = useCallWindow();
  if (!win.docked) return null;
  return (
    <button
      type="button"
      onClick={win.minimize}
      aria-label="Minimize the call and keep using the admin panel"
      title="Minimize — keep talking while you use the admin panel"
      className={className ?? "flex items-center gap-1.5 p-2 rounded-lg text-xs font-semibold"}
      style={style ?? { background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)", color: "#e5e5e5" }}
    >
      <Minimize2 size={14} />
      {showLabel && <span>Minimize</span>}
    </button>
  );
}
