// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  me: { status: "active" } as { status: string } | undefined,
  service: { incoming: vi.fn(), ringing: vi.fn(), answer: vi.fn(), decline: vi.fn(), end: vi.fn() },
  handlers: {} as Record<string, () => void>,
}));
vi.mock("@/lib/hooks/useUser", () => ({ useMe: () => ({ data: h.me }) }));
vi.mock("@/lib/context/SiteConfigContext", () => ({ useSiteConfig: () => ({ uiStrings: null }) }));
vi.mock("@/lib/api/services/voiceCalls.service", () => ({ voiceCallsService: h.service }));
vi.mock("@/lib/socket/client", () => ({
  getSocket: async () => ({ on: (e: string, f: () => void) => { h.handlers[e] = f; }, off: (e: string) => { delete h.handlers[e]; } }),
}));

import { IncomingVoiceCall } from "./IncomingVoiceCall";

class FakeAudio {
  static made: FakeAudio[] = [];
  static blocked = false;
  loop = false; paused = true; currentTime = 0;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public src: string) { FakeAudio.made.push(this); }
  play() { if (FakeAudio.blocked) return Promise.reject(new Error("NotAllowedError")); this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}
const ringtone = () => FakeAudio.made.find((a) => a.src.includes("ringtone"));
const recording = () => FakeAudio.made.find((a) => a.src.includes("rec.mp3"));
const CALL = { id: "c1", title: "Week 3 kick-off", audioUrl: "https://cdn/rec.mp3", audioSeconds: 40, secondsLeft: 60 };
const reply = (call: typeof CALL | null, checkInSeconds = 240) => ({ data: { call, checkInSeconds } });
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Audio", FakeAudio);
  FakeAudio.made = [];
  FakeAudio.blocked = false;
  h.me = { status: "active" };
  h.handlers = {};
  for (const f of Object.values(h.service)) f.mockReset().mockResolvedValue({});
  h.service.incoming.mockResolvedValue(reply(null));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("IncomingVoiceCall", () => {
  it("asks again when the server says and rings with the ringtone", async () => {
    h.service.incoming.mockResolvedValueOnce(reply(null, 90)).mockResolvedValue(reply(CALL));
    render(<IncomingVoiceCall />);
    await flush();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await flush(89_000);
    expect(h.service.incoming).toHaveBeenCalledTimes(1);
    await flush(1_000);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("Week 3 kick-off")).toBeTruthy();
    expect(ringtone()).toMatchObject({ loop: true, paused: false });
    expect(h.service.ringing).toHaveBeenCalledWith("c1");
  });

  it("the live event rings at once", async () => {
    render(<IncomingVoiceCall />);
    await flush(3_000);
    h.service.incoming.mockResolvedValue(reply(CALL));
    await act(async () => { h.handlers["voice_call:changed"]!(); });
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it("answering stops the ringtone, plays the recording, and the call ends with it", async () => {
    h.service.incoming.mockResolvedValue(reply(CALL));
    render(<IncomingVoiceCall />);
    await flush();
    fireEvent.click(screen.getByLabelText("Answer"));
    expect(recording()!.paused).toBe(false); // started inside the click
    await flush();
    expect(ringtone()!.paused).toBe(true);
    expect(h.service.answer).toHaveBeenCalledWith("c1");
    recording()!.currentTime = 40;
    await act(async () => { recording()!.onended!(); });
    expect(h.service.end).toHaveBeenCalledWith("c1", 40);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await flush(10_000); // a stale "still ringing" reply does not ring it again
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("hanging up early stops the recording and reports how much was heard", async () => {
    h.service.incoming.mockResolvedValue(reply(CALL));
    render(<IncomingVoiceCall />);
    await flush();
    fireEvent.click(screen.getByLabelText("Answer"));
    await flush();
    recording()!.currentTime = 12;
    fireEvent.click(screen.getByLabelText("End call"));
    await flush();
    expect(recording()!.paused).toBe(true);
    expect(h.service.end).toHaveBeenCalledWith("c1", 12);
  });

  it("closes when another device already answered", async () => {
    h.service.incoming.mockResolvedValue(reply(CALL));
    h.service.answer.mockRejectedValue({ response: { status: 409 } });
    render(<IncomingVoiceCall />);
    await flush();
    fireEvent.click(screen.getByLabelText("Answer"));
    await flush();
    expect(h.service.answer).toHaveBeenCalledTimes(1);
    expect(recording()!.paused).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("stops ringing when declined, when it is no longer ringing, and when it rings out", async () => {
    h.service.incoming.mockResolvedValue(reply(CALL));
    render(<IncomingVoiceCall />);
    await flush();
    fireEvent.click(screen.getByLabelText("Decline"));
    await flush();
    expect(h.service.decline).toHaveBeenCalledWith("c1");
    expect(ringtone()!.paused).toBe(true);
    cleanup();

    h.service.incoming.mockResolvedValue(reply({ ...CALL, id: "c2" }));
    render(<IncomingVoiceCall />);
    await flush();
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    h.service.incoming.mockResolvedValue(reply(null));
    await flush(5_000);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    cleanup();

    h.service.incoming.mockResolvedValue(reply({ ...CALL, id: "c3" }));
    render(<IncomingVoiceCall />);
    await flush();
    await flush(60_000);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("starts the ringtone on the first tap when the browser blocked it", async () => {
    FakeAudio.blocked = true;
    h.service.incoming.mockResolvedValue(reply(CALL));
    render(<IncomingVoiceCall />);
    await flush();
    expect(screen.getByText(/Tap anywhere/)).toBeTruthy();
    FakeAudio.blocked = false;
    fireEvent.pointerDown(window);
    await flush();
    expect(ringtone()!.paused).toBe(false);
    expect(screen.queryByText(/Tap anywhere/)).toBeNull();
  });

  it("does nothing for a member who is not active", async () => {
    h.me = { status: "pending" };
    render(<IncomingVoiceCall />);
    await flush();
    expect(h.service.incoming).not.toHaveBeenCalled();
  });
});
