import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachMenu } from "./AttachMenu";
import { LocationBubble, LocationPicker } from "./LocationSharing";
import {
  accuracyText,
  distanceMeters,
  fixPhase,
  mapView,
  pickFix,
  resumeLiveShare,
  shouldSendFix,
  startLiveShare,
  stopLiveShare,
  type ChatLocation,
} from "@/lib/chat/location";
import { applyGroupLocation, chatGroupKeys } from "@/lib/hooks/useChatGroups";
import { applyConversationLocation } from "@/lib/hooks/useDashboard";
import { locationApi } from "@/lib/api/services/chatLocation.service";

const fix = (accuracy: number, at = 0, latitude = 13.0827) => ({ latitude, longitude: 80.2707, accuracy, at });

let onPos: (p: unknown) => void;
let onErr: (e: unknown) => void;
const clearWatch = vi.fn();
const move = (accuracy: number, latitude = 13.0827) =>
  act(() => onPos({ coords: { latitude, longitude: 80.2707, accuracy } }));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-11-30T10:00:00Z") });
  localStorage.clear();
  clearWatch.mockClear();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      watchPosition: vi.fn((ok, err) => {
        onPos = ok;
        onErr = err;
        return 7;
      }),
      clearWatch,
    },
  });
});
afterEach(() => {
  cleanup();
  stopLiveShare("m1");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("accuracy rules", () => {
  it("keeps the most precise position while searching", () => {
    expect(pickFix(null, fix(40)).accuracy).toBe(40);
    expect(pickFix(fix(10), fix(40, 5_000)).accuracy).toBe(10);
    expect(pickFix(fix(10), fix(40, 16_000)).accuracy).toBe(40); // the old one is stale
    expect(pickFix(fix(3), fix(4.9)).accuracy).toBe(4.9);
  });
  it("is ready only within 5 m, and gives up after 30 s", () => {
    expect(fixPhase(null, 0)).toBe("searching");
    expect(fixPhase(fix(5), 0)).toBe("ready");
    expect(fixPhase(fix(5.1), 29_999)).toBe("refining");
    expect(fixPhase(fix(5.1), 30_000)).toBe("vague");
    expect(fixPhase(null, 60_000)).toBe("searching");
  });
  it("never claims more than the device reported", () => {
    expect(accuracyText(5.1)).toBe("6 m");
    expect(accuracyText(1201)).toBe("1.3 km");
  });
  it("sends precise moves, and vague ones only as a last resort", () => {
    expect(shouldSendFix(null, fix(50))).toBe(true);
    expect(shouldSendFix(fix(3), fix(3, 3_000, 13.1))).toBe(false); // too soon
    expect(shouldSendFix(fix(3), fix(3, 5_000))).toBe(false); // not moved
    expect(shouldSendFix(fix(3), fix(3, 5_000, 13.0828))).toBe(true);
    expect(shouldSendFix(fix(3), fix(3, 30_000))).toBe(true); // still alive
    expect(shouldSendFix(fix(3), fix(50, 10_000, 13.2))).toBe(false);
    expect(shouldSendFix(fix(3), fix(50, 20_000))).toBe(true);
  });
  it("measures and maps", () => {
    expect(distanceMeters(fix(1), fix(1, 0, 13.0828))).toBeCloseTo(11.1, 0);
    const v = mapView(fix(5), 260, 150);
    expect(v.tiles[0].url).toMatch(/^https:\/\/tile\.openstreetmap\.org\/17\/\d+\/\d+\.png$/);
    // tiles cover the whole preview
    expect(Math.min(...v.tiles.map((t) => t.left))).toBeLessThanOrEqual(0);
    expect(Math.max(...v.tiles.map((t) => t.left))).toBeGreaterThanOrEqual(260 - 256);
    expect(mapView(fix(3000), 260, 150).radius).toBeLessThanOrEqual(60);
  });
});

describe("LocationPicker", () => {
  const open = () => {
    const onSent = vi.fn();
    const onClose = vi.fn();
    render(<LocationPicker basePath="/api/chat-groups/g1/messages" replyToId="r1" onSent={onSent} onClose={onClose} />);
    return { onSent, onClose };
  };
  const sendButton = () => screen.getByRole("button", { name: /current location/ }) as HTMLButtonElement;

  it("sends once the position is within 5 m", async () => {
    const send = vi.spyOn(locationApi, "send").mockResolvedValue({ success: true, data: { id: "m1" } } as never);
    const { onSent, onClose } = open();
    expect(sendButton().disabled).toBe(true);
    move(12);
    expect(screen.getByRole("status").textContent).toContain("now within 12 m");
    expect(sendButton().disabled).toBe(true);
    move(4.2);
    expect(screen.getByRole("status").textContent).toContain("Accurate to 5 m");
    await act(async () => fireEvent.click(sendButton()));
    expect(send).toHaveBeenCalledWith("/api/chat-groups/g1/messages", {
      location: { kind: "current", latitude: 13.0827, longitude: 80.2707, accuracy: 4.2, durationSeconds: undefined },
      replyToId: "r1",
    });
    expect(onSent).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("warns and lets you share anyway after 30 s", () => {
    open();
    move(48);
    act(() => void vi.advanceTimersByTime(30_500));
    expect(screen.getByRole("status").textContent).toContain("within 48 m, not 5 m");
    expect(sendButton().textContent).toContain("anyway");
    expect(sendButton().disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("says when location is turned off", () => {
    open();
    act(() => onErr({ code: 1 }));
    expect(screen.getByRole("alert").textContent).toContain("Location access is turned off");
    expect(sendButton().disabled).toBe(true);
  });

  it("starts live sharing for the chosen time", async () => {
    vi.spyOn(locationApi, "send").mockResolvedValue({ success: true, data: { id: "m1" } } as never);
    const update = vi.spyOn(locationApi, "update").mockResolvedValue({ success: true } as never);
    open();
    move(4);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "15 minutes" })));
    move(4, 13.09);
    expect(update).toHaveBeenCalledWith("/api/chat-groups/g1/messages/m1/location", {
      latitude: 13.09,
      longitude: 80.2707,
      accuracy: 4,
    });
  });
});

describe("live sharing", () => {
  const share = { path: "/p", expiresAt: "2026-11-30T10:15:00.000Z" };

  it("stops at its end time", async () => {
    startLiveShare("m1", share, vi.fn().mockResolvedValue({}));
    vi.advanceTimersByTime(15 * 60_000);
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(localStorage.getItem("tbt_live_locations")).toBe("{}");
  });

  it("retries after a network error, stops when the share is over", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("Network Error")).mockRejectedValueOnce(new Error("This live location has ended."));
    startLiveShare("m1", share, send);
    await act(async () => onPos({ coords: fix(3) }));
    expect(clearWatch).not.toHaveBeenCalled();
    await act(async () => onPos({ coords: fix(3) }));
    expect(send).toHaveBeenCalledTimes(2);
    expect(clearWatch).toHaveBeenCalled();
  });

  it("resumes after a reload only what this browser started", () => {
    resumeLiveShare("m1", vi.fn());
    expect(navigator.geolocation.watchPosition).not.toHaveBeenCalled();
    localStorage.setItem("tbt_live_locations", JSON.stringify({ m1: share }));
    resumeLiveShare("m1", vi.fn());
    expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(1);
  });
});

describe("LocationBubble", () => {
  const live: ChatLocation = {
    kind: "live",
    live: true,
    latitude: 13.0827,
    longitude: 80.2707,
    accuracy: 4.2,
    updatedAt: "2026-11-30T10:00:00.000Z",
    expiresAt: "2026-11-30T10:15:00.000Z",
    endedAt: null,
  };
  const ended = { ...live, live: false, latitude: null, longitude: null, accuracy: null };
  const show = (location: ChatLocation, mine = false, onChange = vi.fn()) => {
    render(<LocationBubble location={location} messageId="m1" basePath="/b" mine={mine} onChange={onChange} />);
    return onChange;
  };

  it("shows the accuracy and opens maps", () => {
    show({ ...live, kind: "current", live: false, expiresAt: null, accuracy: 48 });
    expect(screen.getByText("Accurate to 48 m")).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toContain("query=13.0827,80.2707");
    expect(screen.queryByRole("button", { name: "Stop sharing" })).toBeNull();
  });

  it("only the sender can stop it", async () => {
    show(live);
    expect(screen.getByText("Live location")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop sharing" })).toBeNull();
    cleanup();
    const stop = vi.spyOn(locationApi, "stop").mockResolvedValue({ success: true, data: { location: ended } } as never);
    const onChange = show(live, true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Stop sharing" })));
    expect(stop).toHaveBeenCalledWith("/b/m1/location/stop");
    expect(onChange).toHaveBeenCalledWith(ended);
  });

  it("ends on time without an update", () => {
    show(live);
    act(() => void vi.advanceTimersByTime(15 * 60_000 + 10_000));
    expect(screen.getByText("Live location ended")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

it("live updates move the message in group and direct chats", () => {
  const qc = new QueryClient();
  const location = { kind: "live" } as ChatLocation;
  const next = { kind: "live", latitude: 1 } as ChatLocation;
  const rows = [{ id: "m1", location }, { id: "m2" }];
  qc.setQueryData(chatGroupKeys.messages("g1"), { pages: [rows], pageParams: [] });
  qc.setQueryData(["user", "conversations", "c1", "messages"], { data: rows });
  applyGroupLocation(qc, { groupId: "g1", messageId: "m1", location: next });
  applyConversationLocation(qc, { conversationId: "c1", messageId: "m1", location: next });
  const moved = [{ id: "m1", location: next }, { id: "m2" }];
  expect((qc.getQueryData(chatGroupKeys.messages("g1")) as any).pages[0]).toEqual(moved);
  expect((qc.getQueryData(["user", "conversations", "c1", "messages"]) as any).data).toEqual(moved);
});

it("the attach menu offers Location where given", () => {
  const onLocation = vi.fn();
  render(<AttachMenu onFile={vi.fn()} onLocation={onLocation} />);
  fireEvent.click(screen.getByRole("button", { name: "Attach" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Location" }));
  expect(onLocation).toHaveBeenCalled();
});
