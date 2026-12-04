import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ZrmCountdown } from "./ZrmWorkshop";
import { countdownParts, nextSession } from "./zrmUi";

// The countdown on the ZRM ₹499 card: to the next day's start, or the running day's end.

const day = (dayNumber: number, startsAt: string | null, endsAt: string | null) => ({ dayNumber, startsAt, endsAt });
const DAYS = [
  day(1, "2026-12-09T03:30:00.000Z", "2026-12-09T05:30:00.000Z"),
  day(2, "2026-12-10T03:30:00.000Z", "2026-12-10T05:30:00.000Z"),
  day(3, "2026-12-11T03:30:00.000Z", "2026-12-11T05:30:00.000Z"),
];
const at = (iso: string) => new Date(iso).getTime();

describe("nextSession", () => {
  it("points at Day 1's start before the workshop", () => {
    expect(nextSession(DAYS, at("2026-12-01T00:00:00Z"))).toEqual({ dayNumber: 1, live: false, target: at(DAYS[0].startsAt!) });
  });
  it("points at the running day's end while it is live", () => {
    expect(nextSession(DAYS, at("2026-12-10T04:00:00Z"))).toEqual({ dayNumber: 2, live: true, target: at(DAYS[1].endsAt!) });
  });
  it("moves on to the next day once a day ends", () => {
    expect(nextSession(DAYS, at(DAYS[0].endsAt!))).toEqual({ dayNumber: 2, live: false, target: at(DAYS[1].startsAt!) });
  });
  it("is null after the last day, and ignores days without dates", () => {
    expect(nextSession(DAYS, at("2026-12-11T05:30:00Z"))).toBeNull();
    expect(nextSession([day(1, null, null)], 0)).toBeNull();
  });
  it("uses date order, not the order the days arrive in", () => {
    expect(nextSession([DAYS[2], DAYS[0], DAYS[1]], at("2026-12-01T00:00:00Z"))?.dayNumber).toBe(1);
  });
});

describe("countdownParts", () => {
  it("splits into days, hours, minutes and seconds, never negative", () => {
    expect(countdownParts(((2 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000 + 999)).toEqual({ days: 2, hours: 3, minutes: 4, seconds: 5 });
    expect(countdownParts(-5000)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
  });
});

describe("ZrmCountdown", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  const digits = () => screen.getAllByText(/^\d\d$/).map((e) => e.textContent).join(":");

  it("ticks every second and switches to the live day, then to the next day", () => {
    vi.setSystemTime(at(DAYS[1].startsAt!) - 3000); // 3 s before Day 2
    render(<ZrmCountdown days={DAYS as any} offset={0} />);
    expect(screen.getByText("Day 2 starts in")).toBeTruthy();
    expect(digits()).toBe("00:00:00:03");

    act(() => { vi.advanceTimersByTime(1000); });
    expect(digits()).toBe("00:00:00:02");

    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByText("Day 2 is live now · ends in")).toBeTruthy();
    expect(digits()).toBe("00:01:59:59");

    act(() => { vi.setSystemTime(at(DAYS[1].endsAt!)); vi.advanceTimersByTime(1000); });
    expect(screen.getByText("Day 3 starts in")).toBeTruthy();
  });

  it("counts on server time", () => {
    vi.setSystemTime(at("2026-12-01T00:00:00Z"));
    render(<ZrmCountdown days={DAYS as any} offset={at(DAYS[0].startsAt!) - at("2026-12-01T00:00:00Z") - 60_000} />);
    expect(digits()).toBe("00:00:01:00");
  });
});
