import { describe, expect, it, vi } from "vitest";
import { durationFromUrl, formatDuration, PART_BYTES, uploadVoiceNote } from "./voiceNotes";

const ok = { data: { publicUrl: "https://cdn/x.m4a" } };
/** jsdom's Blob has no arrayBuffer(); this has just what the upload uses. */
function fakeBlob(bytes: Uint8Array, type = "audio/mp4;codecs=mp4a.40.2"): Blob {
  return { size: bytes.length, type, slice: (a: number, b: number) => fakeBlob(bytes.slice(a, b)), arrayBuffer: async () => bytes.slice().buffer } as unknown as Blob;
}
const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31) % 251);

describe("uploadVoiceNote", () => {
  it("sends a short note in one request and marks its length", async () => {
    const request = vi.fn(async () => ok);
    expect(await uploadVoiceNote(request, fakeBlob(bytes(2000)), 7.4, "chat-audio")).toBe("https://cdn/x.m4a#d=7");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: "/api/upload/image", contentType: "audio/mp4" }));
  });

  it("sends a long note in parts, every byte once, through a dropped connection", async () => {
    const all = bytes(2 * PART_BYTES + 99);
    const got = new Map<string, Uint8Array>();
    let dropped = false;
    const progress: number[] = [];
    const request = vi.fn(async (r: any) => {
      if (r.url === "/api/upload/audio-part") {
        if (r.params.index === "1" && !dropped) { dropped = true; throw new Error("Network Error"); }
        got.set(r.params.index, new Uint8Array(r.data));
        return {};
      }
      expect(r.data).toMatchObject({ parts: 3, size: all.length, contentType: "audio/mp4", pathPrefix: "chat-audio" });
      return ok;
    });
    const url = await uploadVoiceNote(request, fakeBlob(all), 5400, "chat-audio", (p) => progress.push(p), [0, 0]);
    expect(durationFromUrl(url)).toBe(5400);
    expect(Buffer.concat(["0", "1", "2"].map((i) => got.get(i)!)).equals(Buffer.from(all))).toBe(true);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(progress.at(-1)).toBe(100);
  });

  it("does not repeat a refused upload", async () => {
    const request = vi.fn(async () => { throw Object.assign(new Error("no"), { response: { status: 403 } }); });
    await expect(uploadVoiceNote(request, fakeBlob(bytes(2000)), 1, "x", undefined, [0])).rejects.toThrow("no");
    expect(request).toHaveBeenCalledTimes(1);
  });
});

it("shows any length", () => {
  expect([7, 750, 3723].map(formatDuration)).toEqual(["0:07", "12:30", "1:02:03"]);
  expect(durationFromUrl("https://cdn/x.m4a")).toBeNull();
});
