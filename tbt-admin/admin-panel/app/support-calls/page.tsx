"use client";

// Expert Support Call sessions (SUPPORT_CALLS_SPECKIT.md). Admins/super admins
// manage every session; mentor accounts see and manage only the sessions they
// host (enforced by the backend — the UI just hides the host picker).
// Availability: the admin publishes the exact dates/times they are free
// (Assign Slots); each time is one bookable slot on the member calendar.
import { useCallback, useEffect, useMemo, useState } from "react";
import { PhoneCall, Phone, Plus, Loader2, X, Users, Edit2, Ban, Link2, CheckCircle2, UserX, UserCheck, Trash2, CalendarDays, Coins } from "lucide-react";
import { toast } from "react-hot-toast";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { useMe } from "@/lib/hooks/useAdmin";
import {
  useListSupportSessions,
  useCreateSupportSession,
  useUpdateSupportSession,
  useCancelSupportSession,
  useDeleteSupportSession,
  useSupportSessionBookings,
  useMarkSupportBooking,
  useSupportCallHosts,
  useGetCallCoinPricing,
  useUpdateCallCoinPrice,
  useJoinSupportSessionAudio,
  SUPPORT_CALLS_DEMO,
  type SupportCallCategory,
  type SupportSession,
  type SupportSessionInput,
} from "@/lib/hooks/useTbt";
import { cn } from "@/lib/utils";
import { isAccountManager as isAccountManagerAdmin } from "@/components/admins/AlsoAccountManagerToggle";
import { AdminSupportAudioCall, type AudioCallJoin } from "@/components/support-calls/AdminSupportAudioCall";
import { DockedCall, callDock } from "@/components/calls/CallDock";
import { CallHistoryTab } from "@/components/support-calls/CallHistoryTab";

/** The in-app call opens 10 minutes before the start, like the member's Join. */
const CALL_OPENS_BEFORE_MS = 10 * 60_000;
function callWindowOpen(s: { status: string; startsAt: string; durationMinutes: number }, nowMs: number) {
  const start = new Date(s.startsAt).getTime();
  return s.status === "scheduled" && nowMs >= start - CALL_OPENS_BEFORE_MS && nowMs <= start + s.durationMinutes * 60_000;
}
import { SLOT_STATUS_BADGE, slotStatusLabel } from "@/lib/utils/supportSlots";
import {
  AssigneeField,
  CATEGORY_LABEL,
  PublishAvailabilityModal,
  SUPPORT_CALL_CATEGORIES as CATEGORIES,
  publishableCategories,
  ACCOUNT_MANAGER_ONLY_HINT,
  matchesCallType,
  type CallTypeFilter,
} from "@/components/support-calls/SlotAvailability";

const BOOKING_BADGE: Record<string, { label: string; color: string; bg: string }> = {
  booked: { label: "Booked", color: "#a78bfa", bg: "rgba(167,139,250,0.15)" },
  attended: { label: "Attended", color: "#22c55e", bg: "rgba(34,197,94,0.15)" },
  no_show: { label: "No-show", color: "#f59e0b", bg: "rgba(245,158,11,0.15)" },
  cancelled: { label: "Cancelled", color: "#ef4444", bg: "rgba(239,68,68,0.15)" },
};

const LABEL = "block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-2";
const INPUT =
  "w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white text-sm outline-none focus:border-[#dc2626]";

// Times are entered and shown in IST regardless of the admin's browser timezone.
const IST = "Asia/Kolkata";
function toIstInput(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
function fromIstInput(v: string): string {
  return new Date(`${v}:00+05:30`).toISOString();
}
function fmtIst(iso: string): string {
  return `${new Date(iso).toLocaleString("en-IN", {
    timeZone: IST, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  })} IST`;
}

function SessionFormModal({
  initial,
  canPickHost,
  onClose,
}: {
  initial: SupportSession | null;
  canPickHost: boolean;
  onClose: () => void;
}) {
  const create = useCreateSupportSession();
  const update = useUpdateSupportSession();
  const { data: me } = useMe();
  const [form, setForm] = useState({
    category: (initial?.category ?? "group_call") as SupportCallCategory,
    title: initial?.title ?? "",
    description: initial?.description ?? "",
    hostAdminId: initial?.hostAdminId ?? "",
    startsAt: initial ? toIstInput(initial.startsAt) : "",
    durationMinutes: initial?.durationMinutes ?? 45,
    capacity: initial?.capacity ?? 1,
    meetingUrl: initial?.meetingUrl ?? "",
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const busy = create.isPending || update.isPending;
  const isOneToOne = form.category === "one_to_one";
  // A booked slot never moves under its members: cancel and republish instead.
  const timeLocked = !!initial && initial.activeBookings > 0;

  const submit = async () => {
    if (busy) return;
    if (!form.title.trim()) return toast.error("Title is required");
    if (!form.startsAt) return toast.error("Start date and time are required");
    const data: SupportSessionInput = {
      category: form.category,
      title: form.title.trim(),
      description: form.description.trim() || null,
      // Only send the time when it changed, so other edits never touch it.
      ...(!initial || form.startsAt !== toIstInput(initial.startsAt) ? { startsAt: fromIstInput(form.startsAt) } : {}),
      ...(!initial || Number(form.durationMinutes) !== initial.durationMinutes ? { durationMinutes: Number(form.durationMinutes) } : {}),
      capacity: isOneToOne ? 1 : Number(form.capacity),
      meetingUrl: form.meetingUrl.trim() || null,
      // A slot keeps its person; the only change is an Admin taking an old unassigned slot for themselves.
      ...(initial && !initial.hostAdminId && form.hostAdminId ? { hostAdminId: form.hostAdminId } : {}),
    };
    try {
      if (initial) await update.mutateAsync({ id: initial.id, data });
      else await create.mutateAsync(data);
      toast.success(initial ? "Session updated" : "Session published");
      onClose();
    } catch (err: any) {
      toast.error(err?.message || "Could not save the session");
    }
  };

  return (
    <div className="fixed inset-0 z-[110] bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="bg-[#141414] border border-[#2a2a2a] rounded-t-2xl sm:rounded-xl w-full max-w-xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-[#1f1f1f]">
          <h2 className="font-rajdhani text-lg font-bold uppercase tracking-wide text-[#f0f0f0]">
            {initial ? "Edit Session" : "New Support Session"}
          </h2>
          <button onClick={onClose} className="text-[#606060] hover:text-white" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4">
          <div>
            <label className={LABEL}>Category</label>
            <select
              className={INPUT}
              value={form.category}
              disabled={!!initial && initial.activeBookings > 0}
              onChange={(e) => {
                const c = e.target.value as SupportCallCategory;
                setForm((f) => ({ ...f, category: c, capacity: c === "one_to_one" ? 1 : f.capacity }));
              }}
            >
              {publishableCategories(me, initial?.category).map((c) => <option key={c.id} value={c.id}>{c.icon} {c.label}</option>)}
            </select>
            {!isAccountManagerAdmin(me) && <p className="text-[11px] text-[#606060] mt-1">{ACCOUNT_MANAGER_ONLY_HINT}</p>}
            {!!initial && initial.activeBookings > 0 && (
              <p className="text-[11px] text-[#606060] mt-1">Category is locked once members have booked.</p>
            )}
          </div>
          <div>
            <label className={LABEL}>Title</label>
            <input className={INPUT} value={form.title} maxLength={200} onChange={(e) => set("title", e.target.value)} />
          </div>
          <div>
            <label className={LABEL}>Description</label>
            <textarea
              className={cn(INPUT, "h-24 py-3 resize-none")}
              value={form.description}
              maxLength={2000}
              onChange={(e) => set("description", e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <AssigneeField
              value={form.hostAdminId}
              onChange={(v) => set("hostAdminId", v)}
              claimable={canPickHost && !!initial && !initial.hostAdminId}
              lockedReason={initial && !initial.hostAdminId && initial.activeBookings > 0 ? "Members already booked this slot. Cancel it and publish a new slot of your own instead." : null}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-1">
              <label className={LABEL}>Starts (IST)</label>
              <input type="datetime-local" className={INPUT} value={form.startsAt} disabled={timeLocked}
                onChange={(e) => set("startsAt", e.target.value)} />
            </div>
            <div>
              <label className={LABEL}>Duration (min)</label>
              <input type="number" min={5} max={480} className={INPUT} value={form.durationMinutes} disabled={timeLocked}
                onChange={(e) => set("durationMinutes", Number(e.target.value))} />
            </div>
            <div>
              <label className={LABEL}>Seats</label>
              <input type="number" min={1} max={500} className={INPUT} value={isOneToOne ? 1 : form.capacity}
                disabled={isOneToOne} onChange={(e) => set("capacity", Number(e.target.value))} />
            </div>
          </div>
          {timeLocked && (
            <p className="text-[11px] text-[#f59e0b] -mt-2">
              Members have booked this slot, so its time and length are locked. To reschedule, cancel the slot (booked members are notified and get their call back) and publish a new time.
            </p>
          )}
          <div>
            <label className={LABEL}>Meeting link (optional — leave empty for an in-app voice call)</label>
            <input className={INPUT} value={form.meetingUrl} placeholder="https://…" onChange={(e) => set("meetingUrl", e.target.value)} />
            <p className="text-[11px] text-[#606060] mt-1">
              Only booked members can open it, from 10 minutes before the start until the call ends.
            </p>
          </div>
        </div>
        <div className="shrink-0 grid grid-cols-2 sm:flex sm:justify-end gap-3 px-4 sm:px-6 pt-3 sm:pt-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-4 border-t border-[#1f1f1f]">
          <button onClick={onClose} className="px-5 py-2.5 rounded-lg bg-[#1f1f1f] sm:bg-transparent text-[13px] font-bold uppercase tracking-wider text-[#888] hover:text-white">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy}
            className="bg-[#dc2626] hover:bg-red-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-lg text-[13px] font-bold uppercase tracking-wider flex items-center justify-center gap-2"
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {initial ? "Save" : "Publish"}
          </button>
        </div>
      </div>
    </div>
  );
}

function BookingsModal({ session, onClose }: { session: SupportSession; onClose: () => void }) {
  const { data: bookings = [], isLoading, isError, refetch } = useSupportSessionBookings(session.id);
  const mark = useMarkSupportBooking();
  const started = new Date(session.startsAt).getTime() <= Date.now();

  const doMark = async (id: string, status: "attended" | "no_show") => {
    try {
      await mark.mutateAsync({ id, status });
      toast.success(status === "attended" ? "Marked attended" : "Marked no-show");
    } catch (err: any) {
      toast.error(err?.message || "Could not update the booking");
    }
  };

  return (
    <div className="fixed inset-0 z-[110] bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="bg-[#141414] border border-[#2a2a2a] rounded-t-2xl sm:rounded-xl w-full max-w-2xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-6 py-4 border-b border-[#1f1f1f]">
          <div className="min-w-0">
            <h2 className="font-rajdhani text-lg font-bold uppercase tracking-wide text-[#f0f0f0] break-words">{session.title}</h2>
            <p className="text-[12px] text-[#888]">{CATEGORY_LABEL[session.category]} · {fmtIst(session.startsAt)}</p>
          </div>
          <button onClick={onClose} className="text-[#606060] hover:text-white" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {!started && (
            <p className="text-[12px] text-[#888]">Attendance can be marked once the call has started. Attended and no-show both use one of the member&apos;s calls.</p>
          )}
          {isLoading ? (
            <div className="flex items-center gap-2 text-[#888] text-sm py-6 justify-center"><Loader2 size={16} className="animate-spin" /> Loading bookings…</div>
          ) : isError ? (
            <div className="text-sm text-[#ef4444] py-6 text-center">
              Could not load bookings. <button className="underline" onClick={() => refetch()}>Retry</button>
            </div>
          ) : bookings.length === 0 ? (
            <div className="text-sm text-[#606060] py-6 text-center">No bookings yet.</div>
          ) : (
            bookings.map((b) => {
              const badge = BOOKING_BADGE[b.status] ?? BOOKING_BADGE.booked;
              return (
                <div key={b.id} className="flex items-center justify-between gap-3 flex-wrap bg-[#181818] border border-[#2a2a2a] rounded-lg px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#f0f0f0] truncate">{b.memberName || "Member"}</div>
                    <div className="text-[11px] text-[#888] break-all">{[b.phone, b.email].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {b.coinCost != null && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full text-[#eab308] bg-[rgba(234,179,8,0.15)]">
                        {b.coinCost} coins{b.status === "cancelled" ? " · refunded" : ""}
                      </span>
                    )}
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ color: badge.color, background: badge.bg }}>
                      {badge.label}
                    </span>
                    {b.status === "booked" && started && session.canManage !== false && (
                      <>
                        <button
                          disabled={mark.isPending}
                          onClick={() => doMark(b.id, "attended")}
                          className="flex items-center gap-1 text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-[#22c55e]/15 text-[#22c55e] hover:bg-[#22c55e]/25 disabled:opacity-50"
                        >
                          <CheckCircle2 size={13} /> Attended
                        </button>
                        <button
                          disabled={mark.isPending}
                          onClick={() => doMark(b.id, "no_show")}
                          className="flex items-center gap-1 text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-[#f59e0b]/15 text-[#f59e0b] hover:bg-[#f59e0b]/25 disabled:opacity-50"
                        >
                          <UserX size={13} /> No-show
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function CoinPricingTab() {
  const { data: prices = [], isLoading, isError, refetch } = useGetCallCoinPricing();
  const updatePrice = useUpdateCallCoinPrice();

  // Local edits keyed by category
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  const priceMap = useMemo(() => {
    const m: Record<string, number | null> = {};
    for (const p of prices) m[p.category] = p.coinCost;
    return m;
  }, [prices]);

  const displayValue = (category: string) =>
    edits[category] !== undefined ? edits[category] : (priceMap[category] ?? "");

  const handleSave = async (category: string) => {
    const raw = edits[category];
    if (raw === undefined) return; // unchanged
    const parsed = raw === "" ? null : parseInt(raw, 10);
    if (raw !== "" && (isNaN(parsed!) || parsed! < 0)) {
      return toast.error("Coin cost must be a non-negative number");
    }
    setSaving((s) => ({ ...s, [category]: true }));
    try {
      await updatePrice.mutateAsync({ category, coinCost: parsed });
      setEdits((e) => { const n = { ...e }; delete n[category]; return n; });
      toast.success("Price updated");
    } catch (err: any) {
      toast.error(err?.message || "Could not update price");
    } finally {
      setSaving((s) => ({ ...s, [category]: false }));
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 text-[#888] text-sm py-16">
        <Loader2 size={18} className="animate-spin" /> Loading pricing…
      </div>
    );
  }
  if (isError) {
    return (
      <div className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-10 text-center text-sm text-[#ef4444]">
        Could not load pricing. <button className="underline" onClick={() => refetch()}>Retry</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-[12px] text-[#888]">
        Set the TBT coin cost for purchasing one extra call slot in each category. Leave blank or set to 0 to disable coin purchases for that category.
      </p>
      <div className="space-y-2">
        {CATEGORIES.map((cat) => {
          const isDirty = edits[cat.id] !== undefined;
          const isSaving = !!saving[cat.id];
          return (
            <div key={cat.id} className="bg-[#181818] border border-[#2a2a2a] rounded-xl px-5 py-4 flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <span className="text-lg">{cat.icon}</span>
                <span className="text-[14px] font-semibold text-[#f0f0f0]">{cat.label}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Coins size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#eab308]" />
                  <input
                    type="number"
                    min={0}
                    max={99999}
                    placeholder="Disabled"
                    className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 pl-8 pr-4 text-sm text-white outline-none focus:border-[#dc2626] w-36"
                    value={displayValue(cat.id)}
                    onChange={(e) => setEdits((prev) => ({ ...prev, [cat.id]: e.target.value }))}
                  />
                </div>
                <span className="text-[12px] text-[#606060]">coins / call</span>
                <button
                  disabled={!isDirty || isSaving}
                  onClick={() => handleSave(cat.id)}
                  className="bg-[#dc2626] hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white px-4 py-2 rounded-lg text-[12px] font-bold uppercase tracking-wider flex items-center gap-1.5"
                >
                  {isSaving ? <Loader2 size={12} className="animate-spin" /> : null}
                  Save
                </button>
                {isDirty && !isSaving && (
                  <button
                    onClick={() => setEdits((e) => { const n = { ...e }; delete n[cat.id]; return n; })}
                    className="text-[12px] text-[#606060] hover:text-[#a0a0a0] px-2"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function SupportCallsPage() {
  const { data: me } = useMe();
  const canPickHost = me?.role === "admin" || me?.role === "super_admin";
  const [activeView, setActiveView] = useState<"sessions" | "history" | "pricing">("sessions");
  // Missed-call and usage notifications link here with ?view=history.
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (v === "history" || v === "pricing") {
      setActiveView(v);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);
  const [category, setCategory] = useState<string>("");
  const [scope, setScope] = useState<"upcoming" | "past" | "all">("upcoming");
  const [callType, setCallType] = useState<CallTypeFilter>("all");
  const [editing, setEditing] = useState<SupportSession | null | "new">(null);
  const [viewing, setViewing] = useState<SupportSession | null>(null);
  const joinAudio = useJoinSupportSessionAudio();
  const [audioCall, setAudioCall] = useState<{ sessionId: string; title: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // The host's microphone check opens first; the session is joined (token
  // minted, call-history leg opened) only when they tap Join.
  const startCall = useCallback((sessionId: string, title: string) => {
    // Already on this call (minimized): bring it back.
    if (callDock.getSnapshot().entry?.id === `support-session:${sessionId}`) { callDock.expand(); return; }
    setAudioCall({ sessionId, title });
  }, []);
  const joinCall = useCallback(async (sessionId: string): Promise<AudioCallJoin> => {
    const r = await joinAudio.mutateAsync(sessionId);
    const names = r.memberNames.filter(Boolean);
    return {
      token: r.token,
      wsUrl: r.wsUrl,
      title: r.title,
      peerName: names.length === 0 ? null : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`,
      endsAt: r.endsAt,
      sessionId: r.sessionId,
      legId: r.legId,
      canRecord: r.canRecord,
      members: r.members ?? [],
    };
  }, [joinAudio]);

  // Incoming calls ring on every page via the global IncomingCallRinger (Providers).
  // null = closed; "" = open with today; a date = open on that IST date.
  const [publishDate, setPublishDate] = useState<string | null>(null);
  // Filter by the person slots are assigned to (admins only; others only ever see their own).
  const [hostFilter, setHostFilter] = useState("");
  const { data: hostOptions = [] } = useSupportCallHosts(canPickHost);
  const params = useMemo(
    () => ({ ...(category ? { category } : {}), ...(canPickHost && hostFilter ? { host: hostFilter } : {}), scope }),
    [category, scope, hostFilter, canPickHost],
  );
  const { data: sessions = [], isLoading, isError, error, refetch } = useListSupportSessions(params);
  const cancel = useCancelSupportSession();
  const remove = useDeleteSupportSession();
  const filteredSessions = useMemo(() => sessions.filter((s) => matchesCallType(s, callType)), [sessions, callType]);

  const doDelete = async (s: SupportSession) => {
    if (!window.confirm(`Remove the ${fmtIst(s.startsAt)} slot? Nobody has booked it, so it is deleted.`)) return;
    try {
      await remove.mutateAsync(s.id);
      toast.success("Slot removed");
    } catch (err: any) {
      toast.error(err?.message || "Could not remove the slot");
    }
  };

  const doCancel = async (s: SupportSession) => {
    const msg = s.activeBookings > 0
      ? `Cancel "${s.title}"? ${s.pendingAttendance} booked member(s) will be notified and get the call back.`
      : `Cancel "${s.title}"?`;
    if (!window.confirm(msg)) return;
    try {
      const r = await cancel.mutateAsync(s.id);
      toast.success(r?.cancelledBookings ? `Session cancelled · ${r.cancelledBookings} member(s) notified` : "Session cancelled");
    } catch (err: any) {
      toast.error(err?.message || "Could not cancel the session");
    }
  };

  const forbidden = (error as any)?.response?.status === 403;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex gap-3 items-start">
            <div className="w-1 bg-[#dc2626] rounded-full min-h-[44px]" />
            <div>
              <h1 className="font-rajdhani text-2xl font-bold tracking-tight text-[#f0f0f0] uppercase flex items-center gap-2">
                <PhoneCall size={20} /> Support Calls
              </h1>
              <p className="text-[12px] text-[#888] font-medium uppercase tracking-[1px] font-rajdhani">
                Publish the dates and times you are available. Members book them from their calendar.
              </p>
            </div>
          </div>
          {!forbidden && (
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => setPublishDate("")}
                className="bg-[#dc2626] hover:bg-red-700 text-white px-5 py-2.5 rounded-lg text-[13px] font-bold uppercase tracking-wider flex items-center gap-2"
              >
                <CalendarDays size={15} /> Assign Slots
              </button>
              <button
                onClick={() => setEditing("new")}
                className="bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#333] text-white px-4 py-2.5 rounded-lg text-[13px] font-bold uppercase tracking-wider flex items-center gap-2"
              >
                <Plus size={15} /> New Session
              </button>
            </div>
          )}
        </div>

        {SUPPORT_CALLS_DEMO && (
          <div className="rounded-lg border border-[rgba(234,179,8,0.35)] bg-[rgba(234,179,8,0.08)] px-4 py-2.5 text-[12px] text-[#eab308]">
            Showing sample data (NEXT_PUBLIC_SUPPORT_CALLS_DEMO=1). Names and contacts are fictional and nothing is saved.
          </div>
        )}

        <div className="flex gap-1 bg-[#141414] border border-[#1f1f1f] rounded-xl p-1 w-fit">
          {([["sessions", "Sessions"], ["history", "Call History"], ["pricing", "Coin Pricing"]] as const).map(([view, label]) => (
            <button
              key={view}
              onClick={() => setActiveView(view)}
              className={cn(
                "px-4 py-2 rounded-lg text-[13px] font-semibold transition-all",
                activeView === view ? "bg-[#dc2626] text-white" : "text-[#606060] hover:text-[#a0a0a0] hover:bg-[#1f1f1f]",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {activeView === "history" && <CallHistoryTab />}
        {activeView === "pricing" && canPickHost && <CoinPricingTab />}
        {activeView === "pricing" && !canPickHost && (
          <div className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-10 text-center text-sm text-[#888]">
            Coin pricing configuration is only available to Admin and Super Admin accounts.
          </div>
        )}

        {activeView === "sessions" && (
          <>
            <div className="flex flex-wrap gap-3 items-center">
              <div className="flex gap-1 bg-[#141414] border border-[#1f1f1f] rounded-xl p-1">
                {(["upcoming", "past", "all"] as const).map((s) => (
                  <button
                    key={s}
                    onClick={() => setScope(s)}
                    className={cn(
                      "px-4 py-2 rounded-lg text-[13px] font-semibold capitalize transition-all",
                      scope === s ? "bg-[#dc2626] text-white" : "text-[#606060] hover:text-[#a0a0a0] hover:bg-[#1f1f1f]",
                    )}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <select className={cn(INPUT, "w-auto h-10")} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">All categories</option>
                {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.label}</option>)}
              </select>
              {canPickHost && (
                <select className={cn(INPUT, "w-auto h-10")} value={hostFilter} onChange={(e) => setHostFilter(e.target.value)} aria-label="Filter by assigned person">
                  <option value="">Everyone&apos;s slots</option>
                  {hostOptions.map((h) => (
                    <option key={h.id} value={h.id}>{h.fullName}{h.roleLabel ? ` — ${h.roleLabel}` : ""}{h.id === me?.id ? " (you)" : ""}</option>
                  ))}
                  <option value="unassigned">Not assigned to anyone</option>
                </select>
              )}
              <select className={cn(INPUT, "w-auto h-10")} value={callType} onChange={(e) => setCallType(e.target.value as typeof callType)}>
                <option value="all">All call types</option>
                <option value="one_to_one">1:1 only</option>
                <option value="group">Group only</option>
              </select>
            </div>

            {forbidden ? (
              <div className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-10 text-center text-sm text-[#888]">
                Support call sessions are available to Admin, Super Admin, Account Manager and Mentor accounts.
              </div>
            ) : isLoading ? (
              <div className="flex items-center justify-center gap-2 text-[#888] text-sm py-16"><Loader2 size={18} className="animate-spin" /> Loading sessions…</div>
            ) : isError ? (
              <div className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-10 text-center text-sm text-[#ef4444]">
                Could not load sessions. <button className="underline" onClick={() => refetch()}>Retry</button>
              </div>
            ) : filteredSessions.length === 0 ? (
              <div className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-10 text-center text-sm text-[#606060]">
                No {scope === "all" ? "" : scope} sessions{category ? ` for ${CATEGORY_LABEL[category]}` : ""}{callType !== "all" ? ` (${callType === "one_to_one" ? "1:1" : "group"} filter active)` : ""}.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredSessions.map((s) => {
              const cancelled = s.status === "cancelled";
              const upcoming = new Date(s.startsAt).getTime() > Date.now();
              // Only the slot's own person manages it; everyone else sees it read-only.
              const mine = s.canManage !== false;
              const isOneToOne = s.capacity === 1;
              return (
                <div key={s.id} className={cn("bg-[#181818] border border-[#2a2a2a] rounded-xl p-5", cancelled && "opacity-60")}>
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#1f1f1f] text-[#a0a0a0]">{CATEGORY_LABEL[s.category]}</span>
                        {isOneToOne && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ color: "#818cf8", background: "rgba(129,140,248,0.15)" }}>1:1</span>
                        )}
                        <span
                          className="text-[11px] font-bold px-2 py-0.5 rounded-full"
                          style={{ color: SLOT_STATUS_BADGE[s.slotStatus]?.color, background: SLOT_STATUS_BADGE[s.slotStatus]?.bg }}
                        >
                          {slotStatusLabel(s)}
                        </span>
                        {!s.hasMeetingUrl && !cancelled && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ color: "#22c55e", background: "rgba(34,197,94,0.15)" }}>In-app voice call</span>
                        )}
                      </div>
                      <h3 className="text-[15px] font-semibold text-[#f0f0f0]">{s.title}</h3>
                      <p className="text-[12px] text-[#888]">
                        {fmtIst(s.startsAt)} · {s.durationMinutes} min
                      </p>
                      {s.hostAdminId ? (
                        <p className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#f0f0f0] bg-[#1f1f1f] rounded-full px-2.5 py-1" data-testid="slot-assignee">
                          <UserCheck size={13} className="text-[#22c55e]" />
                          Assigned to {s.hostName || "—"}{s.hostRoleLabel ? ` · ${s.hostRoleLabel}` : ""}{s.hostAdminId === me?.id ? " (you)" : ""}
                        </p>
                      ) : (
                        <p className="inline-flex items-center gap-1.5 text-[12px] font-semibold rounded-full px-2.5 py-1" style={{ color: "#f59e0b", background: "rgba(245,158,11,0.12)" }} data-testid="slot-assignee">
                          <UserX size={13} /> Not assigned{s.hostName ? ` (shown as “${s.hostName}”)` : ""} — edit to assign it to yourself
                        </p>
                      )}
                      {!mine && (
                        <p className="text-[11px] text-[#808080]" data-testid="slot-readonly">
                          View only — only {s.hostName || "the assigned person"} can manage this slot.
                        </p>
                      )}
                      {s.description && <p className="text-[12px] text-[#a0a0a0] line-clamp-2">{s.description}</p>}
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <div className="text-lg font-bold text-[#f0f0f0]">{s.activeBookings}/{s.capacity}</div>
                        <div className="text-[10px] uppercase tracking-widest text-[#606060] font-rajdhani">booked</div>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {mine && !s.hasMeetingUrl && callWindowOpen(s, nowMs) && (
                          <button
                            onClick={() => startCall(s.id, s.title)}
                            disabled={joinAudio.isPending}
                            className="flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-700 text-white disabled:opacity-50"
                          >
                            {joinAudio.isPending ? <Loader2 size={13} className="animate-spin" /> : <Phone size={13} />} Join call
                          </button>
                        )}
                        <button onClick={() => setViewing(s)} className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-[#a0a0a0] hover:text-white">
                          <Users size={13} /> Bookings
                        </button>
                        {mine && !cancelled && upcoming && (
                          <button onClick={() => setEditing(s)} className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-[#a0a0a0] hover:text-white">
                            <Edit2 size={13} /> Edit
                          </button>
                        )}
                        {mine && !cancelled && s.slotStatus !== "completed" && (
                          <button onClick={() => doCancel(s)} disabled={cancel.isPending} className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-[#ef4444] hover:text-red-400 disabled:opacity-50">
                            <Ban size={13} /> Cancel
                          </button>
                        )}
                        {mine && s.canDelete && (
                          <button onClick={() => doDelete(s)} disabled={remove.isPending} className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-[#ef4444] hover:text-red-400 disabled:opacity-50">
                            <Trash2 size={13} /> Remove
                          </button>
                        )}
                        {s.meetingUrl && (
                          <a href={s.meetingUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-[#a0a0a0] hover:text-white">
                            <Link2 size={13} /> Link
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {editing && (
        <SessionFormModal
          initial={editing === "new" ? null : editing}
          canPickHost={canPickHost}
          onClose={() => setEditing(null)}
        />
      )}
      {viewing && <BookingsModal session={viewing} onClose={() => setViewing(null)} />}
      {audioCall && (
        // Runs in the call dock: it keeps going, minimized, on other admin pages.
        <DockedCall
          id={`support-session:${audioCall.sessionId}`}
          title={audioCall.title}
          kind="audio"
          onBusy={() => { setAudioCall(null); toast("You're already on another call — end it first"); }}
        >
          <AdminSupportAudioCall
            title={audioCall.title}
            peerName={null}
            start={() => joinCall(audioCall.sessionId)}
            onClose={() => { callDock.end(`support-session:${audioCall.sessionId}`); setAudioCall(null); }}
          />
        </DockedCall>
      )}
      {publishDate !== null && (
        <PublishAvailabilityModal
          initialDate={publishDate || null}
          canPickHost={canPickHost}
          onClose={() => setPublishDate(null)}
        />
      )}
    </DashboardLayout>
  );
}
