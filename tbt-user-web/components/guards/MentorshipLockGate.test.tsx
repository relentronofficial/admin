import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ default: api }));
const nav = vi.hoisted(() => ({ pathname: "/mentorship" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/lib/context/SiteConfigContext", () => ({ useSiteConfig: () => ({ uiStrings: {} }) }));

import { MentorshipLockGate } from "./MentorshipLockGate";
import { isMentorshipPath } from "@/lib/utils/mentorshipLock";

let lockState: { locked: boolean; hasPassword: boolean };

function renderGate() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MentorshipLockGate>
        <p>Mentorship content</p>
      </MentorshipLockGate>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  nav.pathname = "/mentorship";
  lockState = { locked: true, hasPassword: true };
  api.get.mockReset().mockImplementation(async () => ({ success: true, data: lockState }));
  api.post.mockReset();
});
afterEach(cleanup);

describe("isMentorshipPath", () => {
  it("covers Mentorship and the batch program pages only", () => {
    expect(isMentorshipPath("/mentorship")).toBe(true);
    expect(isMentorshipPath("/mentorship/intro/1")).toBe(true);
    expect(isMentorshipPath("/batch-program/mentorship")).toBe(true);
    expect(isMentorshipPath("/courses")).toBe(false);
    expect(isMentorshipPath("/mentorshipx")).toBe(false);
  });
});

describe("MentorshipLockGate", () => {
  it("never asks off the Mentorship pages", async () => {
    nav.pathname = "/courses";
    renderGate();
    expect(screen.getByText("Mentorship content")).toBeTruthy();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("shows Mentorship when this sign-in is not locked", async () => {
    lockState = { locked: false, hasPassword: true };
    renderGate();
    await screen.findByText("Mentorship content");
  });

  it("asks for the password, shows the error for a wrong one, and opens on the right one", async () => {
    renderGate();
    await screen.findByText("Enter your password");
    expect(screen.queryByText("Mentorship content")).toBeNull();

    api.post.mockRejectedValueOnce(new Error("That password is not right. Please try again."));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong1" } });
    fireEvent.click(screen.getByRole("button", { name: "Open Mentorship" }));
    await screen.findByText("That password is not right. Please try again.");

    api.post.mockResolvedValueOnce({ success: true, data: { locked: false } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret1" } });
    fireEvent.click(screen.getByRole("button", { name: "Open Mentorship" }));
    await screen.findByText("Mentorship content");
    expect(api.post).toHaveBeenLastCalledWith("/api/user/mentorship/unlock", { password: "secret1" });
  });

  it("shows the password card over the /login background photo, not a plain page", async () => {
    renderGate();
    await screen.findByText("Enter your password");
    const bg = document.body.querySelector("div[aria-hidden].fixed.inset-0");
    expect(bg).toBeTruthy();
    expect(bg!.querySelector("img")?.getAttribute("src") ?? "").toContain("loginfinal");
  });

  it("someone with no password creates one with a WhatsApp code", async () => {
    lockState = { locked: true, hasPassword: false };
    renderGate();
    await screen.findByText("Create your password");
    api.post.mockResolvedValueOnce({ success: true, data: { sentTo: "•••• 3210" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code on WhatsApp" }));
    await screen.findByText(/•••• 3210/);

    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "secret1" } });
    fireEvent.change(screen.getByLabelText("Type the password again"), { target: { value: "secret2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    await screen.findByText("The two passwords do not match.");

    api.post.mockResolvedValueOnce({ success: true, data: { locked: false } });
    fireEvent.change(screen.getByLabelText("Type the password again"), { target: { value: "secret1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    await screen.findByText("Mentorship content");
    expect(api.post).toHaveBeenLastCalledWith("/api/user/mentorship/password", { code: "123456", password: "secret1" });
  });

  it("forgot password switches to the WhatsApp code reset", async () => {
    renderGate();
    await screen.findByText("Enter your password");
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    await screen.findByText("Reset your password");
    expect(screen.getByRole("button", { name: "Send code on WhatsApp" })).toBeTruthy();
  });

  it("stays closed and offers a retry when the check fails", async () => {
    api.get.mockRejectedValueOnce(new Error("down"));
    renderGate();
    await screen.findByText("We couldn't check your Mentorship access.");
    expect(screen.queryByText("Mentorship content")).toBeNull();
    api.get.mockImplementation(async () => ({ success: true, data: { locked: false, hasPassword: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => screen.getByText("Mentorship content"));
  });
});
