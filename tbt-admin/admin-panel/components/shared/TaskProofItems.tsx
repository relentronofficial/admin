"use client";

import { FileText, Film, Image as ImageIcon, Link2, Music } from "lucide-react";

/** One file or link a member attached to a task submission (backend lib/taskProofItems.ts). */
export interface TaskProofItem {
  kind: "file" | "link";
  url: string;
  name?: string | null;
  mimeType?: string | null;
  size?: number | null;
}

type Kind = "image" | "video" | "audio" | "pdf" | "document";

function kindOf(i: TaskProofItem): Kind {
  const mime = (i.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  const src = (i.name || i.url).toLowerCase().split(/[?#]/)[0];
  const ext = src.includes(".") ? src.slice(src.lastIndexOf(".") + 1) : "";
  if (["png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "svg"].includes(ext)) return "image";
  if (["mp4", "mov", "webm", "m4v", "mkv", "avi"].includes(ext)) return "video";
  if (["mp3", "m4a", "wav", "ogg", "aac"].includes(ext)) return "audio";
  if (ext === "pdf") return "pdf";
  return "document";
}

const ICONS = { image: ImageIcon, video: Film, audio: Music, pdf: FileText, document: FileText };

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

/** Every file and link a member attached: photos as thumbnails, videos playable, the rest as links. */
export function TaskProofItems({ items, compact = false }: { items: TaskProofItem[]; compact?: boolean }) {
  if (!items.length) return null;
  const thumb = compact ? "h-14 w-14" : "h-24 w-24";
  return (
    <div className="space-y-1.5" data-testid="task-proof-items">
      <p className="text-[10px] text-[#666] font-rajdhani font-bold uppercase tracking-widest">
        {items.length} attachment{items.length === 1 ? "" : "s"}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {items.filter((i) => i.kind === "file" && kindOf(i) === "image").map((i) => {
          const href = safeHref(i.url);
          return href ? (
            <a key={i.url} href={href} target="_blank" rel="noopener noreferrer" title={label(i)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={href} alt={label(i)} className={`${thumb} rounded object-cover border border-[#2a2a2a]`} loading="lazy" />
            </a>
          ) : null;
        })}
      </div>
      {!compact && items.filter((i) => i.kind === "file" && kindOf(i) === "video").map((i) => {
        const href = safeHref(i.url);
        return href ? <video key={`v-${i.url}`} src={href} controls preload="metadata" className="w-full max-w-md rounded border border-[#2a2a2a] bg-black" /> : null;
      })}
      {items.filter((i) => !(i.kind === "file" && kindOf(i) === "image")).map((i) => {
        const href = safeHref(i.url);
        if (!href) return null;
        const Icon = i.kind === "link" ? Link2 : ICONS[kindOf(i)];
        return (
          <a key={i.url} href={href} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-1.5 text-[11px] text-cyan-400 hover:text-cyan-300 max-w-full">
            <Icon size={12} className="shrink-0" />
            <span className="truncate underline">{label(i)}</span>
            {i.kind === "file" && i.size ? <span className="text-[10px] text-[#666] shrink-0">{size(i.size)}</span> : null}
          </a>
        );
      })}
    </div>
  );
}
