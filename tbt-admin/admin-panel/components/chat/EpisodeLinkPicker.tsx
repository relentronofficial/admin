"use client";

// "Insert episode" for message composers: pick a mentorship course, then one of its
// episodes, and a titled, clickable link to that episode's player goes into the text.
// See lib/utils/episodeLink.ts for the link format.

import { useEffect, useMemo, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, Film, Loader2, Search, X } from "lucide-react";
import { useListCourseEpisodes, useListVodCourses } from "@/lib/hooks/useTbt";
import { episodeLinkSnippet, insertOnOwnLine } from "@/lib/utils/episodeLink";

type Course = { id: string; title: string; status?: string };
type Episode = { id: string; title: string; isVisible?: boolean; sectionTitle?: string | null; durationSeconds?: number };

const fmtDur = (s?: number) => {
  if (!s) return "";
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m ${String(s % 60).padStart(2, "0")}s`;
};

/**
 * A button that opens the episode picker. The chosen episode's link is put into
 * `value` at the textarea's caret (or at the end), on lines of its own.
 */
export function EpisodeLinkButton({
  value,
  onChange,
  textareaRef,
  className,
  label = false,
}: {
  value: string;
  onChange: (next: string) => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  className?: string;
  /** Show "Insert episode" text next to the icon. */
  label?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [caret, setCaret] = useState<number | null>(null);

  const openPicker = () => {
    // The textarea keeps its caret after the click blurs it. 0 (never placed) → append.
    setCaret(textareaRef?.current?.selectionStart || null);
    setOpen(true);
  };

  const onPick = (snippet: string) => {
    const next = insertOnOwnLine(value, snippet, caret);
    onChange(next.text);
    setOpen(false);
    const el = textareaRef?.current;
    if (el) {
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(next.caret, next.caret);
      });
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={openPicker}
        title="Insert a mentorship episode link"
        aria-label="Insert a mentorship episode link"
        className={
          className ??
          (label
            ? "inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#a0a0a0] border border-[#2a2a2a] hover:text-white hover:border-[#dc2626]"
            : "flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-[#a0a0a0] hover:text-white hover:bg-[#2a2a2a]")
        }
      >
        <Film size={label ? 13 : 16} />
        {label && <span>Insert episode</span>}
      </button>
      {open && <EpisodePickerDialog onClose={() => setOpen(false)} onPick={onPick} />}
    </>
  );
}

function EpisodePickerDialog({ onClose, onPick }: { onClose: () => void; onPick: (snippet: string) => void }) {
  const [course, setCourse] = useState<Course | null>(null);
  const [q, setQ] = useState("");
  const courses = useListVodCourses({ type: "mentorship", limit: 200 });
  const episodes = useListCourseEpisodes(course?.id ?? "");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => setQ(""), [course?.id]);

  const needle = q.trim().toLowerCase();
  const courseList: Course[] = useMemo(() => {
    const all: Course[] = (courses.data as any)?.data ?? [];
    return all.filter((c) => !needle || c.title?.toLowerCase().includes(needle));
  }, [courses.data, needle]);
  const episodeList: Episode[] = useMemo(() => {
    const all: Episode[] = (episodes.data as any)?.data ?? [];
    return all.filter((e) => !needle || e.title?.toLowerCase().includes(needle) || e.sectionTitle?.toLowerCase().includes(needle));
  }, [episodes.data, needle]);

  const loading = course ? episodes.isLoading : courses.isLoading;
  const failed = course ? episodes.isError : courses.isError;

  return createPortal(
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/70 p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Insert a mentorship episode"
        className="w-full max-w-lg max-h-[80vh] flex flex-col bg-[#141414] border border-[#2a2a2a] rounded-xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-[#2a2a2a] bg-[#1a1a1a]">
          {course && (
            <button type="button" onClick={() => setCourse(null)} aria-label="Back to courses" className="text-[#a0a0a0] hover:text-white">
              <ChevronLeft size={18} />
            </button>
          )}
          <div className="flex-1 min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">
              {course ? "Pick an episode" : "Pick a mentorship course"}
            </div>
            {course && <div className="text-sm text-[#f0f0f0] truncate">{course.title}</div>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-[#a0a0a0] hover:text-white">
            <X size={18} />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-[#2a2a2a]">
          <div className="flex items-center gap-2 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 focus-within:border-[#dc2626]">
            <Search size={14} className="text-[#606060]" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={course ? "Search episodes…" : "Search courses…"}
              className="flex-1 bg-transparent text-sm text-white outline-none placeholder:text-[#606060]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-10"><Loader2 size={18} className="animate-spin text-[#606060]" /></div>
          ) : failed ? (
            <p className="text-center text-sm text-red-400 py-10">Couldn't load {course ? "episodes" : "courses"}.</p>
          ) : !course ? (
            courseList.length === 0 ? (
              <p className="text-center text-sm text-[#606060] py-10">No mentorship courses found.</p>
            ) : (
              courseList.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCourse(c)}
                  className="w-full text-left px-4 py-3 border-b border-[#1f1f1f] hover:bg-[#1a1a1a] flex items-center justify-between gap-3"
                >
                  <span className="text-sm text-[#f0f0f0] truncate">{c.title}</span>
                  {c.status && c.status !== "published" && (
                    <span className="text-[10px] uppercase tracking-widest text-amber-400 font-rajdhani font-bold">{c.status}</span>
                  )}
                </button>
              ))
            )
          ) : episodeList.length === 0 ? (
            <p className="text-center text-sm text-[#606060] py-10">No episodes found.</p>
          ) : (
            episodeList.map((e, i) => {
              const showSection = e.sectionTitle && e.sectionTitle !== episodeList[i - 1]?.sectionTitle;
              return (
                <div key={e.id}>
                  {showSection && (
                    <div className="px-4 pt-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">
                      {e.sectionTitle}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => onPick(episodeLinkSnippet(course.id, e.id, e.title))}
                    className="w-full text-left px-4 py-2.5 border-b border-[#1f1f1f] hover:bg-[#1a1a1a] flex items-center gap-3"
                  >
                    <Film size={14} className="text-[#dc2626] flex-shrink-0" />
                    <span className="flex-1 text-sm text-[#f0f0f0] truncate">{e.title}</span>
                    {e.isVisible === false && (
                      <span className="text-[10px] uppercase tracking-widest text-amber-400 font-rajdhani font-bold">Hidden</span>
                    )}
                    <span className="text-[11px] text-[#606060]">{fmtDur(e.durationSeconds)}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
