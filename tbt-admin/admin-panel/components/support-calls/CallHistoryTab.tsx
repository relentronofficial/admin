"use client";

// Call History for in-app support voice calls: who called, whether it was
// answered, wait and talk time, missed-call alerts and recordings — plus this
// month's LiveKit minutes against the usage alert.
import { useMemo, useState } from "react";
import { Loader2, PhoneIncoming, PhoneMissed, PhoneOff, Play, Save } from "lucide-react";
import { toast } from "react-hot-toast";
import {
  getSupportCallRecordingUrl,
  useSupportCallHistory,
  useSupportCallUsage,
  useUpdateSupportCallUsageSettings,
  type SupportCallHistoryRow,
} from "@/lib/hooks/useTbt";
import { istDateKey } from "@/lib/utils/supportSlots";
import { cn } from "@/lib/utils";

const LABEL = "block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-2";
const INPUT = "bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-3 text-sm text-white outline-none focus:border-[#dc2626]";

const OUTCOME = {
  answered: { label: "Answered", color: "#22c55e", bg: "rgba(34,197,94,0.12)", Icon: PhoneIncoming },
  missed: { label: "Missed", color: "#f87171", bg: "rgba(248,113,113,0.12)", Icon: PhoneMissed },
  not_joined: { label: "Member didn't join", color: "#a0a0a0", bg: "rgba(160,160,160,0.12)", Icon: PhoneOff },
} as const;

function dur(seconds: number | null): string {
  if (seconds == null) return "—";
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m > 0 ? `${m}m ${s % 60}s` : `${s}s`;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function UsageCard() {
  const { data: u, isLoading } = useSupportCallUsage();
  const save = useUpdateSupportCallUsageSettings();
  const [editing, setEditing] = useState(false);
  const [allowance, setAllowance] = useState("");
  const [percent, setPercent] = useState("");

  if (isLoading || !u) {
    return <div className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-5 text-sm text-[#888]"><Loader2 size={14} className="inline animate-spin mr-2" />Loading usage…</div>;
  }
  const pct = Math.min(100, Math.round((u.minutes / u.allowanceMinutes) * 100));
  const over = u.minutes >= u.thresholdMinutes;

  const onSave = async () => {
    const a = Number(allowance);
    const p = Number(percent);
    if (!Number.isInteger(a) || a < 1 || !Number.isInteger(p) || p < 1 || p > 100) {
      toast.error("Allowance must be whole minutes and the alert 1–100%");
      return;
    }
    try {
      await save.mutateAsync({ allowanceMinutes: a, alertPercent: p });
      toast.success("Usage alert saved");
      setEditing(false);
    } catch (err: any) {
      toast.error(err?.message || err?.error || "Could not save");
    }
  };

  return (
    <div className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={LABEL}>Voice call usage · {u.month}</p>
          <p className="text-2xl font-bold text-white">
            {u.minutes.toLocaleString("en-IN")} <span className="text-sm font-normal text-[#a0a0a0]">of {u.allowanceMinutes.toLocaleString("en-IN")} min</span>
          </p>
        </div>
        {u.canEdit && !editing && (
          <button
            type="button"
            onClick={() => { setAllowance(String(u.allowanceMinutes)); setPercent(String(u.alertPercent)); setEditing(true); }}
            className="text-xs font-semibold text-[#a0a0a0] hover:text-white border border-[#2a2a2a] rounded-lg px-3 py-2"
          >
            Edit alert
          </button>
        )}
      </div>
      <div className="h-2 rounded-full bg-[#1f1f1f] overflow-hidden" role="meter" aria-label="Voice call minutes used" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: over ? "#f59e0b" : "#22c55e" }} />
      </div>
      <p className="text-xs text-[#a0a0a0]">
        Alert at {u.alertPercent}% ({u.thresholdMinutes.toLocaleString("en-IN")} min) by admin notification and WhatsApp
        {u.alertSentThisMonth ? " — sent this month." : "."} Counts support voice calls only; workshop and onboarding calls use the same LiveKit allowance.
      </p>
      {editing && (
        <div className="flex flex-wrap items-end gap-3 pt-1">
          <label>
            <span className={LABEL}>Monthly minutes</span>
            <input className={cn(INPUT, "w-36")} inputMode="numeric" value={allowance} onChange={(e) => setAllowance(e.target.value.replace(/\D/g, ""))} />
          </label>
          <label>
            <span className={LABEL}>Alert at %</span>
            <input className={cn(INPUT, "w-24")} inputMode="numeric" value={percent} onChange={(e) => setPercent(e.target.value.replace(/\D/g, ""))} />
          </label>
          <button type="button" onClick={() => void onSave()} disabled={save.isPending} className="h-10 px-4 rounded-lg bg-[#dc2626] hover:bg-red-700 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60">
            {save.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save
          </button>
          <button type="button" onClick={() => setEditing(false)} className="h-10 px-3 text-sm text-[#a0a0a0] hover:text-white">Cancel</button>
        </div>
      )}
    </div>
  );
}

function Recording({ rec }: { rec: SupportCallHistoryRow["recordings"][number] }) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  if (rec.status === "failed") return <span className="text-[11px] text-[#f87171]">Recording failed</span>;
  if (rec.status === "recording" || rec.status === "starting") return <span className="text-[11px] text-[#f87171]">● Recording…</span>;
  if (url) return <audio controls src={url} className="h-9 w-full max-w-xs" preload="none" />;
  return (
    <button
      type="button"
      disabled={loading}
      onClick={async () => {
        setLoading(true);
        try { setUrl(await getSupportCallRecordingUrl(rec.id)); }
        catch (err: any) { toast.error(err?.message || err?.error || "Could not load the recording"); }
        finally { setLoading(false); }
      }}
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-[#1f1f1f] hover:bg-[#2a2a2a] rounded-lg px-3 py-1.5 disabled:opacity-60"
    >
      {loading ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />} Play recording
    </button>
  );
}

export function CallHistoryTab() {
  const today = istDateKey(new Date());
  const monthAgo = istDateKey(new Date(Date.now() - 30 * 86_400_000));
  const [from, setFrom] = useState(monthAgo);
  const [to, setTo] = useState(today);
  const [outcome, setOutcome] = useState<"all" | SupportCallHistoryRow["outcome"]>("all");
  const range = useMemo(() => ({ from, to }), [from, to]);
  const { data = [], isLoading, isError, error } = useSupportCallHistory(range);
  const rows = outcome === "all" ? data : data.filter((r) => r.outcome === outcome);
  const totals = useMemo(() => ({
    answered: data.filter((r) => r.outcome === "answered").length,
    missed: data.filter((r) => r.outcome === "missed").length,
    talk: data.reduce((a, r) => a + r.talkSeconds, 0),
  }), [data]);

  return (
    <div className="space-y-4">
      <UsageCard />

      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className={LABEL}>From</span>
          <input type="date" className={INPUT} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </label>
        <label>
          <span className={LABEL}>To</span>
          <input type="date" className={INPUT} value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </label>
        <label>
          <span className={LABEL}>Outcome</span>
          <select className={INPUT} value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
            <option value="all">All calls</option>
            <option value="answered">Answered</option>
            <option value="missed">Missed</option>
            <option value="not_joined">Member didn&apos;t join</option>
          </select>
        </label>
        <p className="text-xs text-[#a0a0a0] pb-2.5">
          {totals.answered} answered · {totals.missed} missed · {dur(totals.talk)} talk time
        </p>
      </div>

      {isLoading ? (
        <div className="p-10 text-center text-sm text-[#888]"><Loader2 size={16} className="inline animate-spin mr-2" />Loading call history…</div>
      ) : isError ? (
        <div className="p-6 text-sm text-[#f87171]">{(error as any)?.message || "Could not load call history"}</div>
      ) : rows.length === 0 ? (
        <div className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-10 text-center text-sm text-[#888]">
          No in-app voice calls in this range. Calls made with a meeting link are not tracked here.
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => {
            const o = OUTCOME[r.outcome];
            return (
              <li key={r.sessionId} className="bg-[#141414] border border-[#1f1f1f] rounded-xl p-4 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{r.memberNames.join(", ") || "—"}</p>
                    <p className="text-xs text-[#a0a0a0] truncate">{r.title} · {when(r.startsAt)} IST{r.hostNames.length ? ` · answered by ${r.hostNames.join(", ")}` : r.hostName ? ` · host ${r.hostName}` : ""}</p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0" style={{ color: o.color, background: o.bg }}>
                    <o.Icon size={12} /> {o.label}
                  </span>
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div><dt className="text-[#606060]">Waited</dt><dd className="text-white">{dur(r.waitSeconds)}</dd></div>
                  <div><dt className="text-[#606060]">Talk time</dt><dd className="text-white">{dur(r.talkSeconds)}</dd></div>
                  <div><dt className="text-[#606060]">Minutes used</dt><dd className="text-white">{r.participantMinutes}</dd></div>
                  <div><dt className="text-[#606060]">Missed-call alert</dt><dd className="text-white">{r.missedAlertSent ? "Sent" : "—"}</dd></div>
                </dl>
                {r.recordings.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {r.recordings.map((rec) => <Recording key={rec.id} rec={rec} />)}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
