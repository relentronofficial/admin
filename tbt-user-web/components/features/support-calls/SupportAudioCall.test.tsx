import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const lk = vi.hoisted(() => ({
  state: "connected",
  remotes: [] as Array<{ name: string; identity: string }>,
  micOn: true,
  setMic: vi.fn(),
  disconnect: vi.fn(),
  roomProps: null as any,
}));

vi.mock("livekit-client", () => ({
  ConnectionState: { Connected: "connected", Connecting: "connecting", Reconnecting: "reconnecting", Disconnected: "disconnected" },
}));
vi.mock("react-hot-toast", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("@livekit/components-react", () => ({
  LiveKitRoom: (props: any) => { lk.roomProps = props; return <div>{props.children}</div>; },
  RoomAudioRenderer: () => null,
  StartAudio: () => null,
  useConnectionState: () => lk.state,
  useRemoteParticipants: () => lk.remotes,
  useIsSpeaking: () => false,
  useLocalParticipant: () => ({ localParticipant: { setMicrophoneEnabled: lk.setMic }, isMicrophoneEnabled: lk.micOn }),
  useRoomContext: () => ({ disconnect: lk.disconnect }),
}));

const svc = vi.hoisted(() => ({ endLeg: vi.fn(async () => {}), reportMissed: vi.fn(async () => ({ data: { alerted: true } })) }));
vi.mock("@/lib/api/services/supportCalls.service", () => ({ supportCallsService: svc }));
vi.mock("./CallDevices", () => ({
  PreCallCheck: ({ onJoin, busy }: any) => (
    <button type="button" disabled={busy} onClick={() => onJoin({ micId: "", speakerId: "" }, true)}>Join call</button>
  ),
  InCallDeviceMenu: () => null,
  ConnectionBadge: () => null,
  RecordingNotice: () => null,
  useOnce: (fn: (r: string) => void) => {
    const { useRef } = require("react");
    const done = useRef(false);
    return (r: string) => { if (!done.current) { done.current = true; fn(r); } };
  },
}));

const { SupportAudioCall, MISSED_CALL_AFTER_MS } = await import("./SupportAudioCall");
const { CallDockHost, DockedCall, callDock } = await import("@/components/calls/CallDock");

const join = (over: Record<string, unknown> = {}) => ({
  token: "tok",
  wsUrl: "wss://lk.example.test",
  title: "Account Manager Call",
  peerName: "Dinesh",
  endsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  legId: "leg-1",
  bookingId: "bk-1",
  ...over,
});

/** Renders the call, passes the mic check, and waits for the room. */
async function openCall(over: Record<string, unknown> = {}, onClose = vi.fn()) {
  const start = vi.fn(async () => join(over));
  render(<SupportAudioCall title="Account Manager Call" peerName="Dinesh" start={start} onClose={onClose} />);
  expect(start).not.toHaveBeenCalled(); // nothing is joined during the mic check
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Join call" })); });
  expect(start).toHaveBeenCalledTimes(1);
  return onClose;
}

beforeEach(() => {
  lk.state = "connected";
  lk.remotes = [];
  lk.micOn = true;
  lk.setMic.mockReset();
  lk.disconnect.mockReset();
  lk.roomProps = null;
  svc.endLeg.mockClear();
  svc.reportMissed.mockClear();
});
afterEach(cleanup);

describe("SupportAudioCall", () => {
  it("checks the microphone first, then joins audio only, with no link, and rings", async () => {
    render(<SupportAudioCall title="Account Manager Call" peerName="Dinesh" start={async () => join()} onClose={() => {}} />);
    expect(lk.roomProps).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Join call" })); });
    expect(lk.roomProps).toMatchObject({ serverUrl: "wss://lk.example.test", token: "tok", audio: true, video: false, connect: true });
    expect(screen.getByRole("dialog", { name: "Voice call" })).toBeTruthy();
    expect(screen.getByTestId("call-status").textContent).toBe("Ringing… waiting for Dinesh to join");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows the call timer once the host is on the line", async () => {
    lk.remotes = [{ name: "Dinesh", identity: "host:1" }];
    await openCall();
    expect(screen.getByTestId("call-status").textContent).toBe("00:00");
    expect(screen.getByRole("heading").textContent).toBe("Dinesh");
  });

  it("mutes, and hangs up by leaving the room and closing the call-history leg once", async () => {
    const onClose = await openCall();
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(lk.setMic).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "End call" }));
    expect(lk.disconnect).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    lk.roomProps.onDisconnected();
    expect(svc.endLeg).toHaveBeenCalledTimes(1);
    expect(svc.endLeg).toHaveBeenCalledWith("leg-1", "hangup", false);
  });

  it("ends the call when the slot's time is over", async () => {
    vi.useFakeTimers();
    const onClose = await openCall({ endsAt: new Date(Date.now() + 1500).toISOString() });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2500); });
    expect(onClose).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("alerts the team after a minute of ringing, and says so", async () => {
    vi.useFakeTimers();
    await openCall();
    act(() => { vi.advanceTimersByTime(MISSED_CALL_AFTER_MS - 5_000); });
    expect(svc.reportMissed).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(7_000); });
    vi.useRealTimers();
    expect(svc.reportMissed).toHaveBeenCalledWith("bk-1");
    await act(async () => {});
    expect(screen.getByTestId("missed-call-notice")).toBeTruthy();
  });

  it("minimizes to a floating window that survives its page closing, and hangs up from there", async () => {
    lk.remotes = [{ name: "Dinesh", identity: "host:1" }];
    const onClose = vi.fn(() => callDock.end("support-call:bk-1"));
    const page = render(
      <DockedCall id="support-call:bk-1" title="Account Manager Call" kind="audio">
        <SupportAudioCall title="Account Manager Call" peerName="Dinesh" start={async () => join()} onClose={onClose} />
      </DockedCall>,
    );
    render(<CallDockHost />);
    // Before joining (device check) there is nothing to minimize.
    expect(screen.queryByRole("button", { name: /Minimize the call/ })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Join call" })); });
    fireEvent.click(screen.getByRole("button", { name: /Minimize the call/ }));
    const mini = screen.getByRole("region", { name: "Voice call (minimized)" });
    expect(mini.getAttribute("data-call-window")).toBe("mini");
    expect(screen.getByTestId("call-status").textContent).toBe("00:00");
    expect(document.body.style.overflow).not.toBe("hidden"); // the page behind is usable

    // The page that started the call goes away: the call carries on.
    page.unmount();
    expect(screen.getByTestId("mini-call")).toBeTruthy();
    expect(lk.disconnect).not.toHaveBeenCalled();

    // Back to full screen, then hang up.
    fireEvent.click(screen.getByRole("button", { name: "Open the call full screen" }));
    expect(screen.getByRole("dialog", { name: "Voice call" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Minimize the call/ }));
    fireEvent.click(screen.getByRole("button", { name: "End call" }));
    expect(lk.disconnect).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    await act(async () => {});
    expect(screen.queryByTestId("mini-call")).toBeNull();
    expect(callDock.getSnapshot().entry).toBeNull();
  });
});
