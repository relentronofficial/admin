"use client";

// Support → Voice Broadcasts: an admin uploads a recorded message, picks a batch
// and a time. At that time the call rings inside the web and mobile app of every
// active member of the batch who has it open; when they answer the recording
// plays and the call ends with it. Calls are started by the "voice_broadcasts" scheduled job (switched on at /scheduled-jobs)
// between 9 AM and 9 PM IST. Admin / Super Admin only (enforced by the backend).

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Megaphone, Plus, Loader2, X, Upload, Trash2, Edit2, Ban, Users, AlertTriangle, PhoneCall, ListChecks, Music,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { useGetPresignedUrl } from "@/lib/hooks/useAdmin";
import {
  useListBatches,
  useVoiceBroadcasts,
  useVoiceBroadcastRecipients,
  useVoiceBroadcastCalls,
  useSaveVoiceBroadcast,
  useCancelVoiceBroadcast,
  useDeleteVoiceBroadcast,
  type VoiceBroadcast,
  type VoiceBroadcastStatus,
} from "@/lib/hooks/useTbt";
import { cn } from "@/lib/utils";

const MAX_AUDIO_SECONDS = 300;
const errMsg = (e: any, fallback: string) => e?.response?.data?.error || e?.error || e?.message || fallback;

const STATUS_BADGE: Record<VoiceBroadcastStatus, { label: string; cls: string }> = {
  scheduled: { label: "Scheduled", cls: "bg-[#3b82f6]/15 text-[#60a5fa]" },
  in_progress: { label: "Calling", cls: "bg-[#f59e0b]/15 text-[#fbbf24]" },
  completed: { label: "Completed", cls: "bg-[#16a34a]/15 text-[#22c55e]" },
  cancelled: { label: "Cancelled", cls: "bg-[#ef4444]/15 text-[#f87171]" },
  missed: { label: "Missed", cls: "bg-[#525252]/30 text-[#a3a3a3]" },
};

const CALL_BADGE: Record<string, { label: string; cls: string }> = {
  queued: { label: "Waiting", cls: "text-[#a0a0a0]" },
  calling: { label: "Dialling", cls: "text-[#fbbf24]" },
  ringing: { label: "Ringing", cls: "text-[#fbbf24]" },
  in_progress: { label: "On call", cls: "text-[#60a5fa]" },
  answered: { label: "Answered", cls: "text-[#22c55e]" },
  no_answer: { label: "No answer", cls: "text-[#f59e0b]" },
  busy: { label: "Busy", cls: "text-[#f59e0b]" },
  failed: { label: "Failed", cls: "text-[#ef4444]" },
  skipped: { label: "Not called", cls: "text-[#777]" },
  canceled: { label: "Cancelled", cls: "text-[#777]" },
  declined: { label: "Declined", cls: "text-[#f59e0b]" },
  not_open: { label: "App not open", cls: "text-[#777]" },
};

/** "YYYY-MM-DDTHH:mm" in IST ↔ instant. */
const istInputToIso = (v: string) => new Date(`${v}:00+05:30`).toISOString();
const isoToIstInput = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 16);
const fmtIst = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";
const fmtSecs = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

const detectAudioSeconds = (file: File): Promise<number> =>
  new Promise((resolve) => {
    const a = document.createElement("audio");
    a.preload = "metadata";
    const url = URL.createObjectURL(file);
    a.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(Number.isFinite(a.duration) ? a.duration : 0); };
    a.onerror = () => { URL.revokeObjectURL(url); resolve(0); };
    a.src = url;
  });

const labelCls = "block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1.5";
const inputCls = "w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm";

function BroadcastModal({ editing, batches, onClose }: { editing: VoiceBroadcast | null; batches: any[]; onClose: () => void }) {
  const [title, setTitle] = useState(editing?.title ?? "");
  const [batchId, setBatchId] = useState(editing?.batchId ?? "");
  const [when, setWhen] = useState(editing ? isoToIstInput(editing.scheduledAt) : "");
  const [audio, setAudio] = useState<{ url: string; name: string | null; seconds: number } | null>(
    editing ? { url: editing.audioUrl, name: editing.audioName, seconds: editing.audioSeconds } : null,
  );
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const presign = useGetPresignedUrl();
  const save = useSaveVoiceBroadcast();
  const recipients = useVoiceBroadcastRecipients(batchId);

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!/\.(mp3|wav)$/i.test(file.name)) { toast.error("Upload an MP3 or WAV file."); return; }
    const seconds = await detectAudioSeconds(file);
    if (!seconds) { toast.error("Could not read this recording. Try another MP3 or WAV file."); return; }
    if (seconds > MAX_AUDIO_SECONDS) { toast.error("The recording can be at most 5 minutes long."); return; }
    setUploading(true);
    try {
      const contentType = file.type || (file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : "audio/mpeg");
      const { uploadUrl, publicUrl } = await presign.mutateAsync({ filename: file.name, contentType, pathPrefix: "voice-broadcasts" });
      const put = await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": contentType } });
      if (!put.ok) throw new Error("Upload failed");
      setAudio({ url: publicUrl, name: file.name, seconds: Math.ceil(seconds) });
    } catch (e) {
      toast.error(errMsg(e, "Could not upload the recording"));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function submit() {
    if (!title.trim()) return toast.error("Give the broadcast a name.");
    if (!batchId) return toast.error("Choose a batch.");
    if (!audio) return toast.error("Upload the recorded message.");
    if (!when) return toast.error("Choose when to call.");
    const batchName = batches.find((b: any) => b.id === batchId)?.name ?? "this batch";
    const n = recipients.data?.callable;
    if (!window.confirm(
      `${editing ? "Save changes" : "Schedule this broadcast"}?\n\n${n ?? "All"} member${n === 1 ? "" : "s"} of ${batchName} will be called in the app on ${fmtIst(istInputToIso(when))} (IST). It rings only for those with the app open.`,
    )) return;
    try {
      await save.mutateAsync({
        id: editing?.id, title: title.trim(), batchId, audioUrl: audio.url, audioName: audio.name, audioSeconds: audio.seconds,
        scheduledAt: istInputToIso(when),
      });
      toast.success(editing ? "Broadcast updated" : "Broadcast scheduled");
      onClose();
    } catch (e) {
      toast.error(errMsg(e, "Could not save the broadcast"));
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-[#141414] border border-[#2a2a2a] rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222]">
          <h2 className="font-rajdhani text-lg font-bold uppercase tracking-wider text-[#f0f0f0]">{editing ? "Edit broadcast" : "New voice broadcast"}</h2>
          <button onClick={onClose} className="text-[#666] hover:text-white"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-4">
          <div>
            <label className={labelCls}>Name</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} placeholder="e.g. Week 3 kick-off message" className={inputCls} />
            <p className="mt-1.5 text-[11px] text-[#666]">Members see this name on the call screen.</p>
          </div>
          <div>
            <label className={labelCls}>Batch</label>
            <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className={cn(inputCls, "cursor-pointer")}>
              <option value="">Choose a batch…</option>
              {batches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            {batchId && (
              <p className="mt-1.5 text-[12px] text-[#888] flex items-center gap-1.5">
                <Users size={12} />
                {recipients.isLoading ? "Counting members…" : recipients.data
                  ? <>{recipients.data.callable} member{recipients.data.callable === 1 ? "" : "s"} will be called{recipients.data.noPhone ? <span className="text-[#f59e0b]"> · {recipients.data.noPhone} without a valid phone number</span> : null}</>
                  : "Could not count members"}
              </p>
            )}
          </div>
          <div>
            <label className={labelCls}>Recorded message (MP3 or WAV, up to 5 minutes)</label>
            {audio ? (
              <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[12px] text-[#a0a0a0]">
                  <span className="flex items-center gap-1.5 truncate"><Music size={12} /> {audio.name ?? "Recording"} · {fmtSecs(audio.seconds)}</span>
                  <button onClick={() => fileRef.current?.click()} className="text-[#dc2626] font-bold uppercase text-[11px] tracking-wider hover:underline shrink-0">Replace</button>
                </div>
                <audio controls src={audio.url} className="w-full h-9" />
              </div>
            ) : (
              <button
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="w-full h-20 border border-dashed border-[#333] rounded-lg flex items-center justify-center gap-2 text-[13px] text-[#a0a0a0] hover:border-[#dc2626] hover:text-white disabled:opacity-50"
              >
                {uploading ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} {uploading ? "Uploading…" : "Upload recording"}
              </button>
            )}
            {uploading && audio && <p className="text-[11px] text-[#888] mt-1">Uploading…</p>}
            <input ref={fileRef} type="file" accept=".mp3,.wav,audio/mpeg,audio/wav" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </div>
          <div>
            <label className={labelCls}>Call at (IST)</label>
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className={cn(inputCls, "[color-scheme:dark]")} />
            <p className="mt-1.5 text-[11px] text-[#666]">Between 9:00 AM and 9:00 PM IST, at least 5 minutes from now. The call can start up to about 2 minutes after this time and rings for 1 minute, only for members who have the app open then.</p>
          </div>
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-[#222]">
          <button onClick={onClose} className="px-4 h-10 rounded-lg bg-[#1f1f1f] border border-[#333] text-[12px] font-bold uppercase tracking-wider text-white hover:bg-[#2a2a2a]">Cancel</button>
          <button
            onClick={submit}
            disabled={save.isPending || uploading}
            className="px-5 h-10 rounded-lg bg-[#dc2626] hover:bg-red-700 text-[12px] font-bold uppercase tracking-wider text-white flex items-center gap-2 disabled:opacity-50"
          >
            {save.isPending && <Loader2 size={13} className="animate-spin" />} {editing ? "Save" : "Schedule"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CallsModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, isLoading } = useVoiceBroadcastCalls(id);
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-[#141414] border border-[#2a2a2a] rounded-xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222]">
          <h2 className="font-rajdhani text-lg font-bold uppercase tracking-wider text-[#f0f0f0] truncate">{data?.broadcast.title ?? "Calls"}</h2>
          <button onClick={onClose} className="text-[#666] hover:text-white"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto">
          {isLoading ? (
            <div className="py-16 flex justify-center"><Loader2 size={24} className="animate-spin text-[#dc2626]" /></div>
          ) : !data?.calls.length ? (
            <p className="py-16 text-center text-[13px] text-[#666]">
              {data?.broadcast.status === "scheduled" ? "Calls are listed here once the broadcast starts." : "No calls."}
            </p>
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-[#222] text-[10px] uppercase tracking-[2px] text-[#666] font-rajdhani">
                  <th className="text-left px-5 py-2.5">Member</th><th className="text-left px-3 py-2.5">Phone</th>
                  <th className="text-left px-3 py-2.5">Result</th><th className="text-right px-5 py-2.5">Length</th>
                </tr>
              </thead>
              <tbody>
                {data.calls.map((c) => {
                  const b = CALL_BADGE[c.status] ?? { label: c.status, cls: "text-[#a0a0a0]" };
                  return (
                    <tr key={c.id} className="border-b border-[#1e1e1e] last:border-0">
                      <td className="px-5 py-2.5">
                        {c.memberId ? <Link href={`/members/${c.memberId}`} className="text-[#f0f0f0] hover:text-[#dc2626]">{c.memberName ?? "Member"}</Link> : <span className="text-[#a0a0a0]">{c.memberName ?? "—"}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-[#a0a0a0] tabular-nums">{c.phone ?? "—"}</td>
                      <td className="px-3 py-2.5">
                        <span className={cn("font-semibold", b.cls)}>{b.label}</span>
                        {c.error && <div className="text-[11px] text-[#777]">{c.error}</div>}
                      </td>
                      <td className="px-5 py-2.5 text-right text-[#a0a0a0] tabular-nums">{c.durationSeconds ? fmtSecs(c.durationSeconds) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

export default function VoiceBroadcastsPage() {
  const { data, isLoading, isError, error } = useVoiceBroadcasts();
  const batchesQ = useListBatches();
  const cancel = useCancelVoiceBroadcast();
  const del = useDeleteVoiceBroadcast();
  const [editing, setEditing] = useState<VoiceBroadcast | "new" | null>(null);
  const [callsFor, setCallsFor] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const batches = useMemo(() => {
    const list = ((batchesQ.data as any)?.data ?? []) as any[];
    return list.filter((b) => b.isActive !== false && b.status !== "archived").sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [batchesQ.data]);
  const forbidden = isError && /Admin and Super Admin/.test(errMsg(error, ""));

  async function onCancel(b: VoiceBroadcast) {
    const msg = b.status === "in_progress"
      ? `Stop "${b.title}"? It stops ringing now. Members who already answered can finish listening.`
      : `Cancel "${b.title}"? No one will be called.`;
    if (!window.confirm(msg)) return;
    try { await cancel.mutateAsync(b.id); toast.success("Broadcast cancelled"); } catch (e) { toast.error(errMsg(e, "Could not cancel")); }
  }
  async function onDelete(b: VoiceBroadcast) {
    if (!window.confirm(`Delete "${b.title}"? This cannot be undone.`)) return;
    try { await del.mutateAsync(b.id); toast.success("Broadcast deleted"); } catch (e) { toast.error(errMsg(e, "Could not delete")); }
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex gap-3 items-start">
            <div className="w-1 bg-[#dc2626] rounded-full min-h-[44px]" />
            <div>
              <h1 className="font-rajdhani text-2xl font-bold tracking-tight text-[#f0f0f0] uppercase flex items-center gap-2">
                <Megaphone size={20} /> Voice Broadcasts
              </h1>
              <p className="text-[12px] text-[#888] font-medium uppercase tracking-[1px] font-rajdhani">
                Call a whole batch inside the app at a set time. It rings for members who have the app open; they hear your recording when they answer.
              </p>
            </div>
          </div>
          {!forbidden && (
            <div className="flex gap-2">
              <Link href="/support-calls" className="bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#333] text-white px-4 py-2.5 rounded-lg text-[13px] font-bold uppercase tracking-wider flex items-center gap-2">
                <PhoneCall size={15} /> Support Calls
              </Link>
              <button onClick={() => setEditing("new")} className="bg-[#dc2626] hover:bg-red-700 text-white px-5 py-2.5 rounded-lg text-[13px] font-bold uppercase tracking-wider flex items-center gap-2">
                <Plus size={15} /> New Broadcast
              </button>
            </div>
          )}
        </div>

        {data && (!data.provider.ready || !data.job.enabled) && (
          <div className="bg-[#f59e0b]/10 border border-[#f59e0b]/40 rounded-xl p-4 flex gap-3 text-[13px] text-[#fcd34d]">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Scheduled broadcasts will not call anyone yet.</p>
              {!data.provider.ready && <p className="text-[#e5c07b]">Calling is not set up on the server: {data.provider.problem}</p>}
              {!data.job.enabled && (
                <p className="text-[#e5c07b]">
                  The <b>Voice broadcasts</b> job is switched off. Switch it on in <Link href="/scheduled-jobs" className="underline hover:text-white">Scheduled Jobs</Link> for calls to go out.
                  A broadcast more than an hour late is marked missed, never called late.
                </p>
              )}
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="flex justify-center py-20"><Loader2 size={32} className="animate-spin text-[#dc2626]" /></div>
        ) : isError ? (
          <p className="text-center py-16 text-[13px] text-[#ef4444]">{errMsg(error, "Could not load voice broadcasts")}</p>
        ) : !data?.broadcasts.length ? (
          <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl py-16 flex flex-col items-center gap-3">
            <Megaphone size={32} className="text-[#333]" />
            <p className="text-[#555] font-rajdhani font-bold uppercase tracking-widest text-sm">No voice broadcasts yet</p>
          </div>
        ) : (
          <div className="grid gap-3">
            {data.broadcasts.map((b) => {
              const badge = STATUS_BADGE[b.status] ?? STATUS_BADGE.missed;
              const c = b.calls;
              const placedAny = c.total - c.skipped - c.pending - c.canceled > 0 || b.status === "in_progress";
              const startsIn = new Date(b.scheduledAt).getTime() - nowMs;
              return (
                <div key={b.id} className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[15px] font-bold text-[#f0f0f0] truncate">{b.title}</h3>
                        <span className={cn("px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider", badge.cls)}>{badge.label}</span>
                      </div>
                      <p className="text-[12px] text-[#888] mt-0.5">
                        {b.batchName ?? "Batch removed"} · {fmtIst(b.scheduledAt)} IST
                        {b.status === "scheduled" && startsIn > 0 && startsIn < 86_400_000 && <> · in {Math.round(startsIn / 60_000)} min</>}
                        {b.createdByName && <> · by {b.createdByName}</>}
                      </p>
                      {b.lastError && <p className="text-[12px] text-[#f87171] mt-0.5">{b.lastError}</p>}
                      {b.status === "cancelled" && b.cancelledByName && <p className="text-[12px] text-[#777] mt-0.5">Cancelled by {b.cancelledByName}</p>}
                    </div>
                    <div className="flex gap-1.5">
                      {c.total > 0 && (
                        <button onClick={() => setCallsFor(b.id)} title="See every call" className="h-8 px-3 rounded-lg bg-[#1f1f1f] border border-[#333] text-[11px] font-bold uppercase tracking-wider text-white hover:bg-[#2a2a2a] flex items-center gap-1.5">
                          <ListChecks size={13} /> Calls
                        </button>
                      )}
                      {b.status === "scheduled" && (
                        <button onClick={() => setEditing(b)} title="Edit" className="h-8 w-8 rounded-lg bg-[#1f1f1f] border border-[#333] text-[#a0a0a0] hover:text-white flex items-center justify-center"><Edit2 size={13} /></button>
                      )}
                      {(b.status === "scheduled" || b.status === "in_progress") && (
                        <button onClick={() => onCancel(b)} title={b.status === "in_progress" ? "Stop" : "Cancel"} className="h-8 w-8 rounded-lg bg-[#1f1f1f] border border-[#333] text-[#f59e0b] hover:text-white flex items-center justify-center"><Ban size={13} /></button>
                      )}
                      {(b.status === "scheduled" || b.status === "cancelled" || b.status === "missed") && !placedAny && (
                        <button onClick={() => onDelete(b)} title="Delete" className="h-8 w-8 rounded-lg bg-[#1f1f1f] border border-[#333] text-[#ef4444] hover:text-white flex items-center justify-center"><Trash2 size={13} /></button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <audio controls preload="none" src={b.audioUrl} className="h-8 max-w-[320px]" />
                    <span className="text-[11px] text-[#666]">{fmtSecs(b.audioSeconds)}</span>
                  </div>
                  {c.total > 0 && (
                    <div className="flex gap-4 flex-wrap text-[12px]">
                      <span className="text-[#22c55e]">{c.answered} answered</span>
                      <span className="text-[#f59e0b]">{c.noAnswer + c.busy} not answered</span>
                      {c.declined > 0 && <span className="text-[#f59e0b]">{c.declined} declined</span>}
                      {c.notOpen > 0 && <span className="text-[#777]">{c.notOpen} app not open</span>}
                      {c.failed > 0 && <span className="text-[#ef4444]">{c.failed} failed</span>}
                      {c.pending > 0 && <span className="text-[#fbbf24]">{c.pending} in progress</span>}
                      {c.skipped > 0 && <span className="text-[#777]">{c.skipped} without a phone number</span>}
                      {c.canceled > 0 && <span className="text-[#777]">{c.canceled} cancelled</span>}
                      <span className="text-[#666]">of {c.total}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {editing && <BroadcastModal editing={editing === "new" ? null : editing} batches={batches} onClose={() => setEditing(null)} />}
      {callsFor && <CallsModal id={callsFor} onClose={() => setCallsFor(null)} />}
    </DashboardLayout>
  );
}
