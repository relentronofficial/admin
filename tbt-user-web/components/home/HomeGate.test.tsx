import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ default: api }));
const home = vi.hoisted(() => ({
  me: vi.fn(),
  sendCode: vi.fn(),
  verify: vi.fn(),
  saveProfile: vi.fn(),
  savePath: vi.fn(),
  logout: vi.fn(),
  zrm: vi.fn(),
  answerZrm: vi.fn(),
  hero: vi.fn(),
}));
vi.mock("@/lib/api/services/home.service", () => ({ homeService: home }));

import { HomeGate } from "./HomeGate";

const PHONE = "+919876543210";
const newPerson = { phone: PHONE, isMember: false, profile: null, details: {} };
const survey = { stage: "I just started (0–6 months)", describes: "I sell a product" };
const profile = { fullName: "Priya Kumar", email: "p@x.in", state: "Tamil Nadu", city: "Madurai", survey, path: null };

const NOW = "2026-12-09T06:00:00.000Z"; // 11:30 IST, Day 1 just ended
const noRun = { run: null, serverNow: NOW, days: [] };
const noHero = { serverNow: NOW, heroImageUrl: null, next: null, liveNow: null };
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
  window.history.replaceState(null, "", "/home?utm_source=meta&utm_campaign=dec&other=x");
  sessionStorage.clear();
  api.post.mockReset();
  api.get.mockReset().mockImplementation(async (url: string) => ({
    data: url.includes("/states") ? [{ name: "Tamil Nadu", isoCode: "TN" }] : ["Chennai", "Madurai"],
  }));
  home.me.mockReset().mockResolvedValue(null);
  home.sendCode.mockReset().mockResolvedValue({ phone: PHONE });
  home.verify.mockReset().mockResolvedValue(newPerson);
  home.saveProfile
    .mockReset()
    .mockImplementation(async ({ utm: _utm, ...d }: any) => ({ ...newPerson, profile: { ...d, path: null } }));
  home.savePath.mockReset().mockResolvedValue({});
  home.logout.mockReset().mockResolvedValue(null);
  home.zrm.mockReset().mockResolvedValue(noRun);
  home.answerZrm.mockReset();
  home.hero.mockReset().mockResolvedValue(noHero);
});
afterEach(cleanup);

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

async function toCode() {
  render(<HomeGate />);
  await screen.findByText("Login with your mobile number");
  type("Phone number", "9876543210");
  press("Get code");
  await screen.findByText("Enter your code");
}
async function place(state = "Tamil Nadu", city = "Madurai") {
  await waitFor(() => screen.getByText(state));
  type("State *", state);
  await waitFor(() => screen.getByText(city));
  type("City *", city);
}
async function toDetails() {
  await toCode();
  type("6-digit code", "123456");
  press("Continue");
  await screen.findByText("Help Us To Understand You Better");
}

describe("/home sign-in", () => {
  it("hides the page until sign-in, rejects a bad number and a short code", async () => {
    render(<HomeGate />);
    await screen.findByText("Login with your mobile number");
    expect(screen.queryByText(/Vanakkam/)).toBeNull();
    type("Phone number", "12");
    press("Get code");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(home.sendCode).not.toHaveBeenCalled();
    type("Phone number", "9876543210");
    press("Get code");
    await screen.findByText("Enter your code");
    expect(home.sendCode).toHaveBeenCalledWith(PHONE);
    type("6-digit code", "12a");
    press("Continue");
    expect(screen.getByText("Enter all 6 digits")).toBeTruthy();
    expect(home.verify).not.toHaveBeenCalled();
  });

  it("shows why a code was not sent or not accepted", async () => {
    home.sendCode.mockRejectedValueOnce(new Error("Too many codes"));
    render(<HomeGate />);
    await screen.findByText("Login with your mobile number");
    type("Phone number", "9876543210");
    press("Get code");
    await screen.findByText("Too many codes");
    press("Get code");
    await screen.findByText("Enter your code");
    home.verify.mockRejectedValueOnce(new Error("That code is not right."));
    type("6-digit code", "111111");
    press("Continue");
    await screen.findByText("That code is not right.");
    expect(screen.getByText("Enter your code")).toBeTruthy();
  });

  it("does not send a second code for the same number within a minute", async () => {
    await toCode();
    expect((screen.getByRole("button", { name: /Send a new code in/ }) as HTMLButtonElement).disabled).toBe(true);
    press("Change mobile number");
    press("Get code");
    await screen.findByText("Enter your code");
    expect(home.sendCode).toHaveBeenCalledTimes(1);
  });

  it("asks page 1, then the page 2 questions for a product seller, saves them, opens the page and signs out", async () => {
    await toDetails();
    press("Next");
    expect(screen.getAllByText("This field is required")).toHaveLength(2);
    expect(screen.queryByLabelText(/Current Location/)).toBeNull();
    expect(screen.getAllByText("Please choose one")).toHaveLength(4);
    expect(home.saveProfile).not.toHaveBeenCalled();
    type("Name *", "  Priya   Kumar ");
    type("Email *", "Priya@X.in");
    await place();
    type("What stage are you currently in? *", "I just started (0–6 months)");
    type("What best describes you? *", "I sell a product");
    press("Next");
    await screen.findByText("A little more about you");
    expect(screen.queryByLabelText("Please describe your product in detail")).toBeNull();
    expect(screen.queryByLabelText(/What type of service/)).toBeNull();
    type("What type of product do you sell?", "Others");
    type("Please describe your product in detail", "Millet snacks");
    type("What was your approximate revenue last month?", "Below ₹25,000");
    press("Enter TBT");
    await screen.findByText("Vanakkam, Priya");
    expect(home.saveProfile).toHaveBeenCalledWith({
      fullName: "Priya Kumar", email: "priya@x.in", state: "Tamil Nadu", city: "Madurai",
      survey: {
        stage: "I just started (0–6 months)", describes: "I sell a product",
        productType: "Others", productDetail: "Millet snacks", revenue: "Below ₹25,000",
      },
      utm: { utm_source: "meta", utm_campaign: "dec" },
    });
    await screen.findByText(/next workshop dates will be shared here soon/);
    press("Sign out");
    await screen.findByText("Login with your mobile number");
    expect(home.logout).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
  });

  it("skips 'what best describes you' when planning, and asks what they want to start", async () => {
    await toDetails();
    type("Name *", "Anu");
    type("Email *", "anu@x.in");
    await place("Tamil Nadu", "Chennai");
    type("What stage are you currently in? *", "I am planning to start");
    expect(screen.queryByLabelText(/What best describes you/)).toBeNull();
    press("Next");
    await screen.findByText("A little more about you");
    expect(screen.queryByLabelText(/revenue/)).toBeNull();
    press("Enter TBT");
    expect(screen.getByText("Please choose one")).toBeTruthy();
    type("What are you interested in starting? *", "Freelancing");
    press("Back");
    expect((screen.getByLabelText("Name *") as HTMLInputElement).value).toBe("Anu");
    press("Next");
    await screen.findByText("A little more about you");
    type("What specific idea or niche do you want to start?", "Logo design");
    press("Enter TBT");
    await screen.findByText("Vanakkam, Anu");
    expect(home.saveProfile.mock.calls[0][0].survey).toEqual({
      stage: "I am planning to start", interest: "Freelancing", idea: "Logo design",
    });
  });

  it("opens the ZRM workshop straight away for someone already signed in", async () => {
    home.me.mockResolvedValue({ phone: PHONE, isMember: true, profile, details: {} });
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "done", answer: "yes", recordingEmbedUrl: "https://iframe.mediadelivery.net/embed/1/a" }),
      zday(2, { state: "live", zoomJoinUrl: "https://zoom.us/j/2" }),
      zday(3),
    ]));
    render(<HomeGate />);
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
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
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
    render(<HomeGate />);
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
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    home.zrm.mockResolvedValue(zview([zday(1, { state: "ask" }), zday(2), zday(3)]));
    home.answerZrm.mockRejectedValueOnce(new Error("Try later.")).mockResolvedValueOnce(zview([
      zday(1, { state: "done", answer: "no", zoomRecordingUrl: "https://zoom.us/rec/1" }),
      zday(2, { state: "upcoming" }),
      zday(3),
    ]));
    render(<HomeGate />);
    await screen.findByText("Did you attend the Day 1 workshop?");
    press("No");
    await screen.findByText(/Your answer was not saved. Try later./);
    press("No");
    await screen.findByRole("link", { name: /Watch the Zoom recording/ });
    expect(home.answerZrm).toHaveBeenLastCalledWith(1, false);
    expect(screen.getByRole("link", { name: /Watch the Zoom recording/ }).getAttribute("href")).toBe("https://zoom.us/rec/1");
    expect(screen.getByText(/^Starts in 21 hr 30 min./)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Add to calendar/ }).every((a) => /^data:text\/calendar/.test(a.getAttribute("href")!))).toBe(true);
    expect(screen.queryByRole("timer")).toBeNull(); // the page hero counts down, not this card
    press("You said No. Change answer");
    expect(screen.getByText("Did you attend the Day 1 workshop?")).toBeTruthy();
  });

  it("shows bonus videos only when the server sends them", async () => {
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "recording_pending", verified: true, bonusVideos: [{ id: "b1", title: "Bonus: Reels", embedUrl: "https://iframe.mediadelivery.net/embed/1/b", thumbnailUrl: null }] }),
      zday(2, { state: "upcoming" }),
      zday(3),
    ]));
    render(<HomeGate />);
    await screen.findByText("Bonus videos for attending");
    expect(screen.getByTitle("Bonus: Reels")).toBeTruthy();
    expect(screen.getByText(/recording will be here soon/)).toBeTruthy();
    expect(screen.queryByText(/Change answer/)).toBeNull();
  });

  it("counts down to Day 1, keeps the get-ready ticks, and shows the FAQ and support", async () => {
    localStorage.clear();
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    home.zrm.mockResolvedValue({
      ...zview([zday(1, { state: "upcoming", startsAt: "2026-12-09T06:00:00.000Z", endsAt: "2026-12-09T07:30:00.000Z" }), zday(2), zday(3)]),
      serverNow: "2026-12-08T05:58:57.000Z", // 1 day 0 hr 1 min 3 sec before
    });
    home.hero.mockResolvedValue({
      serverNow: "2026-12-08T05:58:57.000Z", heroImageUrl: null, liveNow: null,
      next: { kind: "session", runTitle: "Zero Rupee Marketing", dayNumber: 1, title: "Day 1 session", startsAt: "2026-12-09T06:00:00.000Z" },
    });
    render(<HomeGate />);
    await screen.findByText("Get ready for Day 1");
    expect(screen.getByText("Up next")).toBeTruthy();
    expect(screen.getByText("Next session starts in")).toBeTruthy();
    const timer = await screen.findByRole("timer");
    expect(screen.getAllByRole("timer")).toHaveLength(1); // only the hero counts down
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
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    const b = [{ id: "b1", title: "Bonus", embedUrl: "https://iframe.mediadelivery.net/embed/1/b", thumbnailUrl: null }];
    home.zrm.mockResolvedValue(zview([
      zday(1, { state: "done", answer: "yes", verified: true, bonusVideos: b }),
      zday(2, { state: "done", answer: "no" }),
      zday(3, { state: "recording_pending", answer: "yes" }),
    ]));
    render(<HomeGate />);
    await screen.findByText("You finished all 3 days!");
    expect(screen.getByText("3 of 3 days completed")).toBeTruthy();
    expect(screen.getByText(/bonus videos are unlocked/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Your progress" }).textContent).toContain("BonusUnlocked");
  });

  it("always shows the 3 day slots, saying coming soon when no workshop is scheduled", async () => {
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    render(<HomeGate />);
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
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    home.zrm.mockRejectedValueOnce(new Error("down"));
    render(<HomeGate />);
    await screen.findByText("The workshop could not load.");
    press("Try again");
    await screen.findByText(/next workshop dates will be shared here soon/);
  });

  it("starts the form with the details an existing member already gave", async () => {
    home.verify.mockResolvedValue({
      ...newPerson, isMember: true, details: { fullName: "Arun", state: "tamil nadu", city: "Keeladi", email: "" },
    });
    await toDetails();
    expect((screen.getByLabelText("Name *") as HTMLInputElement).value).toBe("Arun");
    await waitFor(() => expect((screen.getByLabelText("State *") as HTMLSelectElement).value).toBe("Tamil Nadu"));
    // Not in the city list, so it stays as typed text.
    await waitFor(() => expect((screen.getByLabelText("City *") as HTMLInputElement).value).toBe("Keeladi"));
    press("Change mobile number");
    await screen.findByText("Login with your mobile number");
    expect(home.logout).toHaveBeenCalled();
  });

  it("offers a retry when the page cannot reach the server", async () => {
    home.me.mockRejectedValueOnce(new Error("down"));
    render(<HomeGate />);
    await screen.findByText("This page could not load.");
    press("Try again");
    await screen.findByText("Login with your mobile number");
  });

  it("shows the matching type question for service and coaching", async () => {
    await toDetails();
    type("What stage are you currently in? *", "I've been running for 3+ years");
    type("What best describes you? *", "I run coaching / training");
    type("Name *", "Ravi");
    type("Email *", "ravi@x.in");
    await place("Tamil Nadu", "Chennai");
    press("Next");
    await screen.findByText("A little more about you");
    type("What type of coaching or training do you offer?", "Other (Please specify Below)");
    expect(screen.getByLabelText("Please describe your course or training program in detail")).toBeTruthy();
    press("Back");
    type("What best describes you? *", "I offer a service");
    press("Next");
    await screen.findByText("A little more about you");
    expect(screen.queryByLabelText(/coaching or training/)).toBeNull();
    expect(screen.getByLabelText("What type of service do you offer?")).toBeTruthy();
    press("Enter TBT");
    await screen.findByText("Vanakkam, Ravi");
    expect(home.saveProfile.mock.calls[0][0].survey).toEqual({
      stage: "I've been running for 3+ years", describes: "I offer a service",
    });
  });
  it("lets someone type a city that is not listed", async () => {
    await toDetails();
    expect((screen.getByLabelText("City *") as HTMLSelectElement).disabled).toBe(true);
    await waitFor(() => screen.getByText("Tamil Nadu"));
    type("State *", "Tamil Nadu");
    await waitFor(() => screen.getByText("My city is not listed"));
    type("City *", "__other__");
    type("City *", "Ariyalur");
    expect((screen.getByLabelText("City *") as HTMLInputElement).value).toBe("Ariyalur");
  });
});

describe("/home header and hero", () => {
  it("shows Login and the hero to someone signed out; Login goes to the mobile number form", async () => {
    home.hero.mockResolvedValue({ ...noHero, heroImageUrl: "https://cdn.example.com/hero.webp" });
    const { container } = render(<HomeGate />);
    await screen.findByText("Login with your mobile number");
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    await screen.findByText("The next batch dates will be announced here soon.");
    expect(container.querySelector('img[src="https://cdn.example.com/hero.webp"]')).toBeTruthy();
    press("Login");
    expect(document.activeElement?.tagName).toMatch(/INPUT|SELECT/);
  });

  it("gives a member Home, Mentorship and Courses", async () => {
    home.verify.mockResolvedValue({ ...newPerson, isMember: true, profile });
    await toCode();
    type("6-digit code", "123456");
    press("Continue");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const links = Array.from(nav.querySelectorAll("a")).map((a) => [a.textContent, a.getAttribute("href")]);
    expect(links).toEqual([["Home", "/home"], ["Mentorship", "/mentorship"], ["Courses", "/courses"]]);
    expect(screen.queryByRole("button", { name: "Login" })).toBeNull();
  });

  it("gives a regular /home user Home only", async () => {
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    render(<HomeGate />);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(Array.from(nav.querySelectorAll("a")).map((a) => a.textContent)).toEqual(["Home"]);
    expect(screen.queryByRole("link", { name: "Mentorship" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Courses" })).toBeNull();
  });

  it("counts down to the next batch once the workshop is over, and says a day is live", async () => {
    home.hero.mockResolvedValue({
      serverNow: NOW, heroImageUrl: null,
      liveNow: { runTitle: "Zero Rupee Marketing", dayNumber: 3, title: "Day 3", endsAt: "2026-12-11T05:30:00.000Z" },
      next: { kind: "batch", runTitle: "ZRM January batch", dayNumber: 1, title: "Day 1", startsAt: "2026-12-23T03:30:00.000Z" },
    });
    render(<HomeGate />);
    await screen.findByText("Next batch starts in");
    expect(screen.getByText("ZRM January batch")).toBeTruthy();
    expect(screen.getByText("Day 3 is live now")).toBeTruthy();
    expect(screen.getByRole("timer").getAttribute("aria-label")).toMatch(/^13 days/);
  });
});
