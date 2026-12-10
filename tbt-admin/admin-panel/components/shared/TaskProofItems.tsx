"use client";

import { useState } from "react";
import { File as FileIcon, FileText, Image as ImageIcon, Link2, Music, Play } from "lucide-react";
import { FilePreviewModal, previewKindOf, type PreviewFile } from "@/components/shared/FilePreviewModal";

/** One file or link a member attached to a task submission (backend lib/taskProofItems.ts). */
export interface TaskProofItem {
  kind: "file" | "link";
  url: string;
  name?: string | null;
  mimeType?: string | null;
  size?: number | null;
}

function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function label(i: TaskProofItem) {
  if (i.name) return i.name;
  if (i.kind === "link") return i.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const path = i.url.split(/[?#]/)[0];
  return decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)) || "File";
}

function size(bytes?: number | null) {
  if (!bytes) return "";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The submission's proofs: the list, or an older single proofUrl. */
export function proofItemsOf(sub: { proofItems?: TaskProofItem[] | null; proofUrl?: string | null; proofType?: string | null }): TaskProofItem[] {
  if (sub.proofItems?.length) return sub.proofItems;
  if (!sub.proofUrl) return [];
  return [{ kind: sub.proofType === "link" || sub.proofType === "video" ? "link" : "file", url: sub.proofUrl }];
}

/** Every file and link a member attached. Click any file to preview it in the admin (FilePreviewModal); links open in a new tab. */
export function TaskProofItems({ items, compact = false }: { items: TaskProofItem[]; compact?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!items.length) return null;
  const files: PreviewFile[] = items
    .filter((i) => i.kind === "file" && safeHref(i.url))
    .map((i) => ({ url: safeHref(i.url)!, name: label(i), mimeType: i.mimeType }));
  const links = items.filter((i) => i.kind === "link" && safeHref(i.url));
  const tile = compact ? "h-14 w-14" : "h-24 w-24";
  return (
    <div className="space-y-1.5" data-testid="task-proof-items">
      <p className="text-[10px] text-[#666] font-rajdhani font-bold uppercase tracking-widest">
        {items.length} attachment{items.length === 1 ? "" : "s"}
        {files.length > 0 && <span className="normal-case tracking-normal font-normal"> · click to preview</span>}
      </p>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {files.map((f, idx) => {
            const kind = previewKindOf(f);
            const Icon = kind === "video" ? Play : kind === "audio" ? Music : kind === "image" ? ImageIcon : kind === "office" || kind === "pdf" || kind === "text" ? FileText : FileIcon;
            const src = items.find((i) => safeHref(i.url) === f.url);
            return (
              <button key={`${f.url}-${idx}`} type="button" onClick={(e) => { e.stopPropagation(); setOpen(idx); }} title={`Preview ${f.name}`}
                className={`${tile} relative shrink-0 rounded border border-[#2a2a2a] bg-[#141414] overflow-hidden hover:border-[#dc2626] focus:outline-none focus:border-[#dc2626]`}>
                {kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url} alt={f.name} className="h-full w-full object-cover" loading="lazy" />
                ) : (
                  <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-[#a0a0a0]">
                    <Icon size={compact ? 16 : 22} />
                    {!compact && <span className="w-full truncate text-[9px] leading-tight text-center">{f.name}</span>}
                    {!compact && src?.size ? <span className="text-[9px] text-[#606060]">{size(src.size)}</span> : null}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {links.map((i) => (
        <a key={i.url} href={safeHref(i.url)!} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-1.5 text-[11px] text-cyan-400 hover:text-cyan-300 max-w-full">
          <Link2 size={12} className="shrink-0" />
          <span className="truncate underline">{label(i)}</span>
        </a>
      ))}
      {open !== null && <FilePreviewModal files={files} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}
