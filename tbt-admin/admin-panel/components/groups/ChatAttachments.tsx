"use client";

// Group chat attachments (admin): the WhatsApp-style attach menu, the
// create-poll dialog and the poll results card.

import { useEffect, useRef, useState } from "react";
import { BarChart3, FileText, Film, Headphones, Image as ImageIcon, Loader2, MapPin, Paperclip, Plus, X } from "lucide-react";
import toast from "react-hot-toast";

import { useAdminSendGroupMessage, type AdminChatGroup, type ChatGroupPoll } from "@/lib/hooks/useChatGroups";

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

// The upload goes through the backend, which takes requests up to 32 MB.
const MAX_FILE_MB = 30;

/** Paperclip button; opens a menu instead of the file picker. */
export function AttachMenu({
  disabled,
  onFile,
  onPoll,
  onLocation,
}: {
  disabled?: boolean;
  onFile: (file: File) => void;
  onPoll: () => void;
  onLocation: () => void;
}) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function pick(accept: string) {
    setOpen(false);
    if (!input.current) return;
    input.current.accept = accept;
    input.current.click();
  }

  const item =
    "w-full flex items-center gap-3 px-3 py-2.5 text-left text-sm text-[#d0d0d0] hover:bg-[#2a2a2a] hover:text-white";
  return (
    <div ref={root} className="relative flex-shrink-0">
      <input
        ref={input}
        type="file"
        className="hidden"
        aria-label="Attachment"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          if (f.size > MAX_FILE_MB * 1024 * 1024) toast.error(`Files must be ${MAX_FILE_MB} MB or smaller.`);
          else onFile(f);
        }}
      />
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        className="h-11 w-11 flex items-center justify-center rounded-lg border border-[#2a2a2a] text-[#a0a0a0] hover:text-white hover:bg-[#2a2a2a] disabled:opacity-50"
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
          className="absolute bottom-full left-0 mb-2 z-20 w-44 rounded-xl py-1 bg-[#1c1c1c] border border-[#333] shadow-2xl"
        >
          {FILE_CHOICES.map(({ label, icon: Icon, color, accept }) => (
            <button key={label} type="button" role="menuitem" className={item} onClick={() => pick(accept)}>
              <Icon size={17} color={color} /> {label}
            </button>
          ))}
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
        </div>
      )}
    </div>
  );
}

const MAX_OPTIONS = 12;

export function CreatePollDialog({
  group,
  replyToId,
  onClose,
  onSent,
}: {
  group: AdminChatGroup;
  replyToId?: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const send = useAdminSendGroupMessage();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [allowMultiple, setAllowMultiple] = useState(true);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  const duplicate = new Set(filled.map((o) => o.toLowerCase())).size !== filled.length;
  const canSend = !send.isPending && !!question.trim() && filled.length >= 2 && !duplicate;

  // Typing in the last box adds the next one, as in WhatsApp.
  function setOption(i: number, value: string) {
    setOptions((prev) => {
      const next = prev.map((o, j) => (j === i ? value : o));
      return next.length < MAX_OPTIONS && next[next.length - 1].trim() ? [...next, ""] : next;
    });
  }

  async function submit() {
    if (!canSend) return;
    try {
      await send.mutateAsync({
        groupId: group.id,
        replyToId,
        poll: { question: question.trim(), options: filled, allowMultiple },
      });
      onSent();
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.error?.message ?? err?.error?.message ?? "Could not send the poll.");
    }
  }

  const label = "block mb-1.5 text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani";
  const field =
    "w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-sm text-white outline-none focus:border-[#dc2626]";
  return (
    <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label="Create poll"
        className="w-full max-w-md max-h-[85vh] flex flex-col rounded-xl overflow-hidden bg-[#141414] border border-[#2a2a2a]"
      >
        <div className="flex items-center justify-between p-4 border-b border-[#2a2a2a]">
          <h3 className="text-sm font-bold text-[#f0f0f0] uppercase tracking-widest font-rajdhani">Create poll</h3>
          <button onClick={onClose} className="text-[#606060] hover:text-[#f0f0f0]" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="p-4 space-y-4 overflow-y-auto">
          <div>
            <label className={label} htmlFor="poll-question">Question</label>
            <input
              id="poll-question"
              autoFocus
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={255}
              placeholder="Ask a question"
              className={field}
            />
          </div>
          <div>
            <span className={label}>Options</span>
            <div className="space-y-2">
              {options.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={o}
                    onChange={(e) => setOption(i, e.target.value)}
                    maxLength={100}
                    placeholder="Add an option"
                    aria-label={`Option ${i + 1}`}
                    className={field}
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
                      className="text-[#606060] hover:text-white"
                      aria-label={`Remove option ${i + 1}`}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {options.length < MAX_OPTIONS && (
              <button
                type="button"
                onClick={() => setOptions((prev) => [...prev, ""])}
                className="mt-2 inline-flex items-center gap-1.5 text-xs text-[#a0a0a0] hover:text-white"
              >
                <Plus size={13} /> Add option
              </button>
            )}
            {duplicate && <p className="mt-2 text-xs text-[#f87171]">Each option must be different.</p>}
          </div>
          <label className="flex items-center justify-between gap-3 text-sm text-[#d0d0d0] cursor-pointer">
            Allow multiple answers
            <input
              type="checkbox"
              checked={allowMultiple}
              onChange={(e) => setAllowMultiple(e.target.checked)}
              className="h-4 w-4 accent-[#dc2626]"
            />
          </label>
        </div>
        <div className="flex justify-end p-4 border-t border-[#2a2a2a] bg-[#181818]">
          <button
            onClick={() => void submit()}
            disabled={!canSend}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#dc2626] hover:bg-red-700 text-white text-sm font-bold uppercase tracking-widest font-rajdhani disabled:opacity-50"
          >
            {send.isPending ? <Loader2 size={14} className="animate-spin" /> : <BarChart3 size={14} />} Send poll
          </button>
        </div>
      </div>
    </div>
  );
}

/** Results so far. Admins are not group members, so they do not vote. */
export function PollResults({ poll }: { poll: ChatGroupPoll }) {
  const [showVoters, setShowVoters] = useState(false);
  const top = Math.max(1, ...poll.options.map((o) => o.voters.length));
  return (
    <div className="mt-2 max-w-md rounded-lg border border-[#2a2a2a] bg-[#111] p-3">
      <p className="text-sm font-bold text-[#f0f0f0] break-words">{poll.question}</p>
      <p className="mt-0.5 text-[11px] text-[#808080]">
        {poll.allowMultiple ? "Select one or more" : "Select one"} · {poll.totalVoters}{" "}
        {poll.totalVoters === 1 ? "person" : "people"} voted
      </p>
      <div className="mt-3 space-y-3">
        {poll.options.map((o) => (
          <div key={o.id}>
            <div className="flex items-center justify-between gap-3 text-sm text-[#d0d0d0]">
              <span className="break-words min-w-0">{o.text}</span>
              <span className="text-xs text-[#a0a0a0]">{o.voters.length}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-[#2a2a2a] overflow-hidden">
              <div className="h-full bg-[#22c55e]" style={{ width: `${(o.voters.length / top) * 100}%` }} />
            </div>
            {showVoters && o.voters.length > 0 && (
              <p className="mt-1 text-[11px] text-[#808080] break-words">{o.voters.map((v) => v.name).join(", ")}</p>
            )}
          </div>
        ))}
      </div>
      {poll.totalVoters > 0 && (
        <button
          type="button"
          onClick={() => setShowVoters((s) => !s)}
          className="mt-3 w-full border-t border-[#2a2a2a] pt-2 text-xs font-semibold text-[#22c55e] hover:underline"
        >
          {showVoters ? "Hide votes" : "View votes"}
        </button>
      )}
    </div>
  );
}
