"use client";

import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "react-hot-toast";
import { AlertTriangle, FileText, Film, Image as ImageIcon, Link2, Loader2, Music, Paperclip, Plus, RotateCcw, X } from "lucide-react";
import {
  MAX_PROOF_ITEMS, fileRejection, formatBytes, mediaKindOf, parseLinks, safeProofUrl,
  type MediaKind, type ProofItem,
} from "@/lib/taskProofItems";

/** A proof item in the editor: uploading, attached, or failed (with its file kept for a retry). */
export interface ProofDraft extends ProofItem {
  key: string;
  status: "uploading" | "ready" | "error";
  file?: File;
}

let draftSeq = 0;
const nextKey = () => `p${Date.now().toString(36)}${(draftSeq++).toString(36)}`;

export const draftsFrom = (items: ProofItem[]): ProofDraft[] => items.map((i) => ({ ...i, key: nextKey(), status: "ready" }));
/** The attached items to submit (uploads still running or failed are left out). */
export const readyItems = (drafts: ProofDraft[]): ProofItem[] =>
  drafts.filter((d) => d.status === "ready").map(({ kind, url, name, mimeType, size }) => ({ kind, url, name: name ?? null, mimeType: mimeType ?? null, size: size ?? null }));

const ICONS: Record<MediaKind, typeof FileText> = { image: ImageIcon, video: Film, audio: Music, pdf: FileText, document: FileText };

const chipStyle = { background: "var(--color-surface-xs)", border: "1px solid var(--color-border-card)" } as const;

function itemLabel(item: ProofItem) {
  if (item.name) return item.name;
  if (item.kind === "link") return item.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const path = item.url.split(/[?#]/)[0];
  return decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)) || "File";
}

/**
 * Attach any number of files (photos, videos, PDFs, documents, audio…) and links.
 * Files upload as soon as they are picked; the member submits once everything is attached.
 */
export function ProofItemsEditor({
  drafts,
  setDrafts,
  upload,
  onInteract,
  disabled,
}: {
  drafts: ProofDraft[];
  setDrafts: Dispatch<SetStateAction<ProofDraft[]>>;
  upload: (file: File) => Promise<ProofItem>;
  /** Called on the first interaction (the lesson pauses its video). */
  onInteract?: () => void;
  disabled?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [linkText, setLinkText] = useState("");

  const startUpload = (draft: ProofDraft) => {
    upload(draft.file!)
      .then((item) => setDrafts((all) => all.map((d) => (d.key === draft.key ? { ...d, ...item, status: "ready", file: undefined } : d))))
      .catch(() => {
        setDrafts((all) => all.map((d) => (d.key === draft.key ? { ...d, status: "error" } : d)));
        toast.error(`Couldn't upload ${draft.name ?? "a file"} — tap retry`);
      });
  };

  const addFiles = (files: FileList | null) => {
    if (!files?.length) return;
    let count = drafts.length;
    const added: ProofDraft[] = [];
    for (const file of Array.from(files)) {
      const why = fileRejection(file, count);
      if (why) { toast.error(`${file.name}: ${why}`); continue; }
      count++;
      added.push({ key: nextKey(), kind: "file", url: "", name: file.name, mimeType: file.type || null, size: file.size, status: "uploading", file });
    }
    if (!added.length) return;
    setDrafts((all) => [...all, ...added]);
    added.forEach(startUpload);
  };

  const addLinks = () => {
    const { links, invalid } = parseLinks(linkText);
    if (invalid.length) toast.error(`Not a link: ${invalid.slice(0, 3).join(", ")}`);
    const have = new Set(drafts.map((d) => d.url));
    const fresh = [...new Set(links)].filter((l) => !have.has(l));
    const room = MAX_PROOF_ITEMS - drafts.length;
    if (fresh.length > room) toast.error(`You can attach at most ${MAX_PROOF_ITEMS} files and links`);
    const take = fresh.slice(0, Math.max(0, room));
    if (take.length) setDrafts((all) => [...all, ...take.map((url) => ({ key: nextKey(), kind: "link" as const, url, status: "ready" as const }))]);
    if (!invalid.length) setLinkText("");
  };

  const remove = (key: string) => setDrafts((all) => all.filter((d) => d.key !== key));
  const retry = (draft: ProofDraft) => {
    setDrafts((all) => all.map((d) => (d.key === draft.key ? { ...d, status: "uploading" } : d)));
    startUpload(draft);
  };
  const full = drafts.length >= MAX_PROOF_ITEMS;

  return (
    <div className="space-y-2" data-testid="proof-editor">
      <input
        ref={fileRef}
        type="file"
        multiple
        className="hidden"
        data-testid="proof-file-input"
        onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }}
      />
      {drafts.length > 0 && (
        <ul className="space-y-1.5" aria-label="Attached files and links">
          {drafts.map((d) => {
            const Icon = d.kind === "link" ? Link2 : ICONS[mediaKindOf(d)];
            return (
              <li key={d.key} className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs" style={chipStyle} data-proof-status={d.status}>
                {d.status === "uploading" ? (
                  <Loader2 size={13} className="animate-spin shrink-0" style={{ color: "var(--color-accent)" }} />
                ) : d.status === "error" ? (
                  <AlertTriangle size={13} className="shrink-0" style={{ color: "var(--color-alert)" }} />
                ) : (
                  <Icon size={13} className="shrink-0" style={{ color: "var(--color-accent)" }} />
                )}
                <span className="min-w-0 flex-1 truncate" style={{ color: "var(--color-text-normal)" }}>{itemLabel(d)}</span>
                <span className="shrink-0 text-[10px]" style={{ color: d.status === "error" ? "var(--color-alert)" : "var(--color-text-subtle)" }}>
                  {d.status === "uploading" ? "Uploading…" : d.status === "error" ? "Failed" : d.kind === "link" ? "Link" : formatBytes(d.size)}
                </span>
                {d.status === "error" && d.file && (
                  <button type="button" onClick={() => retry(d)} className="shrink-0 p-0.5 rounded hover:opacity-80" aria-label={`Retry ${itemLabel(d)}`} style={{ color: "var(--color-accent)" }}>
                    <RotateCcw size={12} />
                  </button>
                )}
                <button type="button" onClick={() => remove(d.key)} disabled={disabled} className="shrink-0 p-0.5 rounded hover:opacity-80" aria-label={`Remove ${itemLabel(d)}`} style={{ color: "var(--color-text-subtle)" }}>
                  <X size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          onClick={() => { onInteract?.(); fileRef.current?.click(); }}
          disabled={disabled || full}
          className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg transition-opacity hover:opacity-80 disabled:opacity-50 shrink-0"
          style={{ background: "color-mix(in srgb, var(--color-accent) 12%, transparent)", color: "var(--color-accent)" }}
        >
          <Paperclip size={12} /> Add files
        </button>
        <div className="flex flex-1 gap-2 min-w-0">
          {/* A textarea, so links pasted on separate lines stay separate. Enter adds them. */}
          <textarea
            rows={1}
            inputMode="url"
            value={linkText}
            onChange={(e) => setLinkText(e.target.value)}
            onFocus={onInteract}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); addLinks(); } }}
            disabled={disabled || full}
            placeholder="Paste one or more links…"
            aria-label="Paste one or more links"
            className="flex-1 min-w-0 rounded-lg px-3 py-2 text-xs outline-none resize-none"
            style={{ background: "var(--color-surface-xs)", color: "var(--color-text-normal)", border: "1px solid var(--color-border-card)" }}
          />
          <button
            type="button"
            onClick={addLinks}
            disabled={disabled || full || !linkText.trim()}
            className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-2 rounded-lg transition-opacity hover:opacity-80 disabled:opacity-50 shrink-0"
            style={{ background: "var(--color-surface-xs)", color: "var(--color-text-secondary)", border: "1px solid var(--color-border-card)" }}
          >
            <Plus size={12} /> Add link
          </button>
        </div>
      </div>
      <p className="text-[10px]" style={{ color: "var(--color-text-subtle)" }}>
        Photos, videos, audio, PDFs or documents (up to 500 MB each) and any links — up to {MAX_PROOF_ITEMS} in total.
      </p>
    </div>
  );
}

/** A submission's files and links: photos as thumbnails, everything else as links. */
export function ProofItemsList({ items }: { items: ProofItem[] }) {
  const images = items.filter((i) => i.kind === "file" && mediaKindOf(i) === "image");
  const others = items.filter((i) => !images.includes(i));
  return (
    <div className="space-y-1.5" data-testid="proof-list">
      {images.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {images.map((i) => {
            const href = safeProofUrl(i.url);
            return href ? (
              <a key={i.url} href={href} target="_blank" rel="noopener noreferrer" className="block" title={itemLabel(i)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={href} alt={itemLabel(i)} className="h-20 w-20 rounded-md object-cover" loading="lazy" />
              </a>
            ) : null;
          })}
        </div>
      )}
      {others.map((i) => {
        const href = safeProofUrl(i.url);
        if (!href) return null;
        const Icon = i.kind === "link" ? Link2 : ICONS[mediaKindOf(i)];
        return (
          <a key={i.url} href={href} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-xs max-w-full" style={{ color: "var(--color-accent)" }}>
            <Icon size={12} className="shrink-0" />
            <span className="truncate">{itemLabel(i)}</span>
            {i.kind === "file" && i.size ? <span className="shrink-0 text-[10px]" style={{ color: "var(--color-text-subtle)" }}>{formatBytes(i.size)}</span> : null}
          </a>
        );
      })}
    </div>
  );
}
