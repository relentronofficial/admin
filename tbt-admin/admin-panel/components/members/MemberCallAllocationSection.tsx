"use client";

// Support calls for one member, inside the member edit view: plan duration and
// the member's own call numbers per call type. A number set here replaces the
// plan's number; blank = use the plan (or plan + duration) number.
// Editable by Admin, Super Admin and the member's Business Coach (the backend
// decides and returns `canEdit`); read-only for everyone else.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from "react";
import { Lock, Loader2 } from "lucide-react";
import {
  useMemberCallAllocation,
  useUpdateMemberCallAllocation,
  type CallAllocationCategory,
  type CallCounts,
} from "@/lib/hooks/useTbt";

export const CALL_TYPES: { key: CallAllocationCategory; label: string }[] = [
  { key: "sales_support", label: "Sales Calls" },
  { key: "tech_support", label: "Tech Calls" },
  { key: "content_support", label: "Content Calls" },
  { key: "ad_support", label: "Marketing Calls" },
  { key: "one_to_one", label: "Business Coach Calls" },
  { key: "group_call", label: "Live Group Q&A" },
];

export function durationLabel(days: number): string {
  return days === 365 ? "1 year" : `${days} days`;
}

/** YYYY-MM-DD, `days` from today (local date). */
export function endDateAfter(days: number, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface MemberCallAllocationHandle {
  /** Saves when something changed and the viewer may edit. Throws on failure. */
  saveIfChanged: () => Promise<boolean>;
}

type Drafts = Record<CallAllocationCategory, string>;

function toDrafts(c: CallCounts | undefined): Drafts {
  return Object.fromEntries(CALL_TYPES.map(({ key }) => [key, c?.[key] == null ? "" : String(c[key])])) as Drafts;
}

const inputCls =
  "w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm disabled:opacity-60 disabled:cursor-not-allowed";
const labelCls = "block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani";

export const MemberCallAllocationSection = forwardRef<
  MemberCallAllocationHandle,
  { memberId: string; selectedPlan?: string; onDurationPicked?: (days: number) => void }
>(function MemberCallAllocationSection({ memberId, selectedPlan, onDurationPicked }, ref) {
  const { data, isLoading, isError } = useMemberCallAllocation(memberId);
  const update = useUpdateMemberCallAllocation();
  const [duration, setDuration] = useState<string>("");
  const [drafts, setDrafts] = useState<Drafts>(toDrafts(undefined));

  useEffect(() => {
    if (!data) return;
    setDuration(data.durationDays ? String(data.durationDays) : "");
    setDrafts(toDrafts(data.overrides));
  }, [data]);

  const savedDuration = data?.durationDays ? String(data.durationDays) : "";
  const savedDrafts = useMemo(() => toDrafts(data?.overrides), [data]);
  const dirty = !!data && (duration !== savedDuration || CALL_TYPES.some(({ key }) => drafts[key] !== savedDrafts[key]));
  const canEdit = !!data?.canEdit;

  useImperativeHandle(ref, () => ({
    saveIfChanged: async () => {
      if (!data || !canEdit || !dirty) return false;
      const overrides = Object.fromEntries(
        CALL_TYPES.map(({ key }) => [key, drafts[key].trim() === "" ? null : Number(drafts[key])]),
      ) as CallCounts;
      for (const { key, label } of CALL_TYPES) {
        const v = overrides[key];
        if (v !== null && (!Number.isInteger(v) || v < 0 || v > 999)) {
          throw new Error(`${label}: enter a whole number from 0 to 999, or leave it blank`);
        }
      }
      await update.mutateAsync({ memberId, durationDays: duration ? Number(duration) : null, overrides });
      return true;
    },
  }), [data, canEdit, dirty, drafts, duration, memberId, update]);

  // What the member gets before their own numbers: plan + duration if set, else plan.
  const baseFor = (key: CallAllocationCategory): number => {
    const d = data?.durationDays && duration === savedDuration ? data.durationCounts?.[key] : null;
    return d ?? data?.planCounts?.[key] ?? 0;
  };

  return (
    <section>
      <h4 className="text-[11px] font-bold text-[#777] uppercase tracking-[3px] mb-2 border-b border-[#1f1f1f] pb-2">
        06. Support Calls
      </h4>
      {isLoading ? (
        <div className="flex items-center gap-2 text-[#888] text-sm py-4"><Loader2 size={14} className="animate-spin" /> Loading support calls…</div>
      ) : isError || !data ? (
        <p className="text-[12px] text-red-400 py-2">Couldn&apos;t load this member&apos;s support calls.</p>
      ) : (
        <div className="space-y-5">
          <p className="text-[11px] text-[#888] leading-relaxed">
            A number here replaces the plan&apos;s number for this member. Leave it blank to use the plan
            {duration ? " + duration" : ""} number shown underneath.
          </p>
          {!canEdit && (
            <div className="flex items-center gap-2 p-3 rounded-lg border border-[#2a2a2a] bg-[#1a1a1a] text-[11px] text-[#a0a0a0]">
              <Lock size={12} className="shrink-0" />
              View only. An Admin, a Super Admin or this member&apos;s Business Coach can change these.
            </div>
          )}
          {selectedPlan && selectedPlan !== data.plan && (
            <p className="text-[11px] text-yellow-400">
              Plan numbers below are for the saved plan ({data.plan}). Save to see the numbers for {selectedPlan}.
            </p>
          )}
          <div className="grid grid-cols-2 gap-5">
            <div>
              <label className={labelCls}>Plan Duration</label>
              <select
                value={duration}
                disabled={!canEdit}
                onChange={(e) => {
                  setDuration(e.target.value);
                  if (e.target.value) onDurationPicked?.(Number(e.target.value));
                }}
                className={`${inputCls} appearance-none`}
              >
                <option value="">Not set</option>
                {data.durations.map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}
              </select>
              {canEdit && (
                <p className="text-[11px] text-[#888] mt-1.5">Picking a duration also sets the subscription end date from today.</p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            {CALL_TYPES.map(({ key, label }) => (
              <div key={key}>
                <label className={labelCls}>{label}</label>
                <input
                  type="number"
                  min={0}
                  max={999}
                  step={1}
                  inputMode="numeric"
                  disabled={!canEdit}
                  value={drafts[key]}
                  placeholder={String(baseFor(key))}
                  onChange={(e) => setDrafts((p) => ({ ...p, [key]: e.target.value }))}
                  className={inputCls}
                  aria-label={`${label} for this member`}
                />
                <p className="text-[10px] text-[#666] mt-1">
                  Plan{data.durationDays ? " + duration" : ""}: {baseFor(key)} · Now: {data.effective[key]}
                </p>
              </div>
            ))}
          </div>
          {dirty && canEdit && <p className="text-[11px] text-[#20d6a1]">Saved with the member when you press Save.</p>}
        </div>
      )}
    </section>
  );
});
