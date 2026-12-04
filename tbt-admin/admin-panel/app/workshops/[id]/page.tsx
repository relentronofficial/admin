"use client";

import { useState, useEffect, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft, Loader2, Plus, Trash2, Pencil, X, AlertCircle,
  Video, BookOpen, Users, MessageSquare, ClipboardList,
  CheckCircle2, Clock, ChevronRight, Settings, Workflow,
  GripVertical, BarChart2, Save, BookMarked, PhoneCall, FileText, ChevronDown, Search, Upload,
  Star, BookMarked as Bookmark2, GraduationCap, RefreshCw, CalendarClock,
} from "lucide-react";
import { useCreateBunnyVideo } from "@/lib/hooks/useAdmin";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import {
  useGetWorkshop, useUpdateWorkshop,
  useWorkshopChallenges, useWorkshopLiveCalls,
  useWorkshopAssignments, useWorkshopQA, useWorkshopEnrollments,
  useCreateChallenge, useUpdateChallenge, useDeleteChallenge,
  useCreateEpisode, useUpdateEpisode, useDeleteEpisode,
  useCreateLiveCall, useUpdateLiveCall, useDeleteLiveCall,
  useCreateAssignment, useUpdateAssignment, useDeleteAssignment,
  useReplyQA, useDeleteQAPost, useUpdateEnrollment, useDeleteEnrollment,
  useDeleteQAReply,
  useWorkshopFlow, useAddFlowItem, useUpdateFlowItem, useDeleteFlowItem, useReorderFlowItems,
  useEnrollMembers, useListSubmissions, useReorderChallengeEpisodes,
  useGetLiveCallHostToken,
} from "@/lib/hooks/useTbt";
import { AdminLiveCall } from "@/components/AdminLiveCall";
import { DockedCall, callDock } from "@/components/calls/CallDock";
import { useListMembers } from "@/lib/hooks/useMembers";
import { useLiveCallAdminStatus, useGetAttendance, useSyncEpisodeDurations, useLiveCallAnalytics, useSummarizeLiveCall, useLiveCallRsvps, useListLiveCallResources, useCreateLiveCallResource, useUpdateLiveCallResource, useDeleteLiveCallResource, useReorderLiveCallResources, useGetChapters, useCreateChapter, useDeleteChapter, useReorderChapters, useGetLiveCallFeedbackAdmin, useGenerateCertificates, useListLiveCallTemplates, useCreateLiveCallTemplate, useUpdateLiveCallTemplate, useDeleteLiveCallTemplate, useGenerateNow, type LiveCallTemplate } from "@/lib/hooks/useTbt";
import { useUser } from "@clerk/nextjs";
import { toast } from "react-hot-toast";
import { format } from "date-fns";
import { getAdminSocket } from "@/lib/socket/client";

const TABS = [
  { id: "info", label: "Info & Labels", icon: Settings },
  { id: "flow", label: "Flow", icon: Workflow },
  { id: "challenges", label: "Challenges", icon: BookOpen },
  { id: "live-calls", label: "Live Calls", icon: Video },
  { id: "assignments", label: "Assignments", icon: ClipboardList },
  { id: "qa", label: "Q&A", icon: MessageSquare },
  { id: "enrollments", label: "Enrollments", icon: Users },
];

const EPISODE_TYPES = ["video", "assignment", "offer"];
const LOCK_ICON_TYPES = ["padlock", "lock", "none"];
const COMPLETED_ICON_TYPES = ["checkmark", "tick", "none"];
const ASSIGNMENT_ICON_TYPES = ["document", "clipboard"];
const LIVE_CALL_TYPES = [
  { value: "pre_requisite", label: "Pre-Requisite" },
  { value: "mid_review",    label: "Mid Review"    },
  { value: "celebration",   label: "Celebration"   },
  { value: "custom",        label: "Custom"        },
];

const inputCls = "w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm";
const labelCls = "block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani";
const selectCls = "w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none";

// ── Timestamp helpers ──────────────────────────────────────────────────────────

const parseMmSs = (s: string): number => {
  const parts = s.split(":").map(Number);
  if (parts.length === 3) return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  if (parts.length === 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
  return parseInt(s) || 0;
};

const fmtTimestamp = (sec: number): string => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

// ── Chapter Markers Section ────────────────────────────────────────────────────

function ChapterMarkersSection({ lcId }: { lcId: string }) {
  const { data: serverChapters = [] } = useGetChapters(lcId, true);
  const createChapter = useCreateChapter();
  const deleteChapter = useDeleteChapter();
  const reorderChapters = useReorderChapters();
  const [localChapters, setLocalChapters] = useState<any[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [label, setLabel] = useState("");
  const [timestamp, setTimestamp] = useState("");
  const dragIdx = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  useEffect(() => { setLocalChapters(serverChapters); setIsDirty(false); }, [serverChapters]);

  const handleAdd = async () => {
    if (!label.trim() || !timestamp.trim()) return;
    await createChapter.mutateAsync({ lcid: lcId, label: label.trim(), timestampSeconds: parseMmSs(timestamp) });
    setLabel(""); setTimestamp("");
  };

  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const next = [...localChapters];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalChapters(next);
    setIsDirty(true);
    dragIdx.current = null;
    setDragOver(null);
  };

  return (
    <div className="px-6 pb-5 space-y-3">
      <p className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani pt-1">Chapter Markers</p>
      <div className="flex gap-2">
        <input
          className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white text-sm outline-none focus:border-[#dc2626]"
          placeholder="MM:SS"
          value={timestamp}
          onChange={e => setTimestamp(e.target.value)}
          style={{ width: 80, flex: "0 0 80px" }}
        />
        <input
          className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white text-sm outline-none focus:border-[#dc2626]"
          placeholder="Chapter label…"
          value={label}
          onChange={e => setLabel(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") handleAdd(); }}
        />
        <button
          onClick={handleAdd}
          disabled={!label.trim() || !timestamp.trim() || createChapter.isPending}
          className="h-9 px-4 rounded-lg text-xs font-bold disabled:opacity-40"
          style={{ background: "#dc2626", color: "#fff" }}
        >
          Add
        </button>
      </div>
      {localChapters.length > 0 && (
        <div className="space-y-1">
          {localChapters.map((ch, idx) => (
            <div
              key={ch.id}
              draggable
              onDragStart={() => { dragIdx.current = idx; }}
              onDragOver={e => { e.preventDefault(); setDragOver(idx); }}
              onDrop={e => onDrop(e, idx)}
              onDragLeave={() => setDragOver(null)}
              className="flex items-center gap-2 px-3 py-2 rounded-lg cursor-grab"
              style={{ background: dragOver === idx ? "#2a2a2a" : "#1a1a1a", border: "1px solid #2a2a2a" }}
            >
              <GripVertical size={12} style={{ color: "#444" }} />
              <span className="font-mono text-[11px] font-bold" style={{ color: "#606060" }}>{fmtTimestamp(ch.timestampSeconds)}</span>
              <span className="flex-1 text-sm text-[#f0f0f0] truncate">{ch.label}</span>
              <button
                onClick={() => deleteChapter.mutate({ lcid: lcId, chapterId: ch.id })}
                className="p-1 rounded hover:text-red-400 text-[#777]"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {isDirty && (
            <button
              onClick={() => reorderChapters.mutate({ lcid: lcId, ids: localChapters.map(c => c.id) })}
              disabled={reorderChapters.isPending}
              className="flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg disabled:opacity-40"
              style={{ background: "rgba(34,197,94,0.1)", color: "#22c55e", border: "1px solid rgba(34,197,94,0.2)" }}
            >
              <Save size={11} /> Save Order
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── Feedback Badge + Modal ─────────────────────────────────────────────────────

function FeedbackModal({ data, onClose }: { data: any; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.8)" }} onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl overflow-hidden border" style={{ background: "#141414", borderColor: "#2a2a2a" }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: "#2a2a2a", background: "#1a1a1a" }}>
          <div>
            <p className="font-rajdhani font-bold uppercase tracking-widest text-sm text-[#f0f0f0]">Session Feedback</p>
            <p className="text-xs mt-0.5" style={{ color: "#a0a0a0" }}>
              ★ {data.avgRating.toFixed(1)} · {data.totalResponses} response{data.totalResponses !== 1 ? "s" : ""}
            </p>
          </div>
          <button onClick={onClose} className="text-[#888] hover:text-white"><X size={16} /></button>
        </div>
        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {/* Star breakdown */}
          <div className="space-y-1.5">
            {[5, 4, 3, 2, 1].map(star => {
              const count = data.breakdown[String(star)] ?? 0;
              const pct = data.totalResponses > 0 ? Math.round((count / data.totalResponses) * 100) : 0;
              return (
                <div key={star} className="flex items-center gap-2 text-xs">
                  <span className="w-4 text-right font-bold" style={{ color: "#f59e0b" }}>{star}★</span>
                  <div className="flex-1 rounded-full overflow-hidden h-2" style={{ background: "#2a2a2a" }}>
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "#f59e0b" }} />
                  </div>
                  <span className="w-8 text-right" style={{ color: "#606060" }}>{count}</span>
                </div>
              );
            })}
          </div>
          {/* Comments */}
          {data.comments.length > 0 && (
            <div className="space-y-2 pt-2 border-t" style={{ borderColor: "#2a2a2a" }}>
              <p className="text-[10px] font-bold uppercase tracking-widest font-rajdhani" style={{ color: "#606060" }}>Comments</p>
              {data.comments.map((c: any, i: number) => (
                <div key={i} className="rounded-xl p-3 space-y-1" style={{ background: "#1a1a1a", border: "1px solid #2a2a2a" }}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold" style={{ color: "#a0a0a0" }}>{c.memberName}</span>
                    <span className="text-[10px]" style={{ color: "#f59e0b" }}>{"★".repeat(c.rating)}</span>
                  </div>
                  <p className="text-sm text-[#f0f0f0]">{c.comment}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function FeedbackBadge({ lcId }: { lcId: string }) {
  const { data: fb } = useGetLiveCallFeedbackAdmin(lcId, true);
  const [open, setOpen] = useState(false);
  if (!fb || fb.totalResponses === 0) return null;
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded transition-opacity hover:opacity-80"
        style={{ background: "rgba(245,158,11,0.12)", color: "#f59e0b", border: "1px solid rgba(245,158,11,0.3)" }}
      >
        <Star size={9} fill="currentColor" />
        {fb.avgRating.toFixed(1)} · {fb.totalResponses}
      </button>
      {open && <FeedbackModal data={fb} onClose={() => setOpen(false)} />}
    </>
  );
}

function CertificateButton({ lcId }: { lcId: string }) {
  const [open, setOpen] = useState(false);
  const [minPct, setMinPct] = useState("70");
  const generateCertificates = useGenerateCertificates();

  const handleGenerate = async () => {
    try {
      const result = await generateCertificates.mutateAsync({ lcid: lcId, minAttendancePercent: Number(minPct) || 70 });
      toast.success(`Generated ${result.generated} certificate${result.generated !== 1 ? "s" : ""}${result.errors > 0 ? ` (${result.errors} failed)` : ""}`);
      setOpen(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to generate certificates");
    }
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded transition-opacity hover:opacity-80"
        style={{ background: "rgba(34,197,94,0.1)", color: "#22c55e", border: "1px solid rgba(34,197,94,0.25)" }}
      >
        <GraduationCap size={9} />
        Generate Certificates
      </button>
      {open && (
        <div className="fixed inset-0 bg-black/80 z-[300] flex items-center justify-center">
          <div className="rounded-2xl border p-6 w-72 space-y-4" style={{ background: "#141414", borderColor: "#2a2a2a" }}>
            <p className="font-rajdhani font-bold uppercase tracking-widest text-sm text-white">Generate Certificates</p>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani">Min Attendance %</label>
              <input
                type="number"
                min={0}
                max={100}
                value={minPct}
                onChange={e => setMinPct(e.target.value)}
                className="mt-1 w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm"
              />
              <p className="text-[10px] mt-1" style={{ color: "#606060" }}>Members who attended at least this % will receive a certificate</p>
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setOpen(false)} className="flex-1 py-2 rounded-lg text-sm font-bold border" style={{ borderColor: "#333", color: "#606060" }}>Cancel</button>
              <button
                onClick={handleGenerate}
                disabled={generateCertificates.isPending}
                className="flex-1 py-2 rounded-lg text-sm font-bold disabled:opacity-50"
                style={{ background: "#22c55e", color: "#000" }}
              >
                {generateCertificates.isPending ? "Generating…" : "Generate"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const DAYS_OF_WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function TemplatesSection({ workshopId }: { workshopId: string }) {
  const { data: templates = [], isLoading } = useListLiveCallTemplates(workshopId, true);
  const createTemplate = useCreateLiveCallTemplate();
  const updateTemplate = useUpdateLiveCallTemplate();
  const deleteTemplate = useDeleteLiveCallTemplate();
  const generateNow = useGenerateNow();

  const emptyForm = (): Partial<LiveCallTemplate> => ({
    title: "",
    label: "LIVE CALL:",
    labelColor: "#ff3d8b",
    recurrence: "weekly",
    dayOfWeek: 1,
    timeHour: 10,
    timeMinute: 0,
    durationMinutes: 60,
    liveUrlUnlocksMinutesBefore: 30,
    facilitatorName: "",
    stayTunedMessage: "Stay tuned — the link will unlock before the session begins",
    stayTunedColor: "#00c4cc",
    isActive: true,
    weeksAhead: 4,
  });

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<LiveCallTemplate | null>(null);
  const [form, setForm] = useState<Partial<LiveCallTemplate>>(emptyForm());

  const openCreate = () => { setEditing(null); setForm(emptyForm()); setOpen(true); };
  const openEdit = (t: LiveCallTemplate) => { setEditing(t); setForm({ ...t }); setOpen(true); };

  const handleSave = async () => {
    if (!form.title?.trim()) return toast.error("Title is required");
    try {
      if (editing) {
        await updateTemplate.mutateAsync({ tid: editing.id, workshopId, ...form });
      } else {
        await createTemplate.mutateAsync({ workshopId, ...form });
      }
      setOpen(false);
      toast.success(editing ? "Template updated" : "Template created");
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDelete = async (tid: string) => {
    if (!confirm("Delete this template?")) return;
    try {
      await deleteTemplate.mutateAsync({ tid, workshopId });
      toast.success("Deleted");
    } catch (err: any) { toast.error(err.message || "Failed to delete template"); }
  };

  const handleGenerate = async (t: LiveCallTemplate) => {
    try {
      const res = await generateNow.mutateAsync({ tid: t.id, workshopId });
      toast.success(`Created ${res.created} live call${res.created !== 1 ? "s" : ""} from template`);
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  return (
    <div className="rounded-xl border border-[#2a2a2a] overflow-hidden mb-4" style={{ background: "#181818" }}>
      <div className="flex items-center justify-between px-6 py-3" style={{ borderBottom: "1px solid #1a1a1a" }}>
        <span className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani flex items-center gap-2">
          <CalendarClock size={12} /> Recurring Templates
        </span>
        <button
          onClick={openCreate}
          className="flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded uppercase tracking-widest font-rajdhani"
          style={{ background: "rgba(220,38,38,0.1)", color: "#dc2626", border: "1px solid rgba(220,38,38,0.25)" }}
        >
          <Plus size={10} /> New Template
        </button>
      </div>

      {templates.length === 0 ? (
        <p className="text-center text-xs py-6" style={{ color: "#444" }}>No recurring templates yet.</p>
      ) : (
        <div className="divide-y divide-[#1a1a1a]">
          {templates.map(t => (
            <div key={t.id} className="flex items-center gap-4 px-6 py-3">
              <RefreshCw size={13} style={{ color: t.isActive ? "#22c55e" : "#444", flexShrink: 0 }} />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold truncate" style={{ color: "#f0f0f0" }}>{t.title}</p>
                <p className="text-[10px] mt-0.5" style={{ color: "#606060" }}>
                  {t.recurrence} · {DAYS_OF_WEEK[t.dayOfWeek]} · {String(t.timeHour).padStart(2, "0")}:{String(t.timeMinute).padStart(2, "0")} · {t.weeksAhead}w ahead
                </p>
                {t.lastGeneratedAt && (
                  <p className="text-[10px]" style={{ color: "#444" }}>Last generated: {format(new Date(t.lastGeneratedAt), "dd MMM yyyy")}</p>
                )}
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button
                  onClick={() => handleGenerate(t)}
                  disabled={generateNow.isPending}
                  className="text-[10px] font-bold px-2 py-0.5 rounded disabled:opacity-40"
                  style={{ background: "rgba(99,102,241,0.12)", color: "#818cf8", border: "1px solid rgba(99,102,241,0.3)" }}
                >
                  Generate Now
                </button>
                <button onClick={() => openEdit(t)} className="p-1 rounded hover:bg-[#2a2a2a]"><Pencil size={11} style={{ color: "#606060" }} /></button>
                <button onClick={() => handleDelete(t.id)} className="p-1 rounded hover:bg-[#2a2a2a]"><Trash2 size={11} style={{ color: "#606060" }} /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Template modal */}
      {open && (
        <div className="fixed inset-0 bg-black/80 z-[300] flex items-center justify-center overflow-auto py-8">
          <div className="rounded-2xl border p-6 w-full max-w-lg space-y-4 mx-4" style={{ background: "#141414", borderColor: "#2a2a2a" }}>
            <p className="font-rajdhani font-bold uppercase tracking-widest text-sm text-white">
              {editing ? "Edit Template" : "New Recurring Template"}
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className={labelCls}>Title *</label>
                <input value={form.title ?? ""} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} className={inputCls} placeholder="Weekly Strategy Call" />
              </div>
              <div>
                <label className={labelCls}>Day of Week</label>
                <select value={form.dayOfWeek ?? 1} onChange={e => setForm(f => ({ ...f, dayOfWeek: Number(e.target.value) }))} className={selectCls}>
                  {DAYS_OF_WEEK.map((d, i) => <option key={i} value={i}>{d}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Time (UTC)</label>
                <div className="flex gap-2">
                  <input type="number" min={0} max={23} value={form.timeHour ?? 10} onChange={e => setForm(f => ({ ...f, timeHour: Number(e.target.value) }))} className={inputCls} placeholder="HH" />
                  <input type="number" min={0} max={59} value={form.timeMinute ?? 0} onChange={e => setForm(f => ({ ...f, timeMinute: Number(e.target.value) }))} className={inputCls} placeholder="MM" />
                </div>
              </div>
              <div>
                <label className={labelCls}>Duration (min)</label>
                <input type="number" value={form.durationMinutes ?? 60} onChange={e => setForm(f => ({ ...f, durationMinutes: Number(e.target.value) }))} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Weeks Ahead</label>
                <input type="number" min={1} max={12} value={form.weeksAhead ?? 4} onChange={e => setForm(f => ({ ...f, weeksAhead: Number(e.target.value) }))} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Unlock Before (min)</label>
                <input type="number" value={form.liveUrlUnlocksMinutesBefore ?? 30} onChange={e => setForm(f => ({ ...f, liveUrlUnlocksMinutesBefore: Number(e.target.value) }))} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Facilitator Name</label>
                <input value={form.facilitatorName ?? ""} onChange={e => setForm(f => ({ ...f, facilitatorName: e.target.value }))} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Label</label>
                <input value={form.label ?? "LIVE CALL:"} onChange={e => setForm(f => ({ ...f, label: e.target.value }))} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Label Color</label>
                <div className="flex items-center gap-2 h-11">
                  <input type="color" value={form.labelColor ?? "#ff3d8b"} onChange={e => setForm(f => ({ ...f, labelColor: e.target.value }))} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
                  <span className="text-sm text-[#888] font-mono">{form.labelColor}</span>
                </div>
              </div>
              <div>
                <label className={labelCls}>Recurrence</label>
                <select value={form.recurrence ?? "weekly"} onChange={e => setForm(f => ({ ...f, recurrence: e.target.value }))} className={selectCls}>
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Bi-Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Stay Tuned Color</label>
                <div className="flex items-center gap-2 h-11">
                  <input type="color" value={form.stayTunedColor ?? "#00c4cc"} onChange={e => setForm(f => ({ ...f, stayTunedColor: e.target.value }))} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
                  <span className="text-sm text-[#888] font-mono">{form.stayTunedColor ?? "#00c4cc"}</span>
                </div>
              </div>
              <div className="col-span-2">
                <label className={labelCls}>Stay Tuned Message</label>
                <input value={form.stayTunedMessage ?? ""} onChange={e => setForm(f => ({ ...f, stayTunedMessage: e.target.value }))} className={inputCls} />
              </div>
              <div className="flex items-center gap-3 col-span-2">
                <input type="checkbox" id="tplActive" checked={form.isActive ?? true} onChange={e => setForm(f => ({ ...f, isActive: e.target.checked }))} className="w-4 h-4 accent-red-600" />
                <label htmlFor="tplActive" className="text-sm text-[#a0a0a0]">Active (will generate automatically)</label>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button onClick={() => setOpen(false)} className="flex-1 py-2 rounded-lg text-sm font-bold border" style={{ borderColor: "#333", color: "#606060" }}>Cancel</button>
              <button
                onClick={handleSave}
                disabled={createTemplate.isPending || updateTemplate.isPending}
                className="flex-1 py-2 rounded-lg text-sm font-bold disabled:opacity-50"
                style={{ background: "#dc2626", color: "#fff" }}
              >
                {editing ? "Save Changes" : "Create Template"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AttendanceRow({ lcId }: { lcId: string }) {
  const [open, setOpen] = useState(false);
  const { data: records = [], isLoading } = useGetAttendance(lcId, open);
  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="w-full text-left px-6 py-2 text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-colors"
        style={{ color: "#444", borderTop: "1px solid #1a1a1a" }}
      >
        View Attendance
      </button>
    );
  }
  return (
    <div style={{ borderTop: "1px solid #1a1a1a" }}>
      <div className="px-6 py-3 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-widest font-rajdhani" style={{ color: "#606060" }}>
          Attendance ({records.length})
        </span>
        <button onClick={() => setOpen(false)} className="text-[10px]" style={{ color: "#444" }}>Hide</button>
      </div>
      {isLoading ? (
        <p className="px-6 pb-3 text-xs" style={{ color: "#444" }}>Loading…</p>
      ) : records.length === 0 ? (
        <p className="px-6 pb-3 text-xs" style={{ color: "#444" }}>No attendance records yet.</p>
      ) : (
        <div className="overflow-x-auto px-6 pb-3">
          <table className="w-full text-xs" style={{ color: "#a0a0a0" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid #1a1a1a" }}>
                <th className="text-left py-1 font-rajdhani font-bold uppercase tracking-widest text-[10px]" style={{ color: "#606060" }}>Name</th>
                <th className="text-left py-1 font-rajdhani font-bold uppercase tracking-widest text-[10px]" style={{ color: "#606060" }}>Joined</th>
                <th className="text-left py-1 font-rajdhani font-bold uppercase tracking-widest text-[10px]" style={{ color: "#606060" }}>Left</th>
                <th className="text-left py-1 font-rajdhani font-bold uppercase tracking-widest text-[10px]" style={{ color: "#606060" }}>Duration</th>
              </tr>
            </thead>
            <tbody>
              {(records as any[]).map((r: any) => (
                <tr key={r.id} style={{ borderBottom: "1px solid #111" }}>
                  <td className="py-1">{r.member ? `${r.member.firstName} ${r.member.lastName || ""}`.trim() : r.identity}</td>
                  <td className="py-1">{new Date(r.joinedAt).toLocaleTimeString()}</td>
                  <td className="py-1">{r.leftAt ? new Date(r.leftAt).toLocaleTimeString() : "—"}</td>
                  <td className="py-1">{r.durationSec ? `${Math.round(r.durationSec / 60)}m` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function LiveCallStatusPill({ lcId }: { lcId: string }) {
  const { data } = useLiveCallAdminStatus(lcId);
  if (!data?.isLive) return null;
  return (
    <span className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded animate-pulse" style={{ background: "rgba(220,38,38,0.15)", color: "#dc2626" }}>
      <span className="w-1.5 h-1.5 rounded-full bg-[#dc2626]" />
      LIVE · {data.participantCount}
    </span>
  );
}

function fmtDuration(sec: number | null) {
  if (!sec || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function AnalyticsRow({ lcId, lc }: { lcId: string; lc: any }) {
  const [open, setOpen] = useState(false);
  const summarize = useSummarizeLiveCall();
  const { data, isLoading } = useLiveCallAnalytics(lcId, open);

  const borderTop = "1px solid #1a1a1a";

  return (
    <div style={{ borderTop }}>
      {/* Analytics toggle */}
      {!open ? (
        <button
          onClick={() => setOpen(true)}
          className="w-full text-left px-6 py-2 text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-colors"
          style={{ color: "#444" }}
        >
          View Analytics
        </button>
      ) : (
        <div>
          <div className="px-6 py-3 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-widest font-rajdhani" style={{ color: "#606060" }}>
              Analytics
            </span>
            <button onClick={() => setOpen(false)} className="text-[10px]" style={{ color: "#444" }}>Hide</button>
          </div>
          {isLoading ? (
            <p className="px-6 pb-3 text-xs" style={{ color: "#444" }}>Loading…</p>
          ) : data ? (
            <div className="px-6 pb-4 space-y-3">
              {/* Stats row */}
              <div className="flex gap-6 flex-wrap text-xs" style={{ color: "#a0a0a0" }}>
                <div><span style={{ color: "#606060" }}>Attendees:</span> <span className="font-semibold text-[#f0f0f0]">{data.totalAttendees}</span></div>
                <div><span style={{ color: "#606060" }}>Avg stay:</span> <span className="font-semibold text-[#f0f0f0]">{fmtDuration(data.avgStaySeconds)}</span></div>
                <div><span style={{ color: "#606060" }}>Session length:</span> <span className="font-semibold text-[#f0f0f0]">{fmtDuration(data.sessionDurationSeconds)}</span></div>
                <div><span style={{ color: "#606060" }}>Poll avg votes:</span> <span className="font-semibold text-[#f0f0f0]">{data.pollParticipation}</span></div>
              </div>
              {/* Per-poll breakdown */}
              {data.polls.map((poll, i) => (
                <div key={i} className="rounded-lg p-3 space-y-2" style={{ background: "#111" }}>
                  <p className="text-[11px] font-semibold" style={{ color: "#f0f0f0" }}>{poll.question}</p>
                  {poll.options.map((opt, j) => {
                    const pct = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
                    return (
                      <div key={j}>
                        <div className="flex justify-between text-[10px] mb-0.5" style={{ color: "#a0a0a0" }}>
                          <span>{opt.text}</span>
                          <span>{opt.votes} ({pct}%)</span>
                        </div>
                        <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "#1a1a1a" }}>
                          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "#dc2626" }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {/* AI Summary section */}
      <div style={{ borderTop }}>
        {lc.aiSummary ? (
          <div className="px-6 py-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-widest font-rajdhani" style={{ color: "#606060" }}>AI Summary</span>
              <button
                onClick={() => summarize.mutate(lcId)}
                disabled={summarize.isPending}
                className="text-[10px] font-bold uppercase tracking-widest font-rajdhani disabled:opacity-40"
                style={{ color: "#444" }}
              >
                {summarize.isPending ? "Generating…" : "Regenerate"}
              </button>
            </div>
            <p className="text-xs italic leading-relaxed whitespace-pre-line" style={{ color: "#a0a0a0" }}>{lc.aiSummary}</p>
          </div>
        ) : (
          <button
            onClick={() => summarize.mutate(lcId)}
            disabled={summarize.isPending}
            className="w-full text-left px-6 py-2 text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-colors disabled:opacity-40"
            style={{ color: "#444" }}
          >
            {summarize.isPending ? "Generating AI Summary…" : "Generate AI Summary"}
          </button>
        )}
      </div>
    </div>
  );
}

const RESOURCE_ICONS: Record<string, string> = { link: "🔗", pdf: "📄", video: "🎬" };

function LiveCallResourcesSection({ lcId }: { lcId: string }) {
  const { data: resources = [], isLoading } = useListLiveCallResources(lcId, true);
  const createRes = useCreateLiveCallResource();
  const updateRes = useUpdateLiveCallResource();
  const deleteRes = useDeleteLiveCallResource();
  const reorderRes = useReorderLiveCallResources();
  const [localItems, setLocalItems] = useState<any[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ title: "", url: "", type: "link" });
  const [addForm, setAddForm] = useState({ title: "", url: "", type: "link" });
  const [showAdd, setShowAdd] = useState(false);
  const dragIdx = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  useEffect(() => { setLocalItems(resources); setIsDirty(false); }, [resources]);

  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const next = [...localItems];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalItems(next);
    setIsDirty(true);
    dragIdx.current = null;
    setDragOver(null);
  };

  const labelCls2 = "block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani";
  const inputCls2 = "w-full bg-[#111] border border-[#333] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs";
  const selectCls2 = "bg-[#111] border border-[#333] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs";

  return (
    <div className="px-6 pb-5 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani">Pre-Session Resources</p>
        {isDirty && (
          <button
            onClick={() => reorderRes.mutate({ lcid: lcId, ids: localItems.map(r => r.id) })}
            disabled={reorderRes.isPending}
            className="text-[10px] font-bold uppercase tracking-widest font-rajdhani px-2 py-0.5 rounded disabled:opacity-40"
            style={{ background: "rgba(220,38,38,0.15)", color: "#dc2626", border: "1px solid rgba(220,38,38,0.3)" }}
          >
            {reorderRes.isPending ? "Saving…" : "Save Order"}
          </button>
        )}
      </div>

      {isLoading ? (
        <p className="text-xs text-[#777]">Loading…</p>
      ) : (
        <div className="space-y-2">
          {localItems.map((r, i) => (
            <div
              key={r.id}
              draggable
              onDragStart={() => { dragIdx.current = i; }}
              onDragOver={e => { e.preventDefault(); setDragOver(i); }}
              onDragLeave={() => setDragOver(null)}
              onDrop={e => onDrop(e, i)}
              className="rounded-lg p-2.5 flex gap-2 items-start cursor-grab"
              style={{
                background: dragOver === i ? "#1e1e1e" : "#111",
                border: `1px solid ${dragOver === i ? "#333" : "#1e1e1e"}`,
              }}
            >
              <span className="text-sm mt-0.5 select-none">{RESOURCE_ICONS[r.type] ?? "🔗"}</span>
              {editingId === r.id ? (
                <div className="flex-1 space-y-1.5">
                  <div className="grid grid-cols-[1fr_auto] gap-2">
                    <input value={editForm.title} onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))} className={inputCls2} placeholder="Title" />
                    <select value={editForm.type} onChange={e => setEditForm(f => ({ ...f, type: e.target.value }))} className={selectCls2}>
                      {["link", "pdf", "video"].map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                  <input value={editForm.url} onChange={e => setEditForm(f => ({ ...f, url: e.target.value }))} className={inputCls2} placeholder="URL" />
                  <div className="flex gap-2 justify-end">
                    <button onClick={() => setEditingId(null)} className="text-[10px] text-[#777] hover:text-white">Cancel</button>
                    <button
                      onClick={async () => {
                        await updateRes.mutateAsync({ lcid: lcId, rid: r.id, title: editForm.title, url: editForm.url, type: editForm.type });
                        setEditingId(null);
                      }}
                      className="text-[10px] font-bold text-[#dc2626] hover:text-red-400"
                    >
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-[#f0f0f0] truncate">{r.title}</p>
                  <p className="text-[10px] text-[#777] truncate">{r.url}</p>
                </div>
              )}
              {editingId !== r.id && (
                <div className="flex gap-1 shrink-0">
                  <button onClick={() => { setEditingId(r.id); setEditForm({ title: r.title, url: r.url, type: r.type }); }} className="p-1 text-[#777] hover:text-green-400"><Pencil size={11} /></button>
                  <button onClick={() => deleteRes.mutate({ lcid: lcId, rid: r.id })} className="p-1 text-[#777] hover:text-red-400"><Trash2 size={11} /></button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {showAdd ? (
        <div className="rounded-lg p-3 space-y-2" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <div><label className={labelCls2}>Title</label><input value={addForm.title} onChange={e => setAddForm(f => ({ ...f, title: e.target.value }))} className={inputCls2} placeholder="e.g. Session slides" /></div>
            <div><label className={labelCls2}>Type</label><select value={addForm.type} onChange={e => setAddForm(f => ({ ...f, type: e.target.value }))} className={selectCls2}>{["link", "pdf", "video"].map(t => <option key={t} value={t}>{t}</option>)}</select></div>
          </div>
          <div><label className={labelCls2}>URL</label><input value={addForm.url} onChange={e => setAddForm(f => ({ ...f, url: e.target.value }))} className={inputCls2} placeholder="https://…" /></div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => { setShowAdd(false); setAddForm({ title: "", url: "", type: "link" }); }} className="text-[10px] text-[#777] hover:text-white">Cancel</button>
            <button
              onClick={async () => {
                if (!addForm.title || !addForm.url) return;
                await createRes.mutateAsync({ lcid: lcId, title: addForm.title, url: addForm.url, type: addForm.type });
                setAddForm({ title: "", url: "", type: "link" });
                setShowAdd(false);
              }}
              disabled={createRes.isPending}
              className="text-[10px] font-bold text-[#dc2626] hover:text-red-400 disabled:opacity-40"
            >
              {createRes.isPending ? "Adding…" : "Add Resource"}
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setShowAdd(true)}
          className="text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-colors"
          style={{ color: "#444" }}
        >
          + Add Resource
        </button>
      )}
    </div>
  );
}

function RsvpBadge({ lcId, onClick }: { lcId: string; onClick: () => void }) {
  const { data } = useLiveCallRsvps(lcId, true);
  if (!data || (data.confirmed === 0 && data.declined === 0)) return null;
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest font-rajdhani px-2 py-0.5 rounded transition-colors hover:opacity-80"
      style={{ background: "rgba(34,197,94,0.1)", color: "#22c55e", border: "1px solid rgba(34,197,94,0.25)" }}
    >
      {data.confirmed} confirmed · {data.declined} declined
    </button>
  );
}

export default function WorkshopDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState("info");

  const { user: clerkUser } = useUser();
  const adminName = clerkUser?.fullName || clerkUser?.firstName || "Host";

  const { data: workshopData, isLoading: workshopLoading, refetch: refetchWorkshop } = useGetWorkshop(id);
  const workshop = workshopData?.data;
  const updateWorkshop = useUpdateWorkshop();

  const { data: challengesData, refetch: refetchChallenges } = useWorkshopChallenges(id, activeTab === 'challenges');
  const challenges = (challengesData as any)?.data || [];

  const { data: liveCallsData, refetch: refetchLiveCalls } = useWorkshopLiveCalls(id, activeTab === 'live-calls');
  const liveCalls = (liveCallsData as any)?.data || [];

  const { data: assignmentsData, refetch: refetchAssignments } = useWorkshopAssignments(id, activeTab === 'assignments');
  const assignmentGroups = (assignmentsData as any)?.data || [];

  const [qaPage, setQaPage] = useState(1);
  const { data: qaData, refetch: refetchQA } = useWorkshopQA(id, qaPage, 20, activeTab === 'qa');
  const qaPosts = (qaData as any)?.data || [];
  const qaMeta = (qaData as any)?.meta;

  const { data: enrollmentsData, refetch: refetchEnrollments } = useWorkshopEnrollments(id, activeTab === 'enrollments');
  const enrollments = (enrollmentsData as any)?.data || [];

  const { data: flowData, refetch: refetchFlow } = useWorkshopFlow(id, activeTab === 'flow');
  const flowItems = (flowData as any)?.data || [];

  const createChallenge = useCreateChallenge(id);
  const updateChallenge = useUpdateChallenge(id);
  const deleteChallenge = useDeleteChallenge(id);
  const createEpisode = useCreateEpisode(id);
  const updateEpisode = useUpdateEpisode(id);
  const deleteEpisode = useDeleteEpisode(id);
  const createLiveCall = useCreateLiveCall(id);
  const updateLiveCall = useUpdateLiveCall(id);
  const deleteLiveCall = useDeleteLiveCall(id);
  const createAssignment = useCreateAssignment(id);
  const updateAssignment = useUpdateAssignment(id);
  const deleteAssignment = useDeleteAssignment(id);
  const replyQA = useReplyQA(id);
  const deleteQAPost = useDeleteQAPost(id);
  const deleteQAReply = useDeleteQAReply(id);
  const updateEnrollment = useUpdateEnrollment(id);
  const deleteEnrollment = useDeleteEnrollment(id);
  const addFlowItem = useAddFlowItem(id);
  const updateFlowItem = useUpdateFlowItem(id);
  const deleteFlowItem = useDeleteFlowItem(id);
  const reorderFlowItems = useReorderFlowItems(id);
  const reorderChallengeEpisodes = useReorderChallengeEpisodes(id);
  const enrollMembers = useEnrollMembers(id);
  const syncDurations = useSyncEpisodeDurations();

  // ── Info/Labels tab state ─────────────────────────────────────────────
  const [labelsForm, setLabelsForm] = useState({
    tabChallengesLabel: "Challenges", tabQaLabel: "Q & A", tabAssignmentLabel: "Assignment",
    progressWidgetLabel: "Learning Progress", progressMilestoneCount: 3,
    workshopFlowLabel: "Workshop Flow", backLabel: "Back", backUrl: "/workshops",
  });

  useEffect(() => {
    if (workshop) {
      setLabelsForm({
        tabChallengesLabel: workshop.tabChallengesLabel || "Challenges",
        tabQaLabel: workshop.tabQaLabel || "Q & A",
        tabAssignmentLabel: workshop.tabAssignmentLabel || "Assignment",
        progressWidgetLabel: workshop.progressWidgetLabel || "Learning Progress",
        progressMilestoneCount: workshop.progressMilestoneCount || 3,
        workshopFlowLabel: workshop.workshopFlowLabel || "Workshop Flow",
        backLabel: workshop.backLabel || "Back",
        backUrl: workshop.backUrl || "/workshops",
      });
    }
  }, [workshop]);

  const handleSaveLabels = async () => {
    try {
      await updateWorkshop.mutateAsync({ id, data: labelsForm });
      toast.success("Labels saved");
      refetchWorkshop();
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  // ── Real-time: new access request from member ─────────────────────────
  useEffect(() => {
    let mounted = true;
    getAdminSocket().then((socket) => {
      if (!mounted) return;
      socket.on('admin:workshop_access_request', (data: { workshopId: string; workshopTitle: string }) => {
        if (data.workshopId !== id) return;
        toast.success(`New access request for ${data.workshopTitle}`);
        refetchEnrollments();
      });
    });
    return () => {
      mounted = false;
      getAdminSocket().then((s) => s.off('admin:workshop_access_request'));
    };
  }, [id, refetchEnrollments]);

  // ── Flow tab state ────────────────────────────────────────────────────
  const [localFlowItems, setLocalFlowItems] = useState<any[]>([]);
  const [flowIsDirty, setFlowIsDirty] = useState(false);
  const flowDragIdx = useRef<number | null>(null);
  const [flowDragOver, setFlowDragOver] = useState<number | null>(null);

  useEffect(() => { setLocalFlowItems(flowItems); setFlowIsDirty(false); }, [flowData]);

  const onFlowDragStart = (i: number) => { flowDragIdx.current = i; };
  const onFlowDragOver = (e: React.DragEvent, i: number) => { e.preventDefault(); setFlowDragOver(i); };
  const onFlowDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = flowDragIdx.current;
    if (from === null || from === dropIdx) { setFlowDragOver(null); return; }
    const next = [...localFlowItems];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalFlowItems(next);
    setFlowIsDirty(true);
    flowDragIdx.current = null;
    setFlowDragOver(null);
  };
  const onFlowDragEnd = () => { flowDragIdx.current = null; setFlowDragOver(null); };

  const handleSaveFlowOrder = async () => {
    try {
      await reorderFlowItems.mutateAsync(localFlowItems.map((item: any) => item.id));
      setFlowIsDirty(false);
      toast.success("Flow order saved");
    } catch (err: any) { toast.error(err.message || "Failed to save order"); }
  };

  const [showFlowForm, setShowFlowForm] = useState(false);
  const [editingFlowItem, setEditingFlowItem] = useState<any>(null);
  const [flowForm, setFlowForm] = useState({ type: "custom", label: "", description: "", challengeId: "", liveCallId: "" });
  const [deletingFlowItem, setDeletingFlowItem] = useState<string | null>(null);
  const [showAddItemMenu, setShowAddItemMenu] = useState(false);
  const [flowInlineCreate, setFlowInlineCreate] = useState(false);
  const [flowInlineChallengeData, setFlowInlineChallengeData] = useState({ title: "", numberLabel: "", numberColor: "#dc2626" });
  const [flowInlineLiveCallData, setFlowInlineLiveCallData] = useState({ title: "", scheduledAt: "", label: "LIVE CALL:", labelColor: "#ff3d8b" });

  const openCreateFlow = (type = "custom") => {
    setFlowForm({ type, label: "", description: "", challengeId: "", liveCallId: "" });
    setFlowInlineCreate(false);
    setFlowInlineChallengeData({ title: "", numberLabel: "", numberColor: "#dc2626" });
    setFlowInlineLiveCallData({ title: "", scheduledAt: "", label: "LIVE CALL:", labelColor: "#ff3d8b" });
    setEditingFlowItem(null);
    setShowFlowForm(true);
  };
  const openEditFlow = (item: any) => {
    setFlowForm({ type: item.type, label: item.label || "", description: item.description || "", challengeId: item.challengeId || "", liveCallId: item.liveCallId || "" });
    setFlowInlineCreate(false);
    setEditingFlowItem(item);
    setShowFlowForm(true);
  };

  const handleSaveFlow = async () => {
    if (flowForm.type === "custom" && !flowForm.label) return toast.error("Label is required");
    if (flowForm.type === "challenge_start" && !flowInlineCreate && !flowForm.challengeId) return toast.error("Select a challenge");
    if (flowForm.type === "challenge_start" && flowInlineCreate && !flowInlineChallengeData.title) return toast.error("Challenge title is required");
    if (flowForm.type === "live_call" && !flowInlineCreate && !flowForm.liveCallId) return toast.error("Select a live call");
    if (flowForm.type === "live_call" && flowInlineCreate && !flowInlineLiveCallData.title) return toast.error("Live call title is required");
    if (flowForm.type === "live_call" && flowInlineCreate && !flowInlineLiveCallData.scheduledAt) return toast.error("Scheduled date is required");
    try {
      const data: any = { type: flowForm.type, description: flowForm.description || null };
      if (flowForm.type === "custom") { data.label = flowForm.label; }
      if (flowForm.type === "challenge_start") {
        let challengeId = flowForm.challengeId;
        let challengeLabel: string;
        if (flowInlineCreate) {
          const created = await createChallenge.mutateAsync(flowInlineChallengeData);
          challengeId = (created as any)?.data?.id;
          challengeLabel = flowInlineChallengeData.numberLabel || flowInlineChallengeData.title || "Challenge";
          refetchChallenges();
        } else {
          const ch = challenges.find((c: any) => c.id === challengeId);
          challengeLabel = ch?.numberLabel || ch?.title || "Challenge";
        }
        data.challengeId = challengeId;
        data.label = challengeLabel;
      }
      if (flowForm.type === "live_call") {
        let liveCallId = flowForm.liveCallId;
        let liveCallLabel: string;
        if (flowInlineCreate) {
          const lcData = {
            title: flowInlineLiveCallData.title,
            scheduledAt: new Date(flowInlineLiveCallData.scheduledAt).toISOString(),
            type: "custom",
            label: flowInlineLiveCallData.label,
            labelColor: flowInlineLiveCallData.labelColor,
            stayTunedMessage: "Stay tuned — the link will unlock before the session begins",
            stayTunedColor: "#00c4cc",
            liveUrlUnlocksMinutesBefore: 30,
          };
          const created = await createLiveCall.mutateAsync(lcData);
          liveCallId = (created as any)?.data?.id;
          liveCallLabel = flowInlineLiveCallData.title || "Live Call";
          refetchLiveCalls();
        } else {
          const lc = liveCalls.find((l: any) => l.id === liveCallId);
          liveCallLabel = lc?.title || "Live Call";
        }
        data.liveCallId = liveCallId;
        data.label = liveCallLabel;
      }
      if (editingFlowItem) {
        await updateFlowItem.mutateAsync({ itemId: editingFlowItem.id, data });
        toast.success("Flow item updated");
      } else {
        await addFlowItem.mutateAsync(data);
        toast.success("Flow item added");
      }
      setShowFlowForm(false); refetchFlow();
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDeleteFlow = async (itemId: string) => {
    try { await deleteFlowItem.mutateAsync(itemId); toast.success("Flow item deleted"); setDeletingFlowItem(null); refetchFlow(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  // ── Challenge state ───────────────────────────────────────────────────
  const [showChallengeForm, setShowChallengeForm] = useState(false);
  const [editingChallenge, setEditingChallenge] = useState<any>(null);
  const [challengeForm, setChallengeForm] = useState({ title: "", numberLabel: "", numberColor: "#dc2626", challengeNumber: 1, description: "", type: "watch" });
  const [numberLabelManual, setNumberLabelManual] = useState(false);
  // Quiz data sub-states
  const [quizQuestions, setQuizQuestions] = useState<any[]>([]);
  const [matchingPairs, setMatchingPairs] = useState<any[]>([]);
  const [flashCards, setFlashCards] = useState<any[]>([]);
  const [writtenPrompt, setWrittenPrompt] = useState("");
  const [writtenPlaceholder, setWrittenPlaceholder] = useState("");
  const [expandedChallenge, setExpandedChallenge] = useState<string | null>(null);
  const [deletingChallenge, setDeletingChallenge] = useState<string | null>(null);

  // ── Episode DnD state ─────────────────────────────────────────────────
  const [localEpisodes, setLocalEpisodes] = useState<any[]>([]);
  const [episodesDirty, setEpisodesDirty] = useState(false);
  const epDragIdx = useRef<number | null>(null);
  const [epDragOver, setEpDragOver] = useState<number | null>(null);

  useEffect(() => {
    if (expandedChallenge) {
      const ch = challenges.find((c: any) => c.id === expandedChallenge);
      setLocalEpisodes(ch?.episodes || []);
      setEpisodesDirty(false);
    }
  }, [expandedChallenge, challengesData]);

  const onEpDragStart = (i: number) => { epDragIdx.current = i; };
  const onEpDragOver = (e: React.DragEvent, i: number) => { e.preventDefault(); setEpDragOver(i); };
  const onEpDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = epDragIdx.current;
    if (from === null || from === dropIdx) { setEpDragOver(null); return; }
    const next = [...localEpisodes];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalEpisodes(next);
    setEpisodesDirty(true);
    epDragIdx.current = null;
    setEpDragOver(null);
  };
  const onEpDragEnd = () => { epDragIdx.current = null; setEpDragOver(null); };

  const handleSaveEpisodeOrder = async () => {
    if (!expandedChallenge) return;
    try {
      await reorderChallengeEpisodes.mutateAsync({ challengeId: expandedChallenge, ids: localEpisodes.map((e: any) => e.id) });
      setEpisodesDirty(false);
      toast.success("Episode order saved");
    } catch (err: any) { toast.error(err.message || "Failed to save order"); }
  };

  const mkId = () => Math.random().toString(36).slice(2, 8);

  const resetQuizState = (qd: any, type: string) => {
    if (type === "quiz") {
      setQuizQuestions(qd?.questions ?? [{ id: mkId(), question: "", options: [{ id: "a", text: "", correct: true }, { id: "b", text: "", correct: false }] }]);
    } else { setQuizQuestions([]); }
    if (type === "matching") {
      setMatchingPairs(qd?.pairs ?? [{ id: mkId(), left: "", right: "" }]);
    } else { setMatchingPairs([]); }
    if (type === "flashcard") {
      setFlashCards(qd?.cards ?? [{ id: mkId(), front: "", back: "" }]);
    } else { setFlashCards([]); }
    setWrittenPrompt(type === "written" ? (qd?.prompt ?? "") : "");
    setWrittenPlaceholder(type === "written" ? (qd?.placeholder ?? "") : "");
  };

  const openCreateChallenge = () => {
    const nextNum = challenges.length + 1;
    setChallengeForm({ title: "", numberLabel: `Challenge ${String(nextNum).padStart(2, "0")}:`, numberColor: "#dc2626", challengeNumber: nextNum, description: "", type: "watch" });
    resetQuizState(null, "watch");
    setNumberLabelManual(false);
    setEditingChallenge(null);
    setShowChallengeForm(true);
  };
  const openEditChallenge = (c: any) => {
    const type = c.type || "watch";
    setChallengeForm({ title: c.title, numberLabel: c.numberLabel || "", numberColor: c.numberColor || "#dc2626", challengeNumber: c.challengeNumber || 1, description: c.description || "", type });
    resetQuizState(c.quizData, type);
    setNumberLabelManual(true);
    setEditingChallenge(c);
    setShowChallengeForm(true);
  };

  const buildQuizData = (type: string): any => {
    if (type === "quiz") return { questions: quizQuestions };
    if (type === "written") return { prompt: writtenPrompt, placeholder: writtenPlaceholder || undefined };
    if (type === "matching") return { pairs: matchingPairs };
    if (type === "flashcard") return { cards: flashCards };
    return null;
  };

  const handleSaveChallenge = async () => {
    if (!challengeForm.title) return toast.error("Title is required");
    const quizData = buildQuizData(challengeForm.type);
    const payload = { ...challengeForm, quizData };
    try {
      if (editingChallenge) { await updateChallenge.mutateAsync({ id: editingChallenge.id, data: payload }); toast.success("Challenge updated"); }
      else { await createChallenge.mutateAsync(payload); toast.success("Challenge created"); }
      setShowChallengeForm(false); refetchChallenges();
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDeleteChallenge = async (cid: string) => {
    try { await deleteChallenge.mutateAsync(cid); toast.success("Challenge deleted"); setDeletingChallenge(null); refetchChallenges(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  // ── Episode state ─────────────────────────────────────────────────────
  const [showEpisodeForm, setShowEpisodeForm] = useState(false);
  const [episodeChallengeId, setEpisodeChallengeId] = useState<string>("");
  const [editingEpisode, setEditingEpisode] = useState<any>(null);
  const [episodeForm, setEpisodeForm] = useState({ title: "", type: "video", typeLabel: "", videoUrl: "", bunnyVideoId: "", durationSeconds: "", lockIconType: "padlock", completedIconType: "checkmark" });
  const [deletingEpisode, setDeletingEpisode] = useState<string | null>(null);
  const epVideoInputRef = useRef<HTMLInputElement>(null);
  const [epVideoUploading, setEpVideoUploading] = useState(false);
  const [epUploadProgress, setEpUploadProgress] = useState(0);
  const createBunnyVideo = useCreateBunnyVideo();

  const openCreateEpisode = (challengeId: string) => {
    setEpisodeChallengeId(challengeId);
    setEpisodeForm({ title: "", type: "video", typeLabel: "", videoUrl: "", bunnyVideoId: "", durationSeconds: "", lockIconType: "padlock", completedIconType: "checkmark" });
    setEditingEpisode(null); setShowEpisodeForm(true);
  };
  const openEditEpisode = (ep: any, challengeId: string) => {
    setEpisodeChallengeId(challengeId);
    setEpisodeForm({ title: ep.title, type: ep.type || "video", typeLabel: ep.typeLabel || "", videoUrl: ep.videoUrl || "", bunnyVideoId: ep.bunnyVideoId || "", durationSeconds: ep.durationSeconds != null ? String(ep.durationSeconds) : "", lockIconType: ep.lockIconType || "padlock", completedIconType: ep.completedIconType || "checkmark" });
    setEditingEpisode(ep); setShowEpisodeForm(true);
  };

  const handleSaveEpisode = async () => {
    if (!episodeForm.title) return toast.error("Title is required");
    try {
      const normalizedVideoUrl = episodeForm.videoUrl
        ? episodeForm.videoUrl.replace(/https?:\/\/player\.mediadelivery\.net\/play\/(\d+)\/([\w-]+)/, 'https://iframe.mediadelivery.net/embed/$1/$2')
        : null;
      const epData: any = { title: episodeForm.title, type: episodeForm.type, typeLabel: episodeForm.typeLabel || null, videoUrl: normalizedVideoUrl, lockIconType: episodeForm.lockIconType, completedIconType: episodeForm.completedIconType };
      if (episodeForm.durationSeconds) epData.durationSeconds = Number(episodeForm.durationSeconds);
      if (episodeForm.bunnyVideoId) epData.bunnyVideoId = episodeForm.bunnyVideoId;
      if (editingEpisode) { await updateEpisode.mutateAsync({ id: editingEpisode.id, data: epData }); toast.success("Episode updated"); }
      else { await createEpisode.mutateAsync({ challengeId: episodeChallengeId, data: epData }); toast.success("Episode created"); }
      setShowEpisodeForm(false); refetchChallenges();
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDeleteEpisode = async (epId: string) => {
    try { await deleteEpisode.mutateAsync(epId); toast.success("Episode deleted"); setDeletingEpisode(null); refetchChallenges(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleEpisodeVideoUpload = async (file: File) => {
    try {
      setEpVideoUploading(true);
      setEpUploadProgress(0);
      const titleForUpload = episodeForm.title || file.name;
      const { videoId, tusUploadUrl, tusHeaders, embedUrl } = await createBunnyVideo.mutateAsync({
        title: titleForUpload,
      });
      const { Upload: TusUpload } = await import("tus-js-client");
      await new Promise<void>((resolve, reject) => {
        const upload = new TusUpload(file, {
          endpoint: tusUploadUrl,
          headers: {
            AuthorizationSignature: tusHeaders.AuthorizationSignature,
            AuthorizationExpire: String(tusHeaders.AuthorizationExpire),
            VideoId: tusHeaders.VideoId,
            LibraryId: tusHeaders.LibraryId,
          },
          chunkSize: 5 * 1024 * 1024,
          retryDelays: [0, 3000, 5000, 10000],
          metadata: { filetype: file.type, title: titleForUpload },
          onProgress(bytesUploaded: number, bytesTotal: number) {
            setEpUploadProgress(Math.round((bytesUploaded / bytesTotal) * 100));
          },
          onSuccess() { resolve(); },
          onError(err: any) { reject(err); },
        });
        upload.start();
      });
      setEpisodeForm(f => ({ ...f, videoUrl: embedUrl, bunnyVideoId: videoId }));
      toast.success("Video uploaded to Bunny Stream");
    } catch (e: any) {
      toast.error(e.message || "Upload failed");
    } finally {
      setEpVideoUploading(false);
      setEpUploadProgress(0);
    }
  };

  // ── Live Call state ───────────────────────────────────────────────────
  const [showLiveCallForm, setShowLiveCallForm] = useState(false);
  const [editingLiveCall, setEditingLiveCall] = useState<any>(null);
  const [hostCallCreds, setHostCallCreds] = useState<{ token: string; wsUrl: string; roomName: string; liveCallId: string } | null>(null);
  const getHostToken = useGetLiveCallHostToken();
  const [liveCallForm, setLiveCallForm] = useState({
    title: "", type: "custom", label: "LIVE CALL:", labelColor: "#ff3d8b",
    scheduledAt: "", liveUrl: "", liveUrlUnlocksMinutesBefore: "30",
    recordingUrl: "", recordingLabel: "", prerequisiteNote: "",
    facilitatorName: "", facilitatorTitle: "", facilitatorDescription: "",
    stayTunedMessage: "Stay tuned — the link will unlock before the session begins",
    stayTunedColor: "#00c4cc",
    isWebinar: false,
    waitingRoomEnabled: false,
    passcode: "",
    externalMeetingUrl: "",
    externalMeetingProvider: "",
    prerequisiteChallengeId: "",
    postSessionUnlockChallengeId: "",
  });
  const [deletingLiveCall, setDeletingLiveCall] = useState<string | null>(null);
  const [rsvpModalLcId, setRsvpModalLcId] = useState<string | null>(null);

  const openCreateLiveCall = () => {
    setLiveCallForm({ title: "", type: "custom", label: "LIVE CALL:", labelColor: "#ff3d8b", scheduledAt: "", liveUrl: "", liveUrlUnlocksMinutesBefore: "30", recordingUrl: "", recordingLabel: "", prerequisiteNote: "", facilitatorName: "", facilitatorTitle: "", facilitatorDescription: "", stayTunedMessage: "Stay tuned — the link will unlock before the session begins", stayTunedColor: "#00c4cc", isWebinar: false, waitingRoomEnabled: false, passcode: "", externalMeetingUrl: "", externalMeetingProvider: "", prerequisiteChallengeId: "", postSessionUnlockChallengeId: "" });
    setEditingLiveCall(null); setShowLiveCallForm(true);
  };
  const openEditLiveCall = (lc: any) => {
    setLiveCallForm({ title: lc.title || "", type: lc.type || "custom", label: lc.label || "LIVE CALL:", labelColor: lc.labelColor || "#ff3d8b", scheduledAt: lc.scheduledAt ? new Date(lc.scheduledAt).toISOString().slice(0, 16) : "", liveUrl: lc.liveUrl || "", liveUrlUnlocksMinutesBefore: String(lc.liveUrlUnlocksMinutesBefore ?? 30), recordingUrl: lc.recordingUrl || "", recordingLabel: lc.recordingLabel || "", prerequisiteNote: lc.prerequisiteNote || "", facilitatorName: lc.facilitatorName || "", facilitatorTitle: lc.facilitatorTitle || "", facilitatorDescription: lc.facilitatorDescription || "", stayTunedMessage: lc.stayTunedMessage || "", stayTunedColor: lc.stayTunedColor || "#00c4cc", isWebinar: lc.isWebinar || false, waitingRoomEnabled: lc.waitingRoomEnabled || false, passcode: lc.passcode || "", externalMeetingUrl: lc.externalMeetingUrl || "", externalMeetingProvider: lc.externalMeetingProvider || "", prerequisiteChallengeId: lc.prerequisiteChallengeId || "", postSessionUnlockChallengeId: lc.postSessionUnlockChallengeId || "" });
    setEditingLiveCall(lc); setShowLiveCallForm(true);
  };

  const handleSaveLiveCall = async () => {
    if (!liveCallForm.title) return toast.error("Title is required");
    if (!liveCallForm.scheduledAt) return toast.error("Scheduled date is required");
    try {
      const lcData: any = { title: liveCallForm.title, type: liveCallForm.type, label: liveCallForm.label, labelColor: liveCallForm.labelColor, scheduledAt: new Date(liveCallForm.scheduledAt).toISOString(), liveUrl: liveCallForm.liveUrl || null, liveUrlUnlocksMinutesBefore: Number(liveCallForm.liveUrlUnlocksMinutesBefore) || 30, recordingUrl: liveCallForm.recordingUrl || null, recordingLabel: liveCallForm.recordingLabel || null, prerequisiteNote: liveCallForm.prerequisiteNote || null, facilitatorName: liveCallForm.facilitatorName || null, facilitatorTitle: liveCallForm.facilitatorTitle || null, facilitatorDescription: liveCallForm.facilitatorDescription || null, stayTunedMessage: liveCallForm.stayTunedMessage || null, stayTunedColor: liveCallForm.stayTunedColor, isWebinar: liveCallForm.isWebinar, waitingRoomEnabled: (liveCallForm as any).waitingRoomEnabled || false, passcode: (liveCallForm as any).passcode || null, externalMeetingUrl: liveCallForm.externalMeetingUrl || null, externalMeetingProvider: liveCallForm.externalMeetingProvider || null, prerequisiteChallengeId: liveCallForm.prerequisiteChallengeId || null, postSessionUnlockChallengeId: liveCallForm.postSessionUnlockChallengeId || null };
      if (editingLiveCall) { await updateLiveCall.mutateAsync({ id: editingLiveCall.id, data: lcData }); toast.success("Live call updated"); }
      else { await createLiveCall.mutateAsync(lcData); toast.success("Live call created"); }
      setShowLiveCallForm(false); refetchLiveCalls();
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDeleteLiveCall = async (lcId: string) => {
    try { await deleteLiveCall.mutateAsync(lcId); toast.success("Live call deleted"); setDeletingLiveCall(null); refetchLiveCalls(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  // ── Assignment state ──────────────────────────────────────────────────
  const [showAssignmentForm, setShowAssignmentForm] = useState(false);
  const [assignmentChallengeId, setAssignmentChallengeId] = useState<string>("");
  const [editingAssignment, setEditingAssignment] = useState<any>(null);
  const [assignmentForm, setAssignmentForm] = useState({ title: "", assignmentType: "qa", questionText: "", typeLabel: "", iconType: "document", order: 1, allowEdit: false, editDeadline: "" });
  const [deletingAssignment, setDeletingAssignment] = useState<string | null>(null);
  const [viewingSubmissionsId, setViewingSubmissionsId] = useState<string | null>(null);

  const openCreateAssignment = (challengeId: string) => {
    const group = assignmentGroups.find((g: any) => g.challengeId === challengeId);
    const nextOrder = (group?.assignments?.length || 0) + 1;
    setAssignmentChallengeId(challengeId);
    setAssignmentForm({ title: "", assignmentType: "qa", questionText: "", typeLabel: "", iconType: "document", order: nextOrder, allowEdit: false, editDeadline: "" });
    setEditingAssignment(null);
    setShowAssignmentForm(true);
  };
  const openEditAssignment = (a: any, challengeId: string) => {
    setAssignmentChallengeId(challengeId);
    setAssignmentForm({ title: a.title, assignmentType: a.assignmentType || "qa", questionText: a.questionText || "", typeLabel: a.typeLabel || "", iconType: a.iconType || "document", order: a.order ?? 1, allowEdit: a.allowEdit ?? false, editDeadline: a.editDeadline ? new Date(a.editDeadline).toISOString().slice(0, 16) : "" });
    setEditingAssignment(a);
    setShowAssignmentForm(true);
  };

  const handleSaveAssignment = async () => {
    if (!assignmentForm.title) return toast.error("Title is required");
    try {
      if (editingAssignment) { await updateAssignment.mutateAsync({ id: editingAssignment.id, data: { ...assignmentForm, order: assignmentForm.order } }); toast.success("Assignment updated"); }
      else { await createAssignment.mutateAsync({ ...assignmentForm, order: assignmentForm.order, challengeId: assignmentChallengeId }); toast.success("Assignment created"); }
      setShowAssignmentForm(false); refetchAssignments();
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDeleteAssignment = async (aId: string) => {
    try { await deleteAssignment.mutateAsync(aId); toast.success("Assignment deleted"); setDeletingAssignment(null); refetchAssignments(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  // ── QA state ──────────────────────────────────────────────────────────
  const [expandedQAPost, setExpandedQAPost] = useState<string | null>(null);
  const [replyingQA, setReplyingQA] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [deletingQAPost, setDeletingQAPost] = useState<string | null>(null);
  const [deletingQAReply, setDeletingQAReply] = useState<string | null>(null);

  const handleReplyQA = async (postId: string) => {
    if (!replyText.trim()) return;
    try { await replyQA.mutateAsync({ postId, replyText }); toast.success("Reply posted"); setReplyingQA(null); setReplyText(""); refetchQA(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDeleteQAPost = async (postId: string) => {
    try { await deleteQAPost.mutateAsync(postId); toast.success("Post deleted"); setDeletingQAPost(null); refetchQA(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDeleteQAReply = async (replyId: string) => {
    try { await deleteQAReply.mutateAsync(replyId); toast.success("Reply deleted"); setDeletingQAReply(null); refetchQA(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  // ── Enrollment state ──────────────────────────────────────────────────
  const pendingEnrollmentCount = enrollments.filter((e: any) => e.status === "pending").length;
  const [deletingEnrollment, setDeletingEnrollment] = useState<string | null>(null);
  const [enrollSearch, setEnrollSearch] = useState("");
  const [enrollDropOpen, setEnrollDropOpen] = useState(false);
  const [selectedEnrollMembers, setSelectedEnrollMembers] = useState<{ id: string; name: string }[]>([]);
  const { data: enrollSearchData } = useListMembers({ search: enrollSearch, limit: 8 });
  const enrollSearchResults = (enrollSearchData as any)?.data || [];
  const enrolledMemberIds = new Set(enrollments.map((e: any) => e.memberId));

  const toggleEnrollMember = (m: any) => {
    const name = `${m.firstName} ${m.lastName || ""}`.trim();
    if (selectedEnrollMembers.find(s => s.id === m.id)) {
      setSelectedEnrollMembers(prev => prev.filter(s => s.id !== m.id));
    } else {
      setSelectedEnrollMembers(prev => [...prev, { id: m.id, name }]);
    }
  };

  const handleUpdateEnrollment = async (enrollmentId: string, status: string) => {
    try { await updateEnrollment.mutateAsync({ enrollmentId, status }); toast.success("Status updated"); refetchEnrollments(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleDeleteEnrollment = async (enrollmentId: string) => {
    try { await deleteEnrollment.mutateAsync(enrollmentId); toast.success("Enrollment removed"); setDeletingEnrollment(null); refetchEnrollments(); }
    catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const handleBulkEnroll = async () => {
    if (!selectedEnrollMembers.length) return toast.error("Select at least one member");
    try {
      await enrollMembers.mutateAsync(selectedEnrollMembers.map(m => m.id));
      toast.success(`${selectedEnrollMembers.length} member(s) enrolled`);
      setSelectedEnrollMembers([]);
      setEnrollSearch("");
      refetchEnrollments();
    } catch (err: any) { toast.error(err.message || "Failed"); }
  };

  const clearDeleting = () => { setDeletingChallenge(null); setDeletingEpisode(null); setDeletingLiveCall(null); setDeletingAssignment(null); setDeletingQAPost(null); setDeletingQAReply(null); setDeletingFlowItem(null); setDeletingEnrollment(null); };

  if (workshopLoading) return <DashboardLayout><div className="flex items-center justify-center py-40"><Loader2 size={36} className="animate-spin text-[#dc2626]" /></div></DashboardLayout>;
  if (!workshop) return <DashboardLayout><div className="text-center py-40"><AlertCircle size={40} className="mx-auto text-[#666] mb-4" /><p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest">Workshop not found</p><button onClick={() => router.push("/workshops")} className="mt-4 text-[#dc2626] hover:underline text-sm">← Back</button></div></DashboardLayout>;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-start gap-4">
          <button onClick={() => router.push("/workshops")} className="mt-1 text-[#777] hover:text-white transition-colors"><ArrowLeft size={20} /></button>
          <div>
            <h1 className="font-rajdhani text-2xl font-bold tracking-tight text-[#f0f0f0] uppercase">{workshop.title}</h1>
            <p className="text-[12px] text-[#888] font-medium uppercase tracking-[1px] font-rajdhani">/{workshop.slug} · {workshop.deliveryMode}</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-[#111] border border-[#2a2a2a] rounded-xl p-1 overflow-x-auto">
          {TABS.map(tab => {
            const Icon = tab.icon;
            const showPendingBadge = tab.id === "enrollments" && pendingEnrollmentCount > 0;
            return (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                className={`flex-shrink-0 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all ${activeTab === tab.id ? "bg-[#dc2626] text-white" : "text-[#888] hover:text-[#a0a0a0] hover:bg-white/[0.03]"}`}>
                <Icon size={13} />
                <span className="hidden md:inline">{tab.label}</span>
                {showPendingBadge && (
                  <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold bg-yellow-500 text-black">
                    {pendingEnrollmentCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ── INFO & LABELS TAB ───────────────────────────────────────── */}
        {activeTab === "info" && (
          <div className="space-y-6">
            <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
              <p className="text-[10px] text-[#888] uppercase font-bold tracking-widest font-rajdhani border-b border-[#2a2a2a] pb-3">Workshop Info</p>
              <div className="grid grid-cols-2 gap-4">
                <div><label className={labelCls}>Title</label><p className="text-[#f0f0f0] text-sm bg-[#141414] border border-[#333] rounded-lg h-11 px-4 flex items-center">{workshop.title}</p></div>
                <div><label className={labelCls}>Slug</label><p className="text-[#f0f0f0] text-sm font-mono bg-[#141414] border border-[#333] rounded-lg h-11 px-4 flex items-center">/{workshop.slug}</p></div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div><label className={labelCls}>Delivery Mode</label><p className="text-[#a0a0a0] text-sm uppercase font-rajdhani font-bold bg-[#141414] border border-[#333] rounded-lg h-11 px-4 flex items-center">{workshop.deliveryMode}</p></div>
                <div><label className={labelCls}>Required Tier</label><p className="text-[#a0a0a0] text-sm font-rajdhani font-bold bg-[#141414] border border-[#333] rounded-lg h-11 px-4 flex items-center">{workshop.requiredTier}</p></div>
                <div><label className={labelCls}>Status</label><p className={`text-sm font-bold uppercase font-rajdhani bg-[#141414] border border-[#333] rounded-lg h-11 px-4 flex items-center ${workshop.isActive ? "text-green-400" : "text-[#888]"}`}>{workshop.isActive ? "Active" : "Inactive"}</p></div>
              </div>
            </div>

            <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
              <p className="text-[10px] text-[#888] uppercase font-bold tracking-widest font-rajdhani border-b border-[#2a2a2a] pb-3">App Label Config</p>
              <div className="grid grid-cols-2 gap-4">
                {[
                  { key: "tabChallengesLabel", label: "Challenges Tab Label" },
                  { key: "tabQaLabel", label: "Q&A Tab Label" },
                  { key: "tabAssignmentLabel", label: "Assignment Tab Label" },
                  { key: "progressWidgetLabel", label: "Progress Widget Label" },
                  { key: "workshopFlowLabel", label: "Workshop Flow Label" },
                  { key: "backLabel", label: "Back Button Label" },
                ].map(({ key, label }) => (
                  <div key={key}>
                    <label className={labelCls}>{label}</label>
                    <input value={(labelsForm as any)[key]} onChange={e => setLabelsForm(f => ({ ...f, [key]: e.target.value }))} className={inputCls} />
                  </div>
                ))}
                <div>
                  <label className={labelCls}>Milestone Count</label>
                  <input type="number" value={labelsForm.progressMilestoneCount} onChange={e => setLabelsForm(f => ({ ...f, progressMilestoneCount: Number(e.target.value) }))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Back URL</label>
                  <input value={labelsForm.backUrl} onChange={e => setLabelsForm(f => ({ ...f, backUrl: e.target.value }))} className={inputCls} />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button onClick={handleSaveLabels} disabled={updateWorkshop.isPending} className="flex items-center gap-2 bg-[#dc2626] text-white px-6 py-2.5 rounded-md font-rajdhani font-bold text-[12px] tracking-widest uppercase hover:bg-red-700 transition-all">
                  {updateWorkshop.isPending && <Loader2 size={13} className="animate-spin" />} Save Labels
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── FLOW BUILDER TAB ─────────────────────────────────────────── */}
        {activeTab === "flow" && (
          <div className="space-y-4">
            {/* Header row */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {flowIsDirty && (
                  <button
                    onClick={handleSaveFlowOrder}
                    disabled={reorderFlowItems.isPending}
                    className="flex items-center gap-2 bg-[#222] border border-[#dc2626] text-[#dc2626] px-4 py-2 rounded-md font-rajdhani font-bold text-[12px] tracking-widest uppercase hover:bg-[#dc2626] hover:text-white transition-all"
                  >
                    {reorderFlowItems.isPending ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Save Order
                  </button>
                )}
              </div>
              {/* Add dropdown */}
              <div className="relative">
                <button
                  onClick={() => setShowAddItemMenu(v => !v)}
                  className="flex items-center gap-1.5 bg-[#dc2626] hover:bg-red-700 text-white px-4 py-2 rounded-md font-rajdhani font-bold text-[11px] tracking-widest uppercase transition-all"
                >
                  <Plus size={12} /> Add Item <ChevronDown size={12} className={`transition-transform ${showAddItemMenu ? "rotate-180" : ""}`} />
                </button>
                {showAddItemMenu && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setShowAddItemMenu(false)} />
                    <div className="absolute right-0 mt-1.5 bg-[#1a1a1a] border border-[#333] rounded-xl shadow-2xl z-20 py-1 min-w-[180px]">
                      <button onClick={() => { openCreateFlow("custom"); setShowAddItemMenu(false); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest font-rajdhani text-amber-400 hover:bg-white/[0.04] transition-all">
                        <FileText size={13} /> Pre-Requisite
                      </button>
                      <button onClick={() => { openCreateFlow("challenge_start"); setShowAddItemMenu(false); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest font-rajdhani text-purple-400 hover:bg-white/[0.04] transition-all">
                        <BookMarked size={13} /> Challenge
                      </button>
                      <button onClick={() => { openCreateFlow("live_call"); setShowAddItemMenu(false); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest font-rajdhani text-blue-400 hover:bg-white/[0.04] transition-all">
                        <PhoneCall size={13} /> Live Call
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            {localFlowItems.length === 0 ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl text-center py-16">
                <Workflow size={32} className="mx-auto text-[#666] mb-3" />
                <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-sm">No flow items yet</p>
                <p className="text-[#777] text-xs mt-2">Add Pre-Requisite, Challenge, or Live Call items above</p>
              </div>
            ) : (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                {flowIsDirty && (
                  <div className="px-5 py-2 bg-[#1a1a1a] border-b border-[#2a2a2a] flex items-center justify-between">
                    <span className="text-[10px] text-[#dc2626] font-bold uppercase tracking-widest font-rajdhani animate-pulse">Unsaved order</span>
                  </div>
                )}
                <div className="divide-y divide-[#2a2a2a]">
                  {localFlowItems.map((item: any, i: number) => {
                    const isChallenge = item.type === "challenge_start";
                    const isLiveCall = item.type === "live_call";
                    const isPreReq = item.type === "custom";
                    const typeColor = isChallenge
                      ? "text-purple-400 bg-purple-400/10 border-purple-400/20"
                      : isLiveCall
                      ? "text-blue-400 bg-blue-400/10 border-blue-400/20"
                      : "text-amber-400 bg-amber-400/10 border-amber-400/20";
                    const TypeIcon = isChallenge ? BookMarked : isLiveCall ? PhoneCall : FileText;
                    const typeLabel = isChallenge ? "Challenge" : isLiveCall ? "Live Call" : "Pre-Req";

                    return (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={() => onFlowDragStart(i)}
                        onDragOver={e => onFlowDragOver(e, i)}
                        onDrop={e => onFlowDrop(e, i)}
                        onDragEnd={onFlowDragEnd}
                        className={`flex items-center gap-4 px-5 py-4 group transition-all select-none
                          ${flowDragOver === i ? "bg-[#dc2626]/10 border-t-2 border-[#dc2626]" : "hover:bg-white/[0.02]"}
                          ${flowDragIdx.current === i ? "opacity-40" : "opacity-100"}`}
                      >
                        <GripVertical size={16} className="text-[#777] cursor-grab active:cursor-grabbing group-hover:text-[#666] shrink-0" />
                        <span className="text-[11px] text-[#777] font-mono w-5 shrink-0 text-center">{i + 1}</span>

                        {/* Type icon */}
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${typeColor.replace(/text-\S+/, "").replace(/border-\S+/, "")}`}
                          style={{ border: "1px solid" }}>
                          <TypeIcon size={14} className={typeColor.split(" ")[0]} />
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-0.5">
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-widest border font-rajdhani ${typeColor}`}>{typeLabel}</span>
                            <p className="text-sm font-medium text-[#f0f0f0] truncate">{item.label}</p>
                          </div>
                          {isChallenge && item.challenge && (
                            <p className="text-[11px] text-[#888] truncate">
                              {item.challenge.numberLabel || item.challenge.title} · {item.challenge.episodes?.length || 0} episode{(item.challenge.episodes?.length || 0) !== 1 ? "s" : ""}
                            </p>
                          )}
                          {isLiveCall && item.liveCall && (
                            <p className="text-[11px] text-[#888] truncate">{item.liveCall.title}</p>
                          )}
                          {isPreReq && item.description && (
                            <p className="text-[11px] text-[#888] truncate">{item.description}</p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button onClick={() => openEditFlow(item)} className="p-1.5 text-[#777] hover:text-green-400 hover:bg-green-400/10 rounded transition-all"><Pencil size={14} /></button>
                          <button onClick={() => setDeletingFlowItem(item.id)} className="p-1.5 text-[#777] hover:text-red-400 hover:bg-red-400/10 rounded transition-all"><Trash2 size={14} /></button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── CHALLENGES TAB ──────────────────────────────────────────── */}
        {activeTab === "challenges" && (
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <button
                onClick={() => {
                  syncDurations.mutate(undefined, {
                    onSuccess: (d) => toast.success(`Synced ${d.updated} of ${d.total} episodes from Bunny`),
                    onError: (e: any) => toast.error(e?.message || 'Sync failed — check Bunny API keys in Cloud Run'),
                  });
                }}
                disabled={syncDurations.isPending}
                className="flex items-center gap-2 bg-[#1a1a1a] border border-[#333] text-[#a0a0a0] hover:text-white px-3 py-2 rounded-md font-rajdhani font-bold text-[11px] tracking-widest uppercase hover:border-[#555] transition-all disabled:opacity-50"
              >
                {syncDurations.isPending ? <Loader2 size={12} className="animate-spin" /> : <Clock size={12} />}
                Sync Durations from Bunny
              </button>
              <button onClick={openCreateChallenge} className="flex items-center gap-2 bg-[#dc2626] text-white px-4 py-2 rounded-md font-rajdhani font-bold text-[12px] tracking-widest uppercase hover:bg-red-700 transition-all">
                <Plus size={14} /> Add Challenge
              </button>
            </div>
            {challenges.length === 0 ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl text-center py-16">
                <BookOpen size={32} className="mx-auto text-[#666] mb-3" />
                <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-sm">No challenges yet</p>
              </div>
            ) : (
              <div className="space-y-3">
                {challenges.map((c: any) => (
                  <div key={c.id} className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                    <div className="flex items-center gap-4 px-5 py-4">
                      <div className="w-10 h-10 rounded-lg flex items-center justify-center font-rajdhani font-bold text-lg shrink-0"
                        style={{ color: c.numberColor || "#dc2626", backgroundColor: `${c.numberColor || "#dc2626"}18`, border: `1px solid ${c.numberColor || "#dc2626"}35` }}>
                        {c.challengeNumber}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-0.5">
                          <p className="font-bold text-[#f0f0f0] text-sm">{c.title}</p>
                          {(() => {
                            const typeMeta: Record<string, { label: string; color: string }> = {
                              watch:     { label: "WATCH",     color: "#3b82f6" },
                              quiz:      { label: "QUIZ",      color: "#f59e0b" },
                              written:   { label: "WRITTEN",   color: "#8b5cf6" },
                              matching:  { label: "MATCH",     color: "#ec4899" },
                              flashcard: { label: "FLASHCARD", color: "#06b6d4" },
                            };
                            const meta = typeMeta[c.type] ?? typeMeta.watch;
                            return (
                              <span className="text-[9px] font-bold uppercase tracking-widest font-rajdhani px-1.5 py-0.5 rounded"
                                style={{ color: meta.color, background: `${meta.color}20`, border: `1px solid ${meta.color}40` }}>
                                {meta.label}
                              </span>
                            );
                          })()}
                        </div>
                        {c.numberLabel && <p className="text-[11px] text-[#777] mt-0.5">{c.numberLabel}</p>}
                        {c.description && <p className="text-[11px] text-[#888] mt-0.5 truncate">{c.description}</p>}
                        <p className="text-[11px] text-[#777] mt-0.5">
                          {(!c.type || c.type === "watch")
                            ? `${c.episodes?.length || 0} episode${(c.episodes?.length || 0) !== 1 ? "s" : ""}`
                            : c.type === "quiz"
                            ? `${c.quizData?.questions?.length || 0} question${(c.quizData?.questions?.length || 0) !== 1 ? "s" : ""}`
                            : c.type === "matching"
                            ? `${c.quizData?.pairs?.length || 0} pair${(c.quizData?.pairs?.length || 0) !== 1 ? "s" : ""}`
                            : c.type === "flashcard"
                            ? `${c.quizData?.cards?.length || 0} card${(c.quizData?.cards?.length || 0) !== 1 ? "s" : ""}`
                            : c.type === "written"
                            ? (c.quizData?.prompt ? `"${c.quizData.prompt.slice(0, 40)}${c.quizData.prompt.length > 40 ? "…" : ""}"` : "No prompt set")
                            : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {(!c.type || c.type === "watch") && (
                          <button onClick={() => openCreateEpisode(c.id)} className="flex items-center gap-1 px-2.5 py-1 bg-[#1a1a1a] border border-[#333] rounded text-[10px] font-bold text-[#888] hover:text-white font-rajdhani uppercase tracking-widest transition-all">
                            <Plus size={10} /> Episode
                          </button>
                        )}
                        <button onClick={() => setExpandedChallenge(expandedChallenge === c.id ? null : c.id)} className="p-1.5 text-[#777] hover:text-white rounded transition-all">
                          <ChevronRight size={16} className={`transition-transform ${expandedChallenge === c.id ? "rotate-90" : ""}`} />
                        </button>
                        <button onClick={() => openEditChallenge(c)} className="p-1.5 text-[#777] hover:text-green-400 rounded transition-all"><Pencil size={14} /></button>
                        <button onClick={() => setDeletingChallenge(c.id)} className="p-1.5 text-[#777] hover:text-red-400 rounded transition-all"><Trash2 size={14} /></button>
                      </div>
                    </div>
                    {expandedChallenge === c.id && (
                      <div className="border-t border-[#222]">
                        {(!c.type || c.type === "watch") ? (
                          <>
                            {episodesDirty && (
                              <div className="px-5 py-2 bg-[#1a1a1a] border-b border-[#222] flex items-center justify-between">
                                <span className="text-[10px] text-[#dc2626] font-bold uppercase tracking-widest font-rajdhani animate-pulse">Unsaved order</span>
                                <button onClick={handleSaveEpisodeOrder} disabled={reorderChallengeEpisodes.isPending} className="flex items-center gap-1.5 bg-[#dc2626] text-white px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-widest font-rajdhani hover:bg-red-700 transition-all">
                                  {reorderChallengeEpisodes.isPending ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />} Save Order
                                </button>
                              </div>
                            )}
                            <div className="divide-y divide-[#1e1e1e]">
                              {localEpisodes.length === 0 && <p className="px-6 py-4 text-[12px] text-[#777] italic">No episodes — click &quot;+ Episode&quot; to add one.</p>}
                              {localEpisodes.map((ep: any, epIdx: number) => (
                                <div
                                  key={ep.id}
                                  draggable
                                  onDragStart={() => onEpDragStart(epIdx)}
                                  onDragOver={e => onEpDragOver(e, epIdx)}
                                  onDrop={e => onEpDrop(e, epIdx)}
                                  onDragEnd={onEpDragEnd}
                                  className={`flex items-center gap-3 px-6 py-3 bg-[#141414] transition-colors select-none
                                    ${epDragOver === epIdx ? "bg-[#dc2626]/10 border-t-2 border-[#dc2626]" : "hover:bg-[#161616]"}
                                    ${epDragIdx.current === epIdx ? "opacity-40" : "opacity-100"}`}
                                >
                                  <GripVertical size={14} className="text-[#666] cursor-grab active:cursor-grabbing hover:text-[#888] shrink-0" />
                                  <div className="w-5 h-5 rounded bg-[#1a1a1a] border border-[#2a2a2a] flex items-center justify-center text-[10px] text-[#777] font-rajdhani font-bold shrink-0">{epIdx + 1}</div>
                                  <div className="flex-1 min-w-0">
                                    <p className="text-sm text-[#e0e0e0] truncate">{ep.title}</p>
                                    <p className="text-[10px] text-[#777] mt-0.5 uppercase">
                                      {ep.typeLabel || ep.type}
                                      {ep.durationSeconds ? ` · ${Math.floor(ep.durationSeconds / 60)}m ${ep.durationSeconds % 60 > 0 ? `${ep.durationSeconds % 60}s` : ""}`.trim() : ""}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button onClick={() => openEditEpisode(ep, c.id)} className="p-1 text-[#777] hover:text-green-400 rounded transition-all"><Pencil size={12} /></button>
                                    <button onClick={() => setDeletingEpisode(ep.id)} className="p-1 text-[#777] hover:text-red-400 rounded transition-all"><Trash2 size={12} /></button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </>
                        ) : c.type === "quiz" ? (
                          <div className="px-6 py-4 space-y-2">
                            {(c.quizData?.questions ?? []).length === 0
                              ? <p className="text-[12px] text-[#777] italic">No questions — click edit to add.</p>
                              : (c.quizData.questions as any[]).map((q: any, qi: number) => (
                                <div key={q.id ?? qi} className="bg-[#141414] rounded-lg px-4 py-3">
                                  <p className="text-[12px] text-[#e0e0e0] font-medium">{qi + 1}. {q.question || <span className="text-[#777] italic">No question text</span>}</p>
                                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                                    {(q.options ?? []).map((opt: any) => (
                                      <span key={opt.id} className={`text-[10px] px-2 py-0.5 rounded font-rajdhani font-bold uppercase tracking-wide ${opt.correct ? "bg-green-500/15 text-green-400 border border-green-500/30" : "bg-[#1a1a1a] text-[#888] border border-[#2a2a2a]"}`}>
                                        {opt.text || "—"}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ))
                            }
                          </div>
                        ) : c.type === "written" ? (
                          <div className="px-6 py-4">
                            {c.quizData?.prompt
                              ? <p className="text-[12px] text-[#a0a0a0] italic">&quot;{c.quizData.prompt}&quot;</p>
                              : <p className="text-[12px] text-[#777] italic">No prompt set — click edit to add.</p>
                            }
                            {c.quizData?.placeholder && (
                              <p className="text-[11px] text-[#777] mt-1">Placeholder: {c.quizData.placeholder}</p>
                            )}
                          </div>
                        ) : c.type === "matching" ? (
                          <div className="px-6 py-4 space-y-2">
                            {(c.quizData?.pairs ?? []).length === 0
                              ? <p className="text-[12px] text-[#777] italic">No pairs — click edit to add.</p>
                              : (c.quizData.pairs as any[]).map((p: any, pi: number) => (
                                <div key={p.id ?? pi} className="flex items-center gap-3 bg-[#141414] rounded-lg px-4 py-2.5">
                                  <span className="text-[12px] text-[#e0e0e0] flex-1">{p.left || <span className="text-[#777] italic">Term</span>}</span>
                                  <span className="text-[#666] text-[10px]">→</span>
                                  <span className="text-[12px] text-[#a0a0a0] flex-1 text-right">{p.right || <span className="text-[#777] italic">Definition</span>}</span>
                                </div>
                              ))
                            }
                          </div>
                        ) : c.type === "flashcard" ? (
                          <div className="px-6 py-4 space-y-2">
                            {(c.quizData?.cards ?? []).length === 0
                              ? <p className="text-[12px] text-[#777] italic">No cards — click edit to add.</p>
                              : (c.quizData.cards as any[]).map((card: any, ci: number) => (
                                <div key={card.id ?? ci} className="flex gap-3 bg-[#141414] rounded-lg px-4 py-2.5">
                                  <div className="flex-1">
                                    <p className="text-[9px] uppercase tracking-widest text-[#777] font-rajdhani font-bold mb-0.5">Front</p>
                                    <p className="text-[12px] text-[#e0e0e0]">{card.front || <span className="text-[#777] italic">—</span>}</p>
                                  </div>
                                  <div className="w-px bg-[#2a2a2a]" />
                                  <div className="flex-1">
                                    <p className="text-[9px] uppercase tracking-widest text-[#777] font-rajdhani font-bold mb-0.5">Back</p>
                                    <p className="text-[12px] text-[#a0a0a0]">{card.back || <span className="text-[#777] italic">—</span>}</p>
                                  </div>
                                </div>
                              ))
                            }
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── LIVE CALLS TAB ──────────────────────────────────────────── */}
        {activeTab === "live-calls" && (
          <div className="space-y-4">
            <TemplatesSection workshopId={id} />
            <div className="flex justify-end">
              <button onClick={openCreateLiveCall} className="flex items-center gap-2 bg-[#dc2626] text-white px-4 py-2 rounded-md font-rajdhani font-bold text-[12px] tracking-widest uppercase hover:bg-red-700 transition-all">
                <Plus size={14} /> Add Live Call
              </button>
            </div>
            {liveCalls.length === 0 ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl text-center py-16">
                <Video size={32} className="mx-auto text-[#666] mb-3" />
                <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-sm">No live calls scheduled</p>
              </div>
            ) : (
              <div className="divide-y divide-[#2a2a2a] bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                {liveCalls.map((lc: any) => (
                  <div key={lc.id} className="hover:bg-white/[0.02] transition-colors">
                  <div className="flex items-start gap-4 px-6 py-4">
                    <div className="w-10 h-10 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center shrink-0">
                      <Video size={16} className="text-blue-400" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="text-[10px] font-bold uppercase tracking-widest font-rajdhani px-2 py-0.5 rounded" style={{ color: lc.labelColor || "#ff3d8b", backgroundColor: `${lc.labelColor || "#ff3d8b"}18` }}>{lc.label}</span>
                        {lc.type && (
                          <span className="text-[9px] font-bold uppercase tracking-widest font-rajdhani px-1.5 py-0.5 rounded bg-[#1a1a1a] border border-[#2a2a2a] text-[#888]">
                            {LIVE_CALL_TYPES.find(t => t.value === lc.type)?.label ?? lc.type}
                          </span>
                        )}
                        {lc.isWebinar && (
                          <span className="text-[9px] font-bold uppercase tracking-widest font-rajdhani px-1.5 py-0.5 rounded" style={{ background: "rgba(139,92,246,0.15)", color: "#8b5cf6" }}>
                            Webinar
                          </span>
                        )}
                        <LiveCallStatusPill lcId={lc.id} />
                        <RsvpBadge lcId={lc.id} onClick={() => setRsvpModalLcId(lc.id)} />
                        <p className="font-bold text-[#f0f0f0] text-sm">{lc.title}</p>
                      </div>
                      {lc.facilitatorName && <p className="text-[12px] text-[#888] mt-0.5">{lc.facilitatorName}{lc.facilitatorTitle ? ` · ${lc.facilitatorTitle}` : ""}</p>}
                      {lc.scheduledAt && <p className="text-[12px] text-[#888] mt-0.5">{format(new Date(lc.scheduledAt), "dd MMM yyyy HH:mm")}</p>}
                      {lc.stayTunedMessage && <p className="text-[11px] text-[#777] mt-1 italic">{lc.stayTunedMessage}</p>}
                      <div className="flex gap-3 mt-2 flex-wrap">
                        {lc.liveUrl && <a href={lc.liveUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-blue-400 hover:underline">Live Link</a>}
                        {lc.recordingUrl && <a href={lc.recordingUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-green-400 hover:underline">{lc.recordingLabel || "Recording"}</a>}
                        {lc.externalMeetingUrl && <a href={lc.externalMeetingUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-purple-400 hover:underline">{lc.externalMeetingProvider || "External Link"}</a>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={async () => {
                          // Already hosting this call (minimized): bring it back.
                          if (callDock.getSnapshot().entry?.id === `live-host:${lc.id}`) { callDock.expand(); return; }
                          try {
                            const creds = await getHostToken.mutateAsync(lc.id);
                            setHostCallCreds({ ...creds, liveCallId: lc.id });
                          } catch (e: any) {
                            toast.error(e?.response?.data?.error?.message ?? "Could not join call");
                          }
                        }}
                        disabled={getHostToken.isPending && getHostToken.variables === lc.id}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-colors disabled:opacity-50"
                        style={{ background: "#dc262618", color: "#dc2626", border: "1px solid #dc262630" }}
                      >
                        <Video size={12} />
                        {getHostToken.isPending && getHostToken.variables === lc.id ? "Joining…" : "Join as Host"}
                      </button>
                      <button onClick={() => openEditLiveCall(lc)} className="p-1.5 text-[#777] hover:text-green-400 rounded transition-all"><Pencil size={14} /></button>
                      <button onClick={() => setDeletingLiveCall(lc.id)} className="p-1.5 text-[#777] hover:text-red-400 rounded transition-all"><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <AttendanceRow lcId={lc.id} />
                  <AnalyticsRow lcId={lc.id} lc={lc} />
                  <div className="px-4 pb-3 flex items-center gap-2">
                    <FeedbackBadge lcId={lc.id} />
                    {lc.endedAt && <CertificateButton lcId={lc.id} />}
                  </div>
                  </div>
                ))}
              </div>
            )}

            {/* Active host call */}
            {/* Runs in the call dock: it keeps going, minimized, on other admin pages. */}
            {hostCallCreds && (
              <DockedCall
                id={`live-host:${hostCallCreds.liveCallId}`}
                title={workshop?.title ? `Live call · ${workshop.title}` : "Live call"}
                kind="video"
                onBusy={() => { setHostCallCreds(null); toast("You're already on another call — end it first"); }}
              >
                <AdminLiveCall
                  token={hostCallCreds.token}
                  wsUrl={hostCallCreds.wsUrl}
                  liveCallId={hostCallCreds.liveCallId}
                  hostName={adminName}
                  onLeave={() => { callDock.end(`live-host:${hostCallCreds.liveCallId}`); setHostCallCreds(null); }}
                />
              </DockedCall>
            )}
          </div>
        )}

        {/* ── ASSIGNMENTS TAB ─────────────────────────────────────────── */}
        {activeTab === "assignments" && (
          <div className="space-y-4">
            {challenges.length > 0 && (
              <div className="flex justify-end">
                <select onChange={e => { if (e.target.value) openCreateAssignment(e.target.value); e.target.value = ""; }} className="bg-[#dc2626] border-0 text-white px-4 py-2 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest cursor-pointer" defaultValue="">
                  <option value="" disabled>+ Add to Challenge...</option>
                  {challenges.map((c: any) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </div>
            )}
            {assignmentGroups.length === 0 ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl text-center py-16">
                <ClipboardList size={32} className="mx-auto text-[#666] mb-3" />
                <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-sm">No assignments yet</p>
              </div>
            ) : (
              <div className="space-y-4">
                {assignmentGroups.map((group: any) => (
                  <div key={group.challengeId} className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                    <div className="flex items-center justify-between px-5 py-3 border-b border-[#222] bg-[#1a1a1a]">
                      <span className="font-rajdhani font-bold text-[12px] uppercase tracking-widest text-[#a0a0a0]">{group.challengeTitle}</span>
                      <button onClick={() => openCreateAssignment(group.challengeId)} className="flex items-center gap-1 text-[11px] text-[#dc2626] hover:text-red-400 font-rajdhani font-bold uppercase tracking-widest"><Plus size={11} /> Add</button>
                    </div>
                    <div className="divide-y divide-[#1e1e1e]">
                      {group.assignments.map((a: any) => (
                        <div key={a.id}>
                          <div className="flex items-start gap-4 px-5 py-3 hover:bg-white/[0.02] transition-colors">
                            <div className="flex-1 min-w-0">
                              <p className="font-bold text-[#f0f0f0] text-sm">{a.title}</p>
                              {a.questionText && <p className="text-[12px] text-[#888] mt-1">{a.questionText}</p>}
                              <div className="flex items-center gap-3 mt-1">
                                {a.assignmentType === "image_upload"
                                  ? <span className="text-[9px] font-bold uppercase tracking-widest font-rajdhani px-1.5 py-0.5 rounded" style={{ color: "#06b6d4", background: "#06b6d420", border: "1px solid #06b6d440" }}>Image Upload</span>
                                  : <span className="text-[9px] font-bold uppercase tracking-widest font-rajdhani px-1.5 py-0.5 rounded" style={{ color: "#a78bfa", background: "#a78bfa20", border: "1px solid #a78bfa40" }}>Q &amp; A</span>}
                                {a.typeLabel && <span className="text-[10px] text-[#777] uppercase font-rajdhani font-bold tracking-widest">{a.typeLabel}</span>}
                                {a._count?.submissions != null && (
                                  <button onClick={() => setViewingSubmissionsId(viewingSubmissionsId === a.id ? null : a.id)} className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 font-rajdhani font-bold uppercase tracking-widest transition-colors">
                                    <BarChart2 size={11} /> {a._count.submissions} submission{a._count.submissions !== 1 ? "s" : ""}
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button onClick={() => openEditAssignment(a, group.challengeId)} className="p-1.5 text-[#777] hover:text-green-400 rounded transition-all"><Pencil size={13} /></button>
                              <button onClick={() => setDeletingAssignment(a.id)} className="p-1.5 text-[#777] hover:text-red-400 rounded transition-all"><Trash2 size={13} /></button>
                            </div>
                          </div>
                          {viewingSubmissionsId === a.id && <SubmissionsList assignmentId={a.id} />}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Q&A TAB ─────────────────────────────────────────────────── */}
        {activeTab === "qa" && (
          <div className="space-y-3">
            {qaPosts.length === 0 ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl text-center py-16">
                <MessageSquare size={32} className="mx-auto text-[#666] mb-3" />
                <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-sm">No questions posted yet</p>
              </div>
            ) : (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                {/* Table header */}
                <div className="grid grid-cols-[1fr_2fr_auto_auto_auto] gap-4 px-5 py-2 border-b border-[#222] bg-[#1a1a1a]">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Member</span>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Question</span>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Time</span>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Replies</span>
                  <span />
                </div>
                <div className="divide-y divide-[#1e1e1e]">
                  {qaPosts.map((post: any) => {
                    const isExpanded = expandedQAPost === post.id;
                    return (
                      <div key={post.id}>
                        {/* Row */}
                        <div
                          className="grid grid-cols-[1fr_2fr_auto_auto_auto] gap-4 px-5 py-3 items-center hover:bg-white/[0.02] cursor-pointer transition-colors"
                          onClick={() => { setExpandedQAPost(isExpanded ? null : post.id); setReplyingQA(null); setReplyText(""); }}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-7 h-7 rounded-full bg-[#1a1a1a] border border-[#333] flex items-center justify-center text-[10px] font-bold text-[#dc2626] uppercase shrink-0">
                              {post.member?.firstName?.charAt(0) || "?"}
                            </div>
                            <span className="text-[12px] font-bold text-[#e0e0e0] truncate">{post.member?.firstName} {post.member?.lastName}</span>
                          </div>
                          <p className="text-[12px] text-[#a0a0a0] truncate">{post.questionText}</p>
                          <span className="text-[11px] text-[#777] whitespace-nowrap">{post.createdAt ? format(new Date(post.createdAt), "dd MMM HH:mm") : ""}</span>
                          <span className="text-[11px] font-bold text-[#888] font-rajdhani">{post._count?.replies ?? post.replies?.length ?? 0}</span>
                          <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                            <ChevronRight size={13} className={`text-[#777] transition-transform ${isExpanded ? "rotate-90" : ""}`} />
                            <button onClick={e => { e.stopPropagation(); setDeletingQAPost(post.id); }} className="p-1 text-[#666] hover:text-red-400 rounded transition-all ml-1"><Trash2 size={13} /></button>
                          </div>
                        </div>
                        {/* Expanded panel */}
                        {isExpanded && (
                          <div className="px-5 pb-4 bg-[#111] border-t border-[#1a1a1a]">
                            <p className="text-[13px] text-[#d0d0d0] leading-relaxed pt-3 pb-3 whitespace-pre-wrap">{post.questionText}</p>
                            {post.replies?.length > 0 && (
                              <div className="space-y-2 ml-3 border-l border-[#2a2a2a] pl-4 mb-3">
                                {post.replies.map((reply: any) => (
                                  <div key={reply.id} className="flex items-start gap-2">
                                    <div className="flex-1 text-[12px]">
                                      <span className="font-bold text-[#dc2626] mr-2">{reply.admin ? `${reply.admin.fullName} (Admin)` : reply.member?.firstName}</span>
                                      <span className="text-[#a0a0a0]">{reply.replyText}</span>
                                      {reply.createdAt && <span className="text-[10px] text-[#777] ml-2">{format(new Date(reply.createdAt), "dd MMM HH:mm")}</span>}
                                    </div>
                                    <button onClick={() => setDeletingQAReply(reply.id)} className="p-1 text-[#666] hover:text-red-400 rounded transition-all shrink-0 mt-0.5"><Trash2 size={11} /></button>
                                  </div>
                                ))}
                              </div>
                            )}
                            {replyingQA === post.id ? (
                              <div className="flex gap-2">
                                <input value={replyText} onChange={e => setReplyText(e.target.value)} placeholder="Write a reply..." className="flex-1 bg-[#1a1a1a] border border-[#333] rounded-lg h-9 px-3 text-white text-sm outline-none focus:border-[#dc2626] transition-all" onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleReplyQA(post.id); } }} />
                                <button onClick={() => handleReplyQA(post.id)} disabled={replyQA.isPending} className="px-4 py-1.5 bg-[#dc2626] text-white rounded-lg text-[12px] font-bold hover:bg-red-700 transition-all">
                                  {replyQA.isPending ? <Loader2 size={14} className="animate-spin" /> : "Reply"}
                                </button>
                                <button onClick={() => { setReplyingQA(null); setReplyText(""); }} className="px-3 py-1.5 bg-[#1a1a1a] border border-[#333] text-[#888] rounded-lg text-[12px] hover:text-white transition-all">Cancel</button>
                              </div>
                            ) : (
                              <button onClick={() => setReplyingQA(post.id)} className="text-[11px] text-[#888] hover:text-[#dc2626] font-rajdhani font-bold uppercase tracking-widest transition-colors">+ Reply</button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {/* Pagination */}
                {qaMeta && qaMeta.total > qaMeta.limit && (
                  <div className="flex items-center justify-between px-5 py-3 border-t border-[#222] bg-[#1a1a1a]">
                    <span className="text-[11px] text-[#777]">
                      {((qaPage - 1) * (qaMeta.limit || 20)) + 1}–{Math.min(qaPage * (qaMeta.limit || 20), qaMeta.total)} of {qaMeta.total}
                    </span>
                    <div className="flex gap-2">
                      <button onClick={() => setQaPage(p => Math.max(1, p - 1))} disabled={qaPage <= 1} className="px-3 py-1 bg-[#1e1e1e] border border-[#2a2a2a] rounded text-[11px] text-[#a0a0a0] hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-all">Prev</button>
                      <button onClick={() => setQaPage(p => p + 1)} disabled={qaPage * (qaMeta.limit || 20) >= qaMeta.total} className="px-3 py-1 bg-[#1e1e1e] border border-[#2a2a2a] rounded text-[11px] text-[#a0a0a0] hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-all">Next</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ── ENROLLMENTS TAB ─────────────────────────────────────────── */}
        {activeTab === "enrollments" && (
          <div className="space-y-4">
            <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4 space-y-3">
              <p className="text-[10px] text-[#888] uppercase font-bold tracking-widest font-rajdhani">Enroll Members</p>
              {/* Selected chips */}
              {selectedEnrollMembers.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedEnrollMembers.map(m => (
                    <span key={m.id} className="inline-flex items-center gap-1.5 bg-[#dc2626]/10 border border-[#dc2626]/30 text-[#f0f0f0] text-[11px] font-bold px-2.5 py-1 rounded-full">
                      {m.name}
                      <button onClick={() => setSelectedEnrollMembers(prev => prev.filter(s => s.id !== m.id))} className="text-[#dc2626] hover:text-red-300 transition-colors"><X size={10} /></button>
                    </span>
                  ))}
                </div>
              )}
              {/* Search + enroll button */}
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#777]" />
                  <input
                    value={enrollSearch}
                    onChange={e => { setEnrollSearch(e.target.value); setEnrollDropOpen(true); }}
                    onFocus={() => setEnrollDropOpen(true)}
                    onBlur={() => setTimeout(() => setEnrollDropOpen(false), 150)}
                    placeholder="Search members by name or email..."
                    className="w-full bg-[#141414] border border-[#333] rounded-lg h-10 pl-9 pr-4 text-white text-[12px] outline-none focus:border-[#dc2626] transition-all"
                  />
                  {enrollDropOpen && enrollSearchResults.length > 0 && (
                    <div className="absolute z-10 top-full left-0 right-0 mt-1 bg-[#141414] border border-[#2a2a2a] rounded-lg shadow-2xl overflow-hidden">
                      {enrollSearchResults.map((m: any) => {
                        const isSelected = !!selectedEnrollMembers.find(s => s.id === m.id);
                        const isEnrolled = enrolledMemberIds.has(m.id);
                        return (
                          <button
                            key={m.id}
                            onMouseDown={() => { if (!isEnrolled) toggleEnrollMember(m); }}
                            className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors ${isEnrolled ? "opacity-40 cursor-not-allowed" : "hover:bg-[#1f1f1f]"}`}
                          >
                            <div>
                              <p className="text-[12px] font-bold text-[#f0f0f0]">{m.firstName} {m.lastName}</p>
                              <p className="text-[10px] text-[#888]">{m.email}</p>
                            </div>
                            {isEnrolled
                              ? <span className="text-[9px] text-green-400 font-rajdhani font-bold uppercase tracking-widest">Enrolled</span>
                              : isSelected
                              ? <CheckCircle2 size={14} className="text-[#dc2626]" />
                              : null
                            }
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <button onClick={handleBulkEnroll} disabled={!selectedEnrollMembers.length || enrollMembers.isPending} className="flex items-center gap-2 bg-[#dc2626] text-white px-5 py-2 rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest hover:bg-red-700 transition-all shrink-0 disabled:opacity-50">
                  {enrollMembers.isPending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Enroll{selectedEnrollMembers.length > 1 ? ` (${selectedEnrollMembers.length})` : ""}
                </button>
              </div>
            </div>
            <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
              {enrollments.length === 0 ? (
                <div className="text-center py-16">
                  <Users size={32} className="mx-auto text-[#666] mb-3" />
                  <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-sm">No enrollments yet</p>
                </div>
              ) : (
                <table className="w-full">
                  <thead>
                    <tr className="bg-[#1a1a1a] border-b border-[#2a2a2a]">
                      <th className="px-6 py-4 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Member</th>
                      <th className="px-6 py-4 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Status</th>
                      <th className="px-6 py-4 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Enrolled</th>
                      <th className="px-6 py-4 w-[80px]" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2a2a2a]">
                    {enrollments.map((e: any) => (
                      <tr key={e.id} className={`transition-colors ${e.status === "pending" ? "bg-yellow-500/5 border-l-2 border-l-yellow-500/50 hover:bg-yellow-500/10" : "hover:bg-white/[0.02]"}`}>
                        <td className="px-6 py-4">
                          <p className="font-bold text-[#f0f0f0] text-sm">{e.member?.firstName} {e.member?.lastName}</p>
                          <p className="text-[11px] text-[#777]">{e.member?.email}</p>
                        </td>
                        <td className="px-6 py-4">
                          {e.status === "pending" ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-yellow-500/15 text-yellow-400 border border-yellow-500/30">
                              Pending Approval
                            </span>
                          ) : (
                            <select value={e.status} onChange={ev => handleUpdateEnrollment(e.id, ev.target.value)} className="bg-[#1a1a1a] border border-[#2a2a2a] rounded h-8 px-2 text-white text-[11px] outline-none focus:border-[#dc2626] transition-all appearance-none">
                              {["active", "completed", "paused", "dropped"].map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
                            </select>
                          )}
                        </td>
                        <td className="px-6 py-4 text-[#888] text-sm">{e.createdAt ? format(new Date(e.createdAt), "dd MMM yyyy") : "—"}</td>
                        <td className="px-6 py-4">
                          {e.status === "pending" ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <button onClick={() => handleUpdateEnrollment(e.id, "active")} title="Approve" className="p-1.5 text-green-400 hover:text-green-300 rounded transition-all"><CheckCircle2 size={14} /></button>
                              <button onClick={() => setDeletingEnrollment(e.id)} title="Reject" className="p-1.5 text-red-400 hover:text-red-300 rounded transition-all"><X size={14} /></button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-end gap-1.5">
                              {e.status === "completed" && <span className="flex items-center gap-1 text-[11px] text-green-400 font-bold"><CheckCircle2 size={12} /></span>}
                              {e.status === "active" && <span className="flex items-center gap-1 text-[11px] text-blue-400 font-bold"><Clock size={12} /></span>}
                              <button onClick={() => setDeletingEnrollment(e.id)} className="p-1.5 text-[#777] hover:text-red-400 rounded transition-all"><Trash2 size={13} /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── FLOW FORM ─────────────────────────────────────────────────── */}
      {showFlowForm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-md rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-6 py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <div className="flex items-center gap-2">
                <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0]">
                  {editingFlowItem ? "Edit" : "Add"}{" "}
                  {flowForm.type === "challenge_start" ? "Challenge" : flowForm.type === "live_call" ? "Live Call" : "Pre-Requisite"}
                </h3>
              </div>
              <button onClick={() => setShowFlowForm(false)} className="text-[#888] hover:text-white"><X size={18} /></button>
            </div>
            <div className="p-6 space-y-4">
              {/* Pre-Requisite fields */}
              {flowForm.type === "custom" && (
                <>
                  <div>
                    <label className={labelCls}>Label *</label>
                    <input value={flowForm.label} onChange={e => setFlowForm(f => ({ ...f, label: e.target.value }))} placeholder="e.g. Complete onboarding first" className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Description</label>
                    <textarea value={flowForm.description} onChange={e => setFlowForm(f => ({ ...f, description: e.target.value }))} rows={2} placeholder="Optional note shown to the member" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
                  </div>
                </>
              )}
              {/* Challenge picker */}
              {flowForm.type === "challenge_start" && (
                <>
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">Challenge *</span>
                      {!editingFlowItem && (
                        <button type="button" onClick={() => setFlowInlineCreate(v => !v)} className="text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#dc2626] hover:text-red-400 transition-colors">
                          {flowInlineCreate ? "← Select existing" : "+ Create new"}
                        </button>
                      )}
                    </div>
                    {flowInlineCreate ? (
                      <div className="space-y-3 bg-[#0f0f0f] border border-[#333] rounded-lg p-4">
                        <p className="text-[10px] text-purple-400 uppercase font-bold tracking-widest font-rajdhani">New Challenge</p>
                        <input value={flowInlineChallengeData.title} onChange={e => setFlowInlineChallengeData(f => ({ ...f, title: e.target.value }))} placeholder="Challenge title *" className={inputCls} />
                        <input value={flowInlineChallengeData.numberLabel} onChange={e => setFlowInlineChallengeData(f => ({ ...f, numberLabel: e.target.value }))} placeholder="Number label (e.g. Challenge 01)" className={inputCls} />
                        <div className="flex gap-3 items-center bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-3">
                          <input type="color" value={flowInlineChallengeData.numberColor} onChange={e => setFlowInlineChallengeData(f => ({ ...f, numberColor: e.target.value }))} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
                          <span className="text-sm text-[#888] font-mono">{flowInlineChallengeData.numberColor}</span>
                        </div>
                      </div>
                    ) : (
                      <select value={flowForm.challengeId} onChange={e => setFlowForm(f => ({ ...f, challengeId: e.target.value }))} className={selectCls}>
                        <option value="">— Select challenge —</option>
                        {challenges.map((c: any) => (
                          <option key={c.id} value={c.id}>{c.numberLabel || c.title}</option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div>
                    <label className={labelCls}>Description</label>
                    <textarea value={flowForm.description} onChange={e => setFlowForm(f => ({ ...f, description: e.target.value }))} rows={2} placeholder="Optional note for this step" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
                  </div>
                </>
              )}
              {/* Live Call picker */}
              {flowForm.type === "live_call" && (
                <>
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">Live Call *</span>
                      {!editingFlowItem && (
                        <button type="button" onClick={() => setFlowInlineCreate(v => !v)} className="text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#dc2626] hover:text-red-400 transition-colors">
                          {flowInlineCreate ? "← Select existing" : "+ Create new"}
                        </button>
                      )}
                    </div>
                    {flowInlineCreate ? (
                      <div className="space-y-3 bg-[#0f0f0f] border border-[#333] rounded-lg p-4">
                        <p className="text-[10px] text-blue-400 uppercase font-bold tracking-widest font-rajdhani">New Live Call</p>
                        <input value={flowInlineLiveCallData.title} onChange={e => setFlowInlineLiveCallData(f => ({ ...f, title: e.target.value }))} placeholder="Title *" className={inputCls} />
                        <input type="datetime-local" value={flowInlineLiveCallData.scheduledAt} onChange={e => setFlowInlineLiveCallData(f => ({ ...f, scheduledAt: e.target.value }))} className={inputCls} />
                        <div className="grid grid-cols-2 gap-3">
                          <input value={flowInlineLiveCallData.label} onChange={e => setFlowInlineLiveCallData(f => ({ ...f, label: e.target.value }))} placeholder="Label (e.g. LIVE CALL:)" className={inputCls} />
                          <div className="flex gap-3 items-center bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-3">
                            <input type="color" value={flowInlineLiveCallData.labelColor} onChange={e => setFlowInlineLiveCallData(f => ({ ...f, labelColor: e.target.value }))} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
                            <span className="text-sm text-[#888] font-mono">{flowInlineLiveCallData.labelColor}</span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <select value={flowForm.liveCallId} onChange={e => setFlowForm(f => ({ ...f, liveCallId: e.target.value }))} className={selectCls}>
                        <option value="">— Select live call —</option>
                        {liveCalls.map((lc: any) => (
                          <option key={lc.id} value={lc.id}>{lc.title}</option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div>
                    <label className={labelCls}>Description</label>
                    <textarea value={flowForm.description} onChange={e => setFlowForm(f => ({ ...f, description: e.target.value }))} rows={2} placeholder="Optional note for this step" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
                  </div>
                </>
              )}
            </div>
            <div className="px-6 py-4 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3">
              <button onClick={() => setShowFlowForm(false)} className="px-6 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all">Cancel</button>
              <button onClick={handleSaveFlow} disabled={addFlowItem.isPending || updateFlowItem.isPending} className="bg-[#dc2626] hover:bg-red-700 text-white px-8 py-2 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2">
                {(addFlowItem.isPending || updateFlowItem.isPending) && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CHALLENGE FORM ────────────────────────────────────────────── */}
      {showChallengeForm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-2xl rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
            <div className="px-6 py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a] flex-shrink-0">
              <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0]">{editingChallenge ? "Edit Challenge" : "New Challenge"}</h3>
              <button onClick={() => setShowChallengeForm(false)} className="text-[#888] hover:text-white"><X size={18} /></button>
            </div>
            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              {/* Basic fields */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Challenge Number</label>
                  <input
                    type="number" min="1"
                    value={challengeForm.challengeNumber}
                    onChange={e => {
                      const num = Number(e.target.value);
                      setChallengeForm(f => ({
                        ...f,
                        challengeNumber: num,
                        numberLabel: !numberLabelManual ? `Challenge ${String(num).padStart(2, "0")}:` : f.numberLabel,
                      }));
                    }}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Title *</label>
                  <input value={challengeForm.title} onChange={e => setChallengeForm(f => ({ ...f, title: e.target.value }))} className={inputCls} />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">Number Label</span>
                  {numberLabelManual && !editingChallenge && (
                    <button type="button" onClick={() => { setNumberLabelManual(false); setChallengeForm(f => ({ ...f, numberLabel: `Challenge ${String(f.challengeNumber).padStart(2, "0")}:` })); }}
                      className="text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#888] hover:text-[#a0a0a0] transition-colors">↺ Auto</button>
                  )}
                </div>
                <input value={challengeForm.numberLabel} onChange={e => { setNumberLabelManual(true); setChallengeForm(f => ({ ...f, numberLabel: e.target.value })); }} placeholder="e.g. Challenge 01:" className={inputCls} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Number Color</label>
                  <div className="flex gap-3 items-center bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-3">
                    <input type="color" value={challengeForm.numberColor} onChange={e => setChallengeForm(f => ({ ...f, numberColor: e.target.value }))} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
                    <span className="text-sm text-[#888] font-mono">{challengeForm.numberColor}</span>
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Challenge Type</label>
                  <select
                    value={challengeForm.type}
                    onChange={e => {
                      const t = e.target.value;
                      setChallengeForm(f => ({ ...f, type: t }));
                      resetQuizState(null, t);
                    }}
                    className={selectCls}
                  >
                    <option value="watch">Watch (Video)</option>
                    <option value="quiz">Quiz</option>
                    <option value="written">Written</option>
                    <option value="matching">Matching</option>
                    <option value="flashcard">Flashcard</option>
                  </select>
                </div>
              </div>
              <div>
                <label className={labelCls}>Description</label>
                <textarea value={challengeForm.description} onChange={e => setChallengeForm(f => ({ ...f, description: e.target.value }))} rows={2}
                  placeholder="Optional description shown to members"
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
              </div>

              {/* ── Quiz editor ── */}
              {challengeForm.type === "quiz" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className={labelCls} style={{ margin: 0 }}>Questions</span>
                    <button type="button" onClick={() => setQuizQuestions(qs => [...qs, { id: mkId(), question: "", options: [{ id: "a", text: "", correct: true }, { id: "b", text: "", correct: false }] }])}
                      className="text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#dc2626] hover:text-red-400 transition-colors flex items-center gap-1">
                      <Plus size={12} /> Add Question
                    </button>
                  </div>
                  {quizQuestions.map((q, qi) => (
                    <div key={q.id} className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4 space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#888]">Q{qi + 1}</span>
                        <input
                          value={q.question} placeholder="Question text"
                          onChange={e => setQuizQuestions(qs => qs.map((x, i) => i === qi ? { ...x, question: e.target.value } : x))}
                          className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm"
                        />
                        <button type="button" onClick={() => setQuizQuestions(qs => qs.filter((_, i) => i !== qi))} className="text-[#888] hover:text-red-400 transition-colors flex-shrink-0"><Trash2 size={14} /></button>
                      </div>
                      <div className="space-y-2 pl-6">
                        {q.options.map((opt: any, oi: number) => (
                          <div key={opt.id} className="flex items-center gap-2">
                            <input type="radio" checked={opt.correct} onChange={() => setQuizQuestions(qs => qs.map((x, i) => i === qi ? { ...x, options: x.options.map((o: any) => ({ ...o, correct: o.id === opt.id })) } : x))}
                              className="accent-[#dc2626] flex-shrink-0" title="Mark as correct" />
                            <span className="text-[10px] font-mono text-[#888] w-4">{opt.id}</span>
                            <input value={opt.text} placeholder={`Option ${opt.id.toUpperCase()}`}
                              onChange={e => setQuizQuestions(qs => qs.map((x, i) => i === qi ? { ...x, options: x.options.map((o: any) => o.id === opt.id ? { ...o, text: e.target.value } : o) } : x))}
                              className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-8 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                            {q.options.length > 2 && (
                              <button type="button" onClick={() => setQuizQuestions(qs => qs.map((x, i) => i === qi ? { ...x, options: x.options.filter((o: any) => o.id !== opt.id) } : x))}
                                className="text-[#777] hover:text-red-400 transition-colors flex-shrink-0"><X size={12} /></button>
                            )}
                          </div>
                        ))}
                        {q.options.length < 5 && (
                          <button type="button" onClick={() => {
                            const ids = ["a","b","c","d","e"];
                            const nextId = ids.find(id => !q.options.some((o: any) => o.id === id)) ?? mkId();
                            setQuizQuestions(qs => qs.map((x, i) => i === qi ? { ...x, options: [...x.options, { id: nextId, text: "", correct: false }] } : x));
                          }} className="text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#777] hover:text-[#a0a0a0] transition-colors flex items-center gap-1">
                            <Plus size={10} /> Add Option
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {quizQuestions.length === 0 && (
                    <p className="text-[#777] text-xs text-center py-4">No questions yet. Click "Add Question" to start.</p>
                  )}
                </div>
              )}

              {/* ── Written editor ── */}
              {challengeForm.type === "written" && (
                <div className="space-y-3">
                  <div>
                    <label className={labelCls}>Prompt *</label>
                    <textarea value={writtenPrompt} onChange={e => setWrittenPrompt(e.target.value)} rows={3} placeholder="What should members write about?"
                      className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
                  </div>
                  <div>
                    <label className={labelCls}>Placeholder text (optional)</label>
                    <input value={writtenPlaceholder} onChange={e => setWrittenPlaceholder(e.target.value)} placeholder="e.g. Write your answer here..."
                      className={inputCls} />
                  </div>
                </div>
              )}

              {/* ── Matching editor ── */}
              {challengeForm.type === "matching" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className={labelCls} style={{ margin: 0 }}>Pairs</span>
                    <button type="button" onClick={() => setMatchingPairs(ps => [...ps, { id: mkId(), left: "", right: "" }])}
                      className="text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#dc2626] hover:text-red-400 transition-colors flex items-center gap-1">
                      <Plus size={12} /> Add Pair
                    </button>
                  </div>
                  <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                    <span className="text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#777] text-center">Term</span>
                    <span className="text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#777] text-center">Definition</span>
                    <span />
                  </div>
                  {matchingPairs.map((p, pi) => (
                    <div key={p.id} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                      <input value={p.left} placeholder="Term" onChange={e => setMatchingPairs(ps => ps.map((x, i) => i === pi ? { ...x, left: e.target.value } : x))}
                        className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                      <input value={p.right} placeholder="Definition" onChange={e => setMatchingPairs(ps => ps.map((x, i) => i === pi ? { ...x, right: e.target.value } : x))}
                        className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                      <button type="button" onClick={() => setMatchingPairs(ps => ps.filter((_, i) => i !== pi))} disabled={matchingPairs.length <= 1}
                        className="text-[#888] hover:text-red-400 transition-colors disabled:opacity-30"><Trash2 size={14} /></button>
                    </div>
                  ))}
                  {matchingPairs.length === 0 && (
                    <p className="text-[#777] text-xs text-center py-4">No pairs yet. Click "Add Pair" to start.</p>
                  )}
                </div>
              )}

              {/* ── Flashcard editor ── */}
              {challengeForm.type === "flashcard" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className={labelCls} style={{ margin: 0 }}>Cards</span>
                    <button type="button" onClick={() => setFlashCards(cs => [...cs, { id: mkId(), front: "", back: "" }])}
                      className="text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#dc2626] hover:text-red-400 transition-colors flex items-center gap-1">
                      <Plus size={12} /> Add Card
                    </button>
                  </div>
                  {flashCards.map((c, ci) => (
                    <div key={c.id} className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4 space-y-2">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#888]">Card {ci + 1}</span>
                        <button type="button" onClick={() => setFlashCards(cs => cs.filter((_, i) => i !== ci))} disabled={flashCards.length <= 1}
                          className="text-[#777] hover:text-red-400 transition-colors disabled:opacity-30"><Trash2 size={13} /></button>
                      </div>
                      <input value={c.front} placeholder="Front (question / term)" onChange={e => setFlashCards(cs => cs.map((x, i) => i === ci ? { ...x, front: e.target.value } : x))}
                        className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                      <input value={c.back} placeholder="Back (answer / definition)" onChange={e => setFlashCards(cs => cs.map((x, i) => i === ci ? { ...x, back: e.target.value } : x))}
                        className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                    </div>
                  ))}
                  {flashCards.length === 0 && (
                    <p className="text-[#777] text-xs text-center py-4">No cards yet. Click "Add Card" to start.</p>
                  )}
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3 flex-shrink-0">
              <button onClick={() => setShowChallengeForm(false)} className="px-6 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all">Cancel</button>
              <button onClick={handleSaveChallenge} disabled={createChallenge.isPending || updateChallenge.isPending} className="bg-[#dc2626] hover:bg-red-700 text-white px-8 py-2 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2">
                {(createChallenge.isPending || updateChallenge.isPending) && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── EPISODE FORM ──────────────────────────────────────────────── */}
      {showEpisodeForm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-md rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-6 py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0]">{editingEpisode ? "Edit Episode" : "New Episode"}</h3>
              <button onClick={() => setShowEpisodeForm(false)} className="text-[#888] hover:text-white"><X size={18} /></button>
            </div>
            <div className="p-6 space-y-4">
              <div><label className={labelCls}>Title *</label><input value={episodeForm.title} onChange={e => setEpisodeForm(f => ({ ...f, title: e.target.value }))} className={inputCls} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Type</label>
                  <select value={episodeForm.type} onChange={e => setEpisodeForm(f => ({ ...f, type: e.target.value }))} className={selectCls}>
                    {EPISODE_TYPES.map(t => <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Duration (sec)</label>
                  <input type="number" value={episodeForm.durationSeconds} onChange={e => setEpisodeForm(f => ({ ...f, durationSeconds: e.target.value }))} className={inputCls} />
                  {episodeForm.durationSeconds && Number(episodeForm.durationSeconds) > 0 && (
                    <p className="text-[10px] text-[#888] mt-1 font-mono">
                      ≈ {Math.floor(Number(episodeForm.durationSeconds) / 60)}m {Number(episodeForm.durationSeconds) % 60 > 0 ? `${Number(episodeForm.durationSeconds) % 60}s` : ""}
                    </p>
                  )}
                </div>
              </div>
              <div><label className={labelCls}>Type Label</label><input value={episodeForm.typeLabel} onChange={e => setEpisodeForm(f => ({ ...f, typeLabel: e.target.value }))} placeholder="e.g. IMPLEMENTATION" className={inputCls} /></div>
              <div>
                <label className={labelCls}>Video URL</label>
                <div className="flex items-center gap-2 mb-2">
                  <button type="button" onClick={() => epVideoInputRef.current?.click()} disabled={epVideoUploading}
                    className="flex items-center gap-1.5 bg-[#1a1a1a] border border-[#2a2a2a] text-[#a0a0a0] px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-widest font-rajdhani hover:border-[#dc2626] transition-all disabled:opacity-50">
                    {epVideoUploading ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />}
                    {epVideoUploading
                      ? epUploadProgress > 0 ? `${epUploadProgress}%` : "Preparing..."
                      : "Upload to Bunny"}
                  </button>
                  {episodeForm.videoUrl && episodeForm.videoUrl.includes("iframe.mediadelivery.net") && (
                    <span className="text-[10px] text-green-500 font-rajdhani font-bold uppercase tracking-widest">Bunny Stream</span>
                  )}
                  <input ref={epVideoInputRef} type="file" accept="video/*" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; if (f) handleEpisodeVideoUpload(f); e.target.value = ""; }} />
                </div>
                <input value={episodeForm.videoUrl} onChange={e => setEpisodeForm(f => ({ ...f, videoUrl: e.target.value }))} placeholder="Or paste embed URL manually..." className={inputCls} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Lock Icon</label>
                  <select value={episodeForm.lockIconType} onChange={e => setEpisodeForm(f => ({ ...f, lockIconType: e.target.value }))} className={selectCls}>
                    {LOCK_ICON_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Completed Icon</label>
                  <select value={episodeForm.completedIconType} onChange={e => setEpisodeForm(f => ({ ...f, completedIconType: e.target.value }))} className={selectCls}>
                    {COMPLETED_ICON_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3">
              <button onClick={() => setShowEpisodeForm(false)} className="px-6 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all">Cancel</button>
              <button onClick={handleSaveEpisode} disabled={createEpisode.isPending || updateEpisode.isPending || epVideoUploading} className="bg-[#dc2626] hover:bg-red-700 text-white px-8 py-2 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2 disabled:opacity-60">
                {(createEpisode.isPending || updateEpisode.isPending) && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── LIVE CALL FORM (full 15 fields) ──────────────────────────── */}
      {showLiveCallForm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-6 py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0]">{editingLiveCall ? "Edit Live Call" : "New Live Call"}</h3>
              <button onClick={() => setShowLiveCallForm(false)} className="text-[#888] hover:text-white"><X size={18} /></button>
            </div>
            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              <div><label className={labelCls}>Title *</label><input value={liveCallForm.title} onChange={e => setLiveCallForm(f => ({ ...f, title: e.target.value }))} placeholder="Session title" className={inputCls} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Type</label>
                  <select value={liveCallForm.type} onChange={e => setLiveCallForm(f => ({ ...f, type: e.target.value }))} className={selectCls}>
                    {LIVE_CALL_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div><label className={labelCls}>Scheduled At *</label><input type="datetime-local" value={liveCallForm.scheduledAt} onChange={e => setLiveCallForm(f => ({ ...f, scheduledAt: e.target.value }))} className={inputCls} /></div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Label Text</label>
                  <input value={liveCallForm.label} onChange={e => setLiveCallForm(f => ({ ...f, label: e.target.value }))} placeholder="LIVE CALL:" className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Label Color</label>
                  <div className="flex gap-3 items-center bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-3">
                    <input type="color" value={liveCallForm.labelColor} onChange={e => setLiveCallForm(f => ({ ...f, labelColor: e.target.value }))} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
                    <span className="text-sm text-[#888] font-mono">{liveCallForm.labelColor}</span>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div><label className={labelCls}>Live URL</label><input value={liveCallForm.liveUrl} onChange={e => setLiveCallForm(f => ({ ...f, liveUrl: e.target.value }))} placeholder="https://meet..." className={inputCls} /></div>
                <div><label className={labelCls}>Unlocks Before (min)</label><input type="number" value={liveCallForm.liveUrlUnlocksMinutesBefore} onChange={e => setLiveCallForm(f => ({ ...f, liveUrlUnlocksMinutesBefore: e.target.value }))} className={inputCls} /></div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div><label className={labelCls}>Recording URL</label><input value={liveCallForm.recordingUrl} onChange={e => setLiveCallForm(f => ({ ...f, recordingUrl: e.target.value }))} className={inputCls} /></div>
                <div><label className={labelCls}>Recording Label</label><input value={liveCallForm.recordingLabel} onChange={e => setLiveCallForm(f => ({ ...f, recordingLabel: e.target.value }))} placeholder="Watch Recording" className={inputCls} /></div>
              </div>
              <div><label className={labelCls}>Prerequisite Note</label><input value={liveCallForm.prerequisiteNote} onChange={e => setLiveCallForm(f => ({ ...f, prerequisiteNote: e.target.value }))} placeholder="Complete challenge 3 before joining" className={inputCls} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Hard Prerequisite (optional)</label>
                  <select value={liveCallForm.prerequisiteChallengeId} onChange={e => setLiveCallForm(f => ({ ...f, prerequisiteChallengeId: e.target.value }))} className={inputCls}>
                    <option value="">— None —</option>
                    {challenges.map((c: any) => (
                      <option key={c.id} value={c.id}>{c.numberLabel} — {c.title}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-[#888] mt-1">Member must complete this challenge to join</p>
                </div>
                <div>
                  <label className={labelCls}>Auto-unlock after session (optional)</label>
                  <select value={liveCallForm.postSessionUnlockChallengeId} onChange={e => setLiveCallForm(f => ({ ...f, postSessionUnlockChallengeId: e.target.value }))} className={inputCls}>
                    <option value="">— None —</option>
                    {challenges.map((c: any) => (
                      <option key={c.id} value={c.id}>{c.numberLabel} — {c.title}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-[#888] mt-1">Unlocked for all enrollees when session ends</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div><label className={labelCls}>Facilitator Name</label><input value={liveCallForm.facilitatorName} onChange={e => setLiveCallForm(f => ({ ...f, facilitatorName: e.target.value }))} className={inputCls} /></div>
                <div><label className={labelCls}>Facilitator Title</label><input value={liveCallForm.facilitatorTitle} onChange={e => setLiveCallForm(f => ({ ...f, facilitatorTitle: e.target.value }))} placeholder="Head of Growth" className={inputCls} /></div>
              </div>
              <div><label className={labelCls}>Facilitator Description</label><textarea value={liveCallForm.facilitatorDescription} onChange={e => setLiveCallForm(f => ({ ...f, facilitatorDescription: e.target.value }))} rows={2} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" /></div>
              <div><label className={labelCls}>Stay Tuned Message</label><textarea value={liveCallForm.stayTunedMessage} onChange={e => setLiveCallForm(f => ({ ...f, stayTunedMessage: e.target.value }))} rows={2} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" /></div>
              <div>
                <label className={labelCls}>Stay Tuned Color</label>
                <div className="flex gap-3 items-center bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-3">
                  <input type="color" value={liveCallForm.stayTunedColor} onChange={e => setLiveCallForm(f => ({ ...f, stayTunedColor: e.target.value }))} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
                  <span className="text-sm text-[#888] font-mono">{liveCallForm.stayTunedColor}</span>
                </div>
              </div>
              <label className="flex items-center gap-3 cursor-pointer select-none p-3 rounded-lg border border-[#2a2a2a] bg-[#111]">
                <input
                  type="checkbox"
                  checked={liveCallForm.isWebinar}
                  onChange={e => setLiveCallForm(f => ({ ...f, isWebinar: e.target.checked }))}
                  className="w-4 h-4 accent-[#8b5cf6] rounded"
                />
                <div>
                  <span className="text-sm font-bold text-white">Webinar Mode</span>
                  <p className="text-xs mt-0.5" style={{ color: "#606060" }}>Members can watch but not publish audio/video</p>
                </div>
              </label>
              <label className="flex items-center gap-3 cursor-pointer select-none p-3 rounded-lg border border-[#2a2a2a] bg-[#111]">
                <input
                  type="checkbox"
                  checked={(liveCallForm as any).waitingRoomEnabled}
                  onChange={e => setLiveCallForm(f => ({ ...f, waitingRoomEnabled: e.target.checked } as any))}
                  className="w-4 h-4 accent-[#8b5cf6] rounded"
                />
                <div>
                  <span className="text-sm font-bold text-white">Waiting Room</span>
                  <p className="text-xs mt-0.5" style={{ color: "#606060" }}>Members wait for host to admit them individually</p>
                </div>
              </label>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani">Passcode (optional)</label>
                <input
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] mt-1 text-sm font-mono"
                  placeholder="Leave blank for no passcode"
                  value={(liveCallForm as any).passcode || ""}
                  onChange={e => setLiveCallForm(f => ({ ...f, passcode: e.target.value } as any))}
                />
              </div>
            </div>

            {/* External Meeting Link */}
            <div className="px-6 pb-5 space-y-3">
              <p className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani pt-1">External Meeting (optional)</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani">Provider Name</label>
                  <input
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] mt-1 text-sm"
                    placeholder="e.g. Zoom, Google Meet"
                    value={liveCallForm.externalMeetingProvider}
                    onChange={e => setLiveCallForm(f => ({ ...f, externalMeetingProvider: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani">Meeting Link</label>
                  <input
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] mt-1 text-sm"
                    placeholder="https://zoom.us/j/..."
                    value={liveCallForm.externalMeetingUrl}
                    onChange={e => setLiveCallForm(f => ({ ...f, externalMeetingUrl: e.target.value }))}
                  />
                </div>
              </div>
            </div>

            {/* Pre-Session Resources — only visible when editing an existing live call */}
            {editingLiveCall && (
              <>
                <div style={{ borderTop: "1px solid #2a2a2a" }} />
                <LiveCallResourcesSection lcId={editingLiveCall.id} />
              </>
            )}

            {/* Chapter Markers — only when editing AND recording URL is set */}
            {editingLiveCall && liveCallForm.recordingUrl && (
              <>
                <div style={{ borderTop: "1px solid #2a2a2a" }} />
                <ChapterMarkersSection lcId={editingLiveCall.id} />
              </>
            )}

            <div className="px-6 py-4 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3">
              <button onClick={() => setShowLiveCallForm(false)} className="px-6 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all">Cancel</button>
              <button onClick={handleSaveLiveCall} disabled={createLiveCall.isPending || updateLiveCall.isPending} className="bg-[#dc2626] hover:bg-red-700 text-white px-8 py-2 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2">
                {(createLiveCall.isPending || updateLiveCall.isPending) && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── ASSIGNMENT FORM ───────────────────────────────────────────── */}
      {showAssignmentForm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-md rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-6 py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0]">{editingAssignment ? "Edit Assignment" : "New Assignment"}</h3>
              <button onClick={() => setShowAssignmentForm(false)} className="text-[#888] hover:text-white"><X size={18} /></button>
            </div>
            <div className="p-6 space-y-4">
              <div><label className={labelCls}>Title *</label><input value={assignmentForm.title} onChange={e => setAssignmentForm(f => ({ ...f, title: e.target.value }))} className={inputCls} /></div>
              {/* Assignment type toggle */}
              <div>
                <label className={labelCls}>Assignment Type</label>
                <div className="grid grid-cols-2 gap-2 mt-1">
                  {[
                    { value: "qa", label: "Question & Answer" },
                    { value: "image_upload", label: "Image Upload" },
                    { value: "file_upload", label: "File Upload" },
                    { value: "video_upload", label: "Video Upload" },
                  ].map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setAssignmentForm(f => ({
                        ...f,
                        assignmentType: opt.value,
                        typeLabel: opt.value === "image_upload" ? "IMAGE" : opt.value === "file_upload" ? "FILE" : opt.value === "video_upload" ? "VIDEO" : (f.typeLabel || "QUESTION"),
                      }))}
                      className={`py-2 rounded-lg text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all border ${assignmentForm.assignmentType === opt.value ? "bg-[#dc2626] text-white border-[#dc2626]" : "bg-[#1a1a1a] text-[#888] border-[#2a2a2a] hover:text-white"}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className={labelCls}>{assignmentForm.assignmentType === "qa" ? "Question Text" : "Instructions (optional)"}</label>
                <textarea value={assignmentForm.questionText} onChange={e => setAssignmentForm(f => ({ ...f, questionText: e.target.value }))} rows={3} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
              </div>
              {/* Edit permission */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className={labelCls}>Allow Edit After Submit</label>
                  <button
                    type="button"
                    onClick={() => setAssignmentForm(f => ({ ...f, allowEdit: !f.allowEdit, editDeadline: f.allowEdit ? "" : f.editDeadline }))}
                    className={`w-10 h-5 rounded-full transition-colors relative ${assignmentForm.allowEdit ? "bg-[#dc2626]" : "bg-[#333]"}`}
                  >
                    <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-transform ${assignmentForm.allowEdit ? "translate-x-5" : "translate-x-0.5"}`} />
                  </button>
                </div>
                {assignmentForm.allowEdit && (
                  <div>
                    <label className={labelCls}>Edit Deadline (optional — leave blank for no deadline)</label>
                    <input type="datetime-local" value={assignmentForm.editDeadline} onChange={e => setAssignmentForm(f => ({ ...f, editDeadline: e.target.value }))} className={inputCls} />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div><label className={labelCls}>Type Label</label><input value={assignmentForm.typeLabel} onChange={e => setAssignmentForm(f => ({ ...f, typeLabel: e.target.value }))} placeholder="e.g. QUESTION" className={inputCls} /></div>
                <div>
                  <label className={labelCls}>Icon Type</label>
                  <select value={assignmentForm.iconType} onChange={e => setAssignmentForm(f => ({ ...f, iconType: e.target.value }))} className={selectCls}>
                    {ASSIGNMENT_ICON_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div><label className={labelCls}>Order</label><input type="number" min={1} value={assignmentForm.order} onChange={e => setAssignmentForm(f => ({ ...f, order: Number(e.target.value) }))} className={inputCls} /></div>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3">
              <button onClick={() => setShowAssignmentForm(false)} className="px-6 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all">Cancel</button>
              <button onClick={handleSaveAssignment} disabled={createAssignment.isPending || updateAssignment.isPending} className="bg-[#dc2626] hover:bg-red-700 text-white px-8 py-2 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2">
                {(createAssignment.isPending || updateAssignment.isPending) && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SHARED DELETE CONFIRMATION ────────────────────────────────── */}
      {/* RSVP modal */}
      {rsvpModalLcId && <RsvpModal lcId={rsvpModalLcId} onClose={() => setRsvpModalLcId(null)} />}

      {(deletingChallenge || deletingEpisode || deletingLiveCall || deletingAssignment || deletingQAPost || deletingQAReply || deletingFlowItem || deletingEnrollment) && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[250] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-sm rounded-2xl p-8 text-center shadow-2xl">
            <AlertCircle className="text-red-500 mx-auto mb-4" size={36} />
            <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0] mb-2">Confirm Delete?</h3>
            <p className="text-[#888] text-sm mb-6">This action cannot be undone.</p>
            <div className="flex gap-3">
              <button onClick={clearDeleting} className="flex-1 py-2.5 bg-[#1a1a1a] border border-[#333] rounded-lg text-[#a0a0a0] font-rajdhani font-bold text-[12px] uppercase tracking-widest hover:text-white transition-all">Cancel</button>
              <button
                onClick={() => {
                  if (deletingChallenge) handleDeleteChallenge(deletingChallenge);
                  if (deletingEpisode) handleDeleteEpisode(deletingEpisode);
                  if (deletingLiveCall) handleDeleteLiveCall(deletingLiveCall);
                  if (deletingAssignment) handleDeleteAssignment(deletingAssignment);
                  if (deletingQAPost) handleDeleteQAPost(deletingQAPost);
                  if (deletingQAReply) handleDeleteQAReply(deletingQAReply);
                  if (deletingFlowItem) handleDeleteFlow(deletingFlowItem);
                  if (deletingEnrollment) handleDeleteEnrollment(deletingEnrollment);
                }}
                className="flex-1 py-2.5 bg-[#dc2626] hover:bg-red-700 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

function RsvpModal({ lcId, onClose }: { lcId: string; onClose: () => void }) {
  const { data, isLoading } = useLiveCallRsvps(lcId, true);
  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[250] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-[#141414] border border-[#2a2a2a] w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-6 py-4 flex items-center justify-between" style={{ borderBottom: "1px solid #222" }}>
          <div>
            <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0] text-sm">RSVP List</h3>
            {data && (
              <p className="text-xs mt-0.5" style={{ color: "#a0a0a0" }}>
                {data.confirmed} confirmed · {data.declined} declined
              </p>
            )}
          </div>
          <button onClick={onClose} className="p-1 text-[#777] hover:text-white transition-colors"><X size={16} /></button>
        </div>
        <div className="max-h-96 overflow-y-auto">
          {isLoading ? (
            <p className="px-6 py-4 text-xs text-[#777]">Loading…</p>
          ) : !data || data.members.length === 0 ? (
            <p className="px-6 py-4 text-xs text-[#777]">No RSVPs yet.</p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr style={{ borderBottom: "1px solid #1a1a1a" }}>
                  <th className="text-left px-6 py-2 font-rajdhani font-bold uppercase tracking-widest text-[10px]" style={{ color: "#606060" }}>Member</th>
                  <th className="text-left px-6 py-2 font-rajdhani font-bold uppercase tracking-widest text-[10px]" style={{ color: "#606060" }}>Status</th>
                  <th className="text-left px-6 py-2 font-rajdhani font-bold uppercase tracking-widest text-[10px]" style={{ color: "#606060" }}>Time</th>
                </tr>
              </thead>
              <tbody>
                {data.members.map((r: any) => (
                  <tr key={r.id} style={{ borderBottom: "1px solid #111" }}>
                    <td className="px-6 py-2 text-[#a0a0a0]">
                      {r.member.firstName} {r.member.lastName || ""}
                      <span className="text-[#777] ml-1">({r.member.memberId})</span>
                    </td>
                    <td className="px-6 py-2">
                      <span className="font-bold" style={{ color: r.status === "confirmed" ? "#22c55e" : "#f87171" }}>
                        {r.status === "confirmed" ? "✓ Confirmed" : "✗ Declined"}
                      </span>
                    </td>
                    <td className="px-6 py-2 text-[#777]">{new Date(r.confirmedAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function SubmissionsList({ assignmentId }: { assignmentId: string }) {
  const { data, isLoading } = useListSubmissions(assignmentId);
  const submissions = (data as any)?.data || [];
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (isLoading) return <div className="px-5 py-4 bg-[#111]"><Loader2 size={16} className="animate-spin text-[#dc2626]" /></div>;
  if (!submissions.length) return <div className="px-5 py-4 bg-[#111] text-[12px] text-[#777] italic">No submissions yet.</div>;

  return (
    <div className="bg-[#111] border-t border-[#1a1a1a]">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[#1a1a1a]">
            <th className="text-left px-5 py-2 text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Member</th>
            <th className="text-left px-5 py-2 text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Submitted At</th>
            <th className="text-left px-5 py-2 text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Answer</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1a1a1a]">
          {submissions.map((s: any) => (
            <>
              <tr key={s.id} className="hover:bg-white/[0.02] transition-colors">
                <td className="px-5 py-3">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-full bg-[#1a1a1a] border border-[#2a2a2a] flex items-center justify-center text-[10px] text-[#dc2626] font-bold uppercase shrink-0">
                      {s.member?.firstName?.charAt(0) || "?"}
                    </div>
                    <span className="text-[12px] font-bold text-[#e0e0e0]">{s.member?.firstName} {s.member?.lastName}</span>
                  </div>
                </td>
                <td className="px-5 py-3 text-[12px] text-[#888] whitespace-nowrap">
                  {s.submittedAt ? format(new Date(s.submittedAt), "dd MMM yyyy HH:mm") : "—"}
                </td>
                <td className="px-5 py-3">
                  {s.answerText || s.imageUrl ? (
                    <button
                      onClick={() => setExpandedId(expandedId === s.id ? null : s.id)}
                      className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 font-rajdhani font-bold uppercase tracking-widest transition-colors"
                    >
                      {expandedId === s.id ? "Hide" : "View"} <ChevronRight size={11} className={`transition-transform ${expandedId === s.id ? "rotate-90" : ""}`} />
                    </button>
                  ) : (
                    <span className="text-[11px] text-[#777] italic">empty</span>
                  )}
                </td>
              </tr>
              {expandedId === s.id && (
                <tr key={`${s.id}-expand`} className="bg-[#0d0d0d]">
                  <td colSpan={3} className="px-5 py-3">
                    {s.answerText && <p className="text-[13px] text-[#c0c0c0] leading-relaxed whitespace-pre-wrap">{s.answerText}</p>}
                    {s.imageUrl && (
                      <div className="space-y-2">
                        <img src={s.imageUrl} alt="Submission" className="max-h-60 max-w-full rounded-lg object-contain" />
                        <a href={s.imageUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:underline">
                          <FileText size={11} /> Open full image
                        </a>
                      </div>
                    )}
                  </td>
                </tr>
              )}
            </>
          ))}
        </tbody>
      </table>
    </div>
  );
}
