"use client";

import { useEffect, useRef, useState } from "react";
import { BarChart3, FileText, Film, Headphones, Image as ImageIcon, MapPin, Paperclip } from "lucide-react";

const FILE_CHOICES = [
  { label: "Photos", icon: ImageIcon, color: "#3b82f6", accept: "image/*" },
  { label: "Videos", icon: Film, color: "#ec4899", accept: "video/*" },
  {
    label: "Document",
    icon: FileText,
    color: "#8b5cf6",
    accept: "application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt",
  },
  { label: "Audio", icon: Headphones, color: "#f97316", accept: "audio/*" },
] as const;

/**
 * WhatsApp-style attach button: a menu of attachment kinds, each opening the
 * file picker for that kind only. "Poll" and "Location" show when their
 * handlers are given.
 */
export function AttachMenu({
  disabled,
  onFile,
  onPoll,
  onLocation,
}: {
  disabled?: boolean;
  onFile: (file: File) => void;
  onPoll?: () => void;
  onLocation?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function pick(accept: string) {
    setOpen(false);
    const input = inputRef.current;
    if (!input) return;
    input.accept = accept;
    input.click();
  }

  const item =
    "w-full flex items-center gap-3 px-4 py-2.5 text-left text-sm text-foreground hover:bg-[var(--color-surface-overlay)]";
  return (
    <div ref={rootRef} className="relative flex-shrink-0">
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        aria-label="Attachment"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        className="w-10 h-10 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)] disabled:opacity-40"
        aria-label="Attach"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Attach"
      >
        <Paperclip size={16} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute bottom-full left-0 mb-2 z-40 w-44 rounded-xl py-1"
          style={{
            background: "var(--color-modal-bg)",
            border: "1px solid var(--color-border-medium)",
            boxShadow: "0 8px 32px rgba(0,0,0,0.6)",
          }}
        >
          {FILE_CHOICES.map(({ label, icon: Icon, color, accept }) => (
            <button key={label} type="button" role="menuitem" className={item} onClick={() => pick(accept)}>
              <Icon size={17} color={color} /> {label}
            </button>
          ))}
          {onPoll && (
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen(false);
                onPoll();
              }}
            >
              <BarChart3 size={17} color="#eab308" /> Poll
            </button>
          )}
          {onLocation && (
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen(false);
                onLocation();
              }}
            >
              <MapPin size={17} color="#22c55e" /> Location
            </button>
          )}
        </div>
      )}
    </div>
  );
}
