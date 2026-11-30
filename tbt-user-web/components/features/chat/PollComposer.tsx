"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Plus, X } from "lucide-react";
import type { NewChatGroupPoll } from "@/lib/api/services/chatGroups.service";

const MAX_OPTIONS = 12;

/** Create-poll dialog. `onSend` should reject when the poll was not sent. */
export function PollComposer({
  onSend,
  onClose,
}: {
  onSend: (poll: NewChatGroupPoll) => Promise<unknown>;
  onClose: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [allowMultiple, setAllowMultiple] = useState(true);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  const duplicate = new Set(filled.map((o) => o.toLowerCase())).size !== filled.length;
  const canSend = !sending && !!question.trim() && filled.length >= 2 && !duplicate;

  // Typing in the last box adds the next one, as in WhatsApp.
  function setOption(i: number, value: string) {
    setOptions((prev) => {
      const next = prev.map((o, j) => (j === i ? value : o));
      return next.length < MAX_OPTIONS && next[next.length - 1].trim() ? [...next, ""] : next;
    });
  }

  async function submit() {
    if (!canSend) return;
    setSending(true);
    setFailed(false);
    try {
      await onSend({ question: question.trim(), options: filled, allowMultiple });
      onClose();
    } catch {
      setFailed(true);
      setSending(false);
    }
  }

  const field = "w-full h-11 px-4 rounded-xl text-foreground outline-none";
  const fieldStyle = {
    background: "var(--color-bg-primary)",
    border: "1px solid var(--color-border-subtle)",
    fontSize: "16px",
  };
  return createPortal(
    <div className="fixed inset-0 z-[210] flex items-end sm:items-center justify-center" style={{ background: "rgba(0,0,0,0.6)" }}>
      <div
        role="dialog"
        aria-label="Create poll"
        className="w-full sm:max-w-md max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-2xl overflow-hidden"
        style={{ background: "var(--color-modal-bg)", border: "1px solid var(--color-border-medium)" }}
      >
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: "1px solid var(--color-border-subtle)" }}>
          <h2 className="text-base font-bold text-foreground">Create poll</h2>
          <button type="button" onClick={onClose} className="text-muted-foreground hover:text-foreground" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <label className="block">
            <span className="block mb-1.5 text-xs font-semibold text-muted-foreground">Question</span>
            <input
              autoFocus
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={255}
              placeholder="Ask a question"
              className={field}
              style={fieldStyle}
            />
          </label>
          <div>
            <span className="block mb-1.5 text-xs font-semibold text-muted-foreground">Options</span>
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
                    style={fieldStyle}
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
                      className="p-2 text-muted-foreground hover:text-foreground"
                      aria-label={`Remove option ${i + 1}`}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {options.length < MAX_OPTIONS && (
              <button
                type="button"
                onClick={() => setOptions((prev) => [...prev, ""])}
                className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold"
                style={{ color: "var(--color-accent)" }}
              >
                <Plus size={13} /> Add option
              </button>
            )}
            {duplicate && (
              <p className="mt-2 text-xs" style={{ color: "var(--color-alert)" }}>
                Each option must be different.
              </p>
            )}
          </div>
          <label className="flex items-center justify-between gap-3 text-sm text-foreground cursor-pointer">
            Allow multiple answers
            <input
              type="checkbox"
              checked={allowMultiple}
              onChange={(e) => setAllowMultiple(e.target.checked)}
              className="h-5 w-5"
              style={{ accentColor: "var(--color-accent)" }}
            />
          </label>
          {failed && (
            <p role="alert" className="text-xs" style={{ color: "var(--color-alert)" }}>
              Could not send the poll. Please try again.
            </p>
          )}
        </div>
        <div className="p-4" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!canSend}
            className="w-full h-11 rounded-full text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-50"
            style={{ background: "var(--color-accent)" }}
          >
            {sending && <Loader2 size={14} className="animate-spin" />} Send poll
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
