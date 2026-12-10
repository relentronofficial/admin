"use client";

import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { CalendarDays, Check, ImagePlus, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import {
  useDecidePlannerRequest, useDeletePlannerEvent, useListBatches, usePlannerEvents, usePlannerRequests, useSavePlannerEvent,
} from "@/lib/hooks/useTbt";
import { useGetPresignedUrl } from "@/lib/hooks/useAdmin";

// Member calendar (user-web header calendar icon → /calendar). Admins plan events here:
// date range, city, cover, description, events inside an event, and who has it included
// (by batch). Anyone else can request it as an add-on; requests are confirmed or declined
// on the Requests tab. Backend: /api/planner/admin (modules/planner, lib/plannerLogic.ts).

const label = "block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1.5";
const input = "w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-[13px]";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const range = (a: string, b: string) => (a === b ? fmt(a) : `${fmt(a)} – ${fmt(b)}`);
const when = (d?: string | null) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";

type Tab = "events" | "requests";

interface Draft {
  id?: string;
  parentId: string | null;
  title: string;
  tagLabel: string;
  city: string;
  startDate: string;
  endDate: string;
  coverImageUrl: string;
  description: string;
  audienceNote: string;
  includeMode: "all" | "none" | "batches";
  includedBatchIds: string[];
  allowAddon: boolean;
  isPublished: boolean;
  sortOrder: number;
}

const emptyDraft = (parent?: any): Draft => ({
  parentId: parent?.id ?? null,
  title: "", tagLabel: "", city: parent?.city ?? "",
  startDate: parent?.startDate ?? "", endDate: parent?.endDate ?? "",
  coverImageUrl: "", description: "", audienceNote: "",
  includeMode: "all", includedBatchIds: [], allowAddon: true, isPublished: true, sortOrder: 0,
});

const draftOf = (e: any): Draft => ({
  id: e.id, parentId: e.parentId ?? null, title: e.title ?? "", tagLabel: e.tagLabel ?? "", city: e.city ?? "",
  startDate: e.startDate, endDate: e.endDate, coverImageUrl: e.coverImageUrl ?? "", description: e.description ?? "",
  audienceNote: e.audienceNote ?? "",
  includeMode: e.includedBatchIds === null ? "all" : (e.includedBatchIds ?? []).length === 0 ? "none" : "batches",
  includedBatchIds: e.includedBatchIds ?? [], allowAddon: !!e.allowAddon, isPublished: !!e.isPublished, sortOrder: e.sortOrder ?? 0,
});

function EventEditor({ draft: initial, parents, hasChildren, batches, onClose }: {
  draft: Draft; parents: any[]; hasChildren: boolean; batches: any[]; onClose: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const save = useSavePlannerEvent();
  const presign = useGetPresignedUrl();
  const [uploading, setUploading] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const { uploadUrl, publicUrl } = await presign.mutateAsync({ filename: file.name, contentType: file.type, bucket: "site-assets", pathPrefix: "planner" });
      const put = await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
      if (!put.ok) throw new Error("Upload failed");
      set("coverImageUrl", publicUrl);
    } catch (e: any) {
      toast.error(e?.message || "Upload failed");
    } finally { setUploading(false); }
  };

  const submit = async () => {
    if (!d.title.trim()) return toast.error("Give the event a title");
    if (!d.startDate) return toast.error("Pick the start date");
    if (d.endDate && d.endDate < d.startDate) return toast.error("The end date is before the start date");
    if (d.includeMode === "batches" && d.includedBatchIds.length === 0) return toast.error("Pick at least one batch, or choose another option");
    try {
      await save.mutateAsync({
        id: d.id,
        parentId: d.parentId,
        title: d.title, tagLabel: d.tagLabel, city: d.city,
        startDate: d.startDate, endDate: d.endDate || d.startDate,
        coverImageUrl: d.coverImageUrl, description: d.description, audienceNote: d.audienceNote,
        includedBatchIds: d.includeMode === "all" ? null : d.includeMode === "none" ? [] : d.includedBatchIds,
        allowAddon: d.allowAddon, isPublished: d.isPublished, sortOrder: Number(d.sortOrder) || 0,
      });
      toast.success(d.id ? "Event updated" : "Event added");
      onClose();
    } catch (e: any) {
      toast.error(e?.response?.data?.error || e?.message || "Could not save");
    }
  };

  const parent = parents.find((p) => p.id === d.parentId);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose} role="dialog" aria-modal="true" aria-label="Edit event">
      <div className="h-full w-full max-w-xl overflow-y-auto bg-[#141414] border-l border-[#2a2a2a] p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#606060]">{d.id ? "Edit event" : "New event"}</p>
            <h2 className="text-lg font-bold text-[#f0f0f0]">{d.title || "Untitled event"}</h2>
            {parent && <p className="text-[12px] text-[#a0a0a0]">Inside: {parent.title}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-[#a0a0a0] hover:text-white"><X size={18} /></button>
        </div>

        <div>
          <label className={label} htmlFor="pe-title">Title</label>
          <input id="pe-title" className={input} value={d.title} maxLength={200} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Winning Heart Advanced Leadership" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="pe-start">Start date</label>
            <input id="pe-start" type="date" className={input} value={d.startDate}
              onChange={(e) => { const v = e.target.value; setD((x) => ({ ...x, startDate: v, endDate: !x.endDate || x.endDate < v ? v : x.endDate })); }} />
          </div>
          <div>
            <label className={label} htmlFor="pe-end">End date</label>
            <input id="pe-end" type="date" className={input} value={d.endDate} min={d.startDate || undefined} onChange={(e) => set("endDate", e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="pe-city">City</label>
            <input id="pe-city" className={input} value={d.city} maxLength={120} onChange={(e) => set("city", e.target.value)} placeholder="e.g. Chennai" />
          </div>
          <div>
            <label className={label} htmlFor="pe-tag">Tag (on the card)</label>
            <input id="pe-tag" className={input} value={d.tagLabel} maxLength={60} onChange={(e) => set("tagLabel", e.target.value)} placeholder="e.g. uP! Journey" />
          </div>
        </div>

        {!hasChildren && (
          <div>
            <label className={label} htmlFor="pe-parent">Inside another event</label>
            <select id="pe-parent" className={input} value={d.parentId ?? ""} onChange={(e) => set("parentId", e.target.value || null)}>
              <option value="">No — a main event</option>
              {parents.filter((p) => p.id !== d.id).map((p) => <option key={p.id} value={p.id}>{p.title} ({range(p.startDate, p.endDate)})</option>)}
            </select>
          </div>
        )}

        <div>
          <span className={label}>Cover image</span>
          {d.coverImageUrl ? (
            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={d.coverImageUrl} alt="" className="h-40 w-full rounded-lg object-cover border border-[#2a2a2a]" />
              <button type="button" onClick={() => set("coverImageUrl", "")} className="absolute right-2 top-2 rounded-md bg-black/70 p-1.5 text-white" aria-label="Remove cover"><X size={14} /></button>
            </div>
          ) : (
            <label className="flex h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#333] text-[12px] text-[#a0a0a0] hover:border-[#dc2626]">
              {uploading ? <Loader2 size={18} className="animate-spin" /> : <ImagePlus size={18} />}
              {uploading ? "Uploading…" : "Upload a cover image"}
              <input type="file" accept="image/*" className="hidden" disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
            </label>
          )}
        </div>

        <div>
          <label className={label} htmlFor="pe-desc">Description</label>
          <textarea id="pe-desc" rows={4} maxLength={5000} className={`${input} h-auto py-2`} value={d.description} onChange={(e) => set("description", e.target.value)} />
        </div>
        <div>
          <label className={label} htmlFor="pe-aud">Who can attend</label>
          <textarea id="pe-aud" rows={2} maxLength={1000} className={`${input} h-auto py-2`} value={d.audienceNote} onChange={(e) => set("audienceNote", e.target.value)} placeholder="e.g. Aspiring leaders. Complimentary for BIG participants." />
        </div>

        <div className="space-y-2 rounded-lg border border-[#2a2a2a] p-3">
          <span className={label}>Included for</span>
          {([
            ["all", "Every member", "Shows as Included for everyone."],
            ["batches", "Selected batches", "Included for these batches; others can request it as an add-on."],
            ["none", "Nobody — add-on only", "Every member requests it; you confirm."],
          ] as const).map(([v, t, hint]) => (
            <label key={v} className="flex cursor-pointer items-start gap-2 text-[13px] text-[#f0f0f0]">
              <input type="radio" name="pe-include" className="mt-1 accent-[#dc2626]" checked={d.includeMode === v} onChange={() => set("includeMode", v)} />
              <span>{t}<span className="block text-[11px] text-[#808080]">{hint}</span></span>
            </label>
          ))}
          {d.includeMode === "batches" && (
            <div className="max-h-44 overflow-y-auto rounded-md border border-[#2a2a2a] p-2 space-y-1">
              {batches.length === 0 && <p className="text-[12px] text-[#606060]">No batches.</p>}
              {batches.map((b: any) => (
                <label key={b.id} className="flex cursor-pointer items-center gap-2 text-[12px] text-[#d0d0d0]">
                  <input type="checkbox" className="accent-[#dc2626]" checked={d.includedBatchIds.includes(b.id)}
                    onChange={(e) => set("includedBatchIds", e.target.checked ? [...d.includedBatchIds, b.id] : d.includedBatchIds.filter((x) => x !== b.id))} />
                  {b.name}
                </label>
              ))}
            </div>
          )}
          {d.includeMode !== "all" && (
            <label className="flex cursor-pointer items-center gap-2 pt-1 text-[13px] text-[#f0f0f0]">
              <input type="checkbox" className="accent-[#dc2626]" checked={d.allowAddon} onChange={(e) => set("allowAddon", e.target.checked)} />
              Other members can request it as an add-on
              {!d.allowAddon && <span className="text-[11px] text-[#808080]">(hidden from them)</span>}
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[#f0f0f0]">
            <input type="checkbox" className="accent-[#dc2626]" checked={d.isPublished} onChange={(e) => set("isPublished", e.target.checked)} />
            Show to members
          </label>
          <label className="flex items-center gap-2 text-[13px] text-[#a0a0a0]">
            Order
            <input type="number" className="w-20 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-2 text-white outline-none focus:border-[#dc2626]" value={d.sortOrder} onChange={(e) => set("sortOrder", Number(e.target.value))} />
          </label>
        </div>

        <div className="flex gap-2 pt-2">
          <button type="button" disabled={save.isPending || uploading} onClick={submit}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-[#dc2626] hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-50">
            {save.isPending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {d.id ? "Save changes" : "Add event"}
          </button>
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-lg border border-[#2a2a2a] text-sm text-[#a0a0a0] hover:text-white">Cancel</button>
        </div>
      </div>
    </div>
  );
}

function includeSummary(e: any, batchName: (id: string) => string) {
  if (e.includedBatchIds === null) return "Included for every member";
  const ids: string[] = e.includedBatchIds ?? [];
  const inc = ids.length ? `Included for ${ids.map(batchName).join(", ")}` : "Add-on only";
  return e.allowAddon ? (ids.length ? `${inc} · add-on for others` : inc) : `${inc} · hidden from others`;
}

function EventsTab({ batches }: { batches: any[] }) {
  const [scope, setScope] = useState<"upcoming" | "past">("upcoming");
  const { data = [], isLoading, isError, refetch } = usePlannerEvents(scope);
  const all = usePlannerEvents("all");
  const del = useDeletePlannerEvent();
  const [editing, setEditing] = useState<Draft | null>(null);
  const batchName = (id: string) => batches.find((b: any) => b.id === id)?.name ?? "a removed batch";

  const tops = data.filter((e) => !e.parentId);
  const kids = (id: string) => data.filter((e) => e.parentId === id);
  const allEvents = all.data ?? [];
  const parents = allEvents.filter((e) => !e.parentId);

  const remove = async (e: any) => {
    const inside = allEvents.filter((x) => x.parentId === e.id).length;
    if (!window.confirm(`Delete "${e.title}"${inside ? ` and the ${inside} event(s) inside it` : ""}? Members' requests for it are deleted too.`)) return;
    try { await del.mutateAsync(e.id); toast.success("Event deleted"); } catch (err: any) { toast.error(err?.response?.data?.error || "Could not delete"); }
  };

  const row = (e: any, child = false) => (
    <div key={e.id} className={`flex gap-3 ${child ? "rounded-lg border border-[#2a2a2a] bg-[#141414] p-3" : ""}`}>
      {e.coverImageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={e.coverImageUrl} alt="" className={`${child ? "h-14 w-20" : "h-20 w-28"} shrink-0 rounded-lg object-cover border border-[#2a2a2a]`} />
      ) : (
        <div className={`${child ? "h-14 w-20" : "h-20 w-28"} shrink-0 rounded-lg border border-[#2a2a2a] bg-[#1a1a1a] flex items-center justify-center text-[#606060]`}><CalendarDays size={18} /></div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className={`${child ? "text-[13px]" : "text-[15px]"} font-bold text-[#f0f0f0] break-words`}>{e.title}</p>
          {!e.isPublished && <span className="rounded border border-[#333] px-1.5 text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#a0a0a0]">Hidden</span>}
          {e.tagLabel && <span className="rounded bg-[#222] px-1.5 text-[10px] text-[#a0a0a0]">{e.tagLabel}</span>}
        </div>
        <p className="text-[12px] text-[#a0a0a0]">{range(e.startDate, e.endDate)}{e.city ? ` · ${e.city}` : ""}</p>
        <p className="text-[11px] text-[#808080]">{includeSummary(e, batchName)}</p>
        {(e.pendingRequests > 0 || e.confirmedRequests > 0) && (
          <p className="text-[11px] text-[#a0a0a0]">
            {e.pendingRequests > 0 && <span className="text-yellow-400">{e.pendingRequests} pending</span>}
            {e.pendingRequests > 0 && e.confirmedRequests > 0 && " · "}
            {e.confirmedRequests > 0 && <span className="text-green-400">{e.confirmedRequests} confirmed</span>}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-start gap-1">
        {!child && (
          <button type="button" onClick={() => setEditing(emptyDraft(e))} title="Add an event inside"
            className="inline-flex items-center gap-1 h-8 px-2 rounded-lg border border-[#2a2a2a] text-[11px] text-[#a0a0a0] hover:text-white"><Plus size={12} /> Inside</button>
        )}
        <button type="button" onClick={() => setEditing(draftOf(e))} aria-label={`Edit ${e.title}`} className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[#2a2a2a] text-[#a0a0a0] hover:text-white"><Pencil size={13} /></button>
        <button type="button" onClick={() => remove(e)} aria-label={`Delete ${e.title}`} className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[#2a2a2a] text-[#a0a0a0] hover:text-red-400"><Trash2 size={13} /></button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(["upcoming", "past"] as const).map((s) => (
          <button key={s} type="button" onClick={() => setScope(s)} aria-pressed={scope === s}
            className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold uppercase tracking-widest font-rajdhani ${scope === s ? "border-[#dc2626] text-white bg-[#dc2626]/10" : "border-[#2a2a2a] text-[#a0a0a0] hover:text-white"}`}>
            {s === "upcoming" ? "Upcoming" : "Past"}
          </button>
        ))}
        <button type="button" onClick={() => setEditing(emptyDraft())}
          className="ml-auto inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#dc2626] hover:bg-red-700 text-white text-xs font-semibold"><Plus size={14} /> Add event</button>
      </div>
      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 size={22} className="animate-spin text-[#606060]" /></div>
      ) : isError ? (
        <div className="py-12 text-center"><p className="text-[13px] text-red-400">Could not load events.</p><button type="button" onClick={() => refetch()} className="mt-2 text-[12px] text-[#a0a0a0] underline">Try again</button></div>
      ) : tops.length === 0 ? (
        <p className="py-12 text-center text-[13px] text-[#606060]">{scope === "upcoming" ? "No upcoming events. Add one and it shows in members' calendars." : "No past events."}</p>
      ) : (
        <ul className="space-y-3">
          {tops.map((e) => (
            <li key={e.id} className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4 space-y-3">
              {row(e)}
              {kids(e.id).length > 0 && (
                <div className="space-y-2 border-t border-[#2a2a2a] pt-3 pl-2">
                  <p className="text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#606060]">{kids(e.id).length} events inside</p>
                  {kids(e.id).map((c) => row(c, true))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <EventEditor draft={editing} parents={parents} batches={batches} onClose={() => setEditing(null)}
          hasChildren={!!editing.id && allEvents.some((x) => x.parentId === editing.id)} />
      )}
    </div>
  );
}

function RequestRow({ r }: { r: any }) {
  const decide = useDecidePlannerRequest();
  const [note, setNote] = useState("");
  const act = async (status: "confirmed" | "declined") => {
    try {
      await decide.mutateAsync({ id: r.id, status, adminNote: note.trim() || undefined });
      toast.success(status === "confirmed" ? "Confirmed — member notified" : "Declined — member notified");
    } catch (e: any) { toast.error(e?.response?.data?.error || "Could not update"); }
  };
  const statusCls: Record<string, string> = {
    pending: "text-yellow-400 border-yellow-500/30", confirmed: "text-green-400 border-green-500/30",
    declined: "text-red-400 border-red-500/30", cancelled: "text-[#a0a0a0] border-[#333]",
  };
  return (
    <li className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[14px] font-bold text-[#f0f0f0]">{r.memberName || "Member"} <span className="text-[12px] font-normal text-[#808080]">{[r.memberCode, r.memberPhone, r.batchName].filter(Boolean).join(" · ")}</span></p>
          <p className="text-[12px] text-[#a0a0a0]">{r.parentTitle ? `${r.parentTitle} › ` : ""}{r.eventTitle} · {range(r.startDate, r.endDate)}</p>
          <p className="text-[11px] text-[#606060]">Requested {when(r.createdAt)}{r.decidedAt ? ` · ${r.status} by ${r.decidedByName ?? "an admin"} ${when(r.decidedAt)}` : ""}</p>
        </div>
        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-widest font-rajdhani ${statusCls[r.status] ?? ""}`}>{r.status}</span>
      </div>
      {r.note && <p className="rounded-lg bg-[#141414] border border-[#2a2a2a] p-2 text-[12px] text-[#d0d0d0] whitespace-pre-line">{r.note}</p>}
      {r.adminNote && <p className="text-[12px] text-[#a0a0a0]">Note sent: {r.adminNote}</p>}
      {r.status !== "cancelled" && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Optional note to the member"
            className="flex-1 min-w-[180px] bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-[12px] text-white outline-none focus:border-[#dc2626]" />
          {r.status !== "confirmed" && (
            <button type="button" disabled={decide.isPending} onClick={() => act("confirmed")}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-semibold disabled:opacity-50"><Check size={12} /> Confirm</button>
          )}
          {r.status !== "declined" && (
            <button type="button" disabled={decide.isPending} onClick={() => act("declined")}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-red-500/30 text-[#f87171] bg-[rgba(220,38,38,0.12)] hover:bg-[rgba(220,38,38,0.2)] text-xs font-semibold disabled:opacity-50"><X size={12} /> Decline</button>
          )}
        </div>
      )}
    </li>
  );
}

function RequestsTab() {
  const [status, setStatus] = useState("pending");
  const { data = [], isLoading, isError, refetch } = usePlannerRequests(status);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {["pending", "confirmed", "declined", "cancelled", "all"].map((s) => (
          <button key={s} type="button" onClick={() => setStatus(s)} aria-pressed={status === s}
            className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold uppercase tracking-widest font-rajdhani ${status === s ? "border-[#dc2626] text-white bg-[#dc2626]/10" : "border-[#2a2a2a] text-[#a0a0a0] hover:text-white"}`}>{s}</button>
        ))}
      </div>
      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 size={22} className="animate-spin text-[#606060]" /></div>
      ) : isError ? (
        <div className="py-12 text-center"><p className="text-[13px] text-red-400">Could not load requests.</p><button type="button" onClick={() => refetch()} className="mt-2 text-[12px] text-[#a0a0a0] underline">Try again</button></div>
      ) : data.length === 0 ? (
        <p className="py-12 text-center text-[13px] text-[#606060]">No {status === "all" ? "" : `${status} `}requests.</p>
      ) : (
        <ul className="space-y-3">{data.map((r) => <RequestRow key={r.id} r={r} />)}</ul>
      )}
    </div>
  );
}

export default function PlannerPage() {
  const [tab, setTab] = useState<Tab>("events");
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("tab");
    if (p === "requests" || p === "events") setTab(p);
  }, []);
  const { data: batchRes } = useListBatches();
  const batches = useMemo(() => ((batchRes as any)?.data ?? []) as any[], [batchRes]);
  const pending = usePlannerRequests("pending");
  const pendingCount = pending.data?.length ?? 0;

  return (
    <DashboardLayout>
      <div className="space-y-5 p-6">
        <div>
          <h1 className="text-2xl font-bold text-[#f0f0f0] font-rajdhani uppercase tracking-widest">Calendar</h1>
          <p className="text-[13px] text-[#a0a0a0]">Events in the members&apos; calendar (the calendar icon in the member app header), and their add-on requests.</p>
        </div>
        <div className="flex gap-2 border-b border-[#2a2a2a]">
          {(["events", "requests"] as const).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)}
              className={`-mb-px border-b-2 px-3 py-2 text-[12px] font-bold uppercase tracking-widest font-rajdhani ${tab === t ? "border-[#dc2626] text-white" : "border-transparent text-[#a0a0a0] hover:text-white"}`}>
              {t === "events" ? "Events" : "Requests"}
              {t === "requests" && pendingCount > 0 && (
                <span className="ml-1.5 rounded-full bg-[#dc2626] px-1.5 text-[10px] text-white">{pendingCount}</span>
              )}
            </button>
          ))}
        </div>
        {tab === "events" ? <EventsTab batches={batches} /> : <RequestsTab />}
      </div>
    </DashboardLayout>
  );
}
