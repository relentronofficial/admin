import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ default: api }));

import { HomeGate } from "./HomeGate";

beforeEach(() => {
  sessionStorage.clear();
  window.scrollTo = vi.fn() as any;
  api.post.mockReset();
  api.get.mockReset().mockImplementation(async (url: string) => ({
    data: url.includes("/states") ? [{ name: "Tamil Nadu", isoCode: "TN" }] : ["Chennai", "Madurai"],
  }));
});
afterEach(cleanup);

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

async function toDetails() {
  render(<HomeGate />);
  await screen.findByText("Enter your mobile number");
  type("Phone number", "9876543210");
  press("Get code");
  type("6-digit code", "123456");
  press("Continue");
  await screen.findByText("Tell us about you");
}

describe("/home sign-in", () => {
  it("hides the page until sign-in and rejects a bad number and a short code", async () => {
    render(<HomeGate />);
    await screen.findByText("Enter your mobile number");
    expect(screen.queryByText(/Vanakkam/)).toBeNull();
    type("Phone number", "12");
    press("Get code");
    expect(screen.getByRole("alert")).toBeTruthy();
    type("Phone number", "9876543210");
    press("Get code");
    type("6-digit code", "12a");
    press("Continue");
    expect(screen.getByText("Enter all 6 digits")).toBeTruthy();
  });

  it("asks for all four details, opens the page, keeps it on reload and signs out", async () => {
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
    expect(screen.getByText("Vanakkam, Priya")).toBeTruthy();
    expect(screen.getByText("Let’s grow Priya Foods.")).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();

    cleanup();
    render(<HomeGate />);
    await screen.findByText("Vanakkam, Priya");
    press("Sign out");
    expect(screen.getByText("Enter your mobile number")).toBeTruthy();
    expect(sessionStorage.length).toBe(0);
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
