import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ path: "/community", push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push }), usePathname: () => nav.path }));
const me = vi.hoisted(() => ({ value: { status: "pending", verificationStatus: "awaiting_kyc" } as any }));
vi.mock("@/lib/hooks/useUser", () => ({ useMe: () => ({ data: me.value }) }));
vi.mock("@/lib/context/SiteConfigContext", () => ({ useSiteConfig: () => ({ uiStrings: {} }) }));
vi.mock("@/lib/ads/useRegisterMedia", () => ({ useSuppressAds: () => {} }));
const svc = vi.hoisted(() => ({ claimReminder: vi.fn() }));
vi.mock("@/lib/api/services/onboarding.service", () => ({ onboardingService: svc }));

import { OnboardingReminder } from "./OnboardingReminder";

const flush = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await act(async () => {}); };

beforeEach(() => {
  vi.useFakeTimers();
  nav.path = "/community";
  nav.push.mockReset();
  me.value = { status: "pending", verificationStatus: "awaiting_kyc" };
  svc.claimReminder.mockReset().mockResolvedValue({
    success: true, data: { show: true, items: ["Profile photo", "ID document (KYC)"], shownToday: 1, perDay: 5 },
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("OnboardingReminder", () => {
  it("asks the server shortly after sign-in and shows what is missing", async () => {
    render(<OnboardingReminder />);
    expect(svc.claimReminder).not.toHaveBeenCalled();
    await flush(8_000);
    expect(svc.claimReminder).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Complete your onboarding form")).toBeTruthy();
    expect(screen.getByText("Profile photo")).toBeTruthy();
    expect(screen.getByText("ID document (KYC)")).toBeTruthy();
  });

  it("'Complete now' opens the form; 'Remind me later' just closes", async () => {
    render(<OnboardingReminder />);
    await flush(8_000);
    fireEvent.click(screen.getByText("Remind me later"));
    expect(screen.queryByText("Complete your onboarding form")).toBeNull();
    expect(nav.push).not.toHaveBeenCalled();
    await flush(10 * 60_000);
    fireEvent.click(screen.getByText("Complete now"));
    expect(nav.push).toHaveBeenCalledWith("/onboarding");
  });

  it("keeps asking every 10 minutes; the server decides when one is due", async () => {
    svc.claimReminder.mockResolvedValue({ success: true, data: { show: false } });
    render(<OnboardingReminder />);
    await flush(8_000);
    await flush(10 * 60_000);
    await flush(10 * 60_000);
    expect(svc.claimReminder).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("never on the onboarding form, and not once it is submitted", async () => {
    nav.path = "/onboarding";
    render(<OnboardingReminder />);
    await flush(30 * 60_000);
    cleanup();
    nav.path = "/community";
    me.value = { status: "pending", verificationStatus: "under_review" };
    render(<OnboardingReminder />);
    await flush(30 * 60_000);
    expect(svc.claimReminder).not.toHaveBeenCalled();
  });

  it("changes requested: says so and shows the admin's note", async () => {
    me.value = { status: "pending", verificationStatus: "changes_requested" };
    svc.claimReminder.mockResolvedValue({
      success: true, data: { show: true, changesRequested: true, reviewNote: "Upload a clearer ID photo", items: ["ID document (KYC)"] },
    });
    render(<OnboardingReminder />);
    await flush(8_000);
    expect(screen.getByText("Please update your onboarding form")).toBeTruthy();
    expect(screen.getByText("Upload a clearer ID photo")).toBeTruthy();
  });
});
