"use client";

import { useState } from "react";
import { MessageSquare } from "lucide-react";
import { toast } from "react-hot-toast";
import { useListBatches } from "@/lib/hooks/useTbt";
import { useBatchCourseReports, useSendBatchCourseReports } from "@/lib/hooks/useBatchCourseReports";

/** Last week's course report to every member of a batch, as a private chat message. */
export function BatchReportPanel() {
  const [batchId, setBatchId] = useState("");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const { data: batchesRes } = useListBatches();
  const batches: any[] = batchesRes?.data ?? [];
  const { data, isFetching, error } = useBatchCourseReports(batchId);
  const send = useSendBatchCourseReports(batchId);

  const rows = data?.rows ?? [];
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  const chosen = rows.filter((r) => r.status === "due" && !excluded.has(r.memberId));
  const toggle = (id: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const onSend = () => {
    if (!data) return;
    const people = `${chosen.length} member${chosen.length === 1 ? "" : "s"}`;
    if (!window.confirm(`Send last week's report (${data.weekLabel}) to ${people}? Each gets a private message and a notification.`)) return;
    send.mutate(
      { weekKey: data.weekKey, memberIds: chosen.map((r) => r.memberId) },
      {
        onSuccess: (r) => {
          toast.success(`Sent ${r.sent}${r.skipped ? ` · skipped ${r.skipped}` : ""}`);
          if (r.failed.length) toast.error(`Not sent: ${r.failed.join(", ")}`, { duration: 10000 });
        },
        onError: (e: any) => toast.error(e?.error?.message || e?.message || "Could not send"),
      },
    );
  };

  return (
    <div className="bg-[#111] border border-[#2a2a2a] rounded-xl p-5 space-y-4">
      <h2 className="text-sm font-bold text-[#f0f0f0] font-rajdhani uppercase tracking-widest flex items-center gap-2">
        <MessageSquare size={15} className="text-[#dc2626]" aria-hidden />
        Last Week&apos;s Report to a Batch
      </h2>
      <p className="text-xs text-[#888]">
        Each member gets their own report as a private message in the app, once a week. Not sent over WhatsApp.
      </p>

      <select
        aria-label="Batch"
        value={batchId}
        disabled={send.isPending}
        onChange={(e) => {
          setBatchId(e.target.value);
          setExcluded(new Set());
        }}
        className="h-10 px-3 w-full md:w-80 text-sm bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg text-[#f0f0f0] outline-none focus:border-[#dc2626]"
      >
        <option value="">Select a batch…</option>
        {batches.map((b) => (
          <option key={b.id} value={b.id}>{b.name}</option>
        ))}
      </select>

      {batchId && isFetching && <p className="text-xs text-[#a0a0a0]">Loading reports…</p>}
      {batchId && !isFetching && error && (
        <p role="alert" className="text-xs text-red-400">
          {(error as any)?.error?.message || (error as any)?.message || "Could not load the reports."}
        </p>
      )}
      {batchId && !isFetching && !error && data && (
        <>
          <p className="text-xs text-[#a0a0a0]">
            {data.weekLabel} · {count("due")} to send · {count("sent")} already sent · {count("skipped")} skipped
          </p>
          <ul className="max-h-96 overflow-y-auto divide-y divide-[#1e1e1e] rounded-lg border border-[#2a2a2a]">
            {rows.map((r) => (
              <li key={r.memberId} className="flex items-start gap-3 p-3 text-xs">
                <input
                  type="checkbox"
                  aria-label={`Send to ${r.name}`}
                  className="mt-0.5 accent-[#dc2626]"
                  disabled={r.status !== "due" || send.isPending}
                  checked={r.status === "due" && !excluded.has(r.memberId)}
                  onChange={() => toggle(r.memberId)}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[#f0f0f0]">
                    {r.name}
                    {r.status === "sent" && <span className="ml-2 text-green-400">Sent</span>}
                    {r.status === "skipped" && <span className="ml-2 text-[#888]">{r.reason}</span>}
                  </p>
                  {r.message && <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-[#a0a0a0]">{r.message}</pre>}
                </div>
              </li>
            ))}
            {rows.length === 0 && <li className="p-3 text-xs text-[#888]">No active members in this batch.</li>}
          </ul>
          <button
            type="button"
            onClick={onSend}
            disabled={chosen.length === 0 || send.isPending}
            className="px-4 h-9 text-xs font-bold uppercase tracking-widest rounded-lg bg-[#dc2626] hover:bg-red-700 text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {send.isPending ? "Sending…" : `Send to ${chosen.length}`}
          </button>
        </>
      )}
    </div>
  );
}
