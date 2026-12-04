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

const { SupportAudioCall } = await import("./SupportAudioCall");

const join = (over: Record<string, unknown> = {}) => ({
  token: "tok",
  wsUrl: "wss://lk.example.test",
  title: "Mentor 1-On-1",
  peerName: "Dinesh",
  endsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  ...over,
});

beforeEach(() => {
  lk.state = "connected";
  lk.remotes = [];
  lk.micOn = true;
  lk.setMic.mockReset();
  lk.disconnect.mockReset();
});
afterEach(cleanup);

describe("SupportAudioCall", () => {
  it("joins audio only, with no link, and rings until the host picks up", () => {
    render(<SupportAudioCall join={join()} onClose={() => {}} />);
    expect(lk.roomProps).toMatchObject({ serverUrl: "wss://lk.example.test", token: "tok", audio: true, video: false, connect: true });
    expect(screen.getByRole("dialog", { name: "Voice call" })).toBeTruthy();
    expect(screen.getByTestId("call-status").textContent).toBe("Ringing… waiting for Dinesh to join");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows the call timer once the host is on the line", () => {
    lk.remotes = [{ name: "Dinesh", identity: "host:1" }];
    render(<SupportAudioCall join={join()} onClose={() => {}} />);
    expect(screen.getByTestId("call-status").textContent).toBe("00:00");
    expect(screen.getByRole("heading").textContent).toBe("Dinesh");
  });

  it("mutes, and hangs up by leaving the room", () => {
    const onClose = vi.fn();
    render(<SupportAudioCall join={join()} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(lk.setMic).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "End call" }));
    expect(lk.disconnect).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("ends the call when the slot's time is over", () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(<SupportAudioCall join={join({ endsAt: new Date(Date.now() + 1500).toISOString() })} onClose={onClose} />);
    expect(onClose).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2000); });
    expect(onClose).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
