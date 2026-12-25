"use client";

/**
 * One member's Shopify Tech Setup Form (e-commerce course) with the review controls:
 * Verify, Request changes (with a note), or back to Pending.
 */
import { useState } from "react";
import { format } from "date-fns";
import { CheckCircle2, Clock, Loader2, MessageSquareWarning } from "lucide-react";
import { toast } from "react-hot-toast";
import { useReviewSetupForm, type SetupFormReviewStatus, type SetupFormSubmission } from "@/lib/hooks/useMembers";

const countryName = (code: string | null) => {
  if (!code) return null;
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code; } catch { return code; }
};

export const STATUS_META: Record<SetupFormReviewStatus, { label: string; cls: string; Icon: any }> = {
  pending: { label: "Pending", cls: "bg-amber-500/15 text-amber-400 border-amber-500/30", Icon: Clock },
  verified: { label: "Verified", cls: "bg-green-500/15 text-green-400 border-green-500/30", Icon: CheckCircle2 },
  changes_requested: { label: "Changes requested", cls: "bg-red-500/15 text-red-400 border-red-500/30", Icon: MessageSquareWarning },
};

export function StatusBadge({ status }: { status: SetupFormReviewStatus }) {
  const m = STATUS_META[status] ?? STATUS_META.pending;
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border font-rajdhani font-bold uppercase tracking-widest ${m.cls}`}>
      <m.Icon size={11} /> {m.label}
    </span>
  );
}

const fmt = (d: string | null) => (d ? format(new Date(d), "d MMM yyyy, h:mm a") : "—");

export function SetupFormDetails({ form }: { form: SetupFormSubmission }) {
  const review = useReviewSetupForm();
  const [note, setNote] = useState(form.reviewNote ?? "");

  const act = async (status: SetupFormReviewStatus) => {
    if (status === "changes_requested" && !note.trim()) { toast.error("Add a note saying what needs to change"); return; }
    try {
      await review.mutateAsync({ memberId: form.memberId, status, note: note.trim() || undefined });
      toast.success(status === "verified" ? "Marked verified" : status === "changes_requested" ? "Changes requested" : "Moved back to pending");
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const answer = form.hasExistingStore === true ? "Yes" : form.hasExistingStore === false ? "No" : "Not asked (older submission)";
  const rows: Array<[string, string | null, boolean?]> = form.hasExistingStore ? [
    ["Existing e-commerce website?", answer],
    ["Website URL", form.websiteUrl, true],
    ["Domain name", form.domainName, true],
  ] : [
    ["Existing e-commerce website?", answer],
    ["Full Name", form.fullName, true],
    ["Email for Shopify Management", form.email, true],
    ["Company / Website Name", form.companyName, true],
    ["Phone", form.phone, true],
    ["Address", form.address],
    ["Street Address", form.streetAddress],
    ["Country", countryName(form.country)],
    ["City", form.city],
    ["State", form.state],
    ["Postal code", form.postalCode],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#808080]">
        <StatusBadge status={form.reviewStatus} />
        <span>Submitted {fmt(form.submittedAt)}</span>
        {form.updatedAt !== form.submittedAt && <span>· Updated {fmt(form.updatedAt)}</span>}
        {form.reviewedBy && <span>· Reviewed by {form.reviewedBy} on {fmt(form.reviewedAt)}</span>}
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
        {rows.map(([label, value, req]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">{label}{req && " *"}</dt>
            <dd className="mt-0.5 text-sm text-[#f0f0f0] break-words select-all">
              {label === "Website URL" && value && /^https?:\/\//i.test(value)
                ? <a href={value} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">{value}</a>
                : (value || "—")}
            </dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-[#2a2a2a] pt-4 space-y-3">
        <label htmlFor={`note-${form.memberId}`} className="block text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">Review note</label>
        <textarea id={`note-${form.memberId}`} value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000}
          placeholder="Optional for Verify; required for Request changes"
          className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#dc2626]" />
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={review.isPending || form.reviewStatus === "verified"} onClick={() => act("verified")}
            className="h-9 px-4 rounded-lg bg-green-600 hover:bg-green-700 text-white text-[11px] font-rajdhani font-bold uppercase tracking-widest flex items-center gap-1.5 disabled:opacity-50">
            {review.isPending ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={13} />} Verify
          </button>
          <button type="button" disabled={review.isPending} onClick={() => act("changes_requested")}
            className="h-9 px-4 rounded-lg border border-red-500/40 text-red-400 hover:bg-red-500/10 text-[11px] font-rajdhani font-bold uppercase tracking-widest flex items-center gap-1.5 disabled:opacity-50">
            <MessageSquareWarning size={13} /> Request changes
          </button>
          {form.reviewStatus !== "pending" && (
            <button type="button" disabled={review.isPending} onClick={() => act("pending")}
              className="h-9 px-4 rounded-lg border border-[#333] text-[#a0a0a0] hover:text-white text-[11px] font-rajdhani font-bold uppercase tracking-widest disabled:opacity-50">
              Back to pending
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
