"use client";

import { VoicePlayer } from "@/components/shared/VoicePlayer";
import { useEffect, useState, type MouseEvent } from "react";
import Link from "next/link";
import {
  AlertTriangle, BookOpen, CalendarDays, CheckCircle2, ChevronDown, ChevronUp, Clock, ExternalLink, FileText, Layers,
  Loader2, Maximize2, MessageSquare, Mic, Pencil, Search, UserCheck, X,
} from "lucide-react";
import { TaskProofItems, proofItemsOf } from "@/components/shared/TaskProofItems";
import { TaskReviewBox } from "@/components/shared/TaskReviewBox";
import { TaskFeedbackEditor } from "@/components/shared/TaskFeedbackEditor";
import { useListAllTaskSubmissions, useTaskSubmission } from "@/lib/hooks/useTasks";

// Member page → Tasks tab: every task this member submitted, newest first —
// where the task came from (batch day, course lesson or program), what they
// wrote, the files and links they uploaded, and the review log.
// Data: GET /api/tasks/submissions?memberId= (same endpoint as Tasks → Submissions).

const PAGE_SIZE = 25;

const STATUSES = [
  { value: "pending", label: "Pending", cls: "text-yellow-400 bg-yellow-400/10 border-yellow-500/30" },
  { value: "approved", label: "Approved", cls: "text-green-400 bg-green-400/10 border-green-500/30" },
  { value: "rejected", label: "Rejected", cls: "text-red-400 bg-red-400/10 border-red-500/30" },
  { value: "resubmission_required", label: "Resubmission", cls: "text-orange-400 bg-orange-400/10 border-orange-500/30" },
] as const;
const STATUS_META: Record<string, (typeof STATUSES)[number]> = Object.fromEntries(STATUSES.map((s) => [s.value, s]));

const when = (d?: string | null) =>
  d
    ? new Date(d).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
      })
    : "—";

/** Where the task came from: a course lesson, a batch day or a program day. */
function sourceOf(s: any): { icon: typeof BookOpen; text: string } {
  const day = s.dayNumber ?? s.taskDayNumber;
  if (s.lessonTitle) return { icon: BookOpen, text: `${s.courseTitle ?? "Course"} › ${s.lessonTitle}` };
  if (s.batchName) return { icon: Layers, text: `${s.batchName}${day ? ` · Day ${day}` : ""}` };
  if (s.programName) return { icon: Layers, text: `${s.programName}${day ? ` · Day ${day}` : ""}` };
  return { icon: CalendarDays, text: day ? `Day ${day}` : "Task" };
}

/** Clicks on buttons, links, inputs and players inside the card must not open the task. */
const stop = (e: MouseEvent) => e.stopPropagation();

export function SubmissionItem({ sub, onReviewed, onOpen, detailed = false }: {
  sub: any;
  onReviewed?: (action: "approve" | "reject") => void;
  /** Open this task in the detail panel (card click or the View button). */
  onOpen?: () => void;
  /** Inside the detail panel: the full answer, no "show all". */
  detailed?: boolean;
}) {
  const [open, setOpen] = useState(detailed);
  const [editing, setEditing] = useState(false);
  const reviewed = sub.status !== "pending" && !!sub.reviewedAt;
  const meta = STATUS_META[sub.status] ?? STATUS_META.pending;
  const src = sourceOf(sub);
  const items = proofItemsOf(sub);
  const text: string = sub.responseValue ?? "";
  const long = text.length > 280;
  const edited = sub.updatedAt && sub.submittedAt && new Date(sub.updatedAt).getTime() - new Date(sub.submittedAt).getTime() > 60_000;
  return (
    <li
      className={`bg-[#181818] border border-[#2a2a2a] rounded-xl p-4 ${onOpen ? "cursor-pointer hover:border-[#444] transition-colors" : ""}`}
      data-testid="member-task-submission"
      onClick={onOpen}
      onKeyDown={onOpen ? (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); onOpen(); } } : undefined}
      tabIndex={onOpen ? 0 : undefined}
      aria-label={onOpen ? `Open task ${sub.taskTitle ?? ""}` : undefined}
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="text-[14px] font-bold text-[#f0f0f0] break-words">{sub.taskTitle}</p>
          <p className="mt-1 flex items-center gap-1.5 text-[12px] text-[#a0a0a0] min-w-0">
            <src.icon size={12} className="shrink-0" /> <span className="truncate">{src.text}</span>
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {sub.submittedAfterExpiry && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#333] text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#a0a0a0]" title="Submitted after the task timer ran out">
              <Clock size={10} /> Late
            </span>
          )}
          <span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-widest font-rajdhani ${meta.cls}`}>{meta.label}</span>
          {onOpen && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(); }} title="Open task" aria-label="Open task"
              className="inline-flex items-center gap-1 h-6 px-2 rounded border border-[#2a2a2a] text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#a0a0a0] hover:text-white hover:border-[#444]">
              <Maximize2 size={10} /> View
            </button>
          )}
        </div>
      </div>

      {text && (
        <div className="mt-3 bg-[#141414] border border-[#2a2a2a] rounded-lg p-3">
          <p className={`text-[13px] text-[#d0d0d0] whitespace-pre-line break-words ${!open && long ? "line-clamp-4" : ""}`}>{text}</p>
          {long && !detailed && (
            <button type="button" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-[#a0a0a0] hover:text-white">
              {open ? <><ChevronUp size={12} /> Show less</> : <><ChevronDown size={12} /> Show all</>}
            </button>
          )}
        </div>
      )}

      {items.length > 0 && <div className="mt-3"><TaskProofItems items={items} /></div>}
      {!text && items.length === 0 && <p className="mt-3 text-[12px] text-[#606060]">No answer or files attached.</p>}

      {/* Log */}
      <ol className="mt-3 border-t border-[#2a2a2a] pt-3 space-y-1.5 text-[12px]" aria-label="Submission log">
        <li className="flex items-center gap-2 text-[#a0a0a0]">
          <FileText size={12} className="shrink-0" /> Submitted {when(sub.submittedAt)}
        </li>
        {edited && (
          <li className="flex items-center gap-2 text-[#a0a0a0]">
            <Clock size={12} className="shrink-0" /> Last updated {when(sub.updatedAt)}
          </li>
        )}
        {sub.reviewedAt && (
          <li className="flex items-center gap-2 text-[#a0a0a0]">
            <UserCheck size={12} className="shrink-0" />
            {`${meta.label} by ${sub.reviewerName ?? "an admin"} · ${when(sub.reviewedAt)}`}
          </li>
        )}
        {sub.feedback && (
          <li className="flex items-start gap-2 text-[#d0d0d0]">
            <MessageSquare size={12} className="shrink-0 mt-0.5" />
            <span className="whitespace-pre-line break-words">{sub.feedback}</span>
          </li>
        )}
        {sub.feedbackVoiceUrl && (
          <li className="flex items-center gap-2 text-[#d0d0d0]" onClick={stop}>
            <Mic size={12} className="shrink-0" />
            <VoicePlayer src={sub.feedbackVoiceUrl} label="Reviewer's voice note" />
          </li>
        )}
        {sub.feedbackEditedAt && (sub.feedback || sub.feedbackVoiceUrl) && (
          <li className="flex items-center gap-2 text-[#606060]">
            <Pencil size={12} className="shrink-0" /> Comment edited {when(sub.feedbackEditedAt)}
          </li>
        )}
      </ol>

      {reviewed && (
        <div className="mt-3 border-t border-[#2a2a2a] pt-3" onClick={stop}>
          {editing ? (
            <TaskFeedbackEditor sub={sub} onCancel={() => setEditing(false)} onDone={() => setEditing(false)} />
          ) : (
            <button type="button" onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold text-[#f0f0f0] border border-[#2a2a2a] bg-[#1a1a1a] hover:border-[#444]">
              <Pencil size={12} /> {sub.feedback || sub.feedbackVoiceUrl ? "Edit comment" : "Add comment"}
            </button>
          )}
        </div>
      )}

      {sub.status === "pending" && (
        <div className="mt-3 border-t border-[#2a2a2a] pt-3" onClick={stop}>
          <TaskReviewBox subId={sub.id} onDone={onReviewed} />
        </div>
      )}
    </li>
  );
}

/** One task, opened from the list: the whole submission in a side panel, with every attachment previewable. */
export function SubmissionDrawer({ sub: initial, onClose }: { sub: any; onClose: () => void }) {
  const { data } = useTaskSubmission(initial.id);
  const sub = data ?? initial;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose} role="dialog" aria-modal="true" aria-label="Task submission">
      <div className="h-full w-full max-w-2xl overflow-y-auto bg-[#141414] border-l border-[#2a2a2a] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#606060]">Task submission</p>
            <h2 className="text-lg font-bold text-[#f0f0f0] break-words">{sub.taskTitle || "Task"}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-[#a0a0a0] hover:text-white"><X size={18} /></button>
        </div>
        <ul><SubmissionItem sub={sub} detailed /></ul>
      </div>
    </div>
  );
}

export function MemberTasksPanel({ memberId }: { memberId: string }) {
  const [status, setStatus] = useState<string>("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const [openSub, setOpenSub] = useState<any | null>(null);
  const { data, isLoading, isFetching, isError, refetch } = useListAllTaskSubmissions({
    memberId, status: status || undefined, search: search || undefined, order: "recent", limit: PAGE_SIZE, page,
  });
  const rows = data?.data ?? [];
  const meta = data?.meta;
  const counts = meta?.statusCounts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  const filesOnPage = rows.reduce((n, s) => n + proofItemsOf(s).filter((i) => i.kind === "file").length, 0);

  const chip = (value: string, label: string, n: number, cls = "") => (
    <button
      key={value || "all"}
      type="button"
      onClick={() => { setStatus(value); setPage(1); }}
      aria-pressed={status === value}
      className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-colors ${status === value ? "border-[#dc2626] text-white bg-[#dc2626]/10" : `border-[#2a2a2a] text-[#a0a0a0] hover:text-white ${cls}`}`}
    >
      {label} <span className="ml-1 text-[#606060]">{n}</span>
    </button>
  );

  return (
    <div className="space-y-4">
      {openSub && <SubmissionDrawer sub={openSub} onClose={() => setOpenSub(null)} />}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: "Submitted", value: all, icon: FileText },
          { label: "Approved", value: counts.approved ?? 0, icon: CheckCircle2 },
          { label: "Waiting review", value: counts.pending ?? 0, icon: Clock },
          { label: "Needs redo", value: (counts.rejected ?? 0) + (counts.resubmission_required ?? 0), icon: AlertTriangle },
        ].map((c) => (
          <div key={c.label} className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4">
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#606060]">
              <c.icon size={12} /> {c.label}
            </p>
            <p className="mt-1 text-[22px] font-bold text-[#f0f0f0]">{c.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {chip("", "All", all)}
        {STATUSES.map((s) => chip(s.value, s.label, counts[s.value] ?? 0))}
        <div className="relative ml-auto w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#606060]" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search tasks…"
            aria-label="Search tasks"
            className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 pl-9 pr-3 text-[13px] text-white outline-none focus:border-[#dc2626]"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 size={22} className="animate-spin text-[#606060]" /></div>
      ) : isError ? (
        <div className="text-center py-12">
          <p className="text-[13px] text-red-400">Could not load this member&apos;s tasks.</p>
          <button type="button" onClick={() => refetch()} className="mt-2 text-[12px] text-[#a0a0a0] underline">Try again</button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-center py-12 text-[13px] text-[#606060]">
          {all === 0 ? "This member has not submitted any tasks yet." : "No submissions match."}
        </p>
      ) : (
        <>
          <div className="flex items-center justify-between text-[11px] text-[#606060]">
            <span>
              {`Showing ${(page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + rows.length} of ${meta?.total ?? rows.length}`}
              {filesOnPage > 0 && ` · ${filesOnPage} file${filesOnPage === 1 ? "" : "s"} on this page`}
              {isFetching && " · updating…"}
            </span>
            <Link href="/tasks?tab=submissions" className="inline-flex items-center gap-1 hover:text-white">
              Review in Tasks <ExternalLink size={11} />
            </Link>
          </div>
          <ul className="space-y-3">
            {rows.map((s) => <SubmissionItem key={s.id} sub={s} onOpen={() => setOpenSub(s)} />)}
          </ul>
          {(meta?.totalPages ?? 1) > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1.5 rounded-lg border border-[#2a2a2a] text-[12px] text-[#a0a0a0] hover:text-white disabled:opacity-40">
                Previous
              </button>
              <span className="text-[12px] text-[#606060]">{`Page ${page} of ${meta?.totalPages}`}</span>
              <button type="button" disabled={page >= (meta?.totalPages ?? 1)} onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg border border-[#2a2a2a] text-[12px] text-[#a0a0a0] hover:text-white disabled:opacity-40">
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
