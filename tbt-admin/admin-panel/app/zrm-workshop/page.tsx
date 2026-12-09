"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  ArrowDown, ArrowUp, CheckCircle2, ExternalLink, GripVertical, ListChecks, Loader2, Pencil, Plus, Radio, Search, Trash2,
  Upload, Video, X,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import {
  Card, EmptyState, ErrorState, FilterTabs, LoadingRow, Pager, WorkspaceHeader,
} from "@/components/my-workspace/WorkspaceUi";
import { useCreateBunnyVideo } from "@/lib/hooks/useAdmin";
import { useListVodCourses } from "@/lib/hooks/useTbt";
import {
  useAddZrmBonus, useDeleteZrmBonus, useDeleteZrmRun, useMarkZrmAttendance, useReorderZrmBonus, useSaveZrmRun,
  useSaveZrmSalesPage, useSaveZrmSettings, useSetZrmRunLive, useUpdateZrmBonus, useZrmAttendance, useZrmRuns, useZrmSettings,
  type ZrmBonusVideo, type ZrmDay, type ZrmRun, type ZrmRunInput,
  useZrmCompletionBonus, useAddZrmCompletionBonus, useUpdateZrmCompletionBonus, useDeleteZrmCompletionBonus,
  useReorderZrmCompletionBonus,
} from "@/lib/hooks/useZrm";
import { TrymPaymentsTab } from "@/components/zrm/TrymPaymentsTab";

const labelCls = "block text-[11px] font-bold uppercase tracking-widest text-[#a0a0a0] font-rajdhani mb-1";
const inputCls = "w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626]";
const btnCls = "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold text-[#f0f0f0] bg-[#1a1a1a] border border-[#2a2a2a] hover:border-[#dc2626] disabled:opacity-50";
const primaryCls = "inline-flex items-center gap-1.5 h-10 px-4 rounded-lg text-sm font-semibold text-white bg-[#dc2626] hover:bg-red-700 disabled:opacity-50";

const VIDEO_ACCEPT = "video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov";
const isSupportedVideo = (f: File) => /^video\/(mp4|webm|quicktime)$/.test(f.type) || /\.(mp4|webm|mov)$/i.test(f.name);
const LIMIT = 50;

const errMessage = (e: any) => e?.message || "Something went wrong";
const errFields = (e: any): Record<string, string> => e?.response?.data?.fields ?? {};

const dayWhen = (d: Pick<ZrmDay, "startsAt" | "endsAt">) => {
  const f = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...o });
  return `${f(d.startsAt, { weekday: "short", day: "numeric", month: "short" })}, ${f(d.startsAt, { hour: "numeric", minute: "2-digit" })} – ${f(d.endsAt, { hour: "numeric", minute: "2-digit" })}`;
};

// ── Bunny upload ─────────────────────────────────────────────────────────────

function useBunnyUpload() {
  const createBunnyVideo = useCreateBunnyVideo();
  const [pct, setPct] = useState<number | null>(null);
  const upload = async (file: File, title: string): Promise<{ videoId: string; embedUrl: string } | null> => {
    if (!isSupportedVideo(file)) {
      toast.error("Unsupported format — choose an MP4, WebM or MOV video");
      return null;
    }
    setPct(0);
    try {
      const { videoId, tusUploadUrl, tusHeaders, embedUrl } = await createBunnyVideo.mutateAsync({ title: title || file.name });
      const { Upload: Tus } = await import("tus-js-client");
      await new Promise<void>((resolve, reject) => {
        const tus = new Tus(file, {
          endpoint: tusUploadUrl,
          headers: {
            AuthorizationSignature: tusHeaders.AuthorizationSignature,
            AuthorizationExpire: String(tusHeaders.AuthorizationExpire),
            VideoId: tusHeaders.VideoId,
            LibraryId: tusHeaders.LibraryId,
          },
          chunkSize: 5 * 1024 * 1024,
          retryDelays: [0, 3000, 5000, 10000],
          metadata: { filetype: file.type, title: title || file.name },
          onProgress(sent: number, total: number) { setPct(Math.round((sent / total) * 100)); },
          onSuccess() { resolve(); },
          onError(err: any) { reject(err); },
        });
        tus.start();
      });
      toast.success("Video uploaded. Bunny may take a few minutes to process it.");
      return { videoId, embedUrl };
    } catch (e) {
      toast.error(errMessage(e) || "Video upload failed");
      return null;
    } finally {
      setPct(null);
    }
  };
  return { upload, pct, uploading: pct !== null };
}

function UploadButton({ label, title, disabled, onUploaded }: {
  label: string; title: string; disabled?: boolean;
  onUploaded: (v: { videoId: string; embedUrl: string }) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const { upload, pct, uploading } = useBunnyUpload();
  return (
    <>
      <input
        ref={ref} type="file" accept={VIDEO_ACCEPT} className="hidden" disabled={disabled || uploading}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (ref.current) ref.current.value = "";
          if (!f) return;
          const v = await upload(f, title);
          if (v) onUploaded(v);
        }}
      />
      <button type="button" onClick={() => ref.current?.click()} disabled={disabled || uploading} className={btnCls}>
        {uploading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
        {uploading ? `Uploading… ${pct}%` : label}
      </button>
    </>
  );
}

// ── Run editor ───────────────────────────────────────────────────────────────

const emptyDay = (n: number) => ({
  title: `Day ${n}`, description: "", date: "", startTime: "09:00", endTime: "11:00",
  zoomJoinUrl: "", zoomRecordingUrl: "", recordingBunnyId: null as string | null, recordingEmbedUrl: null as string | null,
  tasks: [] as Array<{ title: string; detail: string }>,
});

function toInput(run: ZrmRun | null): ZrmRunInput {
  if (!run) return { title: "Zero Rupee Marketing", subtitle: "", days: [1, 2, 3].map(emptyDay) };
  return {
    title: run.title,
    subtitle: run.subtitle ?? "",
    days: [1, 2, 3].map((n) => {
      const d = run.days.find((x) => x.dayNumber === n);
      return d
        ? {
            title: d.title, description: d.description ?? "", date: d.date, startTime: d.startTime, endTime: d.endTime,
            zoomJoinUrl: d.zoomJoinUrl ?? "", zoomRecordingUrl: d.zoomRecordingUrl ?? "",
            recordingBunnyId: d.recordingBunnyId, recordingEmbedUrl: d.recordingEmbedUrl,
            tasks: (d.tasks ?? []).map((t) => ({ title: t.title, detail: t.detail ?? "" })),
          }
        : emptyDay(n);
    }),
  };
}

function Field({ label, error, children, htmlFor }: { label: string; error?: string; children: React.ReactNode; htmlFor: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className={labelCls}>{label}</label>
      {children}
      {error && <p className="mt-1 text-xs text-red-400" role="alert">{error}</p>}
    </div>
  );
}

function RunEditor({ run, onClose }: { run: ZrmRun | null; onClose: () => void }) {
  const [form, setForm] = useState<ZrmRunInput>(() => toInput(run));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSaveZrmRun();
  const setDay = (i: number, patch: Partial<ZrmRunInput["days"][number]>) =>
    setForm((f) => ({ ...f, days: f.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) }));

  const submit = async () => {
    setErrors({});
    try {
      await save.mutateAsync({ id: run?.id, body: form });
      toast.success(run ? "Workshop saved" : "Workshop created");
      if (!run) onClose();
    } catch (e) {
      setErrors(errFields(e));
      toast.error(errMessage(e));
    }
  };

  return (
    <Card className="p-5 mb-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-bold font-rajdhani uppercase tracking-widest text-[#f0f0f0]">
          {run ? "Edit workshop" : "New workshop"}
        </h2>
        <button type="button" onClick={onClose} className="text-[#a0a0a0] hover:text-white" aria-label="Close editor"><X size={18} /></button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 mb-6">
        <Field label="Title" htmlFor="zrm-title" error={errors.title}>
          <input id="zrm-title" className={inputCls} maxLength={150} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Subtitle (optional)" htmlFor="zrm-subtitle">
          <input id="zrm-subtitle" className={inputCls} maxLength={300} value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
        </Field>
      </div>
      {errors.days && <p className="mb-4 text-xs text-red-400">{errors.days}</p>}

      <div className="grid gap-5">
        {form.days.map((d, i) => {
          const n = i + 1;
          const k = (f: string) => errors[`days.${n}.${f}`];
          const savedDay = run?.days.find((x) => x.dayNumber === n);
          return (
            <section key={n} className="rounded-xl border border-[#2a2a2a] bg-[#141414] p-4">
              <h3 className="text-sm font-bold font-rajdhani uppercase tracking-widest text-[#dc2626] mb-3">Day {n}</h3>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Day title" htmlFor={`d${n}-title`}>
                  <input id={`d${n}-title`} className={inputCls} maxLength={150} value={d.title} onChange={(e) => setDay(i, { title: e.target.value })} />
                </Field>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Date (IST)" htmlFor={`d${n}-date`} error={k("date")}>
                    <input id={`d${n}-date`} type="date" className={`${inputCls} px-2`} value={d.date} onChange={(e) => setDay(i, { date: e.target.value })} />
                  </Field>
                  <Field label="Starts" htmlFor={`d${n}-start`} error={k("startTime")}>
                    <input id={`d${n}-start`} type="time" className={`${inputCls} px-2`} value={d.startTime} onChange={(e) => setDay(i, { startTime: e.target.value })} />
                  </Field>
                  <Field label="Ends" htmlFor={`d${n}-end`} error={k("endTime")}>
                    <input id={`d${n}-end`} type="time" className={`${inputCls} px-2`} value={d.endTime} onChange={(e) => setDay(i, { endTime: e.target.value })} />
                  </Field>
                </div>
                <div className="md:col-span-2">
                  <Field label="Description (optional)" htmlFor={`d${n}-desc`}>
                    <textarea id={`d${n}-desc`} rows={2} maxLength={1000} className={`${inputCls} h-auto py-2`} value={d.description} onChange={(e) => setDay(i, { description: e.target.value })} />
                  </Field>
                </div>
                <Field label="Zoom join link" htmlFor={`d${n}-zoom`} error={k("zoomJoinUrl")}>
                  <input id={`d${n}-zoom`} className={inputCls} placeholder="https://zoom.us/j/…" value={d.zoomJoinUrl} onChange={(e) => setDay(i, { zoomJoinUrl: e.target.value })} />
                </Field>
                <Field label="Zoom recording link (for “No”)" htmlFor={`d${n}-zrec`} error={k("zoomRecordingUrl")}>
                  <input id={`d${n}-zrec`} className={inputCls} placeholder="https://zoom.us/rec/…" value={d.zoomRecordingUrl} onChange={(e) => setDay(i, { zoomRecordingUrl: e.target.value })} />
                </Field>
                <div className="md:col-span-2">
                  <span className={labelCls}>Recording played on the site (for “Yes”)</span>
                  <div className="flex items-center gap-3 flex-wrap">
                    <UploadButton
                      label={d.recordingEmbedUrl ? "Replace recording" : "Upload recording"}
                      title={`${form.title} – Day ${n} recording`}
                      onUploaded={(v) => setDay(i, { recordingBunnyId: v.videoId, recordingEmbedUrl: v.embedUrl })}
                    />
                    {d.recordingEmbedUrl && (
                      <>
                        <a href={d.recordingEmbedUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-green-400 hover:underline">
                          <Video size={12} /> Recording attached
                        </a>
                        <button type="button" className="text-xs text-[#a0a0a0] hover:text-red-400" onClick={() => setDay(i, { recordingBunnyId: null, recordingEmbedUrl: null })}>
                          Remove
                        </button>
                      </>
                    )}
                    {k("recordingEmbedUrl") && <p className="text-xs text-red-400">{k("recordingEmbedUrl")}</p>}
                  </div>
                  <p className="mt-1 text-[11px] text-[#808080]">Save the workshop after uploading so people can watch it.</p>
                </div>
                <div className="md:col-span-2">
                  <TaskListEditor
                    dayNumber={n}
                    tasks={d.tasks}
                    errors={errors}
                    onChange={(tasks) => setDay(i, { tasks })}
                  />
                </div>
              </div>
              {savedDay ? (
                <BonusVideos day={savedDay} />
              ) : (
                <p className="mt-4 text-xs text-[#808080]">Save the workshop first, then add bonus videos for this day.</p>
              )}
            </section>
          );
        })}
      </div>

      <div className="mt-5 flex gap-3">
        <button type="button" className={primaryCls} disabled={save.isPending} onClick={submit}>
          {save.isPending && <Loader2 size={14} className="animate-spin" />} {run ? "Save changes" : "Create workshop"}
        </button>
        <button type="button" className={btnCls + " h-10"} onClick={onClose}>Cancel</button>
      </div>
    </Card>
  );
}

// ── Tasks (per day) ──────────────────────────────────────────────────────────

const MAX_TASKS = 30;

/** The day's task list, shown under the recording to people who said Yes. Read-only for them. */
function TaskListEditor({ dayNumber, tasks, errors, onChange }: {
  dayNumber: number;
  tasks: Array<{ title: string; detail: string }>;
  errors: Record<string, string>;
  onChange: (tasks: Array<{ title: string; detail: string }>) => void;
}) {
  const set = (j: number, patch: Partial<{ title: string; detail: string }>) =>
    onChange(tasks.map((t, k) => (k === j ? { ...t, ...patch } : t)));
  const move = (j: number, by: number) => {
    const next = [...tasks];
    const [t] = next.splice(j, 1);
    next.splice(j + by, 0, t);
    onChange(next);
  };
  return (
    <div className="rounded-lg border border-[#2a2a2a] p-3">
      <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
        <span className={labelCls + " mb-0 inline-flex items-center gap-1.5"}>
          <ListChecks size={13} aria-hidden /> Tasks — shown under the recording to people who said “Yes”
        </span>
        <span className="text-[11px] text-[#808080]">{tasks.length} {tasks.length === 1 ? "task" : "tasks"}</span>
      </div>
      {tasks.length === 0 && <p className="text-xs text-[#808080] mb-2">No tasks for this day yet.</p>}
      <ol className="grid gap-2">
        {tasks.map((t, j) => {
          const err = errors[`days.${dayNumber}.tasks.${j + 1}`];
          return (
            <li key={j} className="rounded-lg bg-[#1a1a1a] border border-[#2a2a2a] p-2">
              <div className="flex items-start gap-2">
                <span className="mt-2.5 w-6 shrink-0 text-right text-xs font-bold text-[#a0a0a0]">{j + 1}.</span>
                <div className="flex-1 grid gap-2 min-w-0">
                  <input
                    aria-label={`Day ${dayNumber} task ${j + 1} title`}
                    placeholder="Task, e.g. Post one reel about your product"
                    maxLength={200}
                    className={`${inputCls} h-10`}
                    value={t.title}
                    onChange={(e) => set(j, { title: e.target.value })}
                  />
                  <textarea
                    aria-label={`Day ${dayNumber} task ${j + 1} details`}
                    placeholder="Details (optional)"
                    maxLength={1000}
                    rows={2}
                    className={`${inputCls} h-auto py-2 text-sm`}
                    value={t.detail}
                    onChange={(e) => set(j, { detail: e.target.value })}
                  />
                  {err && <p className="text-xs text-red-400" role="alert">{err}</p>}
                </div>
                <div className="flex flex-col gap-1">
                  <button type="button" className="text-[#a0a0a0] hover:text-white disabled:opacity-30" disabled={j === 0}
                    aria-label={`Move task ${j + 1} up`} onClick={() => move(j, -1)}><ArrowUp size={14} /></button>
                  <button type="button" className="text-[#a0a0a0] hover:text-white disabled:opacity-30" disabled={j === tasks.length - 1}
                    aria-label={`Move task ${j + 1} down`} onClick={() => move(j, 1)}><ArrowDown size={14} /></button>
                  <button type="button" className="text-[#a0a0a0] hover:text-red-400"
                    aria-label={`Remove task ${j + 1}`} onClick={() => onChange(tasks.filter((_, k) => k !== j))}><Trash2 size={14} /></button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {errors[`days.${dayNumber}.tasks`] && <p className="mt-2 text-xs text-red-400">{errors[`days.${dayNumber}.tasks`]}</p>}
      <button
        type="button"
        className={btnCls + " mt-2"}
        disabled={tasks.length >= MAX_TASKS}
        onClick={() => onChange([...tasks, { title: "", detail: "" }])}
      >
        <Plus size={13} /> Add task
      </button>
      <p className="mt-1 text-[11px] text-[#808080]">People only read these; there is nothing to submit. Save the workshop to publish changes.</p>
    </div>
  );
}

// ── Bonus videos (per day) ───────────────────────────────────────────────────

function BonusVideos({ day }: { day: ZrmDay }) {
  const add = useAddZrmBonus();
  const update = useUpdateZrmBonus();
  const del = useDeleteZrmBonus();
  const reorder = useReorderZrmBonus();
  const [newTitle, setNewTitle] = useState("");
  const [items, setItems] = useState<ZrmBonusVideo[]>(day.bonusVideos);
  const [isDirty, setIsDirty] = useState(false);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const dragIdx = useRef<number | null>(null);
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => { setItems(day.bonusVideos); setIsDirty(false); }, [day.bonusVideos]);

  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setItems(next);
    setIsDirty(true);
    dragIdx.current = null;
    setDragOver(null);
  };

  const run = async (p: Promise<unknown>, done: string) => {
    try { await p; toast.success(done); } catch (e) { toast.error(errMessage(e)); }
  };

  return (
    <div className="mt-5 border-t border-[#2a2a2a] pt-4">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
        <span className={labelCls + " mb-0"}>Bonus videos — shown only to people marked “Attended”</span>
        {isDirty && (
          <button type="button" className={btnCls} disabled={reorder.isPending}
            onClick={() => run(reorder.mutateAsync({ dayId: day.id, ids: items.map((i) => i.id) }), "Order saved")}>
            Save Order
          </button>
        )}
      </div>
      {items.length === 0 && <p className="text-xs text-[#808080] mb-3">No bonus videos yet.</p>}
      <ul className="grid gap-2 mb-3">
        {items.map((b, idx) => (
          <li
            key={b.id}
            draggable
            onDragStart={() => { dragIdx.current = idx; }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(idx); }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(e) => onDrop(e, idx)}
            className={`flex items-center gap-2 rounded-lg border bg-[#1a1a1a] px-3 py-2 ${dragOver === idx ? "border-[#dc2626]" : "border-[#2a2a2a]"}`}
          >
            <GripVertical size={14} className="text-[#606060] cursor-grab" aria-hidden />
            {editing?.id === b.id ? (
              <>
                <input aria-label="Bonus video title" className={`${inputCls} h-9 flex-1`} maxLength={150} value={editing.title}
                  onChange={(e) => setEditing({ id: b.id, title: e.target.value })} />
                <button type="button" className={btnCls} disabled={!editing.title.trim() || update.isPending}
                  onClick={async () => {
                    await run(update.mutateAsync({ dayId: day.id, videoId: b.id, body: { title: editing.title.trim(), embedUrl: b.embedUrl, bunnyVideoId: b.bunnyVideoId, thumbnailUrl: b.thumbnailUrl } }), "Saved");
                    setEditing(null);
                  }}>Save</button>
                <button type="button" className="text-[#a0a0a0] hover:text-white" aria-label="Cancel" onClick={() => setEditing(null)}><X size={14} /></button>
              </>
            ) : (
              <>
                <span className="flex-1 text-sm text-[#f0f0f0] break-words">{b.title}</span>
                <a href={b.embedUrl} target="_blank" rel="noopener noreferrer" className="text-[#a0a0a0] hover:text-white" aria-label={`Open ${b.title}`}><ExternalLink size={14} /></a>
                <button type="button" className="text-[#a0a0a0] hover:text-white" aria-label={`Rename ${b.title}`} onClick={() => setEditing({ id: b.id, title: b.title })}><Pencil size={14} /></button>
                <button type="button" className="text-[#a0a0a0] hover:text-red-400" aria-label={`Delete ${b.title}`}
                  onClick={() => { if (confirm(`Delete bonus video “${b.title}”?`)) void run(del.mutateAsync({ dayId: day.id, videoId: b.id }), "Deleted"); }}>
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 flex-wrap">
        <input aria-label={`New Day ${day.dayNumber} bonus video title`} placeholder="Bonus video title" maxLength={150}
          className={`${inputCls} h-9 md:w-72`} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
        <UploadButton
          label="Upload bonus video"
          title={newTitle.trim()}
          disabled={!newTitle.trim() || add.isPending}
          onUploaded={async (v) => {
            await run(add.mutateAsync({ dayId: day.id, body: { title: newTitle.trim(), embedUrl: v.embedUrl, bunnyVideoId: v.videoId } }), "Bonus video added");
            setNewTitle("");
          }}
        />
      </div>
      {!newTitle.trim() && <p className="mt-1 text-[11px] text-[#808080]">Type a title, then upload the video.</p>}
    </div>
  );
}

// ── 3-day completion bonus (ZRM-wide) ───────────────────────────────────────

function CompletionBonusCard() {
  const { data, isLoading } = useZrmCompletionBonus();
  const add = useAddZrmCompletionBonus();
  const update = useUpdateZrmCompletionBonus();
  const del = useDeleteZrmCompletionBonus();
  const reorder = useReorderZrmCompletionBonus();
  const [newTitle, setNewTitle] = useState("");
  const [items, setItems] = useState<ZrmBonusVideo[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const dragIdx = useRef<number | null>(null);
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => { setItems(data ?? []); setIsDirty(false); }, [data]);

  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setItems(next);
    setIsDirty(true);
    dragIdx.current = null;
    setDragOver(null);
  };

  const run = async (p: Promise<unknown>, done: string) => {
    try { await p; toast.success(done); } catch (e) { toast.error(errMessage(e)); }
  };

  return (
    <Card className="mb-5 p-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className={labelCls + " mb-0"}>3-day completion bonus</p>
        {isDirty && (
          <button type="button" className={btnCls} disabled={reorder.isPending}
            onClick={() => run(reorder.mutateAsync(items.map((i) => i.id)), "Order saved")}>
            Save Order
          </button>
        )}
      </div>
      <p className="mt-1 mb-3 text-[12px] text-[#a0a0a0]">
        Unlocked only for people who attended all 3 days — answered “Yes, I attended” or were marked Attended on Day 1, 2 and 3.
        Applies to every workshop run. Everyone else sees only how many bonus videos are waiting.
      </p>
      {isLoading ? <LoadingRow /> : items.length === 0 && <p className="text-xs text-[#808080] mb-3">No completion bonus videos yet.</p>}
      <ul className="grid gap-2 mb-3">
        {items.map((b, idx) => (
          <li
            key={b.id}
            draggable
            onDragStart={() => { dragIdx.current = idx; }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(idx); }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(e) => onDrop(e, idx)}
            className={`flex items-center gap-2 rounded-lg border bg-[#1a1a1a] px-3 py-2 ${dragOver === idx ? "border-[#dc2626]" : "border-[#2a2a2a]"}`}
          >
            <GripVertical size={14} className="text-[#606060] cursor-grab" aria-hidden />
            {editing?.id === b.id ? (
              <>
                <input aria-label="Completion bonus video title" className={`${inputCls} h-9 flex-1`} maxLength={150} value={editing.title}
                  onChange={(e) => setEditing({ id: b.id, title: e.target.value })} />
                <button type="button" className={btnCls} disabled={!editing.title.trim() || update.isPending}
                  onClick={async () => {
                    await run(update.mutateAsync({ videoId: b.id, body: { title: editing.title.trim(), embedUrl: b.embedUrl, bunnyVideoId: b.bunnyVideoId, thumbnailUrl: b.thumbnailUrl } }), "Saved");
                    setEditing(null);
                  }}>Save</button>
                <button type="button" className="text-[#a0a0a0] hover:text-white" aria-label="Cancel" onClick={() => setEditing(null)}><X size={14} /></button>
              </>
            ) : (
              <>
                <span className="flex-1 text-sm text-[#f0f0f0] break-words">{b.title}</span>
                <a href={b.embedUrl} target="_blank" rel="noopener noreferrer" className="text-[#a0a0a0] hover:text-white" aria-label={`Open ${b.title}`}><ExternalLink size={14} /></a>
                <button type="button" className="text-[#a0a0a0] hover:text-white" aria-label={`Rename ${b.title}`} onClick={() => setEditing({ id: b.id, title: b.title })}><Pencil size={14} /></button>
                <button type="button" className="text-[#a0a0a0] hover:text-red-400" aria-label={`Delete ${b.title}`}
                  onClick={() => { if (confirm(`Delete completion bonus video “${b.title}”?`)) void run(del.mutateAsync(b.id), "Deleted"); }}>
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 flex-wrap">
        <input aria-label="New completion bonus video title" placeholder="Bonus video title" maxLength={150}
          className={`${inputCls} h-9 md:w-72`} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
        <UploadButton
          label="Upload bonus video"
          title={newTitle.trim()}
          disabled={!newTitle.trim() || add.isPending}
          onUploaded={async (v) => {
            await run(add.mutateAsync({ title: newTitle.trim(), embedUrl: v.embedUrl, bunnyVideoId: v.videoId }), "Bonus video added");
            setNewTitle("");
          }}
        />
      </div>
      {!newTitle.trim() && <p className="mt-1 text-[11px] text-[#808080]">Type a title, then upload the video.</p>}
    </Card>
  );
}

// ── Runs tab ─────────────────────────────────────────────────────────────────

function RunsTab() {
  const { data: runs, isLoading, isError, refetch } = useZrmRuns();
  const setLive = useSetZrmRunLive();
  const del = useDeleteZrmRun();
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const editingRun = runs?.find((r) => r.id === editingId) ?? null;

  return (
    <>
      {editingId ? (
        <RunEditor key={editingId} run={editingId === "new" ? null : editingRun} onClose={() => setEditingId(null)} />
      ) : (
        <div className="mb-4">
          <button type="button" className={primaryCls} onClick={() => setEditingId("new")}><Plus size={14} /> New workshop</button>
        </div>
      )}
      <Card>
        {isLoading ? <LoadingRow /> : isError ? <ErrorState onRetry={() => refetch()} /> : !runs?.length ? (
          <EmptyState text="No workshop yet. Create one, then make it live to show it on /home." />
        ) : (
          <ul>
            {runs.map((r) => (
              <li key={r.id} className="border-b border-[#222] last:border-0 p-4 flex flex-wrap gap-4 items-start justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[#f0f0f0] font-semibold break-words">{r.title}</span>
                    {r.isLive && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#dc2626]/15 text-[#ff6b6b] text-[11px] font-bold px-2 py-0.5">
                        <Radio size={11} /> LIVE ON /home
                      </span>
                    )}
                  </div>
                  {r.subtitle && <p className="text-xs text-[#a0a0a0] mt-0.5">{r.subtitle}</p>}
                  <ul className="mt-2 grid gap-0.5 text-xs text-[#a0a0a0]">
                    {r.days.map((d) => (
                      <li key={d.id}>
                        <span className="text-[#f0f0f0]">Day {d.dayNumber}:</span> {dayWhen(d)}
                        {!d.zoomJoinUrl && <span className="text-amber-400"> · no Zoom link</span>}
                        {!d.recordingEmbedUrl && <span className="text-[#808080]"> · no recording yet</span>}
                        {d.tasks?.length > 0 && <span> · {d.tasks.length} {d.tasks.length === 1 ? "task" : "tasks"}</span>}
                        {d.bonusVideos.length > 0 && <span> · {d.bonusVideos.length} bonus</span>}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-[#808080]">{r.people} {r.people === 1 ? "person has" : "people have"} answered or been marked.</p>
                </div>
                <div className="flex gap-2 flex-wrap">
                  <button type="button" className={btnCls} onClick={() => setEditingId(r.id)}><Pencil size={13} /> Edit</button>
                  <button type="button" className={btnCls} disabled={setLive.isPending}
                    onClick={async () => {
                      if (!r.isLive && !confirm(`Show “${r.title}” on /home? Any other live workshop is taken down.`)) return;
                      try { await setLive.mutateAsync({ id: r.id, live: !r.isLive }); toast.success(r.isLive ? "Taken down from /home" : "Now live on /home"); }
                      catch (e) { toast.error(errMessage(e)); }
                    }}>
                    <Radio size={13} /> {r.isLive ? "Take down" : "Make live"}
                  </button>
                  <button type="button" className={btnCls} disabled={del.isPending || r.people > 0}
                    title={r.people > 0 ? "People have answers here, so it cannot be deleted" : undefined}
                    onClick={async () => {
                      if (!confirm(`Delete “${r.title}”? This cannot be undone.`)) return;
                      try { await del.mutateAsync(r.id); if (editingId === r.id) setEditingId(null); toast.success("Deleted"); }
                      catch (e) { toast.error(errMessage(e)); }
                    }}>
                    <Trash2 size={13} /> Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

// ── Attendance tab ───────────────────────────────────────────────────────────

const ANSWER_LABEL = { yes: "Yes", no: "No" } as const;

function AttendanceTab() {
  const { data: runs, isLoading: runsLoading } = useZrmRuns();
  const [runId, setRunId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState<"all" | "answered">("answered");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const mark = useMarkZrmAttendance();

  useEffect(() => {
    if (!runId && runs?.length) setRunId((runs.find((r) => r.isLive) ?? runs[0]).id);
  }, [runs, runId]);
  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);
  useEffect(() => { setSelected(new Set()); }, [runId, search, only, page]);

  const run = runs?.find((r) => r.id === runId) ?? null;
  const { data, isLoading, isError, refetch, isFetching } = useZrmAttendance(runId, { search: search || undefined, page, limit: LIMIT, only });
  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? 0;
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.phone));
  const days = useMemo(() => [...(run?.days ?? [])].sort((a, b) => a.dayNumber - b.dayNumber), [run]);

  const setMark = async (dayId: string, phones: string[], verified: boolean) => {
    try {
      await mark.mutateAsync({ dayId, phones, verified });
      if (phones.length > 1) toast.success(`${verified ? "Marked" : "Unmarked"} ${phones.length} people`);
    } catch (e) { toast.error(errMessage(e)); }
  };

  if (runsLoading) return <Card><LoadingRow /></Card>;
  if (!runs?.length) return <Card><EmptyState text="Create a workshop first." /></Card>;

  return (
    <>
      <div className="flex flex-wrap gap-3 items-end mb-4">
        <div>
          <label htmlFor="zrm-run" className={labelCls}>Workshop</label>
          <select id="zrm-run" className={`${inputCls} h-10 md:w-72`} value={runId ?? ""} onChange={(e) => { setRunId(e.target.value); setPage(1); }}>
            {runs.map((r) => <option key={r.id} value={r.id}>{r.title}{r.isLive ? " (live)" : ""}</option>)}
          </select>
        </div>
        <div className="relative md:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#606060]" aria-hidden />
          <input value={searchInput} maxLength={100} onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search name, email, phone, place" aria-label="Search people"
            className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 pl-9 pr-3 text-[13px] text-white outline-none focus:border-[#dc2626]" />
        </div>
        <FilterTabs
          options={[{ key: "answered", label: "Answered or marked" }, { key: "all", label: "Everyone signed in" }]}
          value={only}
          onChange={(k) => { setOnly(k as "all" | "answered"); setPage(1); }}
        />
      </div>

      {selected.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#2a2a2a] bg-[#181818] px-3 py-2 text-sm text-[#f0f0f0]">
          <span>{selected.size} selected</span>
          {days.map((d) => (
            <span key={d.id} className="flex gap-1">
              <button type="button" className={btnCls} disabled={mark.isPending} onClick={() => setMark(d.id, [...selected], true)}>
                <CheckCircle2 size={13} /> Day {d.dayNumber} attended
              </button>
              <button type="button" className={btnCls} disabled={mark.isPending} onClick={() => setMark(d.id, [...selected], false)}>
                Unmark
              </button>
            </span>
          ))}
        </div>
      )}

      <Card className={isFetching && !isLoading ? "opacity-70 transition-opacity" : undefined}>
        {isLoading ? <LoadingRow /> : isError ? <ErrorState onRetry={() => refetch()} /> : rows.length === 0 ? (
          <EmptyState text={search ? "No one matches this search." : only === "answered" ? "No one has answered yet." : "No one has signed in yet."} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] font-bold uppercase tracking-widest text-[#f0f0f0] font-rajdhani border-b border-[#2a2a2a]">
                    <th className="px-4 py-3 w-10">
                      <input type="checkbox" aria-label="Select all on this page" checked={allSelected}
                        onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.phone)))} />
                    </th>
                    <th className="px-4 py-3">Name</th>
                    {days.map((d) => <th key={d.id} className="px-4 py-3 whitespace-nowrap">Day {d.dayNumber}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.phone} className="border-b border-[#222] last:border-0 hover:bg-[#1f1f1f]">
                      <td className="px-4 py-3">
                        <input type="checkbox" aria-label={`Select ${r.fullName}`} checked={selected.has(r.phone)}
                          onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(r.phone)) n.delete(r.phone); else n.add(r.phone); return n; })} />
                      </td>
                      <td className="px-4 py-3 min-w-[170px]">
                        <span className="block text-[#f0f0f0] font-medium break-words">{r.fullName}</span>
                        <span className="block text-[11px] text-[#a0a0a0]">{r.phone}{r.city ? ` · ${r.city}` : ""}</span>
                      </td>
                      {r.days.map((d) => (
                        <td key={d.dayId} className="px-4 py-3 whitespace-nowrap">
                          <span className="block text-[11px] text-[#a0a0a0]">
                            {d.answer ? `Said ${ANSWER_LABEL[d.answer]}` : d.completed ? "Completed" : "Not answered"}
                          </span>
                          <label className="mt-1 inline-flex items-center gap-1.5 text-[12px] text-[#f0f0f0] cursor-pointer">
                            <input type="checkbox" checked={d.verified} disabled={mark.isPending}
                              onChange={() => setMark(d.dayId, [r.phone], !d.verified)} />
                            Attended
                          </label>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} limit={LIMIT} total={total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

// ── The course that sells the workshop ───────────────────────────────────────

function CourseLinkCard() {
  const { data: settings, isLoading } = useZrmSettings();
  const { data: coursesRes, isLoading: coursesLoading } = useListVodCourses({ limit: 200 });
  const save = useSaveZrmSettings();
  const courses: Array<{ id: string; title: string; price?: string | number | null }> = (coursesRes as any)?.data ?? [];
  const [choice, setChoice] = useState<string>("");
  useEffect(() => { setChoice(settings?.courseId ?? ""); }, [settings?.courseId]);
  const dirty = (settings?.courseId ?? "") !== choice;
  const price = (p: unknown) => (p != null && Number(p) > 0 ? ` — ₹${Number(p).toLocaleString("en-IN")}` : " — free");

  return (
    <Card className="mb-5 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[240px]">
          <label htmlFor="zrm-course" className={labelCls}>Course that sells this workshop</label>
          <select id="zrm-course" className={inputCls} value={choice} disabled={isLoading || coursesLoading}
            onChange={(e) => setChoice(e.target.value)}>
            <option value="">None (workshop not for sale)</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}{price(c.price)}</option>)}
          </select>
        </div>
        <button type="button" className={btnCls} disabled={!dirty || save.isPending}
          onClick={async () => {
            try { await save.mutateAsync(choice || null); toast.success("Saved"); } catch (e) { toast.error(errMessage(e)); }
          }}>
          {save.isPending ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} Save
        </button>
      </div>
      <p className="mt-2 text-[12px] text-[#a0a0a0]">
        Members who open this course see the live workshop below. Before paying they see the days and dates, locked;
        after paying the course price (e.g. ₹499) the Zoom links, recordings and bonus videos open. Create the course in
        Courses first (set its price and turn on Razorpay), then choose it here.
      </p>
    </Card>
  );
}

// ── The page before paying: preview video and member quotes ─────────────────

type QuoteRow = { name: string; business: string; quote: string };
const blankQuote = (): QuoteRow => ({ name: "", business: "", quote: "" });

function SalesPageCard() {
  const { data: settings, isLoading } = useZrmSettings();
  const save = useSaveZrmSalesPage();
  const [video, setVideo] = useState("");
  const [quotes, setQuotes] = useState<QuoteRow[]>([]);
  const [fields, setFields] = useState<Record<string, string>>({});
  const loaded = JSON.stringify([settings?.previewVideoUrl ?? "", settings?.testimonials ?? []]);
  useEffect(() => {
    setVideo(settings?.previewVideoUrl ?? "");
    setQuotes((settings?.testimonials ?? []).map((t) => ({ name: t.name, business: t.business ?? "", quote: t.quote })));
    setFields({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const current = JSON.stringify([video.trim(), quotes.filter((q) => q.name.trim() || q.quote.trim() || q.business.trim())
    .map((q) => ({ name: q.name.trim(), business: q.business.trim() || null, quote: q.quote.trim() }))]);
  const dirty = !isLoading && current !== loaded;
  const set = (i: number, k: keyof QuoteRow, v: string) => setQuotes((qs) => qs.map((q, j) => (j === i ? { ...q, [k]: v } : q)));

  return (
    <Card className="mb-5 p-4">
      <p className={labelCls}>Page before paying</p>
      <p className="mt-1 mb-3 text-[12px] text-[#a0a0a0]">
        Shown to members who have not bought the workshop yet. Leave empty to hide. Only add real quotes from past attendees.
      </p>
      <label htmlFor="zrm-preview" className={labelCls}>Preview video embed link (https)</label>
      <input id="zrm-preview" className={inputCls} placeholder="https://iframe.mediadelivery.net/embed/…" value={video}
        onChange={(e) => setVideo(e.target.value)} />
      {fields.previewVideoUrl && <p className="mt-1 text-[12px] text-red-400">{fields.previewVideoUrl}</p>}

      <div className="mt-4 flex items-center justify-between">
        <p className={labelCls}>{`Testimonials (${quotes.length}/8)`}</p>
        <button type="button" className={btnCls} disabled={quotes.length >= 8} onClick={() => setQuotes((q) => [...q, blankQuote()])}>
          <Plus size={13} /> Add
        </button>
      </div>
      <div className="mt-2 grid gap-3">
        {quotes.map((q, i) => (
          <div key={i} className="rounded-lg border border-[#2a2a2a] p-3 grid gap-2 md:grid-cols-[1fr_1fr_auto]">
            <input aria-label={`Name ${i + 1}`} className={inputCls} placeholder="Name" value={q.name} onChange={(e) => set(i, "name", e.target.value)} />
            <input aria-label={`Business ${i + 1}`} className={inputCls} placeholder="Business, city (optional)" value={q.business} onChange={(e) => set(i, "business", e.target.value)} />
            <button type="button" aria-label={`Remove testimonial ${i + 1}`} className="text-[#a0a0a0] hover:text-red-400 px-2"
              onClick={() => setQuotes((qs) => qs.filter((_, j) => j !== i))}>
              <Trash2 size={15} />
            </button>
            <textarea aria-label={`Quote ${i + 1}`} className={`${inputCls} md:col-span-3 min-h-[64px] py-2`} placeholder="What they said"
              value={q.quote} onChange={(e) => set(i, "quote", e.target.value)} />
            {(fields[`testimonials.${i + 1}.name`] || fields[`testimonials.${i + 1}.quote`]) && (
              <p className="md:col-span-3 text-[12px] text-red-400">{fields[`testimonials.${i + 1}.name`] ?? fields[`testimonials.${i + 1}.quote`]}</p>
            )}
          </div>
        ))}
      </div>
      <div className="mt-3 flex justify-end">
        <button type="button" className={btnCls} disabled={!dirty || save.isPending}
          onClick={async () => {
            const [previewVideoUrl, testimonials] = JSON.parse(current);
            try {
              await save.mutateAsync({ previewVideoUrl: previewVideoUrl || null, testimonials });
              setFields({});
              toast.success("Saved");
            } catch (e) {
              setFields(errFields(e));
              toast.error(errMessage(e));
            }
          }}>
          {save.isPending ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} Save
        </button>
      </div>
    </Card>
  );
}

type ZrmTab = "runs" | "attendance" | "trym";

export default function ZrmWorkshopPage() {
  const [tab, setTab] = useState<ZrmTab>("runs");
  const [openPayment, setOpenPayment] = useState<string | null>(null);
  // ?tab=trym&open=<paymentId> — from the admin bell ("Trym payment needs attention").
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get("tab");
    if (t === "trym" || t === "attendance" || t === "runs") setTab(t);
    const open = q.get("open");
    if (open) setOpenPayment(open);
    if (t || open) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return (
    <DashboardLayout>
      <WorkspaceHeader
        icon={Video}
        title="ZRM Workshop"
        subtitle="The 3-day Zero Rupee Marketing workshop, sold as a course: dates, Zoom links, recordings, bonus videos and attendance."
      />
      <CourseLinkCard />
      <SalesPageCard />
      <CompletionBonusCard />
      <div className="mb-5">
        <FilterTabs
          options={[
            { key: "runs", label: "Workshop & videos" }, { key: "attendance", label: "Attendance" },
            { key: "trym", label: "Trym payments" },
          ]}
          value={tab}
          onChange={(k) => setTab(k as ZrmTab)}
        />
      </div>
      {tab === "runs" ? <RunsTab /> : tab === "attendance" ? <AttendanceTab />
        : <TrymPaymentsTab openId={openPayment} onOpenChange={setOpenPayment} />}
    </DashboardLayout>
  );
}
