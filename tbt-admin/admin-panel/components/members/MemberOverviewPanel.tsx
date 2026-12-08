"use client";

/**
 * Member 360: one member's profile, dashboard and recent activity, shown
 * beside an admin's call screen ("call" layout, one narrow column) and as
 * the Overview tab of /members/:id ("page" layout, two columns).
 * Data: GET /api/members/:id/overview (each section can fail on its own).
 * MEMBER_CALL_PROFILE_SPECKIT.md.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { toast } from "react-hot-toast";
import {
  Activity, AlertTriangle, BookOpen, Brain, Check, ChevronDown, ChevronRight, CircleDollarSign, ClipboardList, Coins,
  ExternalLink, Eye, Flame, GraduationCap, Headphones, Heart, Loader2, MessageCircle, MonitorSmartphone, NotebookPen,
  Phone, RefreshCw, Sparkles, Target, TrendingUp, User, Users, X,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  fetchFreshMemberOverview, useAddMemberCoins, useCreateMemberFollowUp, useMemberBrief, useMemberCallNotes, useMemberOverview,
  useMemberSupportQuota, useRevealMemberContact, useSaveMemberCallNote, useUpdateMemberFollowUp,
} from "@/lib/hooks/useTbt";
import { TaskReviewBox } from "@/components/shared/TaskReviewBox";
import { useReplyHelpdeskTicket } from "@/lib/hooks/useHelpdesk";
import { cn } from "@/lib/utils";

type Layout = "call" | "page";
const isErr = (v: any) => !!v && typeof v === "object" && v.error === "unavailable";
const human = (s: string | null | undefined) => (s ?? "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const inr = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `₹${Math.round(v).toLocaleString("en-IN")}`);
const fmtDate = (iso: string | null | undefined, f = "d MMM yyyy") => (iso ? format(new Date(iso), f) : "—");
function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d}d ago` : d < 365 ? `${Math.floor(d / 30)}mo ago` : `${Math.floor(d / 365)}y ago`;
}
const watchTime = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.round(s / 60)}m`);

const TONE: Record<string, string> = {
  red: "bg-[rgba(220,38,38,0.14)] text-[#f87171] border-[rgba(220,38,38,0.35)]",
  amber: "bg-[rgba(245,158,11,0.12)] text-[#fbbf24] border-[rgba(245,158,11,0.3)]",
  green: "bg-[rgba(34,197,94,0.12)] text-[#4ade80] border-[rgba(34,197,94,0.3)]",
  blue: "bg-[rgba(59,130,246,0.12)] text-[#60a5fa] border-[rgba(59,130,246,0.3)]",
  gray: "bg-[#1f1f1f] text-[#a0a0a0] border-[#333]",
};
function Pill({ children, tone = "gray" }: { children: ReactNode; tone?: keyof typeof TONE }) {
  return <span className={cn("inline-flex items-center px-2 h-5 rounded-full border text-[10px] font-bold uppercase tracking-wider whitespace-nowrap", TONE[tone])}>{children}</span>;
}

function Section({ title, icon: Icon, children, defaultOpen = true, right, id }: { title: string; icon: any; children: ReactNode; defaultOpen?: boolean; right?: ReactNode; id?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="bg-[#181818] border border-[#2a2a2a] rounded-xl" data-section={id}>
      <div className="flex items-center gap-2 px-4 h-10">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex flex-1 min-w-0 items-center gap-2 text-left">
          <Icon size={14} className="text-[#dc2626] shrink-0" />
          <span className="text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#f0f0f0] truncate">{title}</span>
          {open ? <ChevronDown size={13} className="text-[#606060] ml-auto" /> : <ChevronRight size={13} className="text-[#606060] ml-auto" />}
        </button>
        {right}
      </div>
      {open && <div className="px-4 pb-4">{children}</div>}
    </section>
  );
}

function Unavailable() {
  return <p className="text-[12px] text-[#a0a0a0]">Couldn't load this part. Press refresh to try again.</p>;
}
function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "alert" | "good" }) {
  return (
    <div className="bg-[#141414] border border-[#262626] rounded-lg px-3 py-2 min-w-0">
      <p className="text-[9px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani truncate">{label}</p>
      <p className={cn("text-[15px] font-bold tabular-nums truncate", tone === "alert" ? "text-[#f87171]" : tone === "good" ? "text-[#4ade80]" : "text-[#f0f0f0]")}>{value}</p>
    </div>
  );
}
function Bar({ percent, color = "#dc2626" }: { percent: number; color?: string }) {
  return (
    <div className="h-1.5 rounded-full bg-[#262626] overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, percent))}%`, background: color }} />
    </div>
  );
}
function KV({ rows }: { rows: Array<[string, ReactNode]> }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length));
  if (!shown.length) return <p className="text-[12px] text-[#707070]">Nothing filled in.</p>;
  return (
    <dl className="grid grid-cols-[minmax(0,40%)_1fr] gap-x-3 gap-y-1.5 text-[12px]">
      {shown.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-[#808080] truncate">{k}</dt>
          <dd className="text-[#e5e5e5] break-words min-w-0">{Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ── Header ──────────────────────────────────────────────────────────────────

function Header({ o, memberId, context, onRefresh, refreshing, layout }: { o: any; memberId: string; context: string; onRefresh: () => void; refreshing: boolean; layout: Layout }) {
  const h = o.header;
  const reveal = useRevealMemberContact(memberId);
  const [contact, setContact] = useState<{ email: string | null; phone: string | null } | null>(null);
  const name = [h.firstName, h.lastName].filter(Boolean).join(" ") || "Member";
  const phone = contact?.phone ?? h.phone;
  const email = contact?.email ?? h.email;
  const masked = h.masked && !contact;
  const healthTone = o.health?.level === "at_risk" ? "red" : o.health?.level === "needs_attention" ? "amber" : "green";
  const doReveal = async () => {
    try { setContact(await reveal.mutateAsync(context)); } catch (e: any) { toast.error(e?.message || "Could not show the contact details"); }
  };
  return (
    <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4">
      <div className="flex items-start gap-3">
        <div className="relative shrink-0">
          {h.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={h.photoUrl} alt="" className="w-14 h-14 rounded-full object-cover border border-[#333]" />
          ) : (
            <div className="w-14 h-14 rounded-full bg-[#262626] flex items-center justify-center text-lg font-bold text-[#a0a0a0]">{name.slice(0, 1).toUpperCase()}</div>
          )}
          <span className={cn("absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-[#181818]", h.onlineNow ? "bg-[#22c55e]" : "bg-[#525252]")} title={h.onlineNow ? "Active in the app now" : "Not active now"} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-[17px] font-bold text-[#f0f0f0] truncate" data-testid="member-360-name">{name}</h2>
            <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh" title="Refresh (skips the 1-minute cache)" className="ml-auto p-1 rounded hover:bg-[#262626] text-[#808080] disabled:opacity-40">
              <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
            </button>
          </div>
          <p className="text-[11px] text-[#808080] truncate">
            {h.memberCode} · {h.onlineNow ? "active now" : `last active ${ago(h.lastActiveAt)}`} · joined {fmtDate(h.joinedAt)}
          </p>
          <div className="flex flex-wrap gap-1 mt-1.5">
            <Pill tone={h.status === "active" ? "green" : h.status === "pending" ? "amber" : "red"}>{h.status}</Pill>
            <Pill tone="blue">{human(h.membershipPlan)}</Pill>
            {h.verificationStatus && h.verificationStatus !== "verified" && <Pill tone="amber">KYC {human(h.verificationStatus)}</Pill>}
            {o.health && <Pill tone={healthTone as any}>{human(o.health.level)}</Pill>}
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-1 text-[12px]">
        <div className="flex items-center gap-2 text-[#d4d4d4]">
          <Phone size={12} className="text-[#707070] shrink-0" />
          <span className="truncate tabular-nums">{phone || "—"}</span>
          {masked && (
            <button type="button" onClick={doReveal} disabled={reveal.isPending} className="ml-auto flex items-center gap-1 text-[11px] text-[#60a5fa] hover:underline disabled:opacity-50">
              <Eye size={11} /> Show contact
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 text-[#d4d4d4]"><MessageCircle size={12} className="text-[#707070] shrink-0" /><span className="truncate">{email || "—"}</span></div>
        <p className="text-[#a0a0a0] truncate">
          {[h.businessName, h.city].filter(Boolean).join(" · ") || "No business details"}
          {h.batchName ? ` · Batch ${h.batchName}` : ""}
          {h.accountManagerName ? ` · AM ${h.accountManagerName}` : ""}
        </p>
      </div>

      <div className={cn("grid gap-2 mt-3", layout === "page" ? "grid-cols-4" : "grid-cols-4")}>
        <Stat label="Streak" value={<span className="inline-flex items-center gap-1"><Flame size={12} className="text-[#f97316]" />{h.streak ?? 0}d</span>} />
        <Stat label="Coins" value={h.coins ?? 0} />
        <Stat label="Tier" value={h.currentTier ?? "—"} />
        <Stat label="Health" value={`${o.health?.score ?? "—"}`} tone={o.health?.level === "at_risk" ? "alert" : o.health?.level === "on_track" ? "good" : undefined} />
      </div>

      <QuickActions o={o} memberId={memberId} phone={masked ? null : phone} onNeedPhone={doReveal} />
    </div>
  );
}

function QuickActions({ o, memberId, phone, onNeedPhone }: { o: any; memberId: string; phone: string | null; onNeedPhone: () => void }) {
  const [coinsOpen, setCoinsOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const addCoins = useAddMemberCoins(memberId);
  const qc = useQueryClient();
  const wa = () => {
    if (!phone) { onNeedPhone(); toast("Contact shown — press WhatsApp again"); return; }
    const digits = phone.replace(/[^\d]/g, "");
    window.open(`https://wa.me/${digits}`, "_blank", "noopener,noreferrer");
  };
  const grant = async () => {
    const n = Math.floor(Number(amount));
    if (!n || n <= 0) { toast.error("Enter a number of coins"); return; }
    try {
      await addCoins.mutateAsync({ amount: n, reason: reason.trim() || "Granted on a call" });
      toast.success(`${n} coins added`);
      setCoinsOpen(false); setAmount(""); setReason("");
      qc.invalidateQueries({ queryKey: ["member-overview", memberId] });
    } catch (e: any) { toast.error(e?.message || "Could not add coins"); }
  };
  const btn = "flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold bg-[#1f1f1f] border border-[#2f2f2f] text-[#d4d4d4] hover:border-[#444] hover:text-white";
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={wa} className={btn}><MessageCircle size={12} className="text-[#22c55e]" /> WhatsApp</button>
        <button type="button" onClick={() => setCoinsOpen((v) => !v)} className={btn}><Coins size={12} className="text-[#f59e0b]" /> Give coins</button>
        <Link href="/support-calls" className={btn}><Headphones size={12} className="text-[#60a5fa]" /> Next call</Link>
        <Link href={`/members/${memberId}`} target="_blank" className={btn}><ExternalLink size={12} /> Full profile</Link>
      </div>
      {coinsOpen && (
        <div className="mt-2 flex flex-wrap gap-1.5 items-center">
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" placeholder="Coins" aria-label="Coins to give" className="w-20 h-8 px-2 rounded-lg bg-[#141414] border border-[#2f2f2f] text-[12px] text-white outline-none focus:border-[#dc2626]" />
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" aria-label="Reason" className="flex-1 min-w-[120px] h-8 px-2 rounded-lg bg-[#141414] border border-[#2f2f2f] text-[12px] text-white outline-none focus:border-[#dc2626]" />
          <button type="button" onClick={grant} disabled={addCoins.isPending} className="h-8 px-3 rounded-lg bg-[#dc2626] text-white text-[11px] font-bold disabled:opacity-50">{addCoins.isPending ? "…" : "Give"}</button>
        </div>
      )}
      {o.payments && !isErr(o.payments) && o.payments.accessEndingSoon?.length > 0 && (
        <p className="mt-2 text-[11px] text-[#fbbf24]">
          {o.payments.accessEndingSoon.map((a: any) => `${a.title}: access ${a.expired ? "ended" : "ends"} ${fmtDate(a.expiresAt, "d MMM")}`).join(" · ")}
        </p>
      )}
    </div>
  );
}

// ── Attention: health, stuck points, since last call, AI brief ──────────────

function Attention({ o, memberId, context, sessionId }: { o: any; memberId: string; context: string; sessionId?: string | null }) {
  const brief = useMemberBrief(memberId);
  const [text, setText] = useState<string | null>(null);
  const since = o.sinceLastCall;
  // [one, many] so a count of 1 reads "1 quiz taken", not "1 quizzes taken".
  const SINCE_LABEL: Record<string, [string, string]> = {
    lessonsCompleted: ["lesson completed", "lessons completed"],
    quizzes: ["quiz taken", "quizzes taken"],
    tasksSubmitted: ["task submitted", "tasks submitted"],
    ticketsRaised: ["ticket raised", "tickets raised"],
    revenueReports: ["revenue report", "revenue reports"],
  };
  const sinceLabel = (k: string, v: number) => { const l = SINCE_LABEL[k]; return `${v} ${l ? l[v === 1 ? 0 : 1] : k}`; };
  const run = async () => {
    try { const r = await brief.mutateAsync({ context, sessionId }); setText(r.brief); } catch (e: any) { toast.error(e?.message || "Could not make the brief"); }
  };
  return (
    <Section title="What to know now" icon={AlertTriangle} id="attention">
      {o.health?.reasons?.length ? (
        <ul className="space-y-1 mb-3">
          {o.health.reasons.map((r: string) => <li key={r} className="text-[12px] text-[#fca5a5] flex gap-2"><Heart size={12} className="mt-0.5 shrink-0" />{r}</li>)}
        </ul>
      ) : <p className="text-[12px] text-[#4ade80] mb-3">No warning signs.</p>}
      {o.stuck?.length > 0 && (
        <div className="mb-3">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Where they may be stuck</p>
          <ul className="space-y-1">{o.stuck.map((s: any) => <li key={s.text} className="text-[12px] text-[#e5e5e5] flex gap-2"><Target size={12} className="mt-0.5 shrink-0 text-[#f59e0b]" />{s.text}</li>)}</ul>
        </div>
      )}
      <div className="mb-3">
        <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Since the last call</p>
        {!since ? <p className="text-[12px] text-[#a0a0a0]">First call with this member.</p> : (
          <p className="text-[12px] text-[#e5e5e5]">
            {fmtDate(since.since, "d MMM")}:{" "}
            {Object.keys(since.counts).length === 0 ? "no activity since." : Object.entries(since.counts).map(([k, v]) => sinceLabel(k, Number(v))).join(", ")}
          </p>
        )}
      </div>
      <div className="border-t border-[#262626] pt-3">
        {text ? (
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#a78bfa] font-rajdhani mb-1 flex items-center gap-1"><Sparkles size={11} /> AI brief</p>
            <p className="text-[12px] text-[#e5e5e5] whitespace-pre-wrap leading-relaxed" data-testid="member-brief">{text}</p>
          </div>
        ) : (
          <button type="button" onClick={run} disabled={brief.isPending} className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-[11px] font-semibold bg-[rgba(167,139,250,0.12)] border border-[rgba(167,139,250,0.35)] text-[#c4b5fd] disabled:opacity-50">
            {brief.isPending ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Brief me (AI)
          </button>
        )}
      </div>
    </Section>
  );
}

// ── Notes & follow-ups ──────────────────────────────────────────────────────

function Notes({ memberId, context }: { memberId: string; context: string }) {
  const { data } = useMemberCallNotes(memberId);
  const save = useSaveMemberCallNote(memberId);
  const addFollowUp = useCreateMemberFollowUp(memberId);
  const updateFollowUp = useUpdateMemberFollowUp();
  const mine = data?.notes.find((n) => n.context === context && n.adminId === data.myAdminId);
  const [body, setBody] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [fu, setFu] = useState("");
  const [due, setDue] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const value = body ?? mine?.body ?? "";

  const onChange = (v: string) => {
    setBody(v);
    setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try { await save.mutateAsync({ context, body: v }); setStatus("saved"); } catch { setStatus("idle"); toast.error("Note not saved — check your connection"); }
    }, 800);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const add = async () => {
    if (!fu.trim()) return;
    try { await addFollowUp.mutateAsync({ text: fu.trim(), dueDate: due || null, context }); setFu(""); setDue(""); } catch (e: any) { toast.error(e?.message || "Could not add"); }
  };
  const earlier = (data?.notes ?? []).filter((n) => !(n.context === context && n.adminId === data?.myAdminId));
  return (
    <Section title="Notes & follow-ups" icon={NotebookPen} id="notes" right={<span className="text-[10px] text-[#707070]">{status === "saving" ? "Saving…" : status === "saved" ? "Saved" : ""}</span>}>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={4}
        placeholder="Notes for this call — saved as you type"
        aria-label="Call notes"
        className="w-full rounded-lg bg-[#141414] border border-[#2f2f2f] p-2.5 text-[12px] text-white outline-none focus:border-[#dc2626] resize-y"
      />
      <div className="flex gap-1.5 mt-2">
        <input value={fu} onChange={(e) => setFu(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} placeholder="Add a follow-up…" aria-label="Follow-up" className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-[#141414] border border-[#2f2f2f] text-[12px] text-white outline-none focus:border-[#dc2626]" />
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" className="w-[128px] h-8 px-2 rounded-lg bg-[#141414] border border-[#2f2f2f] text-[11px] text-white outline-none [color-scheme:dark]" />
        <button type="button" onClick={add} disabled={addFollowUp.isPending || !fu.trim()} className="h-8 px-3 rounded-lg bg-[#dc2626] text-white text-[11px] font-bold disabled:opacity-40">Add</button>
      </div>
      {(data?.followUps ?? []).length > 0 && (
        <ul className="mt-2 space-y-1">
          {data!.followUps.map((f) => (
            <li key={f.id} className="flex items-start gap-2 text-[12px]">
              <button type="button" onClick={() => updateFollowUp.mutate({ id: f.id, done: !f.doneAt })} aria-label={f.doneAt ? "Mark not done" : "Mark done"} className={cn("mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0", f.doneAt ? "bg-[#22c55e] border-[#22c55e]" : "border-[#525252]")}>
                {f.doneAt && <Check size={11} className="text-black" />}
              </button>
              <span className={cn("flex-1 min-w-0", f.doneAt ? "line-through text-[#707070]" : "text-[#e5e5e5]")}>
                {f.text}
                <span className="text-[10px] text-[#707070]"> {f.dueDate ? `· due ${fmtDate(f.dueDate, "d MMM")}` : ""}{f.adminName ? ` · ${f.adminName}` : ""}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {earlier.length > 0 && (
        <div className="mt-3 border-t border-[#262626] pt-2">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Earlier notes</p>
          <ul className="space-y-2 max-h-48 overflow-y-auto pr-1">
            {earlier.map((n) => (
              <li key={n.id} className="text-[12px]">
                <p className="text-[10px] text-[#707070]">{n.adminName ?? "Team"} · {fmtDate(n.updatedAt, "d MMM yyyy, h:mm a")}</p>
                <p className="text-[#d4d4d4] whitespace-pre-wrap">{n.body}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

// ── Learning ────────────────────────────────────────────────────────────────

function Courses({ o }: { o: any }) {
  const [open, setOpen] = useState<string | null>(null);
  if (isErr(o.courses)) return <Section title="Courses" icon={BookOpen} id="courses"><Unavailable /></Section>;
  const list: any[] = o.courses?.list ?? [];
  const totals = list.reduce((s, c) => ({ done: s.done + c.completed, total: s.total + c.total, skipped: s.skipped + c.skipped }), { done: 0, total: 0, skipped: 0 });
  return (
    <Section title={`Courses (${list.length})`} icon={BookOpen} id="courses">
      {list.length === 0 ? <p className="text-[12px] text-[#a0a0a0]">Not enrolled in any course.</p> : (
        <>
          <div className="grid grid-cols-3 gap-2 mb-3">
            <Stat label="Lessons done" value={`${totals.done}/${totals.total}`} />
            <Stat label="Skipped" value={totals.skipped} tone={totals.skipped ? "alert" : undefined} />
            <Stat label="Quiz avg" value={o.quizInsight?.averageScore != null ? `${o.quizInsight.averageScore}%` : "—"} />
          </div>
          <ul className="space-y-2.5">
            {list.map((c) => (
              <li key={c.courseId} className="bg-[#141414] border border-[#262626] rounded-lg">
                <button type="button" onClick={() => setOpen(open === c.courseId ? null : c.courseId)} aria-expanded={open === c.courseId} className="w-full text-left p-2.5">
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="text-[12px] font-semibold text-[#f0f0f0] truncate flex-1">{c.title}</span>
                    <span className="text-[12px] font-bold tabular-nums text-[#f0f0f0]">{c.percentComplete}%</span>
                  </div>
                  <Bar percent={c.percentComplete} color={c.percentComplete >= 100 ? "#22c55e" : "#dc2626"} />
                  <p className="text-[11px] text-[#909090] mt-1.5">
                    {c.completed}/{c.total} lessons
                    {c.skipped ? <span className="text-[#f87171]"> · {c.skipped} skipped</span> : ""}
                    {c.partial ? ` · ${c.partial} partly watched` : ""}
                    {c.quizzes?.taken ? ` · quizzes ${c.quizzes.passed}/${c.quizzes.taken}` : ""}
                    {` · ${watchTime(c.watchSeconds ?? 0)} watched`}
                  </p>
                  <p className="text-[10px] text-[#707070] mt-0.5">
                    {c.currentLesson ? `Next: ${c.currentLesson} · ` : ""}last watched {ago(c.lastWatchedAt)}
                    {c.access?.expiresAt ? ` · access until ${fmtDate(c.access.expiresAt, "d MMM yyyy")}` : ""}
                  </p>
                </button>
                {open === c.courseId && (
                  <ol className="border-t border-[#262626] px-2.5 py-2 space-y-1 max-h-64 overflow-y-auto">
                    {c.lessons.map((l: any, i: number) => (
                      <li key={l.id} className="flex items-center gap-2 text-[11px]">
                        <span className="w-5 text-right text-[#606060] tabular-nums">{i + 1}</span>
                        <span className={cn("flex-1 min-w-0 truncate", l.state === "completed" ? "text-[#d4d4d4]" : "text-[#a0a0a0]")}>{l.title}</span>
                        {l.watchedPercent !== null && l.state !== "not_started" && <span className="text-[10px] text-[#707070] tabular-nums">{l.watchedPercent}%</span>}
                        {l.skipped ? <Pill tone="red">Skipped</Pill> : l.state === "completed" ? <Pill tone="green">Done</Pill> : l.state === "partial" ? <Pill tone="amber">Partly</Pill> : <Pill>Not yet</Pill>}
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
          <p className="text-[10px] text-[#606060] mt-2">Skipped = moved on to a later lesson with under half of this one watched, or jumped far ahead in the video.</p>
        </>
      )}
    </Section>
  );
}

function QuizInsightSection({ o }: { o: any }) {
  const q = o.quizInsight;
  if (!q || isErr(q) || !q.attempts) return null;
  return (
    <Section title="Quiz weak spots" icon={Brain} id="quiz" defaultOpen={false}>
      <p className="text-[12px] text-[#a0a0a0] mb-2">{q.passed}/{q.attempts} attempts passed · average {q.averageScore ?? "—"}%</p>
      {q.weakQuestions.length === 0 ? <p className="text-[12px] text-[#4ade80]">No question answered wrong.</p> : (
        <ul className="space-y-1.5">
          {q.weakQuestions.map((w: any) => (
            <li key={`${w.lessonTitle}-${w.question}`} className="text-[12px]">
              <span className="text-[#e5e5e5]">{w.question}</span>
              <span className="text-[10px] text-[#f87171]"> · wrong {w.wrong}× · {w.lessonTitle}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Tasks({ o, memberId }: { o: any; memberId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const t = o.tasks;
  if (isErr(t)) return <Section title="Tasks" icon={ClipboardList} id="tasks"><Unavailable /></Section>;
  const done = () => { setOpen(null); qc.invalidateQueries({ queryKey: ["member-overview", memberId] }); };
  return (
    <Section title="Tasks" icon={ClipboardList} id="tasks">
      <div className="grid grid-cols-4 gap-2 mb-3">
        <Stat label="Submitted" value={t.submitted} />
        <Stat label="Approved" value={t.approved} tone="good" />
        <Stat label="Sent back" value={t.rejected + t.resubmissionRequired} tone={t.rejected + t.resubmissionRequired ? "alert" : undefined} />
        <Stat label="To review" value={t.pending} tone={t.waitingOver3Days ? "alert" : undefined} />
      </div>
      {t.latest.length === 0 ? <p className="text-[12px] text-[#a0a0a0]">No task submitted yet.</p> : (
        <ul className="space-y-1.5">
          {t.latest.map((s: any) => (
            <li key={s.id} className="text-[12px]">
              <div className="flex items-center gap-2">
              <span className="flex-1 min-w-0">
                <span className="text-[#e5e5e5] truncate block">{s.title}{s.dayNumber ? <span className="text-[#707070]"> · day {s.dayNumber}</span> : null}</span>
                <span className="text-[10px] text-[#707070]">{ago(s.submittedAt)}{s.feedback ? ` · "${s.feedback}"` : ""}{s.proofUrl ? " · " : ""}{s.proofUrl && <a href={s.proofUrl} target="_blank" rel="noreferrer" className="text-[#60a5fa] hover:underline">proof</a>}</span>
              </span>
              {s.status === "pending" ? (
                <button type="button" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}
                  className="h-6 px-2 rounded bg-[rgba(250,204,21,0.12)] text-[#facc15] text-[10px] font-bold shrink-0">
                  {open === s.id ? "Close" : "Review"}
                </button>
              ) : <Pill tone={s.status === "approved" ? "green" : "red"}>{human(s.status)}</Pill>}
              </div>
              {open === s.id && (
                <div className="mt-2 mb-1 rounded-lg border border-[#2a2a2a] bg-[#141414] p-2.5">
                  <TaskReviewBox subId={s.id} compact onDone={done} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function BatchProgram({ o }: { o: any }) {
  const b = o.batch;
  if (b === null) return null;
  if (isErr(b)) return <Section title="Batch program" icon={GraduationCap} id="batch"><Unavailable /></Section>;
  return (
    <Section title={`Batch program · ${b.name}`} icon={GraduationCap} id="batch">
      <div className="flex items-center gap-2 mb-1.5 text-[12px]">
        <span className="text-[#e5e5e5]">Day {b.currentDay ?? "—"} of {b.totalDays}</span>
        <span className="ml-auto text-[#909090]">{b.programName}</span>
      </div>
      <Bar percent={b.totalDays ? ((b.currentDay ?? 0) / b.totalDays) * 100 : 0} color="#60a5fa" />
      <div className="grid grid-cols-4 gap-2 mt-3">
        <Stat label="Days approved" value={b.daysApproved} tone="good" />
        <Stat label="Waiting" value={b.daysPending ?? 0} />
        <Stat label="Present" value={`${b.attendance.present}`} />
        <Stat label="Lifelines" value={b.lifelines ? `${Math.max(0, b.lifelines.total - b.lifelines.used)}/${b.lifelines.total}` : "—"} />
      </div>
      {b.breaks?.length > 0 && <p className="text-[11px] text-[#909090] mt-2">Breaks: {b.breaks.map((x: any) => `days ${x.startDay}–${x.endDay} (${x.status})`).join(", ")}</p>}
    </Section>
  );
}

function Workshops({ o }: { o: any }) {
  const w = o.workshops;
  if (!w || (Array.isArray(w) && w.length === 0)) return null;
  if (isErr(w)) return <Section title="Workshops" icon={Users} id="workshops" defaultOpen={false}><Unavailable /></Section>;
  return (
    <Section title={`Workshops (${w.length})`} icon={Users} id="workshops" defaultOpen={false}>
      <ul className="space-y-2">
        {w.map((x: any) => (
          <li key={x.id}>
            <div className="flex text-[12px] mb-1"><span className="flex-1 truncate text-[#e5e5e5]">{x.title}</span><span className="tabular-nums text-[#a0a0a0]">{x.completed}/{x.total}</span></div>
            <Bar percent={x.percent} color="#a78bfa" />
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ── Support ─────────────────────────────────────────────────────────────────

function Support({ o, memberId }: { o: any; memberId: string }) {
  const s = o.support;
  const { data: quota } = useMemberSupportQuota(memberId);
  const reply = useReplyHelpdeskTicket();
  const qc = useQueryClient();
  const [replying, setReplying] = useState<string | null>(null);
  const [text, setText] = useState("");
  if (isErr(s)) return <Section title="Support" icon={Headphones} id="support"><Unavailable /></Section>;
  const send = async (id: string) => {
    if (!text.trim()) return;
    try {
      await reply.mutateAsync({ id, reply: text.trim() });
      toast.success("Reply sent to the member");
      setReplying(null); setText("");
      qc.invalidateQueries({ queryKey: ["member-overview", memberId] });
    } catch (e: any) { toast.error(e?.message || "Reply not sent"); }
  };
  const q: any = quota;
  const QUOTA = [["techSupport", "Tech"], ["adSupport", "Ads"], ["groupCall", "Group"], ["callCredits", "Credits"]] as const;
  return (
    <Section title="Support" icon={Headphones} id="support">
      <div className="grid grid-cols-4 gap-2 mb-3">
        <Stat label="Open tickets" value={s.tickets.open} tone={s.tickets.openOver3Days ? "alert" : undefined} />
        <Stat label="All tickets" value={s.tickets.total} />
        <Stat label="Calls attended" value={s.calls.attended} />
        <Stat label="Missed calls" value={s.calls.noShows} tone={s.calls.noShows ? "alert" : undefined} />
      </div>
      {s.tickets.latest.length > 0 && (
        <ul className="space-y-1.5 mb-3">
          {s.tickets.latest.map((t: any) => {
            const open = !["resolved", "closed"].includes(t.status);
            return (
              <li key={t.id} className="text-[12px]">
                <div className="flex items-center gap-2">
                  <span className="flex-1 min-w-0 truncate text-[#e5e5e5]">{t.number ? `#${t.number} ` : ""}{t.subject}</span>
                  <Pill tone={open ? (t.priority === "urgent" || t.priority === "high" ? "red" : "amber") : "green"}>{human(t.status)}</Pill>
                </div>
                <div className="flex items-center gap-2 text-[10px] text-[#707070]">
                  <span>{human(t.priority)} · {ago(t.createdAt)}</span>
                  {open && <button type="button" onClick={() => { setReplying(replying === t.id ? null : t.id); setText(""); }} className="text-[#60a5fa] hover:underline">Reply</button>}
                </div>
                {replying === t.id && (
                  <div className="flex gap-1.5 mt-1">
                    <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void send(t.id); }} placeholder="Reply to the member…" aria-label="Ticket reply" className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-[#141414] border border-[#2f2f2f] text-[12px] text-white outline-none focus:border-[#dc2626]" />
                    <button type="button" onClick={() => send(t.id)} disabled={reply.isPending} className="h-8 px-3 rounded-lg bg-[#dc2626] text-white text-[11px] font-bold disabled:opacity-40">Send</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {s.calls.upcoming.length > 0 && (
        <p className="text-[12px] text-[#a0a0a0] mb-2">Upcoming: {s.calls.upcoming.map((c: any) => `${c.title} ${fmtDate(c.startsAt, "d MMM, h:mm a")}`).join(" · ")}</p>
      )}
      {s.calls.recent.length > 0 && (
        <ul className="space-y-1 mb-3">
          {s.calls.recent.slice(0, 5).map((c: any) => (
            <li key={c.id} className="flex text-[11px] gap-2">
              <span className="flex-1 min-w-0 truncate text-[#d4d4d4]">{c.title}{c.hostName ? ` · ${c.hostName}` : ""}</span>
              <span className="text-[#707070]">{fmtDate(c.startsAt, "d MMM")}</span>
              <Pill tone={c.bookingStatus === "attended" ? "green" : c.bookingStatus === "no_show" ? "red" : "gray"}>{human(c.bookingStatus)}</Pill>
            </li>
          ))}
        </ul>
      )}
      {q && (
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Calls left in plan ({human(q.plan)})</p>
          <div className="grid grid-cols-4 gap-2">
            {QUOTA.map(([k, label]) => <Stat key={k} label={label} value={q[k] ? `${q[k].remaining ?? 0}/${q[k].allocated ?? 0}` : "—"} />)}
          </div>
        </div>
      )}
    </Section>
  );
}

// ── Business & money ────────────────────────────────────────────────────────

function Revenue({ o }: { o: any }) {
  const r = o.revenue;
  if (isErr(r)) return <Section title="Revenue" icon={TrendingUp} id="revenue"><Unavailable /></Section>;
  const max = Math.max(1, ...r.weeks.map((w: any) => w.revenue));
  return (
    <Section title="Revenue" icon={TrendingUp} id="revenue">
      <div className="grid grid-cols-3 gap-2 mb-3">
        <Stat label="Total reported" value={inr(r.totalToDate)} />
        <Stat label="Latest week" value={r.latest ? inr(r.latest.revenue) : "—"} />
        <Stat label="Goal" value={r.goal || "—"} />
      </div>
      {r.weeks.length > 0 ? (
        <div className="flex items-end gap-1 h-16" aria-label="Revenue, last 8 reported weeks">
          {r.weeks.map((w: any) => (
            <div key={`${w.year}-${w.week}`} className="flex-1 flex flex-col items-center gap-1" title={`Week ${w.week}: ${inr(w.revenue)}`}>
              <div className="w-full rounded-t bg-[#22c55e]" style={{ height: `${Math.max(3, (w.revenue / max) * 48)}px`, opacity: 0.85 }} />
              <span className="text-[9px] text-[#606060]">W{w.week}</span>
            </div>
          ))}
        </div>
      ) : <p className="text-[12px] text-[#a0a0a0]">No revenue reported yet.</p>}
    </Section>
  );
}

function Payments({ o }: { o: any }) {
  const p = o.payments;
  if (isErr(p)) return <Section title="Payments" icon={CircleDollarSign} id="payments" defaultOpen={false}><Unavailable /></Section>;
  const rows = [...p.courses.map((x: any) => ({ ...x, label: x.title })), ...p.credits.map((x: any) => ({ ...x, label: `${human(x.type)} ×${x.quantity}` }))]
    .sort((a, b) => Date.parse(b.paidAt ?? b.createdAt) - Date.parse(a.paidAt ?? a.createdAt)).slice(0, 8);
  return (
    <Section title="Payments" icon={CircleDollarSign} id="payments" defaultOpen={false}>
      {rows.length === 0 ? <p className="text-[12px] text-[#a0a0a0]">No payments.</p> : (
        <ul className="space-y-1">
          {rows.map((x: any) => (
            <li key={x.id} className="flex gap-2 text-[11px]">
              <span className="flex-1 min-w-0 truncate text-[#d4d4d4]">{x.label}</span>
              <span className="tabular-nums text-[#a0a0a0]">{inr(x.amount)}</span>
              <Pill tone={["paid", "approved", "completed", "success"].includes(String(x.status)) ? "green" : String(x.status) === "pending" ? "amber" : "gray"}>{human(x.status)}</Pill>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ── Engagement ──────────────────────────────────────────────────────────────

function Engagement({ o }: { o: any }) {
  const h = o.heatmap;
  const c = o.comparison;
  return (
    <Section title="Engagement" icon={Activity} id="engagement">
      {isErr(h) || !h ? <Unavailable /> : (
        <>
          <p className="text-[12px] text-[#a0a0a0] mb-2">{h.activeDays} active days in 12 weeks · {h.avgMinutesPerActiveDay} min on an active day</p>
          <div className="grid grid-flow-col grid-rows-7 gap-[3px] w-fit" aria-label="Active days, last 12 weeks">
            {h.days.map((d: any) => {
              const lvl = d.minutes === 0 ? 0 : d.minutes < 10 ? 1 : d.minutes < 30 ? 2 : d.minutes < 60 ? 3 : 4;
              const bg = ["#222", "#14532d", "#15803d", "#22c55e", "#86efac"][lvl];
              return <span key={d.date} className="w-[11px] h-[11px] rounded-[2px]" style={{ background: bg }} title={`${d.date}: ${d.minutes} min`} />;
            })}
          </div>
        </>
      )}
      {c && !isErr(c) && c.lessons && (
        <div className="mt-3">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Compared with their batch ({c.batchSize} members)</p>
          {([["Lessons completed", c.lessons], ["Tasks approved", c.tasks], ["Days present", c.attendance]] as const).map(([label, v]: any) => (
            <div key={label} className="flex items-center gap-2 text-[11px] mb-1">
              <span className="w-32 text-[#a0a0a0]">{label}</span>
              <span className="flex-1"><Bar percent={v.percentile ?? 0} color="#60a5fa" /></span>
              <span className="w-28 text-right text-[#d4d4d4] tabular-nums">{v.value} · avg {v.batchAverage}</span>
            </div>
          ))}
          <p className="text-[10px] text-[#606060]">Bar = share of the batch at or below this member.</p>
        </div>
      )}
    </Section>
  );
}

function Timeline({ o }: { o: any }) {
  const items: any[] = o.activity ?? [];
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 12);
  return (
    <Section title="Recent activity" icon={Activity} id="activity">
      {items.length === 0 ? <p className="text-[12px] text-[#a0a0a0]">No activity yet.</p> : (
        <>
          <ol className="relative border-l border-[#2a2a2a] ml-1.5 space-y-2">
            {shown.map((i, idx) => (
              <li key={`${i.kind}-${i.at}-${idx}`} className="pl-3 relative">
                <span className="absolute -left-[4.5px] top-1.5 w-2 h-2 rounded-full bg-[#dc2626]" />
                <p className="text-[12px] text-[#e5e5e5] leading-snug">{i.title}</p>
                <p className="text-[10px] text-[#707070]">{fmtDate(i.at, "d MMM yyyy, h:mm a")} · {ago(i.at)}</p>
              </li>
            ))}
          </ol>
          {items.length > 12 && <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-[11px] text-[#60a5fa] hover:underline">{all ? "Show less" : `Show all ${items.length}`}</button>}
        </>
      )}
    </Section>
  );
}

/** Country is stored as a 2-letter code ("IN"); show its name ("India"). */
function regionName(code: unknown): string | null {
  if (typeof code !== "string" || !code.trim()) return null;
  if (!/^[A-Za-z]{2}$/.test(code.trim())) return code;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.trim().toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

// ── Profile ─────────────────────────────────────────────────────────────────

function Profile({ o }: { o: any }) {
  const h = o.header;
  const x = h.extras ?? {};
  const psy = o.psychometric;
  const dev = o.device;
  const modules = Array.isArray(h.mentorshipModules) ? h.mentorshipModules : null;
  return (
    <Section title="Full profile" icon={User} id="profile" defaultOpen={false}>
      <div className="space-y-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Personal</p>
          <KV rows={[["Gender", human(h.gender)], ["Date of birth", h.dob ? fmtDate(h.dob) : null], ["City", [h.city, h.state].filter(Boolean).join(", ")], ["Pincode", h.pincode], ["Country", regionName(x.country)], ["Alternate phone", h.alternatePhone], ["Preferred sessions", human(h.preferredSessionMode)], ["Program", h.programName]]} />
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Business</p>
          <KV rows={[
            ["Business", h.businessName], ["Type", h.businessType], ["Product / service", h.productServiceType], ["Stage", human(h.businessStage)],
            ["Sector", [h.sector, h.industry, h.subIndustry].filter(Boolean).join(" › ")], ["Role", h.role], ["Team size", h.teamSize],
            ["Started", h.businessEstablishedOn ? fmtDate(h.businessEstablishedOn) : x.businessStartedFrom], ["Annual turnover", h.annualTurnover],
            ["GST", h.gstNumber || (x.hasGst === false ? "No GST" : null)], ["Address", h.businessAddress ?? h.registeredOffice], ["Website", x.websiteUrl || (x.hasWebsite === false ? "No website" : null)], ["Domain & hosting", h.domainHostingDetails], ["Weekly website orders", x.weeklyWebsiteOrders],
            ["Marketing channels", h.marketingChannels], ["Channel / page name", h.marketingChannelName],
            ["Marketing team", h.hasMarketingTeam], ["Marketing team details", h.marketingTeamDetails],
            ["Video editing", h.hasVideoEditing], ["Video editing details", h.videoEditingDetails],
            ["Target customers", h.targetNetworkDescription], ["Challenges", h.currentChallenges],
          ]} />
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Goals & skills</p>
          <KV rows={[
            ["Revenue goal", x.revenueGoalAfterTbt], ["90-day goal", h.goalAfter90Days], ["Learning hours / week", x.weeklyLearningHours],
            ["Modules chosen", modules], ["Skill: business basics", x.skillBusinessFoundation], ["Skill: content", x.skillContent], ["Skill: funnels", x.skillFunnels],
            ["Skill: ads", x.skillAds], ["Skill: sales", x.skillSales], ["Skill: marketing overall", x.skillOverallMarketing],
          ]} />
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Social</p>
          <KV rows={[["Instagram", h.instagramLink || (x.hasInstagram === false ? "No Instagram" : null)], ["Instagram stats", x.instagramStats], ["Facebook stats", x.facebookStats || (x.hasFacebook === false ? "No Facebook" : null)]]} />
        </div>
        {psy && !isErr(psy) && (
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1">Psychometric test</p>
            <KV rows={[["Score", `${Math.round(psy.percentage)}% (${human(psy.level)})`], ["Business readiness", psy.readiness != null ? `${Math.round(psy.readiness)}%` : null], ["Suits", Array.isArray(psy.recommended) ? psy.recommended.map((r: any) => (typeof r === "string" ? r : r?.name ?? r?.business ?? "")).filter(Boolean) : null], ["Taken", fmtDate(psy.takenAt)]]} />
          </div>
        )}
        {dev && !isErr(dev) && (
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#707070] font-rajdhani mb-1 flex items-center gap-1"><MonitorSmartphone size={11} /> Device</p>
            <KV rows={[["Last sign-in", `${dev.app === "mobile_app" ? "TBT app" : dev.browser} on ${dev.os}, ${ago(dev.lastSignInAt)}`], ["Last active there", ago(dev.lastActiveAt)], ["Recent sign-ins", dev.sessions]]} />
          </div>
        )}
      </div>
    </Section>
  );
}

// ── Panel ───────────────────────────────────────────────────────────────────

export function MemberOverviewPanel({
  memberId,
  context = "page",
  sessionId = null,
  layout = "call",
  onClose,
}: {
  memberId: string;
  /** "page" or "call:<call id>" — used for the view log and for this call's notes. */
  context?: string;
  sessionId?: string | null;
  layout?: Layout;
  onClose?: () => void;
}) {
  const { data, isLoading, isError, error, refetch } = useMemberOverview(memberId, { context, sessionId });
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      const fresh = await fetchFreshMemberOverview(memberId, { context, sessionId });
      qc.setQueryData(["member-overview", memberId, sessionId ?? null], fresh);
    } catch { void refetch(); } finally { setRefreshing(false); }
  };
  const status = (error as any)?.response?.status ?? (error as any)?.status;

  const body = (() => {
    if (isLoading) {
      return <div className="space-y-3">{[0, 1, 2, 3].map((i) => <div key={i} className="h-28 rounded-xl bg-[#181818] animate-pulse" />)}</div>;
    }
    if (isError || !data) {
      return (
        <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4 text-[12px] text-[#a0a0a0]">
          {status === 403 ? "You can only see members assigned to you or booked on your calls." : status === 404 ? "This member was not found." : "Couldn't load this member."}
          {status !== 403 && status !== 404 && <button type="button" onClick={() => refetch()} className="ml-2 text-[#60a5fa] hover:underline">Try again</button>}
        </div>
      );
    }
    const o = data;
    const left = (
      <>
        <Header o={o} memberId={memberId} context={context} onRefresh={refresh} refreshing={refreshing} layout={layout} />
        <Attention o={o} memberId={memberId} context={context} sessionId={sessionId} />
        <Notes memberId={memberId} context={context} />
        <Support o={o} memberId={memberId} />
        <Timeline o={o} />
      </>
    );
    const right = (
      <>
        <Courses o={o} />
        <QuizInsightSection o={o} />
        <Tasks o={o} memberId={memberId} />
        <BatchProgram o={o} />
        <Workshops o={o} />
        <Revenue o={o} />
        <Engagement o={o} />
        <Payments o={o} />
        <Profile o={o} />
      </>
    );
    return layout === "page" ? (
      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <div className="space-y-4">{left}</div>
        <div className="space-y-4">{right}</div>
      </div>
    ) : (
      <div className="space-y-3">{left}{right}</div>
    );
  })();

  if (layout === "page") return <div data-testid="member-360">{body}</div>;
  return (
    <div className="h-full flex flex-col bg-[#0f0f0f] text-left" data-testid="member-360">
      {onClose && (
        <div className="flex items-center gap-2 px-3 h-10 shrink-0 border-b border-[#222]">
          <User size={13} className="text-[#dc2626]" />
          <span className="text-[11px] font-bold uppercase tracking-widest font-rajdhani text-[#f0f0f0]">Member</span>
          <button type="button" onClick={onClose} aria-label="Hide member panel" className="ml-auto p-1 rounded hover:bg-[#262626] text-[#a0a0a0]"><X size={14} /></button>
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-3 overscroll-contain">{body}</div>
    </div>
  );
}
