import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachMenu } from "./AttachMenu";
import { PollBubble } from "./PollBubble";
import { PollComposer } from "./PollComposer";
import { applyPollUpdate, chatGroupKeys } from "@/lib/hooks/useChatGroups";
import { chatGroupsService, type ChatGroupPoll } from "@/lib/api/services/chatGroups.service";

vi.mock("react-hot-toast", () => ({ default: { error: vi.fn(), success: vi.fn() } }));
afterEach(cleanup);

const voter = (memberId: string, name = memberId) => ({ memberId, name, profilePhotoUrl: null });
const poll = (allowMultiple: boolean): ChatGroupPoll => ({
  question: "Call time?",
  allowMultiple,
  totalVoters: 2,
  options: [
    { id: "1", text: "Morning", voters: [voter("me")] },
    { id: "2", text: "Evening", voters: [voter("b", "Bala")] },
  ],
});

describe("AttachMenu", () => {
  it("opens a menu, not the file picker, and limits the picker to the chosen kind", () => {
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    const onFile = vi.fn();
    const onPoll = vi.fn();
    render(<AttachMenu onFile={onFile} onPoll={onPoll} />);
    const input = screen.getByLabelText("Attachment") as HTMLInputElement;
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    open();
    expect(click).not.toHaveBeenCalled();
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent?.trim())).toEqual([
      "Photos", "Videos", "Document", "Audio", "Poll",
    ]);
    for (const [label, accept] of [["Photos", "image/*"], ["Videos", "video/*"], ["Audio", "audio/*"]]) {
      if (!screen.queryByRole("menu")) open();
      fireEvent.click(screen.getByRole("menuitem", { name: label }));
      expect(input.accept).toBe(accept);
      expect(screen.queryByRole("menu")).toBeNull();
    }
    expect(click).toHaveBeenCalledTimes(3);
    const file = new File(["x"], "a.mp3", { type: "audio/mpeg" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFile).toHaveBeenCalledWith(file);
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Poll" }));
    expect(onPoll).toHaveBeenCalled();
    click.mockRestore();
  });

  it("has no Poll where polls are not supported (direct messages)", () => {
    render(<AttachMenu onFile={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    expect(screen.queryByRole("menuitem", { name: "Poll" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("PollComposer", () => {
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const sendButton = () => screen.getByRole("button", { name: "Send poll" }) as HTMLButtonElement;

  it("needs a question and two different options, then sends and closes", async () => {
    const onSend = vi.fn().mockResolvedValue({});
    const onClose = vi.fn();
    render(<PollComposer onSend={onSend} onClose={onClose} />);
    type("Question", " Call time? ");
    type("Option 1", "Morning");
    expect(sendButton().disabled).toBe(true);
    type("Option 2", "morning ");
    expect(sendButton().disabled).toBe(true);
    expect(screen.getByText("Each option must be different.")).toBeTruthy();
    type("Option 2", "Evening");
    expect(screen.getByLabelText("Option 3")).toBeTruthy(); // the next box appeared
    fireEvent.click(screen.getByLabelText("Allow multiple answers"));
    fireEvent.click(sendButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSend).toHaveBeenCalledWith({ question: "Call time?", options: ["Morning", "Evening"], allowMultiple: false });
  });

  it("stays open with the text when sending fails", async () => {
    const onClose = vi.fn();
    render(<PollComposer onSend={() => Promise.reject(new Error("x"))} onClose={onClose} />);
    type("Question", "Q");
    type("Option 1", "a");
    type("Option 2", "b");
    fireEvent.click(sendButton());
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Question") as HTMLInputElement).value).toBe("Q");
  });

  it("allows at most 12 options", () => {
    render(<PollComposer onSend={vi.fn()} onClose={vi.fn()} />);
    for (let i = 1; i <= 12; i++) type(`Option ${i}`, `o${i}`);
    expect(screen.queryByLabelText("Option 13")).toBeNull();
    expect(screen.queryByText("Add option")).toBeNull();
  });
});

describe("PollBubble", () => {
  let vote: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vote = vi.spyOn(chatGroupsService, "votePoll").mockResolvedValue({ success: true, data: null } as any) as any;
  });
  const show = (p: ChatGroupPoll) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PollBubble poll={p} groupId="g" messageId="m" meId="me" />
      </QueryClientProvider>,
    );

  it("one answer: choosing another replaces it, choosing the same withdraws it", async () => {
    show(poll(false));
    expect(screen.getByRole("radio", { name: "Morning, 1 vote" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: /Evening/ }));
    await waitFor(() => expect(vote).toHaveBeenLastCalledWith("g", "m", ["2"]));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Morning, 1 vote" })).toBeTruthy());
    fireEvent.click(screen.getByRole("radio", { name: /Morning/ }));
    await waitFor(() => expect(vote).toHaveBeenLastCalledWith("g", "m", []));
  });

  it("several answers add up, and the choice shows while saving", async () => {
    vote.mockReturnValue(new Promise(() => {}) as any);
    show(poll(true));
    fireEvent.click(screen.getByRole("checkbox", { name: /Evening/ }));
    expect(await screen.findByRole("checkbox", { name: "Evening, 2 votes" })).toBeTruthy();
    expect(vote).toHaveBeenLastCalledWith("g", "m", ["1", "2"]);
    expect(screen.getByText("2 people voted")).toBeTruthy();
  });

  it("shows who voted on request", () => {
    show(poll(true));
    expect(screen.queryByText("Bala")).toBeNull();
    fireEvent.click(screen.getByText("View votes"));
    expect(screen.getByText("Bala")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
  });
});

it("a live poll result updates only that message", () => {
  const qc = new QueryClient();
  const key = chatGroupKeys.messages("g");
  qc.setQueryData(key, { pages: [[{ id: "a", poll: null }, { id: "m", poll: poll(true) }]] });
  const next = { ...poll(true), totalVoters: 9 };
  applyPollUpdate(qc, { groupId: "g", messageId: "m", poll: next });
  applyPollUpdate(qc, { groupId: "g", messageId: "a", poll: next });
  applyPollUpdate(qc, { groupId: "other", messageId: "m", poll: next });
  const page = (qc.getQueryData(key) as any).pages[0];
  expect(page[0].poll).toBeNull();
  expect(page[1].poll.totalVoters).toBe(9);
});
