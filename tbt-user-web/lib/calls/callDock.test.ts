import { describe, expect, it, vi } from "vitest";
import {
  clampCallWindow, createCallDock, defaultCallWindowPosition, parseSavedPosition, pickMainTrack, type TrackLike,
} from "./callDock";

const entry = (id: string, instance: number, node = "n") => ({ id, instance, title: "Call", kind: "video" as const, node });

describe("call dock", () => {
  it("keeps a call after its page goes away, until the call itself ends", () => {
    const dock = createCallDock<string>();
    expect(dock.register(entry("a", 1))).toBe("ok");
    dock.minimize();
    // The page unmounts: nothing is called, the call stays, still minimized.
    expect(dock.getSnapshot()).toMatchObject({ entry: { id: "a" }, minimized: true });
    dock.end("a");
    expect(dock.getSnapshot()).toEqual({ entry: null, minimized: false });
  });

  it("refuses a second, different call while one is live", () => {
    const dock = createCallDock<string>();
    dock.register(entry("a", 1));
    expect(dock.register(entry("b", 2))).toBe("busy");
    expect(dock.getSnapshot().entry?.id).toBe("a");
  });

  it("a re-render of the page refreshes the call but keeps it minimized", () => {
    const dock = createCallDock<string>();
    dock.register(entry("a", 1, "v1"));
    dock.minimize();
    dock.register(entry("a", 1, "v2"));
    expect(dock.getSnapshot()).toMatchObject({ entry: { node: "v2" }, minimized: true });
  });

  it("joining the same call again from a new page brings it back full screen", () => {
    const dock = createCallDock<string>();
    dock.register(entry("a", 1));
    dock.minimize();
    expect(dock.register(entry("a", 7))).toBe("ok");
    expect(dock.getSnapshot()).toMatchObject({ entry: { instance: 7 }, minimized: false });
  });

  it("an ended call is not restarted by a late re-render of its page", () => {
    const dock = createCallDock<string>();
    dock.register(entry("a", 1));
    dock.end("a");
    expect(dock.register(entry("a", 1))).toBe("ended");
    expect(dock.getSnapshot().entry).toBeNull();
    // A fresh join (new instance) works.
    expect(dock.register(entry("a", 2))).toBe("ok");
  });

  it("ignores end() for another call and notifies listeners on change", () => {
    const dock = createCallDock<string>();
    const l = vi.fn();
    dock.subscribe(l);
    dock.register(entry("a", 1));
    dock.end("b");
    expect(dock.getSnapshot().entry?.id).toBe("a");
    dock.minimize();
    dock.minimize();
    dock.expand();
    expect(l).toHaveBeenCalledTimes(3);
  });
});

describe("floating window position", () => {
  const vp = { width: 1200, height: 800 };
  const size = { width: 320, height: 240 };

  it("starts bottom-right, higher on phones", () => {
    expect(defaultCallWindowPosition(size, vp)).toEqual({ x: 860, y: 540 });
    expect(defaultCallWindowPosition({ width: 300, height: 200 }, { width: 390, height: 800 })).toEqual({ x: 70, y: 512 });
  });

  it("keeps the window on screen", () => {
    expect(clampCallWindow({ x: -50, y: 9999 }, size, vp)).toEqual({ x: 12, y: 548 });
    expect(clampCallWindow({ x: 5000, y: -3 }, size, vp)).toEqual({ x: 868, y: 12 });
    expect(clampCallWindow({ x: 100, y: 100 }, size, { width: 200, height: 100 })).toEqual({ x: 12, y: 12 });
  });

  it("reads a saved position safely", () => {
    expect(parseSavedPosition('{"x":10,"y":20}')).toEqual({ x: 10, y: 20 });
    expect(parseSavedPosition("{bad")).toBeNull();
    expect(parseSavedPosition('{"x":"1","y":2}')).toBeNull();
    expect(parseSavedPosition(null)).toBeNull();
  });
});

describe("pickMainTrack", () => {
  const t = (identity: string, source: string, on: boolean | null, isLocal = false): TrackLike => ({
    participant: { identity, isLocal },
    source,
    publication: on === null ? null : { isMuted: !on },
  });

  it("prefers a screen share, then the speaker's camera, then any camera", () => {
    const tracks = [t("me", "camera", true, true), t("a", "camera", true), t("b", "camera", true), t("b", "screen_share", true)];
    expect(pickMainTrack(tracks, ["a"])).toBe(tracks[3]);
    expect(pickMainTrack(tracks.slice(0, 3), ["b"])).toBe(tracks[2]);
    expect(pickMainTrack(tracks.slice(0, 3), [])).toBe(tracks[1]);
  });

  it("shows another person even with their camera off, and yourself when alone", () => {
    const off = [t("me", "camera", true, true), t("a", "camera", null)];
    expect(pickMainTrack(off)).toBe(off[1]);
    const alone = [t("me", "camera", false, true)];
    expect(pickMainTrack(alone)).toBe(alone[0]);
    expect(pickMainTrack([])).toBeNull();
  });
});
