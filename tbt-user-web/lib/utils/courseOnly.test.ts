import { describe, expect, it } from "vitest";
import { courseOnlyAllows, courseOnlyMenu } from "./courseOnly";

describe("courseOnlyAllows", () => {
  it("lets a course-only member use courses, lessons and community", () => {
    for (const p of ["/courses", "/courses/abc", "/learning/abc", "/community", "/community/saved", "/profile", "/support/new"]) {
      expect(courseOnlyAllows(p)).toBe(true);
    }
  });
  it("keeps them off Mentorship and the rest", () => {
    for (const p of ["/mentorship", "/batch-program", "/dashboard", "/discover", "/coursesx", "/onboarding"]) {
      expect(courseOnlyAllows(p)).toBe(false);
    }
  });
});

describe("courseOnlyMenu", () => {
  it("shows Courses then Community, with the admin's labels when set", () => {
    const menu = courseOnlyMenu([
      { id: "m", href: "/mentorship", label: "Mentorship" },
      { id: "c", href: "/courses", label: "My Courses" },
    ]);
    expect(menu.map((m) => [m.href, m.label])).toEqual([["/courses", "My Courses"], ["/community", "Community"]]);
  });
});
