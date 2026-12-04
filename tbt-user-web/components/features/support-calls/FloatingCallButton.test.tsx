import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FloatingCallButton } from "./FloatingCallButton";

const state: { me: any; summary: any; path: string } = { me: null, summary: null, path: "/community" };

vi.mock("next/navigation", () => ({ usePathname: () => state.path }));
vi.mock("@/lib/context/SiteConfigContext", () => ({ useSiteConfig: () => ({ uiStrings: null }) }));
vi.mock("@/lib/hooks/useUser", () => ({ useMe: () => ({ data: state.me }) }));
vi.mock("@/lib/hooks/useSupportCalls", () => ({ useSupportCallsSummary: () => ({ data: state.summary }) }));
vi.mock("@/lib/stores/usePodcastPlayer", () => ({ usePodcastPlayer: (sel: (s: any) => unknown) => sel({ episode: null }) }));
vi.mock("@/components/features/mentorship/SupportCallPanel", () => ({
  default: ({ category, label, onClose }: any) => (
    <div role="dialog" aria-label={label} data-category={category}>
      <button type="button" onClick={onClose}>close panel</button>
    </div>
  ),
}));

const card = (category: string, over: Record<string, unknown> = {}) => ({
  category,
  quota: { allocated: 2, used: 0, reserved: 0, remaining: 2 },
  coinCost: null,
  action: "book",
  lockedReason: null,
  ...over,
});
const NOT_INCLUDED = { action: "locked", lockedReason: "not_included", quota: { allocated: 0, used: 0, reserved: 0, remaining: 0 } };
const ALL = ["sales_support", "tech_support", "content_support", "ad_support", "one_to_one", "group_call"];

beforeEach(() => {
  state.me = { status: "active" };
  state.path = "/community";
  state.summary = {
    coinBalance: 0,
    coinPurchaseAvailable: false,
    categories: ALL.map((c) => (c === "content_support" ? card(c, NOT_INCLUDED) : card(c))),
  };
});
afterEach(cleanup);

const fab = () => screen.getByRole("button", { name: "Schedule a call" });

describe("FloatingCallButton", () => {
  it("lists the same call types as the Mentorship page and opens the booking panel for one", () => {
    render(<FloatingCallButton />);
    fireEvent.click(fab());
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(items.map((i) => i.getAttribute("data-call-category"))).toEqual(ALL);
    expect(items[0].textContent).toContain("2 free · Book Call");

    const content = items.find((i) => i.getAttribute("data-call-category") === "content_support") as HTMLButtonElement;
    expect(content.disabled).toBe(true);
    expect(content.textContent).toContain("Not in your plan");

    fireEvent.click(items.find((i) => i.getAttribute("data-call-category") === "ad_support")!);
    expect(screen.queryByRole("menu")).toBeNull();
    const panel = screen.getByRole("dialog", { name: "📢 Marketing Calls" });
    expect(panel.getAttribute("data-category")).toBe("ad_support");
    fireEvent.click(screen.getByText("close panel"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes the menu on Escape", () => {
    render(<FloatingCallButton />);
    fireEvent.click(fab());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it.each([
    ["a member not yet active", () => { state.me = { status: "pending" }; }],
    ["a plan without any call type", () => { state.summary.categories = ALL.map((c) => card(c, NOT_INCLUDED)); }],
    ["the live page", () => { state.path = "/live/abc"; }],
    ["while the summary loads", () => { state.summary = undefined; }],
  ])("is hidden for %s", (_label, setup) => {
    setup();
    render(<FloatingCallButton />);
    expect(screen.queryByRole("button", { name: "Schedule a call" })).toBeNull();
  });
});
