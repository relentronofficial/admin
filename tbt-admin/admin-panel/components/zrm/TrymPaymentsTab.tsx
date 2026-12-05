"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clock, ExternalLink, Loader2, PackageX, RefreshCw, Search,
  ShieldAlert, Unlock, UserCheck, X,
} from "lucide-react";
import { Card, EmptyState, ErrorState, FilterTabs, LoadingRow, Pager } from "@/components/my-workspace/WorkspaceUi";
import { useListMembers } from "@/lib/hooks/useMembers";
import {
  useGrantTrymPayment, useRematchTrymPayment, useReviewTrymPayment, useTrymPayment, useTrymPayments, useTrymRejections,
  type TrymPayment, type TrymPaymentStatus,
} from "@/lib/hooks/useZrm";

// ZRM workshop → "Trym payments": every payment Trym reported through the
// "TBT — ZRM payment → unlock course" workflow, what happened to it, and the
// webhook calls TBT refused. Backend: /api/home/admin/zrm/trym/*.

const LIMIT = 25;
const inputCls = "bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-3 text-[13px] text-white outline-none focus:border-[#dc2626]";
const btnCls = "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold text-[#f0f0f0] bg-[#1a1a1a] border border-[#2a2a2a] hover:border-[#dc2626] disabled:opacity-50";
const primaryCls = "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold text-white bg-[#dc2626] hover:bg-red-700 disabled:opacity-50";
const labelCls = "text-[10px] font-bold uppercase tracking-widest font-rajdhani text-[#606060]";

const when = (d?: string | null) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
const money = (n: number | null, cur: string | null) =>
  n == null ? "—" : `${cur === "INR" || !cur ? "₹" : `${cur} `}${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const errMessage = (e: any) => e?.response?.data?.error || e?.message || "Something went wrong";
const buyerName = (p: TrymPayment) => [p.firstName, p.lastName].filter(Boolean).join(" ") || "No name";

const STATUS: Record<TrymPaymentStatus, { label: string; cls: string; icon: typeof Unlock }> = {
  granted: { label: "Unlocked", cls: "text-green-400 bg-green-400/10 border-green-500/30", icon: Unlock },
  pending: { label: "Waiting", cls: "text-yellow-400 bg-yellow-400/10 border-yellow-500/30", icon: Clock },
  held_product: { label: "Wrong product", cls: "text-orange-400 bg-orange-400/10 border-orange-500/30", icon: PackageX },
};

const WARNINGS: Record<string, string> = {
  no_transaction_id: "Trym sent no transaction ID",
  no_contact_details: "No email, phone or contact ID",
  product_mismatch: "Not the ZRM product",
  amount_unexpected: "Amount is not ₹588.82",
  currency_unexpected: "Currency is not INR",
  paid_at_unparsed: "Payment time could not be read (time received used)",
  paid_at_missing: "No payment time (time received used)",
  phone_invalid: "Phone number is not valid",
};

const REJECTION: Record<string, string> = {
  not_configured: "TBT had no secret set",
  missing_secret: "No secret sent",
  placeholder_secret: "Secret still the placeholder",
  wrong_secret: "Wrong secret",
  bad_payload: "Wrong event or location",
};

function StatusBadge({ p }: { p: TrymPayment }) {
  const s = STATUS[p.status] ?? STATUS.pending;
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-widest font-rajdhani ${s.cls}`}>
        <s.icon size={10} /> {s.label}
      </span>
      {p.needsReview && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-red-500/30 bg-red-500/10 text-[10px] font-bold uppercase tracking-widest font-rajdhani text-red-400">
          <AlertTriangle size={10} /> Review
        </span>
      )}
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

function PaymentDetail({ id, onClose }: { id: string; onClose: () => void }) {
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

            {p.warnings.length > 0 && (
              <ul className="rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-3 space-y-1">
                {p.warnings.map((w) => (
                  <li key={w} className="flex items-center gap-2 text-[12px] text-yellow-300">
                    <AlertTriangle size={12} className="shrink-0" /> {WARNINGS[w] ?? w}
                  </li>
                ))}
              </ul>
            )}

            <div className="divide-y divide-[#222]">
              {row("Amount", money(p.amount, p.currency))}
              {row("Paid", <>{when(p.paidAt)}{p.paidAtRaw && <span className="block text-[11px] text-[#606060]">Trym sent: {p.paidAtRaw}</span>}</>)}
              {row("Received", when(p.receivedAt))}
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
                    : "No TBT account had this email or phone when it arrived. It unlocks on its own when they log in or sign up with it, or you can do it now."}
                </p>
                <button type="button" className={btnCls} disabled={busy} onClick={doRematch}>
                  {rematch.isPending ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Try matching again
                </button>
                <MemberPicker onPick={doGrant} disabled={busy} />
              </div>
            )}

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

function Rejections() {
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useTrymRejections(true);
  const rows = data?.data ?? [];
  const last24 = data?.meta?.last24h ?? 0;
  return (
    <Card className="mt-5">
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
            Calls to the payment webhook that TBT turned away. A payment refused here was not recorded. Re-run it from the
            workflow&apos;s history in Trym once the cause is fixed.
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

type View = "all" | TrymPaymentStatus | "review";

export function TrymPaymentsTab({ openId, onOpenChange }: { openId: string | null; onOpenChange: (id: string | null) => void }) {
  const [view, setView] = useState<View>("all");
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => { const t = setTimeout(() => { setSearch(input.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [input]);

  const { data, isLoading, isError, refetch, isFetching } = useTrymPayments({
    status: view === "all" || view === "review" ? undefined : view,
    review: view === "review",
    search: search || undefined, from: from || undefined, to: to || undefined, page, limit: LIMIT,
  });
  const rows = data?.data ?? [];
  const s = data?.meta?.summary;
  const total = data?.meta?.total ?? 0;
  const pick = (v: View) => { setView(v); setPage(1); };

  const cards: Array<{ key: View; label: string; value: number | undefined; tone?: string }> = [
    { key: "all", label: "Received", value: s?.total },
    { key: "granted", label: "Unlocked", value: s?.granted },
    { key: "pending", label: "Waiting", value: s?.pending, tone: s?.pending ? "text-yellow-400" : undefined },
    { key: "held_product", label: "Wrong product", value: s?.heldProduct, tone: s?.heldProduct ? "text-orange-400" : undefined },
    { key: "review", label: "Needs review", value: s?.needsReview, tone: s?.needsReview ? "text-red-400" : undefined },
  ];

  return (
    <>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
        {cards.map((c) => (
          <button key={c.key} type="button" onClick={() => pick(c.key)} aria-pressed={view === c.key}
            className={`text-left bg-[#181818] border rounded-xl p-4 transition-colors ${view === c.key ? "border-[#dc2626]" : "border-[#2a2a2a] hover:border-[#444]"}`}>
            <p className={labelCls}>{c.label}</p>
            <p className={`mt-1 text-[22px] font-bold ${c.tone ?? "text-[#f0f0f0]"}`}>{c.value ?? "–"}</p>
          </button>
        ))}
      </div>
      <p className="mb-4 text-[12px] text-[#808080]">
        {s ? `${s.today} today · ${money(s.amountTotal, "INR")} received for ZRM · last payment ${when(s.lastReceivedAt)}` : " "}
        {isFetching && " · updating…"}
      </p>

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
                  <th className="py-2 pr-3 font-bold">Paid</th>
                  <th className="py-2 pr-3 font-bold">Buyer</th>
                  <th className="py-2 pr-3 font-bold">Amount</th>
                  <th className="py-2 pr-3 font-bold">Status</th>
                  <th className="py-2 pr-3 font-bold">Member</th>
                  <th className="py-2 font-bold">Transaction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222]">
                {rows.map((p) => (
                  <tr key={p.id} onClick={() => onOpenChange(p.id)} className="cursor-pointer hover:bg-[#1c1c1c]"
                    tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpenChange(p.id); }}>
                    <td className="py-2.5 pr-3 text-[#a0a0a0] whitespace-nowrap">{when(p.paidAt)}</td>
                    <td className="py-2.5 pr-3">
                      <span className="block text-[#f0f0f0]">{buyerName(p)}</span>
                      <span className="block text-[11px] text-[#808080]">{[p.phone ?? p.phoneRaw, p.email].filter(Boolean).join(" · ") || "—"}</span>
                    </td>
                    <td className="py-2.5 pr-3 text-[#f0f0f0] whitespace-nowrap">{money(p.amount, p.currency)}</td>
                    <td className="py-2.5 pr-3"><StatusBadge p={p} /></td>
                    <td className="py-2.5 pr-3 text-[#d0d0d0]">
                      {p.member ? (p.member.name ?? p.member.code) : <span className="text-[#606060]">—</span>}
                    </td>
                    <td className="py-2.5 text-[11px] text-[#808080] font-mono">{p.transactionId ?? "none"}</td>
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

      {openId && <PaymentDetail id={openId} onClose={() => onOpenChange(null)} />}
    </>
  );
}
