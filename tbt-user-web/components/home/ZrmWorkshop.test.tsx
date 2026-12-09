import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ZrmWorkshop } from "./ZrmWorkshop";

// The ZRM workshop (on the ZRM course's page). The view comes from `load`; the
// server decides each day's state and which links it sends.

const home = vi.hoisted(() => ({ zrm: vi.fn(), answerZrm: vi.fn(), toggleTask: vi.fn(), savePrep: vi.fn(), certificate: vi.fn() }));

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
  home.toggleTask.mockReset();
  home.savePrep.mockReset().mockResolvedValue({ items: [] });
  home.certificate.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const renderWorkshop = (extra: Record<string, unknown> = {}) =>
  render(
    <ZrmWorkshop
      firstName="Priya" load={home.zrm} answer={home.answerZrm} toggleTask={home.toggleTask}
      savePrep={home.savePrep} downloadCertificate={home.certificate} {...extra}
    />,
  );
/** A day's row button (it opens and closes the day). */
const dayRow = (n: number) => screen.getByRole("button", { name: new RegExp(`^Day ${n}`) });
const openDay = (n: number) => { if (dayRow(n).getAttribute("aria-expanded") !== "true") fireEvent.click(dayRow(n)); };

describe("ZRM workshop", () => {
  it("opens the day that needs the person, with the live Zoom link; other days stay folded", async () => {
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
    expect(screen.queryByText("Get ready for Day 1")).toBeNull();
    expect(screen.getByText("1 of 3 days completed")).toBeTruthy();
    expect(dayRow(2).getAttribute("aria-expanded")).toBe("true");
    expect(dayRow(1).getAttribute("aria-expanded")).toBe("false");
    expect(dayRow(3).getAttribute("aria-expanded")).toBe("false");
    // The top card and Day 2's card both join the same meeting; locked days send no link.
    const joins = screen.getAllByRole("link", { name: /Join on Zoom/ });
    expect(joins).toHaveLength(2);
    expect(joins.every((a) => a.getAttribute("href") === "https://zoom.us/j/2")).toBe(true);

    // The recording loads only when played.
    openDay(1);
    expect(screen.queryByTitle("Day 1 session recording")).toBeNull();
    press("Play Day 1 session recording");
    expect(screen.getByTitle("Day 1 session recording").getAttribute("src")).toBe("https://iframe.mediadelivery.net/embed/1/a?autoplay=true");
    openDay(3);
    expect(screen.getByText("Opens once Day 2 is over.")).toBeTruthy();
    expect(screen.queryByText(/Your Day \d tasks/)).toBeNull();
  });

  it("lists the day's tasks after a Yes and saves ticks", async () => {
    const tasks = [
      { title: "Post one reel", detail: null, done: false },
      { title: "Message 10 old customers", detail: "Use the script from the session.", done: false },
    ];
    const done1 = (t: typeof tasks) => zview([
      zday(1, { state: "done", answer: "yes", recordingEmbedUrl: "https://iframe.mediadelivery.net/embed/1/a", tasks: t }),
      zday(2, { state: "upcoming" }),
      zday(3),
    ]);
    home.zrm.mockResolvedValue(zview([zday(1, { state: "ask" }), zday(2), zday(3)]));
    home.answerZrm.mockResolvedValue(done1(tasks));
    home.toggleTask.mockResolvedValue(done1([{ ...tasks[0], done: true }, tasks[1]]));
    renderWorkshop();
    await screen.findByText("Did you attend the Day 1 workshop?");
    press("Yes");
    await screen.findByText("Your Day 1 tasks");
    expect(home.answerZrm).toHaveBeenCalledWith(1, true);
    expect(screen.getByRole("button", { name: "Play Day 1 session recording" })).toBeTruthy();
    expect(screen.getByText("Use the script from the session.")).toBeTruthy();
    expect(screen.getByText("0 of 2 done")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /Post one reel/ }));
    await screen.findByText("1 of 2 done");
    expect(home.toggleTask).toHaveBeenCalledWith(1, "Post one reel", true);
    expect((screen.getByRole("checkbox", { name: /Post one reel/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("puts a task tick back when it cannot be saved", async () => {
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "done", answer: "yes", tasks: [{ title: "Post one reel", detail: null, done: false }] }),
      zday(2, { state: "upcoming" }), zday(3),
    ]));
    home.toggleTask.mockRejectedValue(new Error("Offline."));
    renderWorkshop();
    await screen.findByText("Your 3 days");
    openDay(1);
    fireEvent.click(screen.getByRole("checkbox", { name: /Post one reel/ }));
    await screen.findByText("Not saved. Offline.");
    expect((screen.getByRole("checkbox", { name: /Post one reel/ }) as HTMLInputElement).checked).toBe(false);
  });

  it("asks Yes or No after a day ends, and shows the Zoom recording for No", async () => {
    home.zrm.mockResolvedValue(zview([zday(1, { state: "ask" }), zday(2, { state: "upcoming" }), zday(3)]));
    home.answerZrm.mockRejectedValueOnce(new Error("Try later.")).mockResolvedValueOnce(zview([
      zday(1, { state: "done", answer: "no", zoomRecordingUrl: "https://zoom.us/rec/1" }),
      zday(2, { state: "upcoming" }),
      zday(3),
    ]));
    renderWorkshop();
    await screen.findByText("Did you attend the Day 1 workshop?");
    // Day 1 is over, so Day 2 is open to join even before answering.
    expect(dayRow(2).textContent).toContain("Coming up");
    press("No");
    await screen.findByText(/Your answer was not saved. Try later./);
    press("No");
    await screen.findByRole("link", { name: /Watch the Zoom recording/ });
    expect(home.answerZrm).toHaveBeenLastCalledWith(1, false);
    expect(screen.getByRole("link", { name: /Watch the Zoom recording/ }).getAttribute("href")).toBe("https://zoom.us/rec/1");
    openDay(2);
    expect(screen.getByText(/^Starts in 21 hr 30 min./)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Add to calendar/ }).every((a) => /^data:text\/calendar/.test(a.getAttribute("href")!))).toBe(true);
    expect(screen.getByRole("timer")).toBeTruthy(); // countdown to Day 2 in the top card
    press("You said No. Change answer");
    expect(screen.getByText("Did you attend the Day 1 workshop?")).toBeTruthy();
  });

  it("shows one recording for No: the player, with Zoom as a fallback link", async () => {
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "done", answer: "no", zoomRecordingUrl: "https://zoom.us/rec/1", recordingEmbedUrl: "https://iframe.mediadelivery.net/embed/1/a" }),
      zday(2, { state: "upcoming" }), zday(3),
    ]));
    renderWorkshop();
    await screen.findByText("Your 3 days");
    openDay(1);
    expect(screen.getAllByRole("button", { name: /^Play / })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: /Watch the Zoom recording/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Open the Zoom recording/ }).getAttribute("href")).toBe("https://zoom.us/rec/1");
  });

  it("shows bonus videos only when the server sends them, loading each on tap", async () => {
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "recording_pending", verified: true, bonusVideos: [{ id: "b1", title: "Bonus: Reels", embedUrl: "https://iframe.mediadelivery.net/embed/1/b", thumbnailUrl: "https://cdn.example.com/t.jpg" }] }),
      zday(2, { state: "upcoming" }),
      zday(3),
    ]));
    renderWorkshop();
    await screen.findByText("Your 3 days");
    openDay(1);
    expect(screen.getByText("Bonus videos for attending")).toBeTruthy();
    expect(screen.queryByTitle("Bonus: Reels")).toBeNull();
    const play = screen.getByRole("button", { name: "Play Bonus: Reels" });
    expect(play.getAttribute("style")).toContain("t.jpg");
    fireEvent.click(play);
    expect(screen.getByTitle("Bonus: Reels")).toBeTruthy();
    expect(screen.getByText(/recording will be here soon/)).toBeTruthy();
    expect(screen.queryByText(/Change answer/)).toBeNull();
  });

  it("counts down to Day 1, saves the get-ready ticks to the account, and folds the extras away", async () => {
    localStorage.clear();
    home.zrm.mockResolvedValue({
      ...zview([zday(1, { state: "upcoming", startsAt: "2026-12-09T06:00:00.000Z", endsAt: "2026-12-09T07:30:00.000Z" }), zday(2), zday(3)]),
      serverNow: "2026-12-08T05:58:57.000Z", // 1 day 0 hr 1 min 3 sec before
      prep: ["calendar"],
    });
    renderWorkshop();
    await screen.findByText("Get ready for Day 1");
    expect(screen.getByText("Up next")).toBeTruthy();
    expect(screen.getByRole("timer").getAttribute("aria-label")).toBe("Day 1 starts in 1 day");
    expect(screen.getByText("1 of 6 ready")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Install Zoom and sign in/));
    expect(screen.getByText("2 of 6 ready")).toBeTruthy();
    expect(home.savePrep).toHaveBeenCalledWith(["calendar", "zoom"]);
    expect(localStorage.getItem("tbt_zrm_prep")).toBeNull();
    // Outcomes, bonus and mentor are inside "About this workshop".
    expect(screen.getByText("About this workshop").closest("details")?.textContent).toContain("Sakthivel Pannerselvam");
    expect(screen.getByText("When does the next day open?")).toBeTruthy();
    expect(screen.getByRole("link", { name: /WhatsApp support/ }).getAttribute("href")).toBe("https://wa.me/918015139542");
    expect(screen.queryByRole("link", { name: /Join on Zoom/ })).toBeNull();
  });

  it("carries ticks kept in this browser over to the account once", async () => {
    localStorage.setItem("tbt_zrm_prep", JSON.stringify(["zoom", "unknown"]));
    home.zrm.mockResolvedValue(zview([zday(1, { state: "upcoming" }), zday(2), zday(3)]));
    renderWorkshop();
    await screen.findByText("1 of 6 ready");
    expect(home.savePrep).toHaveBeenCalledWith(["zoom"]);
    expect(localStorage.getItem("tbt_zrm_prep")).toBeNull();
  });

  it("after all 3 days: the certificate and the next step", async () => {
    const b = [{ id: "b1", title: "Bonus", embedUrl: "https://iframe.mediadelivery.net/embed/1/b", thumbnailUrl: null }];
    home.zrm.mockResolvedValue({
      ...zview([
        zday(1, { state: "done", answer: "yes", verified: true, bonusVideos: b }),
        zday(2, { state: "done", answer: "no" }),
        zday(3, { state: "recording_pending", answer: "yes" }),
      ]),
      allCompleted: true,
    });
    renderWorkshop();
    await screen.findByText("You finished all 3 days!");
    expect(screen.getByText("3 of 3 days completed")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Your progress" }).textContent).toContain("BonusUnlocked");
    press("Download your certificate");
    expect(home.certificate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /Talk to us about mentorship/ }).getAttribute("href")).toMatch(/^https:\/\/wa\.me\/918015139542\?text=/);
    expect(screen.getByRole("link", { name: /Join the community/ }).getAttribute("href")).toBe("/community");
  });

  it("always shows the 3 day slots, saying coming soon when no workshop is scheduled", async () => {
    renderWorkshop();
    await screen.findByText("Your 3 days");
    expect(screen.getByText("Dates coming soon")).toBeTruthy();
    const slots = [1, 2, 3].map((n) => screen.getByRole("button", { name: new RegExp(`Day ${n} live session`) }));
    expect(slots.every((b) => b.getAttribute("aria-expanded") === "false")).toBe(true);
    fireEvent.click(slots[0]);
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

  it("before buying: a sales page with the agenda, no links, and Pay buttons", async () => {
    const onBuy = vi.fn();
    home.zrm.mockResolvedValue({ ...zview([zday(1), zday(2), zday(3)]), hasAccess: false, joinedCount: 10 });
    renderWorkshop({ purchase: { price: 499, buying: false, onBuy } });
    await screen.findByText("The 3 live days");
    expect(screen.getByText("Day 2 session")).toBeTruthy();
    expect(screen.queryByText(/days completed/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Join on Zoom/ })).toBeNull();
    expect(screen.queryByText("Get ready for Day 1")).toBeNull();
    expect(screen.queryByText(/business owners have joined/)).toBeNull(); // too few to show
    expect(screen.queryByText("What attendees say")).toBeNull(); // none entered
    expect(screen.getAllByText("+ bonus videos worth ₹5,000")).toHaveLength(2);
    const buy = screen.getAllByRole("button", { name: "Pay ₹499 and join" });
    expect(buy).toHaveLength(2); // the top card and the one before the FAQ
    fireEvent.click(buy[0]);
    expect(onBuy).toHaveBeenCalledTimes(1);
    // Day 1 has just ended, so both cards count down to Day 2 (10 Dec 03:30 UTC).
    const timers = screen.getAllByRole("timer");
    expect(timers).toHaveLength(2);
    expect(timers[0].getAttribute("aria-label")).toBe("Day 2 starts in 21 hr 30 min");
    expect(screen.queryByTestId("zrm-pay-bar")).toBeNull();
  });

  it("before buying: shows how many joined, the preview video and real quotes when there are some", async () => {
    home.zrm.mockResolvedValue({
      ...zview([zday(1), zday(2), zday(3)]), hasAccess: false, joinedCount: 1240,
      previewVideoUrl: "https://iframe.mediadelivery.net/embed/1/p",
      testimonials: [{ name: "Kavya", business: "Boutique, Coimbatore", quote: "First 20 leads without ads." }],
    });
    renderWorkshop({ purchase: { price: 499, buying: false, onBuy: vi.fn() } });
    await screen.findByText("1,240 business owners have joined");
    press("Play Workshop preview");
    expect(screen.getByTitle("Workshop preview")).toBeTruthy();
    expect(screen.getByText("What attendees say")).toBeTruthy();
    expect(screen.getByText("First 20 leads without ads.")).toBeTruthy();
    expect(screen.getByText("Boutique, Coimbatore")).toBeTruthy();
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

  it("shows the 3-day completion bonus as locked until all 3 days are attended", async () => {
    home.zrm.mockResolvedValue({
      ...zview([zday(1, { state: "done", answer: "yes" }), zday(2, { state: "ask" }), zday(3)]),
      completionBonusCount: 4, completionBonusVideos: [],
    });
    renderWorkshop();
    await screen.findByText("3-day completion bonus");
    expect(screen.getByText(/Attend all 3 days to unlock 4 bonus videos/)).toBeTruthy();
    expect(screen.getByText("1 of 3 days attended")).toBeTruthy();
  });

  it("plays the completion bonus videos once the server sends them", async () => {
    home.zrm.mockResolvedValue({
      ...zview([1, 2, 3].map((n) => zday(n, { state: "done", answer: "yes" }))),
      allCompleted: true, completionBonusCount: 1,
      completionBonusVideos: [{ id: "b1", title: "BMC - Competitor Analysis", embedUrl: "https://iframe.mediadelivery.net/embed/1/b", thumbnailUrl: null }],
    });
    renderWorkshop();
    await screen.findByText("3-day completion bonus");
    expect(screen.getByText("You attended all 3 days. These bonus videos are yours.")).toBeTruthy();
    expect(screen.getByText("BMC - Competitor Analysis")).toBeTruthy();
  });

  it("hides the completion bonus when there are no bonus videos", async () => {
    home.zrm.mockResolvedValue(zview([zday(1, { state: "upcoming" }), zday(2), zday(3)]));
    renderWorkshop();
    await screen.findByText("Vanakkam, Priya");
    expect(screen.queryByText("3-day completion bonus")).toBeNull();
  });
});
