/**
 * Lesson task proofs: a member attaches any number of files (images, videos,
 * PDFs, documents, audio…) and links. Mirrors the backend's
 * lib/taskProofItems.ts; these helpers are pure so they are unit-tested.
 */

export type ProofItemKind = "file" | "link";

export interface ProofItem {
  kind: ProofItemKind;
  url: string;
  name?: string | null;
  mimeType?: string | null;
  size?: number | null;
}

export const MAX_PROOF_ITEMS = 20;
/** Largest file a member can attach. */
export const MAX_PROOF_FILE_BYTES = 500 * 1024 * 1024;
/** Above this, a file goes straight to storage (the API's request size limit is 32 MB). */
export const DIRECT_UPLOAD_ABOVE_BYTES = 25 * 1024 * 1024;

/** An absolute http(s) URL (adds https:// to a bare domain), or null. */
export function safeProofUrl(raw?: string | null): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** Splits pasted text into links: one per line, or separated by spaces or commas. */
export function parseLinks(text: string): { links: string[]; invalid: string[] } {
  const links: string[] = [];
  const invalid: string[] = [];
  for (const part of text.split(/[\s,]+/).map((p) => p.trim()).filter(Boolean)) {
    const url = safeProofUrl(part);
    if (url && /\./.test(new URL(url).hostname)) links.push(url);
    else invalid.push(part);
  }
  return { links, invalid };
}

export type MediaKind = "image" | "video" | "audio" | "pdf" | "document";

/** What a proof is, for its icon and preview: from its MIME type, else its file extension. */
export function mediaKindOf(item: Pick<ProofItem, "url" | "name" | "mimeType">): MediaKind {
  const mime = (item.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  const source = (item.name || item.url || "").toLowerCase().split(/[?#]/)[0];
  const ext = source.includes(".") ? source.slice(source.lastIndexOf(".") + 1) : "";
  if (["png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "svg"].includes(ext)) return "image";
  if (["mp4", "mov", "webm", "m4v", "mkv", "avi"].includes(ext)) return "video";
  if (["mp3", "m4a", "wav", "ogg", "aac"].includes(ext)) return "audio";
  if (ext === "pdf") return "pdf";
  return "document";
}

/** A storage-safe filename (keeps the extension). */
export function safeFileName(name: string): string {
  const clean = (s: string) => s.normalize("NFKD").replace(/[^\w\-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? clean(name.slice(dot + 1)).slice(0, 10) : "";
  const base = clean(dot > 0 ? name.slice(0, dot) : name) || "file";
  return `${base.slice(0, 100)}${ext ? `.${ext}` : ""}`;
}

export function formatBytes(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** Why a picked file can't be attached, or null when it can. */
export function fileRejection(file: { size: number }, alreadyAttached: number): string | null {
  if (alreadyAttached >= MAX_PROOF_ITEMS) return `You can attach at most ${MAX_PROOF_ITEMS} files and links`;
  if (file.size === 0) return "This file is empty";
  if (file.size > MAX_PROOF_FILE_BYTES) return `Files can be at most ${formatBytes(MAX_PROOF_FILE_BYTES)}`;
  return null;
}

/** The items saved on a submission: its list, or an older single proofUrl. */
export function submissionProofItems(submission?: { proofItems?: ProofItem[] | null; proofUrl?: string | null; proofType?: string | null } | null): ProofItem[] {
  if (!submission) return [];
  if (submission.proofItems?.length) return submission.proofItems;
  const url = safeProofUrl(submission.proofUrl);
  if (!url) return [];
  const kind: ProofItemKind = submission.proofType === "link" || submission.proofType === "video" ? "link" : "file";
  return [{ kind, url }];
}
