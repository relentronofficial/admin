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
}));
vi.mock("@/lib/api/services/home.service", () => ({ homeService: home }));

import { HomeGate } from "./HomeGate";

const PHONE = "+919876543210";
const newPerson = { phone: PHONE, isMember: false, profile: null, details: {} };
const profile = { fullName: "Priya Kumar", businessName: "Priya Foods", state: "Tamil Nadu", city: "Madurai", path: null };

beforeEach(() => {
  window.scrollTo = vi.fn() as any;
  api.post.mockReset();
  api.get.mockReset().mockImplementation(async (url: string) => ({
    data: url.includes("/states") ? [{ name: "Tamil Nadu", isoCode: "TN" }] : ["Chennai", "Madurai"],
  }));
  home.me.mockReset().mockResolvedValue(null);
  home.sendCode.mockReset().mockResolvedValue({ phone: PHONE });
  home.verify.mockReset().mockResolvedValue(newPerson);
  home.saveProfile
    .mockReset()
    .mockImplementation(async (d: any) => ({ ...newPerson, profile: { ...d, path: null } }));
  home.savePath.mockReset().mockResolvedValue({});
  home.logout.mockReset().mockResolvedValue(null);
});
afterEach(cleanup);

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

async function toCode() {
  render(<HomeGate />);
  await screen.findByText("Enter your mobile number");
  type("Phone number", "9876543210");
  press("Get code");
  await screen.findByText("Enter your code");
}
async function toDetails() {
  await toCode();
  type("6-digit code", "123456");
  press("Continue");
  await screen.findByText("Tell us about you");
}

describe("/home sign-in", () => {
  it("hides the page until sign-in, rejects a bad number and a short code", async () => {
    render(<HomeGate />);
    await screen.findByText("Enter your mobile number");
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
    await screen.findByText("Enter your mobile number");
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

  it("asks for all four details, saves them, opens the page and signs out", async () => {
    await toDetails();
    press("Enter TBT");
    for (const m of ["Enter your full name", "Enter your business name", "Choose your state", "Choose your city"]) {
      expect(screen.getByText(m)).toBeTruthy();
    }
    type("Full name", "  Priya   Kumar ");
    type("Business name", "Priya Foods");
    await waitFor(() => screen.getByText("Tamil Nadu"));
    type("State", "Tamil Nadu");
    await waitFor(() => screen.getByText("Madurai"));
    type("City", "Madurai");
    press("Enter TBT");
    await screen.findByText("Vanakkam, Priya");
    expect(home.saveProfile).toHaveBeenCalledWith({
      fullName: "Priya Kumar", businessName: "Priya Foods", state: "Tamil Nadu", city: "Madurai",
    });
    expect(screen.getByText("What happens next")).toBeTruthy();
    press("Sign out");
    await screen.findByText("Enter your mobile number");
    expect(home.logout).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
  });

  it("opens straight away for someone already signed in, and keeps the chosen path", async () => {
    home.me.mockResolvedValue({ phone: PHONE, isMember: true, profile, details: {} });
    render(<HomeGate />);
    await screen.findByText("Vanakkam, Priya");
    expect(screen.queryByText("What happens next")).toBeNull();
    press(/^Service/);
    await waitFor(() => expect(home.savePath).toHaveBeenCalledWith("Service"));
    expect(screen.getByRole("button", { name: /^Service/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("puts the path back when it could not be saved", async () => {
    home.me.mockResolvedValue({ phone: PHONE, isMember: false, profile: { ...profile, path: "CoachX" }, details: {} });
    home.savePath.mockRejectedValue(new Error("Try later."));
    render(<HomeGate />);
    await screen.findByText("Vanakkam, Priya");
    press(/^Service/);
    await screen.findByText(/Your choice was not saved/);
    expect(screen.getByRole("button", { name: /^CoachX/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("starts the form with the details an existing member already gave", async () => {
    home.verify.mockResolvedValue({
      ...newPerson, isMember: true,
      details: { fullName: "Arun", businessName: "", state: "tamil nadu", city: "Keeladi" },
    });
    await toDetails();
    expect((screen.getByLabelText("Full name") as HTMLInputElement).value).toBe("Arun");
    await waitFor(() => expect((screen.getByLabelText("State") as HTMLSelectElement).value).toBe("Tamil Nadu"));
    // Not in the list, so it stays as typed text.
    await waitFor(() => expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Keeladi"));
    press("Change mobile number");
    await screen.findByText("Enter your mobile number");
    expect(home.logout).toHaveBeenCalled();
  });

  it("offers a retry when the page cannot reach the server", async () => {
    home.me.mockRejectedValueOnce(new Error("down"));
    render(<HomeGate />);
    await screen.findByText("This page could not load.");
    press("Try again");
    await screen.findByText("Enter your mobile number");
  });

  it("lets a member type a city that is not listed", async () => {
    await toDetails();
    await waitFor(() => screen.getByText("Tamil Nadu"));
    type("State", "Tamil Nadu");
    await waitFor(() => screen.getByText("My city is not listed"));
    type("City", "__other__");
    type("City", "Keeladi");
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Keeladi");
  });
});
