"use client";

// Plan × duration grid: support calls per call type for each plan and duration
// (30/60/90 days, 1 year). Blank = the plan's own number. A member gets these
// when their plan duration is set in the member edit view.
// Editable by Admin, Super Admin and Business Coaches (the backend enforces it);
// read-only for everyone else.
import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, Lock, Save } from "lucide-react";
import { useMe } from "@/lib/hooks/useAdmin";
import {
  usePlanDurations,
  useUpdatePlanDuration,
  type CallAllocationCategory,
  type CallCounts,
  type PlanDurationRow,
} from "@/lib/hooks/useTbt";
import { CALL_TYPES, durationLabel } from "@/components/members/MemberCallAllocationSection";

const PLAN_COLUMN: Record<CallAllocationCategory, string> = {
  sales_support: "sales_call_count",
  tech_support: "tech_support_days",
  content_support: "content_call_count",
  ad_support: "ad_support_days",
  one_to_one: "call_credit_count",
  group_call: "group_call_count",
};

const EDITOR_ROLES = new Set(["super_admin", "admin", "account_manager"]);

type Drafts = Record<number, Record<CallAllocationCategory, string>>;

function draftsFor(plan: string, durations: number[], rows: PlanDurationRow[]): Drafts {
  const out: Drafts = {};
  for (const d of durations) {
    const row = rows.find((r) => r.plan === plan && r.durationDays === d);
    out[d] = Object.fromEntries(
      CALL_TYPES.map(({ key }) => [key, row?.counts[key] == null ? "" : String(row.counts[key])]),
    ) as Record<CallAllocationCategory, string>;
  }
  return out;
}

function PlanDurationCard({
  plan, planRow, durations, rows, canEdit,
}: { plan: string; planRow: Record<string, any>; durations: number[]; rows: PlanDurationRow[]; canEdit: boolean }) {
  const update = useUpdatePlanDuration();
  const saved = useMemo(() => draftsFor(plan, durations, rows), [plan, durations, rows]);
  const [drafts, setDrafts] = useState<Drafts>(saved);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDrafts(saved), [saved]);

  const changed = durations.filter((d) => CALL_TYPES.some(({ key }) => drafts[d]?.[key] !== saved[d]?.[key]));

  const save = async () => {
    for (const d of changed) {
      for (const { key, label } of CALL_TYPES) {
        const v = drafts[d][key].trim();
        if (v !== "" && !/^\d{1,3}$/.test(v)) {
          toast.error(`${durationLabel(d)} · ${label}: enter a whole number from 0 to 999, or leave it blank`);
          return;
        }
      }
    }
    setSaving(true);
    try {
      for (const d of changed) {
        const counts = Object.fromEntries(
          CALL_TYPES.map(({ key }) => [key, drafts[d][key].trim() === "" ? null : Number(drafts[d][key])]),
        ) as CallCounts;
        await update.mutateAsync({ plan, durationDays: d, counts });
      }
      toast.success(`${plan} durations saved`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save durations");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-[#181818] rounded-xl border border-[#2a2a2a] p-5 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-[#f0f0f0] capitalize">{plan}</h3>
        {canEdit && (
          <button
            onClick={save}
            disabled={saving || changed.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-[#dc2626] hover:bg-red-700 disabled:opacity-40 transition-colors"
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Save
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#2a2a2a]">
              <th className="text-left px-2 py-2 text-[10px] font-bold uppercase tracking-widest text-[#606060]">Duration</th>
              {CALL_TYPES.map(({ key, label }) => (
                <th key={key} className="text-left px-2 py-2 text-[10px] font-bold uppercase tracking-widest text-[#606060] whitespace-nowrap">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {durations.map((d) => (
              <tr key={d} className="border-b border-[#2a2a2a] last:border-0">
                <td className="px-2 py-2 text-[#a0a0a0] whitespace-nowrap">{durationLabel(d)}</td>
                {CALL_TYPES.map(({ key, label }) => (
                  <td key={key} className="px-2 py-2">
                    <input
                      type="number"
                      min={0}
                      max={999}
                      inputMode="numeric"
                      disabled={!canEdit}
                      value={drafts[d]?.[key] ?? ""}
                      placeholder={String(planRow?.[PLAN_COLUMN[key]] ?? 0)}
                      onChange={(e) => setDrafts((p) => ({ ...p, [d]: { ...p[d], [key]: e.target.value } }))}
                      aria-label={`${plan} ${durationLabel(d)} ${label}`}
                      className="w-20 h-9 px-2 rounded-lg border border-[#2a2a2a] bg-[#1a1a1a] text-white text-sm outline-none focus:border-[#dc2626] disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PlanDurationsGrid({ planRows }: { planRows: Array<Record<string, any>> }) {
  const { data, isLoading } = usePlanDurations();
  const { data: me } = useMe();
  const canEdit = EDITOR_ROLES.has(me?.role);

  if (isLoading || !data) {
    return <div className="flex items-center gap-2 text-[#606060]"><Loader2 size={16} className="animate-spin" /> Loading...</div>;
  }
  return (
    <div className="space-y-4">
      <p className="text-xs text-[#a0a0a0] leading-relaxed">
        Support calls for each plan by duration. A blank cell uses the plan&apos;s own number (shown in grey).
        A member gets these numbers when their plan duration is set in their edit view; numbers set on the member
        themself replace these.
      </p>
      {!canEdit && (
        <div className="flex items-center gap-2 p-3 rounded-lg border border-[#2a2a2a] bg-[#1a1a1a] text-[11px] text-[#a0a0a0]">
          <Lock size={12} className="shrink-0" /> View only. An Admin, a Super Admin or a Business Coach can change these.
        </div>
      )}
      {planRows.map((row) => (
        <PlanDurationCard key={row.plan} plan={row.plan} planRow={row} durations={data.durations} rows={data.rows} canEdit={canEdit} />
      ))}
    </div>
  );
}
