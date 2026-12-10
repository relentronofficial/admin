"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, X } from "lucide-react";

// Full-screen preview of a task attachment, inside the admin: photos, videos,
// audio, PDFs, text files and Office documents (Word, Excel, PowerPoint, shown
// with Microsoft's online viewer). Anything else gets a download button.
// Left/right arrows move between the submission's attachments; Esc closes.

export interface PreviewFile {
  url: string;
  name: string;
  mimeType?: string | null;
}

export type PreviewKind = "image" | "video" | "audio" | "pdf" | "office" | "text" | "other";

const EXT_KIND: Record<string, PreviewKind> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", avif: "image", svg: "image", bmp: "image", heic: "image",
  mp4: "video", mov: "video", webm: "video", m4v: "video", mkv: "video", avi: "video", ogv: "video",
  mp3: "audio", m4a: "audio", wav: "audio", ogg: "audio", oga: "audio", aac: "audio", flac: "audio", opus: "audio",
  pdf: "pdf",
  doc: "office", docx: "office", xls: "office", xlsx: "office", ppt: "office", pptx: "office", odt: "office", ods: "office", odp: "office", rtf: "office",
  txt: "text", csv: "text", json: "text", md: "text", log: "text", xml: "text", html: "text", htm: "text",
};

export function previewKindOf(f: { url: string; name?: string | null; mimeType?: string | null }): PreviewKind {
  const mime = (f.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("text/") || mime === "application/json") return "text";
  if (/officedocument|msword|ms-excel|ms-powerpoint|opendocument/.test(mime)) return "office";
  const src = (f.name || f.url).toLowerCase().split(/[?#]/)[0];
  const ext = src.includes(".") ? src.slice(src.lastIndexOf(".") + 1) : "";
  return EXT_KIND[ext] ?? "other";
}

function TextPreview({ url }: { url: string }) {
  const [state, setState] = useState<{ text?: string; error?: boolean }>({});
  useEffect(() => {
    let alive = true;
    setState({});
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject()))
      .then((t) => alive && setState({ text: t.length > 200_000 ? `${t.slice(0, 200_000)}\n…` : t }))
      .catch(() => alive && setState({ error: true }));
    return () => { alive = false; };
  }, [url]);
  if (state.error) return <iframe src={url} title="File preview" className="w-full h-full bg-white rounded" />;
  if (state.text === undefined) return <p className="text-[13px] text-[#a0a0a0]">Loading…</p>;
  return <pre className="w-full h-full overflow-auto bg-[#0f0f0f] border border-[#2a2a2a] rounded p-4 text-[12px] text-[#d0d0d0] whitespace-pre-wrap break-words">{state.text}</pre>;
}

function Body({ file }: { file: PreviewFile }) {
  const kind = previewKindOf(file);
  switch (kind) {
    case "image":
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={file.url} alt={file.name} className="max-w-full max-h-full object-contain rounded" />;
    case "video":
      return <video key={file.url} src={file.url} controls autoPlay className="max-w-full max-h-full rounded bg-black" />;
    case "audio":
      return <audio key={file.url} src={file.url} controls autoPlay className="w-full max-w-lg" />;
    case "pdf":
      return <iframe key={file.url} src={file.url} title={file.name} className="w-full h-full bg-white rounded" />;
    case "office":
      return (
        <iframe key={file.url} title={file.name} className="w-full h-full bg-white rounded"
          src={`https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(file.url)}`} />
      );
    case "text":
      return <TextPreview url={file.url} />;
    default:
      return (
        <div className="text-center space-y-3">
          <FileText size={40} className="mx-auto text-[#606060]" />
          <p className="text-[14px] text-[#f0f0f0] break-all">{file.name}</p>
          <p className="text-[12px] text-[#a0a0a0]">This file type can&apos;t be shown here. Download it to open it.</p>
          <a href={file.url} download target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#dc2626] hover:bg-red-700 text-white text-xs font-semibold">
            <Download size={14} /> Download
          </a>
        </div>
      );
  }
}

export function FilePreviewModal({ files, index, onIndex, onClose }: {
  files: PreviewFile[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const file = files[index];
  const many = files.length > 1;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      else if (many && e.key === "ArrowRight") onIndex((index + 1) % files.length);
      else if (many && e.key === "ArrowLeft") onIndex((index - 1 + files.length) % files.length);
    };
    // Capture phase so Esc closes the preview before a side panel under it.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, many, files.length, onIndex, onClose]);
  if (!file) return null;
  const iconBtn = "inline-flex items-center justify-center h-9 w-9 rounded-lg border border-[#2a2a2a] text-[#a0a0a0] hover:text-white hover:border-[#444]";
  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black/90" role="dialog" aria-modal="true" aria-label={`Preview of ${file.name}`} onClick={onClose}>
      <div className="flex items-center gap-3 px-4 py-3 border-b border-[#2a2a2a] bg-[#141414]" onClick={(e) => e.stopPropagation()}>
        <p className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[#f0f0f0]" title={file.name}>
          {file.name}
          {many && <span className="ml-2 text-[12px] font-normal text-[#606060]">{index + 1} / {files.length}</span>}
        </p>
        <a href={file.url} target="_blank" rel="noopener noreferrer" className={iconBtn} title="Open in a new tab" aria-label="Open in a new tab"><ExternalLink size={15} /></a>
        <a href={file.url} download target="_blank" rel="noopener noreferrer" className={iconBtn} title="Download" aria-label="Download"><Download size={15} /></a>
        <button type="button" onClick={onClose} className={iconBtn} aria-label="Close preview"><X size={16} /></button>
      </div>
      <div className="relative flex-1 min-h-0 flex items-center justify-center p-4 md:px-16" onClick={(e) => e.stopPropagation()}>
        <Body file={file} />
        {many && (
          <>
            <button type="button" onClick={() => onIndex((index - 1 + files.length) % files.length)} aria-label="Previous file"
              className="absolute left-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-[#181818]/90 border border-[#2a2a2a] text-white flex items-center justify-center hover:bg-[#222]">
              <ChevronLeft size={18} />
            </button>
            <button type="button" onClick={() => onIndex((index + 1) % files.length)} aria-label="Next file"
              className="absolute right-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-[#181818]/90 border border-[#2a2a2a] text-white flex items-center justify-center hover:bg-[#222]">
              <ChevronRight size={18} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
