import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ post: vi.fn(), markSessionRevoked: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ default: { post: api.post }, markSessionRevoked: api.markSessionRevoked }));

import { signOut, SIGN_IN_PATH } from "./signOut";

const replace = vi.fn();
const fetchMock = vi.fn();

beforeEach(() => {
  api.post.mockReset().mockResolvedValue({ success: true });
  api.markSessionRevoked.mockReset();
  fetchMock.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", fetchMock);
  replace.mockReset();
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, replace } });
});
afterEach(() => vi.unstubAllGlobals());

describe("signOut", () => {
  it("ends the member session and the /home sign-in, then opens /home", async () => {
    const clear = vi.fn();
    await signOut({ clear } as any);
    expect(api.post).toHaveBeenCalledWith("/api/user-auth/logout", {});
    expect(fetchMock).toHaveBeenCalledWith("/api/home/logout", expect.objectContaining({ method: "POST" }));
    expect(api.markSessionRevoked).toHaveBeenCalled();
    expect(clear).toHaveBeenCalled();
    expect(SIGN_IN_PATH).toBe("/home");
    expect(replace).toHaveBeenCalledWith("/home");
  });

  it("still goes to /home when a logout call fails", async () => {
    api.post.mockRejectedValueOnce(new Error("offline"));
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await signOut();
    expect(replace).toHaveBeenCalledWith("/home");
  });
});
