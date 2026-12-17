"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  Activity, AlertTriangle, BarChart3, CheckCircle2, ChevronDown, ChevronUp, Clock, Download, ExternalLink, History, Loader2,
  PackageX, RefreshCw, Search, Settings2, ShieldAlert, Sparkles, Undo2, Unlock, UserCheck, UserPlus, X,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, EmptyState, ErrorState, FilterTabs, LoadingRow, Pager } from "@/components/my-workspace/WorkspaceUi";
import { useListMembers } from "@/lib/hooks/useMembers";
import {
  downloadTrymCsv, useCreateMemberFromTrymPayment, useGrantTrymPayment, useRematchTrymPayment, useReviewTrymPayment,
  useRunTrymCheck, useTrymDaily, useTrymPayment, useTrymPayments, useTrymRejections, useTrymSuggestions,
  useUndoTrymPayment, useUpdateTrymSettings,
  type TrymHealth, type TrymPayment, type TrymPaymentEvent, type TrymPaymentFilters, type TrymPaymentStatus,
  type TrymSettings,
} from "@/lib/hooks/useZrm";

// ZRM workshop → "Trym payments": every payment Trym reported through the
// "TBT — ZRM payment → unlock course" workflow (or the daily check against
// Trym found), what happened to it, and the webhook calls TBT refused.
// Backend: /api/home/admin/zrm/trym/*.

const LIMIT = 25;
const inputCls = "bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-3 text-[13px] text-white outline-none focus:border-[#dc2626]";
const btnCls = "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold text-[#f0f0f0] bg-[#1a1a1a] border border-[#2a2a2a] hover:border-[#dc2626] disabled:opacity-50";
const primaryCls = "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold text-white bg-[#dc2626] hover:bg-red-700 disabled:opacity-50";
const labelCls = "text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#606060]";

const when = (d?: string | null) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
/** Trym often sends only a date ("December 5, 2026"): then show the date, not a made-up 12:00 am. */
const hasTime = (raw: string | null) => !raw || /\d{1,2}:\d{2}|T\d{2}|^\d{10}(\d{3})?$/.test(raw.trim());
const day = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const paidWhen = (p: TrymPayment) => (hasTime(p.paidAtRaw) ? when(p.paidAt) : day(p.paidAt));
const money = (n: number | null, cur: string | null) =>
  n == null ? "—" : `${cur === "INR" || !cur ? "₹" : `${cur} `}${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const errMessage = (e: any) => e?.response?.data?.error || e?.message || "Something went wrong";
const buyerName = (p: TrymPayment) => [p.firstName, p.lastName].filter(Boolean).join(" ") || "No name";
const waitingFor = (d: string) => {
  const h = Math.floor((Date.now() - new Date(d).getTime()) / 3_600_000);
  return h < 48 ? `${h} hours` : `${Math.floor(h / 24)} days`;
};

const STATUS: Record<TrymPaymentStatus, { label: string; cls: string; icon: typeof Unlock }> = {
  granted: { label: "Unlocked", cls: "text-green-400 bg-green-400/10 border-green-500/30", icon: Unlock },
  pending: { label: "Waiting", cls: "text-yellow-400 bg-yellow-400/10 border-yellow-500/30", icon: Clock },
  held_product: { label: "Wrong product", cls: "text-orange-400 bg-orange-400/10 border-orange-500/30", icon: PackageX },
};

const warningText = (w: string, expected: number) => ({
  no_transaction_id: "Trym sent no transaction ID",
  no_contact_details: "No email, phone or contact ID",
  product_mismatch: "Not the ZRM product",
  amount_unexpected: `Amount is not ${money(expected, "INR")}`,
  amount_short: `Paid less than ${money(expected, "INR")} (or not in INR): not unlocked automatically`,
  currency_unexpected: "Currency is not INR",
  paid_at_unparsed: "Payment time could not be read (time received used)",
  paid_at_missing: "No payment time (time received used)",
  phone_invalid: "Phone number is not valid",
  found_by_check: "Missed by the webhook: found by the check against Trym",
} as Record<string, string>)[w] ?? w;

const REJECTION: Record<string, string> = {
  not_configured: "TBT had no secret set",
  missing_secret: "No secret sent",
  placeholder_secret: "Secret still the placeholder",
  wrong_secret: "Wrong secret",
  bad_payload: "Wrong event or location",
};

const EVENT: Record<string, string> = {
  received: "Received from Trym",
  found_by_check: "Found by the check against Trym (webhook missed it)",
  waiting: "No TBT account matched: waiting",
  held_amount: "Paid less than the ZRM price: held for review",
  auto_unlocked: "Course unlocked automatically",
  claimed: "Course unlocked when the buyer logged in / was added",
  admin_unlocked: "Course unlocked by an admin",
  rematched: "Tried matching again: no account found",
  reviewed: "Marked as reviewed",
  undone: "Unlock taken back",
  member_created: "Member created from this payment",
  whatsapp_sent: "WhatsApp sent to the buyer",
  whatsapp_failed: "WhatsApp to the buyer failed",
  ageing_alert: "Admins alerted: still waiting after 24 hours",
};

function StatusBadge({ p }: { p: TrymPayment }) {
  const s = STATUS[p.status] ?? STATUS.pending;
  const tag = (cls: string, icon: React.ReactNode, text: string) => (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-widest font-rajdhani ${cls}`}>
      {icon} {text}
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      {tag(s.cls, <s.icon size={10} />, s.label)}
      {p.overdue && tag("border-red-500/40 bg-red-500/15 text-red-400", <Clock size={10} />, "Over 24 h")}
      {p.needsReview && tag("border-red-500/30 bg-red-500/10 text-red-400", <AlertTriangle size={10} />, "Review")}
      {p.source === "trym_check" && tag("border-sky-500/30 bg-sky-500/10 text-sky-400", <Sparkles size={10} />, "Found by check")}
    </span>
  );
}

function HealthBadge({ h }: { h?: TrymHealth }) {
  if (!h) return null;
  const tone = h.level === "ok" ? "text-green-400 border-green-500/30 bg-green-500/10"
    : h.level === "never" ? "text-[#a0a0a0] border-[#333] bg-[#1a1a1a]"
      : h.level === "quiet" ? "text-yellow-400 border-yellow-500/30 bg-yellow-500/10"
        : "text-red-400 border-red-500/30 bg-red-500/10";
  return (
    <span className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border text-[12px] ${tone}`} title="Trym webhook health">
      <Activity size={13} /> {h.text}
    </span>
  );
}

function MemberPicker({ onPick, disabled }: { onPick: (id: string) => void; disabled: boolean }) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => { const t = setTimeout(() => setSearch(input.trim()), 300); return () => clearTimeout(t); }, [input]);
  const { data, isFetching } = useListMembers({ search, limit: 8 }, { enabled: search.length >= 2 });
  const members: any[] = (data as any)?.data ?? [];
  return (
    <div>
      <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search member by name, phone or email"
        aria-label="Search member to unlock for" className={`${inputCls} w-full`} />
      {search.length >= 2 && (
        <ul className="mt-2 max-h-56 overflow-auto rounded-lg border border-[#2a2a2a] divide-y divide-[#2a2a2a]">
          {isFetching && members.length === 0 && <li className="px-3 py-2 text-[12px] text-[#606060]">Searching…</li>}
          {!isFetching && members.length === 0 && <li className="px-3 py-2 text-[12px] text-[#606060]">No member found.</li>}
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0">
                <span className="block text-[13px] text-[#f0f0f0] truncate">{[m.firstName, m.lastName].filter(Boolean).join(" ")}</span>
                <span className="block text-[11px] text-[#808080] truncate">{[m.memberId, m.phone, m.email].filter(Boolean).join(" · ")}</span>
              </span>
              <button type="button" className={primaryCls} disabled={disabled} onClick={() => onPick(m.id)}>
                <Unlock size={12} /> Unlock
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Suggestions({ p, onPick, disabled }: { p: TrymPayment; onPick: (id: string) => void; disabled: boolean }) {
  const { data, isLoading } = useTrymSuggestions(p.id, p.status !== "granted");
  const list = (data ?? []).filter((s) => !p.blockedMemberIds.includes(s.id));
  if (isLoading) return <p className="text-[12px] text-[#606060]">Looking for similar members…</p>;
  if (!list.length) return <p className="text-[12px] text-[#606060]">No member looks like this buyer.</p>;
  return (
    <ul className="rounded-lg border border-[#2a2a2a] divide-y divide-[#2a2a2a]">
      {list.map((m) => (
        <li key={m.id} className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="min-w-0">
            <span className="block text-[13px] text-[#f0f0f0] truncate">
              {[m.firstName, m.lastName].filter(Boolean).join(" ") || "No name"}
              {m.status && m.status !== "active" && <span className="ml-1.5 text-[10px] uppercase text-[#808080]">{m.status}</span>}
            </span>
            <span className="block text-[11px] text-[#808080] truncate">{[m.memberCode, m.phone, m.email].filter(Boolean).join(" · ")}</span>
            <span className="block text-[11px] text-sky-400">{m.reasons.join(" · ")}</span>
          </span>
          <button type="button" className={primaryCls} disabled={disabled} onClick={() => onPick(m.id)}>
            <Unlock size={12} /> Unlock
          </button>
        </li>
      ))}
    </ul>
  );
}

function CreateMember({ p, disabled }: { p: TrymPayment; disabled: boolean }) {
  const create = useCreateMemberFromTrymPayment();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ firstName: p.firstName ?? "", lastName: p.lastName ?? "", email: p.email ?? "", phone: p.phone ?? p.phoneRaw ?? "" });
  const submit = async () => {
    if (!window.confirm(`Create a pending member for ${f.firstName} and unlock the ZRM course for them?`)) return;
    try {
      await create.mutateAsync({ id: p.id, ...f, lastName: f.lastName || undefined });
      toast.success("Member created and course unlocked");
      setOpen(false);
    } catch (e) { toast.error(errMessage(e)); }
  };
  if (!open) {
    return (
      <button type="button" className={btnCls} disabled={disabled} onClick={() => setOpen(true)}>
        <UserPlus size={12} /> Create member from this payment
      </button>
    );
  }
  const field = (key: keyof typeof f, label: string, type = "text") => (
    <label className="flex flex-col gap-1">
      <span className={labelCls}>{label}</span>
      <input type={type} value={f[key]} onChange={(e) => setF((s) => ({ ...s, [key]: e.target.value }))} className={inputCls} />
    </label>
  );
  return (
    <div className="rounded-lg border border-[#2a2a2a] p-3 space-y-2">
      <p className="text-[12px] text-[#808080]">
        Creates a <b>pending</b> member with these details and unlocks the course. They log in with this phone number
        (a one-time code sets their password).
      </p>
      <div className="grid grid-cols-2 gap-2">
        {field("firstName", "First name")}
        {field("lastName", "Last name")}
        {field("email", "Email", "email")}
        {field("phone", "Phone", "tel")}
      </div>
      <div className="flex gap-2">
        <button type="button" className={primaryCls} disabled={disabled || create.isPending} onClick={submit}>
          {create.isPending ? <Loader2 size={12} className="animate-spin" /> : <UserPlus size={12} />} Create and unlock
        </button>
        <button type="button" className={btnCls} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

function UndoUnlock({ p }: { p: TrymPayment }) {
  const undo = useUndoTrymPayment();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const submit = async () => {
    try {
      const r = await undo.mutateAsync({ id: p.id, reason: reason.trim() });
      toast.success(r.accessRemoved ? "Unlock taken back and access removed" : `Unlock taken back. Access kept: ${r.accessKeptReason ?? "nothing to remove"}`);
      setOpen(false); setReason("");
    } catch (e) { toast.error(errMessage(e)); }
  };
  return (
    <div className="rounded-lg border border-[#2a2a2a] p-4 space-y-2">
      <p className="text-[13px] font-semibold text-[#f0f0f0]">Unlocked for the wrong member?</p>
      {!open ? (
        <button type="button" className={btnCls} onClick={() => setOpen(true)}><Undo2 size={12} /> Take the unlock back</button>
      ) : (
        <>
          <p className="text-[12px] text-[#808080]">
            Removes the ZRM course from {p.member?.name ?? "this member"} (only if it came from Trym) and puts the payment
            back to waiting. It will never match this member again.
          </p>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder="Reason (required)"
            className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2 text-[13px] text-white outline-none focus:border-[#dc2626]" />
          <div className="flex gap-2">
            <button type="button" className={primaryCls} disabled={reason.trim().length < 3 || undo.isPending} onClick={submit}>
              {undo.isPending ? <Loader2 size={12} className="animate-spin" /> : <Undo2 size={12} />} Take back
            </button>
            <button type="button" className={btnCls} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}

function Timeline({ events }: { events: TrymPaymentEvent[] }) {
  if (!events.length) return <p className="text-[12px] text-[#606060]">No history recorded (payments before this feature have none).</p>;
  return (
    <ol className="relative border-l border-[#2a2a2a] ml-1.5 space-y-3">
      {events.map((e) => {
        const d = e.detail ?? {};
        const extra = [
          e.memberName && `member: ${e.memberName}`,
          e.adminName && `by ${e.adminName}`,
          d.via === "rematch" && "via try matching again",
          d.via === "new_member" && "for a new member",
          d.reason && typeof d.reason === "string" && d.reason !== "no_phone" && `reason: ${d.reason}`,
          d.reason === "no_phone" && "no phone number",
          d.note && `note: ${d.note}`,
          e.kind === "undone" && (d.accessRemoved ? "access removed" : `access kept (${d.accessKeptReason ?? "none to remove"})`),
          (e.kind === "whatsapp_sent" || e.kind === "whatsapp_failed") && (d.message === "unlocked" ? "course unlocked message" : "create-account message"),
        ].filter(Boolean).join(" · ");
        return (
          <li key={e.id} className="ml-4">
            <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-[#444]" aria-hidden />
            <p className="text-[13px] text-[#f0f0f0]">{EVENT[e.kind] ?? e.kind}</p>
            <p className="text-[11px] text-[#808080]">{when(e.at)}{extra ? ` · ${extra}` : ""}</p>
          </li>
        );
      })}
    </ol>
  );
}

function PaymentDetail({ id, expected, onClose }: { id: string; expected: number; onClose: () => void }) {
  const { data: p, isLoading, isError, refetch } = useTrymPayment(id);
  const grant = useGrantTrymPayment();
  const rematch = useRematchTrymPayment();
  const review = useReviewTrymPayment();
  const [note, setNote] = useState("");
  const [showRaw, setShowRaw] = useState(false);
  const busy = grant.isPending || rematch.isPending || review.isPending;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const doGrant = async (memberId: string) => {
    if (!p) return;
    if (!p.productOk && !window.confirm("This payment is not for the ZRM product. Unlock the ZRM course anyway?")) return;
    try { await grant.mutateAsync({ id: p.id, memberId }); toast.success("Course unlocked"); refetch(); }
    catch (e) { toast.error(errMessage(e)); }
  };
  const doRematch = async () => {
    if (!p) return;
    try {
      const r = (await rematch.mutateAsync(p.id)) as { matched: boolean };
      if (r.matched) toast.success("Matched and unlocked"); else toast("Still no TBT account with this email or phone");
      refetch();
    } catch (e) { toast.error(errMessage(e)); }
  };
  const doReview = async () => {
    if (!p) return;
    try { await review.mutateAsync({ id: p.id, note: note.trim() || undefined }); toast.success("Marked as reviewed"); setNote(""); refetch(); }
    catch (e) { toast.error(errMessage(e)); }
  };

  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[130px_1fr] gap-3 py-1.5 text-[13px]">
      <span className="text-[#808080]">{label}</span>
      <span className="text-[#f0f0f0] break-words min-w-0">{value ?? "—"}</span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose} role="dialog" aria-modal="true" aria-label="Trym payment">
      <div className="h-full w-full max-w-xl overflow-y-auto bg-[#141414] border-l border-[#2a2a2a] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <p className={labelCls}>Trym payment</p>
            <h2 className="text-lg font-bold text-[#f0f0f0]">{p ? buyerName(p) : "…"}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-[#a0a0a0] hover:text-white"><X size={18} /></button>
        </div>

        {isLoading ? <LoadingRow /> : isError || !p ? <ErrorState onRetry={() => refetch()} /> : (
          <div className="space-y-5">
            <StatusBadge p={p} />
            {p.overdue && (
              <p className="text-[12px] text-red-400">Waiting for a member for {waitingFor(p.receivedAt)}.</p>
            )}

            {p.warnings.length > 0 && (
              <ul className="rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-3 space-y-1">
                {p.warnings.map((w) => (
                  <li key={w} className="flex items-center gap-2 text-[12px] text-yellow-300">
                    <AlertTriangle size={12} className="shrink-0" /> {warningText(w, expected)}
                  </li>
                ))}
              </ul>
            )}

            <div className="divide-y divide-[#222]">
              {row("Amount", money(p.amount, p.currency))}
              {row("Paid", <>{paidWhen(p)}{!hasTime(p.paidAtRaw) && <span className="text-[#808080]"> (Trym sent no time)</span>}{p.paidAtRaw && <span className="block text-[11px] text-[#606060]">Trym sent: {p.paidAtRaw}</span>}</>)}
              {row("Received", `${when(p.receivedAt)}${p.source === "trym_check" ? " (daily check)" : ""}`)}
              {row("Email", p.email)}
              {row("Phone", p.phone ?? p.phoneRaw)}
              {row("Product", p.productName)}
              {row("Transaction ID", p.transactionId)}
              {row("Invoice no.", p.orderId)}
              {row("Trym contact", p.contactId)}
              {row("Member", p.member
                ? <Link href={`/members/${p.member.id}`} className="inline-flex items-center gap-1 text-[#f0f0f0] underline">
                    {p.member.name ?? p.member.code ?? "Open member"} <ExternalLink size={11} />
                  </Link>
                : "Not matched yet")}
              {p.grantedAt && row("Unlocked", `${when(p.grantedAt)}${p.grantedByName ? ` by ${p.grantedByName}` : " automatically"}`)}
              {p.reviewedAt && row("Reviewed", `${when(p.reviewedAt)}${p.reviewedByName ? ` by ${p.reviewedByName}` : ""}`)}
              {p.adminNote && row("Note", <span className="whitespace-pre-line">{p.adminNote}</span>)}
            </div>

            {p.status !== "granted" && (
              <div className="rounded-lg border border-[#2a2a2a] p-4 space-y-3">
                <p className="text-[13px] font-semibold text-[#f0f0f0]">Unlock the ZRM course</p>
                <p className="text-[12px] text-[#808080]">
                  {p.status === "held_product"
                    ? "This payment is for a different product, so nothing was unlocked."
                    : p.warnings.includes("amount_short")
                    ? "Less than the ZRM price was paid, so nothing was unlocked. Unlock it below only if this payment is fine."
                    : "No TBT account had this email or phone when it arrived. It unlocks on its own when they log in or sign up with it, or you can do it now."}
                </p>
                <button type="button" className={btnCls} disabled={busy} onClick={doRematch}>
                  {rematch.isPending ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Try matching again
                </button>
                <div className="space-y-1.5">
                  <p className={labelCls}>Members who look like this buyer</p>
                  <Suggestions p={p} onPick={doGrant} disabled={busy} />
                </div>
                <div className="space-y-1.5">
                  <p className={labelCls}>Or search any member</p>
                  <MemberPicker onPick={doGrant} disabled={busy} />
                </div>
                <CreateMember key={p.id} p={p} disabled={busy} />
              </div>
            )}

            {p.status === "granted" && <UndoUnlock p={p} />}

            {(p.needsReview || !p.reviewedAt) && (
              <div className="rounded-lg border border-[#2a2a2a] p-4 space-y-2">
                <label htmlFor="trym-note" className="text-[13px] font-semibold text-[#f0f0f0]">Mark as reviewed</label>
                <textarea id="trym-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2}
                  placeholder="Optional note (what you checked or did)"
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2 text-[13px] text-white outline-none focus:border-[#dc2626]" />
                <button type="button" className={btnCls} disabled={busy} onClick={doReview}>
                  {review.isPending ? <Loader2 size={12} className="animate-spin" /> : <UserCheck size={12} />} Mark reviewed
                </button>
              </div>
            )}

            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-[#f0f0f0]"><History size={13} /> History</p>
              <Timeline events={p.events ?? []} />
            </div>

            <div>
              <button type="button" onClick={() => setShowRaw((s) => !s)} className="inline-flex items-center gap-1 text-[12px] text-[#a0a0a0] hover:text-white">
                {showRaw ? <ChevronUp size={12} /> : <ChevronDown size={12} />} What Trym sent
              </button>
              {showRaw && (
                <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-[#0f0f0f] border border-[#2a2a2a] p-3 text-[11px] text-[#d0d0d0] whitespace-pre-wrap break-all">
                  {JSON.stringify(p.raw, null, 2)}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SettingsDialog({ settings, onClose }: { settings: TrymSettings; onClose: () => void }) {
  const update = useUpdateTrymSettings();
  const [price, setPrice] = useState(String(settings.expectedAmount));
  const savePrice = async () => {
    const n = Number(price);
    if (!Number.isFinite(n) || n <= 0) { toast.error("Enter the price in rupees, e.g. 588.82"); return; }
    try { await update.mutateAsync({ expectedAmount: n }); toast.success("Price saved"); } catch (e) { toast.error(errMessage(e)); }
  };
  const toggleWhatsapp = async () => {
    const on = !settings.whatsappEnabled;
    if (on && !window.confirm(
      "Turn on WhatsApp to buyers?\n\nFrom now on, each buyer gets one WhatsApp message: \"your course is unlocked\", or, when no account matches, \"create your TBT account with this phone number\". These go to real people.",
    )) return;
    try { await update.mutateAsync({ whatsappEnabled: on }); toast.success(on ? "WhatsApp to buyers is on" : "WhatsApp to buyers is off"); onClose(); }
    catch (e) { toast.error(errMessage(e)); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label="Trym settings">
      <div className="w-full max-w-md bg-[#141414] border border-[#2a2a2a] rounded-xl p-5 space-y-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[#f0f0f0]">Trym payment settings</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-[#a0a0a0] hover:text-white"><X size={18} /></button>
        </div>
        <div className="space-y-2">
          <label htmlFor="trym-price" className="text-[13px] font-semibold text-[#f0f0f0]">ZRM price (with GST)</label>
          <p className="text-[12px] text-[#808080]">Payments of any other amount are flagged &quot;unexpected amount&quot;. The daily check also uses it to spot ZRM payments.</p>
          <div className="flex gap-2">
            <input id="trym-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className={`${inputCls} w-40`} />
            <button type="button" className={primaryCls} disabled={update.isPending} onClick={savePrice}>Save</button>
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-[#f0f0f0]">WhatsApp to buyers</p>
          <p className="text-[12px] text-[#808080]">
            One message per payment: &quot;course unlocked&quot;, or &quot;create your account&quot; when no member matches. Sent as plain
            WhatsApp text, so buyers who have not messaged your number in 24 hours may not receive it.
          </p>
          <button type="button" className={settings.whatsappEnabled ? btnCls : primaryCls} disabled={update.isPending} onClick={toggleWhatsapp}>
            {settings.whatsappEnabled ? "Turn off" : "Turn on"}
          </button>
          <span className="ml-2 text-[12px] text-[#808080]">Now: {settings.whatsappEnabled ? "on" : "off"}</span>
        </div>
      </div>
    </div>
  );
}

function DailyChart() {
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useTrymDaily(30);
  const rows = (data ?? []).map((d) => ({ ...d, label: new Date(`${d.day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) }));
  const totals = rows.reduce((a, d) => ({ n: a.n + d.granted + d.pending + d.held, amt: a.amt + d.amount }), { n: 0, amt: 0 });
  return (
    <Card className="p-4 mb-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full flex items-center justify-between gap-3 text-left">
        <span className="flex items-center gap-2 text-[13px] font-semibold text-[#f0f0f0]">
          <BarChart3 size={14} className="text-[#a0a0a0]" /> Last 30 days
          <span className="text-[12px] font-normal text-[#808080]">{`${totals.n} payments · ${money(totals.amt, "INR")}`}</span>
        </span>
        {open ? <ChevronUp size={14} className="text-[#a0a0a0]" /> : <ChevronDown size={14} className="text-[#a0a0a0]" />}
      </button>
      {open && (isLoading ? <LoadingRow /> : (
        <div className="mt-3 h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
              <CartesianGrid stroke="#222" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: "#808080", fontSize: 10 }} interval="preserveStartEnd" />
              <YAxis allowDecimals={false} tick={{ fill: "#808080", fontSize: 10 }} />
              <Tooltip
                contentStyle={{ background: "#141414", border: "1px solid #2a2a2a", fontSize: 12 }}
                formatter={(v: any, name: any) => [v, name]}
                labelFormatter={(l: any, p: any) => `${l} · ${money(p?.[0]?.payload?.amount ?? 0, "INR")}`}
              />
              <Bar dataKey="granted" name="Unlocked" stackId="a" fill="#22c55e" />
              <Bar dataKey="pending" name="Waiting" stackId="a" fill="#eab308" />
              <Bar dataKey="held" name="Wrong product" stackId="a" fill="#f97316" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ))}
    </Card>
  );
}

function Rejections() {
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useTrymRejections(true);
  const rows = data?.data ?? [];
  const last24 = data?.meta?.last24h ?? 0;
  return (
    <Card className="mt-5 p-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 text-left">
        <span className="flex items-center gap-2 text-[13px] font-semibold text-[#f0f0f0]">
          <ShieldAlert size={14} className={last24 > 0 ? "text-red-400" : "text-[#606060]"} />
          Refused requests
          <span className="text-[12px] font-normal text-[#808080]">{`${last24} in the last 24 hours`}</span>
        </span>
        {open ? <ChevronUp size={14} className="text-[#a0a0a0]" /> : <ChevronDown size={14} className="text-[#a0a0a0]" />}
      </button>
      {open && (
        <div className="mt-3">
          <p className="text-[12px] text-[#808080] mb-2">
            Calls to the payment webhook that TBT turned away. A payment refused here was not recorded; the daily check
            against Trym adds it, or re-run it from the workflow&apos;s history in Trym once the cause is fixed.
          </p>
          {isLoading ? <LoadingRow /> : rows.length === 0 ? <EmptyState text="No refused requests." /> : (
            <ul className="divide-y divide-[#222]">
              {rows.map((r) => (
                <li key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="text-[#f0f0f0]">{REJECTION[r.reason] ?? r.reason}{r.detail ? ` · ${r.detail}` : ""}</span>
                  <span className="text-[#808080]">{when(r.receivedAt)}{r.ip ? ` · ${r.ip}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

type View = "all" | TrymPaymentStatus | "review" | "overdue" | "amount" | "found_by_check";

const filtersFor = (view: View): Pick<TrymPaymentFilters, "status" | "review" | "flag"> =>
  view === "granted" || view === "pending" || view === "held_product" ? { status: view }
    : view === "review" ? { review: true }
      : view === "overdue" || view === "amount" || view === "found_by_check" ? { flag: view }
        : {};

export function TrymPaymentsTab({ openId, onOpenChange }: { openId: string | null; onOpenChange: (id: string | null) => void }) {
  const [view, setView] = useState<View>("all");
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const check = useRunTrymCheck();

  useEffect(() => { const t = setTimeout(() => { setSearch(input.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [input]);

  const filters: TrymPaymentFilters = {
    ...filtersFor(view), search: search || undefined, from: from || undefined, to: to || undefined, page, limit: LIMIT,
  };
  const { data, isLoading, isError, refetch, isFetching } = useTrymPayments(filters);
  const rows = data?.data ?? [];
  const s = data?.meta?.summary;
  const settings = data?.meta?.settings;
  const expected = settings?.expectedAmount ?? 588.82;
  const total = data?.meta?.total ?? 0;
  const pick = (v: View) => { setView(v); setPage(1); };

  const runCheck = async () => {
    try {
      const r = await check.mutateAsync();
      toast.success(r.found ? `Found ${r.found} missed payment(s): ${r.unlocked} unlocked, ${r.waiting} waiting` : `Checked ${r.checked} Trym payments: nothing missed`);
    } catch (e) { toast.error(errMessage(e)); }
  };
  const doExport = async () => {
    setExporting(true);
    try { await downloadTrymCsv(filters); } catch (e) { toast.error(errMessage(e)); } finally { setExporting(false); }
  };

  const cards: Array<{ key: View; label: string; value: number | undefined; tone?: string }> = [
    { key: "all", label: "Received", value: s?.total },
    { key: "granted", label: "Unlocked", value: s?.granted },
    { key: "pending", label: "Waiting", value: s?.pending, tone: s?.pending ? "text-yellow-400" : undefined },
    { key: "overdue", label: "Waiting over 24 h", value: s?.overdue, tone: s?.overdue ? "text-red-400" : undefined },
    { key: "review", label: "Needs review", value: s?.needsReview, tone: s?.needsReview ? "text-red-400" : undefined },
    { key: "held_product", label: "Wrong product", value: s?.heldProduct, tone: s?.heldProduct ? "text-orange-400" : undefined },
    { key: "amount", label: "Unexpected amount", value: s?.amountUnexpected, tone: s?.amountUnexpected ? "text-orange-400" : undefined },
    { key: "found_by_check", label: "Missed by webhook", value: s?.foundByCheck, tone: s?.foundByCheck ? "text-sky-400" : undefined },
  ];

  const lastCheck = settings?.lastCheck;
  const checkText = !settings ? "" : !settings.apiKeySet ? "Check against Trym: not set up (TRYM_API_KEY)"
    : !settings.lastCheckAt ? "Not checked against Trym yet"
      : lastCheck && !lastCheck.ok ? `Last check failed ${when(settings.lastCheckAt)}: ${lastCheck.error ?? "error"}`
        : `Last checked ${when(settings.lastCheckAt)}${lastCheck ? `: ${lastCheck.checked} Trym payments, ${lastCheck.found} missed` : ""}`;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <HealthBadge h={data?.meta?.health} />
        <button type="button" className={btnCls} onClick={runCheck} disabled={check.isPending || !settings?.apiKeySet}
          title={settings?.apiKeySet ? "Ask Trym for payments of the last 7 days that the webhook missed" : "Needs TRYM_API_KEY on the server"}>
          {check.isPending ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Check Trym now
        </button>
        <button type="button" className={btnCls} onClick={doExport} disabled={exporting || !total}>
          {exporting ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} Export CSV
        </button>
        <button type="button" className={btnCls} onClick={() => setSettingsOpen(true)} disabled={!settings}>
          <Settings2 size={12} /> Settings
          {settings?.whatsappEnabled && <span className="ml-1 text-[10px] text-green-400">WhatsApp on</span>}
        </button>
        <span className="text-[12px] text-[#808080]">{checkText}</span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
        {cards.map((c) => (
          <button key={c.key} type="button" onClick={() => pick(c.key)} aria-pressed={view === c.key}
            className={`text-left bg-[#181818] border rounded-xl p-4 transition-colors ${view === c.key ? "border-[#dc2626]" : "border-[#2a2a2a] hover:border-[#444]"}`}>
            <p className={labelCls}>{c.label}</p>
            <p className={`mt-1 text-[22px] font-bold ${c.tone ?? "text-[#f0f0f0]"}`}>{c.value ?? "–"}</p>
          </button>
        ))}
      </div>
      <p className="mb-4 text-[12px] text-[#808080]">
        {s ? `${s.today} today · ${money(s.amountTotal, "INR")} received for ZRM · last webhook call ${when(s.lastReceivedAt)}` : " "}
        {isFetching && " · updating…"}
      </p>

      <DailyChart />

      <div className="flex flex-wrap gap-3 items-end mb-4">
        <FilterTabs
          options={[
            { key: "all", label: "All" }, { key: "pending", label: "Waiting" }, { key: "granted", label: "Unlocked" },
            { key: "held_product", label: "Wrong product" }, { key: "review", label: "Needs review" },
          ]}
          value={view}
          onChange={(k) => pick(k as View)}
        />
        <div className="relative md:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#606060]" aria-hidden />
          <input value={input} maxLength={100} onChange={(e) => setInput(e.target.value)}
            placeholder="Name, email, phone, transaction ID" aria-label="Search Trym payments" className={`${inputCls} w-full pl-9`} />
        </div>
        <label className="flex flex-col gap-1">
          <span className={labelCls}>Paid from</span>
          <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={labelCls}>to</span>
          <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className={inputCls} />
        </label>
        {(from || to || search || view !== "all") && (
          <button type="button" className={btnCls} onClick={() => { setFrom(""); setTo(""); setInput(""); pick("all"); }}>Clear</button>
        )}
      </div>

      <Card>
        {isLoading ? <LoadingRow /> : isError ? <ErrorState onRetry={() => refetch()} /> : rows.length === 0 ? (
          <EmptyState text={s?.total ? "No payments match." : "No Trym payments yet."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="text-[10px] uppercase tracking-widest font-rajdhani text-[#606060] border-b border-[#2a2a2a]">
                  <th className="py-2 px-3 font-bold">Paid</th>
                  <th className="py-2 pr-3 font-bold">Buyer</th>
                  <th className="py-2 pr-3 font-bold">Amount</th>
                  <th className="py-2 pr-3 font-bold">Status</th>
                  <th className="py-2 pr-3 font-bold">Member</th>
                  <th className="py-2 pr-3 font-bold">Transaction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222]">
                {rows.map((p) => (
                  <tr key={p.id} onClick={() => onOpenChange(p.id)}
                    className={`cursor-pointer hover:bg-[#1c1c1c] ${p.overdue ? "bg-red-500/5" : ""}`}
                    tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpenChange(p.id); }}>
                    <td className={`py-2.5 px-3 whitespace-nowrap border-l-2 ${p.overdue ? "border-red-500 text-red-300" : "border-transparent text-[#a0a0a0]"}`}>
                      {paidWhen(p)}
                      {p.overdue && <span className="block text-[11px]">{`waiting ${waitingFor(p.receivedAt)}`}</span>}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="block text-[#f0f0f0]">{buyerName(p)}</span>
                      <span className="block text-[11px] text-[#808080]">{[p.phone ?? p.phoneRaw, p.email].filter(Boolean).join(" · ") || "—"}</span>
                    </td>
                    <td className={`py-2.5 pr-3 whitespace-nowrap ${p.warnings.includes("amount_unexpected") ? "text-orange-400" : "text-[#f0f0f0]"}`}>
                      {money(p.amount, p.currency)}
                    </td>
                    <td className="py-2.5 pr-3"><StatusBadge p={p} /></td>
                    <td className="py-2.5 pr-3 text-[#d0d0d0]">
                      {p.member ? (p.member.name ?? p.member.code) : <span className="text-[#606060]">—</span>}
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-[#808080] font-mono">{p.transactionId ?? "none"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} limit={LIMIT} total={total} onPage={setPage} />
      </Card>

      <Rejections />

      {s?.pending ? (
        <p className="mt-4 flex items-center gap-2 text-[12px] text-[#808080]">
          <CheckCircle2 size={12} /> Waiting payments unlock on their own when the buyer logs in or signs up with the same email or phone.
        </p>
      ) : null}

      {openId && <PaymentDetail id={openId} expected={expected} onClose={() => onOpenChange(null)} />}
      {settingsOpen && settings && <SettingsDialog settings={settings} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
