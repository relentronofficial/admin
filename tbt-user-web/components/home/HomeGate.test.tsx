import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ default: api }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const home = vi.hoisted(() => ({
  me: vi.fn(),
  sendCode: vi.fn(),
  verify: vi.fn(),
  saveProfile: vi.fn(),
  savePath: vi.fn(),
  logout: vi.fn(),
  enter: vi.fn(),
}));
vi.mock("@/lib/api/services/home.service", () => ({ homeService: home }));

import { HomeGate } from "./HomeGate";

const PHONE = "+919876543210";
const newPerson = { phone: PHONE, isMember: false, profile: null, details: {} };
const survey = { stage: "I just started (0–6 months)", describes: "I sell a product" };
const profile = { fullName: "Priya Kumar", email: "p@x.in", state: "Tamil Nadu", city: "Madurai", survey, path: null };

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
  home.enter.mockReset().mockResolvedValue({ memberSession: true });
  router.replace.mockReset();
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
    await screen.findByText("Opening your courses…");
    expect(router.replace).toHaveBeenCalledWith("/courses");
    expect(home.saveProfile).toHaveBeenCalledWith({
      fullName: "Priya Kumar", email: "priya@x.in", state: "Tamil Nadu", city: "Madurai",
      survey: {
        stage: "I just started (0–6 months)", describes: "I sell a product",
        productType: "Others", productDetail: "Millet snacks", revenue: "Below ₹25,000",
      },
      utm: { utm_source: "meta", utm_campaign: "dec" },
    });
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
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/courses"));
    expect(home.saveProfile.mock.calls[0][0].survey).toEqual({
      stage: "I am planning to start", interest: "Freelancing", idea: "Logo design",
    });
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
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/courses"));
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

describe("/home is the login page", () => {
  it("shows Login to someone signed out; Login goes to the mobile number form", async () => {
    render(<HomeGate />);
    await screen.findByText("Login with your mobile number");
    expect(screen.queryByRole("navigation")).toBeNull();
    (document.activeElement as HTMLElement | null)?.blur();
    press("Login");
    expect(document.activeElement?.tagName).toMatch(/INPUT|SELECT/);
  });

  it("sends someone already signed in straight to their courses", async () => {
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    render(<HomeGate />);
    await screen.findByText("Opening your courses…");
    expect(home.enter).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/courses");
  });

  it("goes straight on when the sign-in already started the member session", async () => {
    home.verify.mockResolvedValue({ ...newPerson, isMember: true, profile, memberSession: true });
    await toCode();
    type("6-digit code", "123456");
    press("Continue");
    await screen.findByText("Opening your courses…");
    expect(home.enter).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/courses");
  });

  it("sends a mentorship (batch) member straight to /mentorship without the questions", async () => {
    home.verify.mockResolvedValue({ ...newPerson, isMember: true, mentorship: true, memberSession: true });
    await toCode();
    type("6-digit code", "123456");
    press("Continue");
    await screen.findByText("Opening your courses…");
    expect(screen.queryByText("Help Us To Understand You Better")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/mentorship");
  });

  it("sends a mentorship member already signed in on /home straight to /mentorship", async () => {
    home.me.mockResolvedValue({ ...newPerson, isMember: true, mentorship: true });
    render(<HomeGate />);
    await screen.findByText("Opening your courses…");
    expect(home.enter).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/mentorship");
  });

  it("says so when the account could not be opened, and can sign out", async () => {
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile, details: {} });
    home.enter.mockResolvedValue({ memberSession: false });
    render(<HomeGate />);
    await screen.findByText("We could not open your account. Please contact support.");
    expect(router.replace).not.toHaveBeenCalled();
    press("Sign out");
    await screen.findByText("Login with your mobile number");
    expect(home.logout).toHaveBeenCalledTimes(1);
  });
});
