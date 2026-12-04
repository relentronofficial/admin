import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ZrmWorkshop } from "./ZrmWorkshop";

// The ZRM workshop (on the ZRM course's page). The view comes from `load`; the
// server decides each day's state and which links it sends.

const home = vi.hoisted(() => ({ zrm: vi.fn(), answerZrm: vi.fn() }));

const NOW = "2026-12-09T06:00:00.000Z"; // 11:30 IST, Day 1 just ended
const noRun = { run: null, serverNow: NOW, days: [] };
const zday = (n: number, over: Record<string, unknown> = {}) => ({
  dayNumber: n, title: `Day ${n} session`, description: null,
  startsAt: `2026-12-${String(8 + n).padStart(2, "0")}T03:30:00.000Z`,
  endsAt: `2026-12-${String(8 + n).padStart(2, "0")}T05:30:00.000Z`,
  state: "locked", answer: null, verified: false,
  zoomJoinUrl: null, recordingEmbedUrl: null, zoomRecordingUrl: null, tasks: [], bonusVideos: [], ...over,
});
const zview = (days: unknown[]) => ({ run: { id: "r1", title: "Zero Rupee Marketing", subtitle: null }, serverNow: NOW, days });

beforeEach(() => {
  window.scrollTo = vi.fn() as any;
  home.zrm.mockReset().mockResolvedValue(noRun);
  home.answerZrm.mockReset();
});
afterEach(cleanup);

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const renderWorkshop = (extra: Record<string, unknown> = {}) =>
  render(<ZrmWorkshop firstName="Priya" load={home.zrm} answer={home.answerZrm} {...extra} />);

describe("ZRM workshop", () => {
  it("shows the days, the recording and the live Zoom link", async () => {
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "done", answer: "yes", recordingEmbedUrl: "https://iframe.mediadelivery.net/embed/1/a" }),
      zday(2, { state: "live", zoomJoinUrl: "https://zoom.us/j/2" }),
      zday(3),
    ]));
    renderWorkshop();
    await screen.findByText("Vanakkam, Priya");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kaasu Selavu Pannama Marketing Panna Mudiyuma?");
    expect(screen.getByText("Live now", { selector: "p" })).toBeTruthy();
    expect(screen.getByText("Day 2: Day 2 session")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Your progress" }).textContent).toContain("Day 1Done");
    // Day 1 is done, so the "get ready" checklist is gone.
    expect(screen.queryByText("Get ready for Day 1")).toBeNull();
    expect(screen.getByText("1 of 3 days completed")).toBeTruthy();
    expect(screen.getByTitle("Day 1 session recording").getAttribute("src")).toContain("mediadelivery");
    expect(screen.getByText("Opens after you finish Day 2.")).toBeTruthy();
    expect(screen.queryByText(/Your Day \d tasks/)).toBeNull();
    // The top card and Day 2's card both join the same meeting; locked days send no link.
    const joins = screen.getAllByRole("link", { name: /Join on Zoom/ });
    expect(joins).toHaveLength(2);
    expect(joins.every((a) => a.getAttribute("href") === "https://zoom.us/j/2")).toBe(true);
  });

  it("lists the day's tasks with the recording after a Yes, with nothing to submit", async () => {
    home.zrm.mockResolvedValue(zview([zday(1, { state: "ask" }), zday(2), zday(3)]));
    home.answerZrm.mockResolvedValue(zview([
      zday(1, {
        state: "done", answer: "yes", recordingEmbedUrl: "https://iframe.mediadelivery.net/embed/1/a",
        tasks: [
          { title: "Post one reel", detail: null },
          { title: "Message 10 old customers", detail: "Use the script from the session." },
          { title: "Update your WhatsApp status", detail: null },
          { title: "Share your result in the group", detail: null },
        ],
      }),
      zday(2, { state: "upcoming" }),
      zday(3),
    ]));
    renderWorkshop();
    await screen.findByText("Did you attend the Day 1 workshop?");
    press("Yes");
    await screen.findByText("Your Day 1 tasks");
    expect(home.answerZrm).toHaveBeenCalledWith(1, true);
    expect(screen.getByTitle("Day 1 session recording")).toBeTruthy();
    const items = screen.getByRole("region", { name: "Your Day 1 tasks" }).querySelectorAll("li");
    expect([...items].map((li) => li.querySelector("p")?.textContent)).toEqual([
      "Post one reel", "Message 10 old customers", "Update your WhatsApp status", "Share your result in the group",
    ]);
    expect(screen.getByText("Use the script from the session.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /submit/i })).toBeNull();
  });

  it("asks Yes or No after a day ends, and shows the Zoom recording for No", async () => {
    home.zrm.mockResolvedValue(zview([zday(1, { state: "ask" }), zday(2), zday(3)]));
    home.answerZrm.mockRejectedValueOnce(new Error("Try later.")).mockResolvedValueOnce(zview([
      zday(1, { state: "done", answer: "no", zoomRecordingUrl: "https://zoom.us/rec/1" }),
      zday(2, { state: "upcoming" }),
      zday(3),
    ]));
    renderWorkshop();
    await screen.findByText("Did you attend the Day 1 workshop?");
    press("No");
    await screen.findByText(/Your answer was not saved. Try later./);
    press("No");
    await screen.findByRole("link", { name: /Watch the Zoom recording/ });
    expect(home.answerZrm).toHaveBeenLastCalledWith(1, false);
    expect(screen.getByRole("link", { name: /Watch the Zoom recording/ }).getAttribute("href")).toBe("https://zoom.us/rec/1");
    expect(screen.getByText(/^Starts in 21 hr 30 min./)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Add to calendar/ }).every((a) => /^data:text\/calendar/.test(a.getAttribute("href")!))).toBe(true);
    expect(screen.getByRole("timer")).toBeTruthy(); // countdown to Day 2 in the top card
    press("You said No. Change answer");
    expect(screen.getByText("Did you attend the Day 1 workshop?")).toBeTruthy();
  });

  it("shows bonus videos only when the server sends them", async () => {
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "recording_pending", verified: true, bonusVideos: [{ id: "b1", title: "Bonus: Reels", embedUrl: "https://iframe.mediadelivery.net/embed/1/b", thumbnailUrl: null }] }),
      zday(2, { state: "upcoming" }),
      zday(3),
    ]));
    renderWorkshop();
    await screen.findByText("Bonus videos for attending");
    expect(screen.getByTitle("Bonus: Reels")).toBeTruthy();
    expect(screen.getByText(/recording will be here soon/)).toBeTruthy();
    expect(screen.queryByText(/Change answer/)).toBeNull();
  });

  it("counts down to Day 1, keeps the get-ready ticks, and shows the FAQ and support", async () => {
    localStorage.clear();
    home.zrm.mockResolvedValue({
      ...zview([zday(1, { state: "upcoming", startsAt: "2026-12-09T06:00:00.000Z", endsAt: "2026-12-09T07:30:00.000Z" }), zday(2), zday(3)]),
      serverNow: "2026-12-08T05:58:57.000Z", // 1 day 0 hr 1 min 3 sec before
    });
    renderWorkshop();
    await screen.findByText("Get ready for Day 1");
    expect(screen.getByText("Up next")).toBeTruthy();
    const timer = screen.getByRole("timer");
    expect(timer.getAttribute("aria-label")).toMatch(/^1 days 0 hours 1 minutes/);
    expect(screen.getByText("0 of 6 ready")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Install Zoom and sign in/));
    expect(screen.getByText("1 of 6 ready")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("tbt_zrm_prep")!)).toEqual(["zoom"]);
    expect(screen.getByText("What you will walk away with")).toBeTruthy();
    expect(screen.getByText("Bonus worth ₹5,000")).toBeTruthy();
    expect(screen.getByText("Sakthivel Pannerselvam")).toBeTruthy();
    expect(screen.getByText("Why is the next day locked?")).toBeTruthy();
    expect(screen.getByRole("link", { name: /WhatsApp support/ }).getAttribute("href")).toBe("https://wa.me/918015139542");
    expect(screen.queryByRole("link", { name: /Join on Zoom/ })).toBeNull();
  });

  it("celebrates when all 3 days are done and says the bonus is unlocked", async () => {
    const b = [{ id: "b1", title: "Bonus", embedUrl: "https://iframe.mediadelivery.net/embed/1/b", thumbnailUrl: null }];
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "done", answer: "yes", verified: true, bonusVideos: b }),
      zday(2, { state: "done", answer: "no" }),
      zday(3, { state: "recording_pending", answer: "yes" }),
    ]));
    renderWorkshop();
    await screen.findByText("You finished all 3 days!");
    expect(screen.getByText("3 of 3 days completed")).toBeTruthy();
    expect(screen.getByText(/bonus videos are unlocked/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Your progress" }).textContent).toContain("BonusUnlocked");
  });

  it("always shows the 3 day slots, saying coming soon when no workshop is scheduled", async () => {
    renderWorkshop();
    await screen.findByText("Your 3 days");
    expect(screen.getByText("Dates coming soon")).toBeTruthy();
    const slots = [1, 2, 3].map((n) => screen.getByRole("button", { name: new RegExp(`Day ${n} live session`) }));
    expect(slots.every((b) => b.getAttribute("aria-expanded") === "false")).toBe(true);
    expect(screen.queryByText("Day 1 is coming soon.")).toBeNull();
    fireEvent.click(slots[0]);
    expect(slots[0].getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Day 1 is coming soon.")).toBeTruthy();
    fireEvent.click(slots[2]);
    expect(screen.queryByText("Day 1 is coming soon.")).toBeNull();
    expect(screen.getByText("Day 3 is coming soon.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Join on Zoom/ })).toBeNull();
  });

  it("offers a retry when the workshop cannot load", async () => {
    home.zrm.mockRejectedValueOnce(new Error("down"));
    renderWorkshop();
    await screen.findByText("The workshop could not load.");
    press("Try again");
    await screen.findByText(/next workshop dates will be shared here soon/);
  });

  it("before buying: every day locked, no links, and a Pay button", async () => {
    const onBuy = vi.fn();
    home.zrm.mockResolvedValue({ ...zview([zday(1), zday(2), zday(3)]), hasAccess: false });
    renderWorkshop({ purchase: { price: 499, buying: false, onBuy } });
    await screen.findByText("The 3 live days");
    expect(screen.getAllByText("Opens once you join the workshop.")).toHaveLength(3);
    expect(screen.queryByText(/days completed/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Join on Zoom/ })).toBeNull();
    expect(screen.queryByText("Get ready for Day 1")).toBeNull();
    const buy = screen.getAllByRole("button", { name: "Pay ₹499 and join" });
    expect(buy).toHaveLength(2); // the top card and the one before the FAQ
    fireEvent.click(buy[0]);
    expect(onBuy).toHaveBeenCalledTimes(1);
    // Day 1 has just ended, so both cards count down to Day 2 (10 Dec 03:30 UTC).
    const timers = screen.getAllByRole("timer");
    expect(timers).toHaveLength(2);
    expect(timers[0].getAttribute("aria-label")).toBe("Day 2 starts in 21 hr 30 min");
  });

  it("the Pay card shows no countdown once every day is over", async () => {
    home.zrm.mockResolvedValue({ ...zview([zday(1), zday(2), zday(3)]), serverNow: "2026-12-20T00:00:00.000Z", hasAccess: false });
    renderWorkshop({ purchase: { price: 499, buying: false, onBuy: vi.fn() } });
    await screen.findByText("The 3 live days");
    expect(screen.queryByRole("timer")).toBeNull();
  });

  it("after paying, loads again and opens the days", async () => {
    home.zrm.mockResolvedValueOnce({ ...zview([zday(1), zday(2), zday(3)]), hasAccess: false });
    const purchase = { price: 499, buying: false, onBuy: vi.fn() };
    const { rerender } = renderWorkshop({ purchase, reloadKey: 0 });
    await screen.findByText("The 3 live days");
    home.zrm.mockResolvedValue({ ...zview([zday(1, { state: "ask" }), zday(2), zday(3)]), hasAccess: true });
    rerender(<ZrmWorkshop firstName="Priya" load={home.zrm} answer={home.answerZrm} purchase={purchase} reloadKey={1} />);
    await screen.findByText("Did you attend the Day 1 workshop?");
    expect(screen.getByText("Your 3 days")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pay ₹499/ })).toBeNull();
  });
});
