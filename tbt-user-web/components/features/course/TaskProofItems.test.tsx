import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ProofItemsEditor, ProofItemsList, readyItems, type ProofDraft } from "./TaskProofItems";
import type { ProofItem } from "@/lib/taskProofItems";

vi.mock("react-hot-toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

let latest: ProofDraft[] = [];
function Harness({ upload }: { upload: (f: File) => Promise<ProofItem> }) {
  const [drafts, setDrafts] = useState<ProofDraft[]>([]);
  latest = drafts;
  return <ProofItemsEditor drafts={drafts} setDrafts={setDrafts} upload={upload} />;
}

const file = (name: string, type: string, size = 1000) => new File([new Uint8Array(size)], name, { type });
const okUpload = (f: File) => Promise.resolve<ProofItem>({ kind: "file", url: `https://cdn.test/${f.name}`, name: f.name, mimeType: f.type, size: f.size });

describe("ProofItemsEditor", () => {
  it("attaches several files of any type and several links at once", async () => {
    render(<Harness upload={okUpload} />);
    const input = screen.getByTestId("proof-file-input") as HTMLInputElement;
    expect(input.multiple).toBe(true);
    await act(async () => {
      fireEvent.change(input, { target: { files: [file("shop.png", "image/png"), file("demo.mp4", "video/mp4"), file("plan.pdf", "application/pdf")] } });
    });
    fireEvent.change(screen.getByLabelText("Paste one or more links"), { target: { value: "youtu.be/abc\nhttps://drive.google.com/x" } });
    fireEvent.click(screen.getByRole("button", { name: /Add link/ }));

    await waitFor(() => expect(readyItems(latest)).toHaveLength(5));
    expect(readyItems(latest).map((i) => [i.kind, i.url])).toEqual([
      ["file", "https://cdn.test/shop.png"],
      ["file", "https://cdn.test/demo.mp4"],
      ["file", "https://cdn.test/plan.pdf"],
      ["link", "https://youtu.be/abc"],
      ["link", "https://drive.google.com/x"],
    ]);
    const list = screen.getByRole("list", { name: "Attached files and links" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "Remove demo.mp4" }));
    expect(readyItems(latest).map((i) => i.name ?? i.url)).not.toContain("demo.mp4");
  });

  it("keeps a failed upload out of the submission until it is retried", async () => {
    let fail = true;
    const upload = vi.fn((f: File) => (fail ? Promise.reject(new Error("x")) : okUpload(f)));
    render(<Harness upload={upload} />);
    await act(async () => {
      fireEvent.change(screen.getByTestId("proof-file-input"), { target: { files: [file("clip.mov", "video/quicktime")] } });
    });
    await waitFor(() => expect(latest[0]?.status).toBe("error"));
    expect(readyItems(latest)).toEqual([]);
    fail = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry clip.mov" })); });
    await waitFor(() => expect(readyItems(latest)).toHaveLength(1));
  });
});

describe("ProofItemsList", () => {
  it("shows photos as thumbnails and other files and links by name", () => {
    render(<ProofItemsList items={[
      { kind: "file", url: "https://cdn.test/a.webp", name: "shop.png", mimeType: "image/webp" },
      { kind: "file", url: "https://cdn.test/demo.mp4", name: "demo.mp4", mimeType: "video/mp4", size: 2 * 1024 * 1024 },
      { kind: "link", url: "https://youtu.be/abc" },
    ]} />);
    expect(screen.getByRole("img", { name: "shop.png" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /demo\.mp4/ }).getAttribute("href")).toBe("https://cdn.test/demo.mp4");
    expect(screen.getByRole("link", { name: /youtu\.be\/abc/ })).toBeTruthy();
  });
});
