import { describe, expect, it } from "vitest";
import {
  MAX_PROOF_FILE_BYTES, MAX_PROOF_ITEMS, fileRejection, formatBytes, mediaKindOf, parseLinks, safeFileName, submissionProofItems,
} from "./taskProofItems";

describe("parseLinks", () => {
  it("takes several links at once, one per line or separated by spaces/commas", () => {
    expect(parseLinks("https://a.com/1\nyoutu.be/x, drive.google.com/f  https://b.org")).toEqual({
      links: ["https://a.com/1", "https://youtu.be/x", "https://drive.google.com/f", "https://b.org/"],
      invalid: [],
    });
  });
  it("reports what isn't a link", () => {
    expect(parseLinks("hello javascript:alert(1) https://ok.com")).toEqual({ links: ["https://ok.com/"], invalid: ["hello", "javascript:alert(1)"] });
  });
});

describe("mediaKindOf", () => {
  it("uses the MIME type, else the extension", () => {
    expect(mediaKindOf({ url: "https://x/a", mimeType: "image/webp" })).toBe("image");
    expect(mediaKindOf({ url: "https://x/a", mimeType: "video/mp4" })).toBe("video");
    expect(mediaKindOf({ url: "https://x/a", mimeType: "audio/mpeg" })).toBe("audio");
    expect(mediaKindOf({ url: "https://x/a.PDF?x=1" })).toBe("pdf");
    expect(mediaKindOf({ url: "https://x/a", name: "clip.MOV" })).toBe("video");
    expect(mediaKindOf({ url: "https://x/report.docx" })).toBe("document");
    expect(mediaKindOf({ url: "https://youtu.be/abc" })).toBe("document");
  });
});

describe("files", () => {
  it("refuses empty, too-large files and too many attachments", () => {
    expect(fileRejection({ size: 10 }, 0)).toBeNull();
    expect(fileRejection({ size: 0 }, 0)).toMatch(/empty/);
    expect(fileRejection({ size: MAX_PROOF_FILE_BYTES + 1 }, 0)).toMatch(/at most 500 MB/);
    expect(fileRejection({ size: 10 }, MAX_PROOF_ITEMS)).toMatch(/at most 20/);
  });
  it("makes safe storage names", () => {
    expect(safeFileName("My shop photo (1).JPG")).toBe("My_shop_photo_1.JPG");
    expect(safeFileName("../../etc")).not.toMatch(/\/|\.\./);
    expect(safeFileName("தமிழ்.pdf")).toMatch(/\.pdf$/);
  });
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(3.5 * 1024 * 1024)).toBe("3.5 MB");
    expect(formatBytes(null)).toBe("");
  });
});

describe("submissionProofItems", () => {
  it("returns the saved list, or the older single link/file", () => {
    expect(submissionProofItems({ proofItems: [{ kind: "link", url: "https://a.com" }] })).toHaveLength(1);
    expect(submissionProofItems({ proofUrl: "https://cdn/a.png", proofType: "image" })).toEqual([{ kind: "file", url: "https://cdn/a.png" }]);
    expect(submissionProofItems({ proofUrl: "youtu.be/x", proofType: "video" })).toEqual([{ kind: "link", url: "https://youtu.be/x" }]);
    expect(submissionProofItems(null)).toEqual([]);
  });
});
