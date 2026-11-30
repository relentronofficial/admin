"use client";

import { useState } from "react";
import { MessageSquare } from "lucide-react";
import { toast } from "react-hot-toast";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import {
  useScheduledJobPreview,
  useScheduledJobs,
  useSetScheduledJob,
  type ScheduledJob,
} from "@/lib/hooks/useScheduledJobs";
import { cn } from "@/lib/utils";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });

const STATUS: Record<string, { label: string; className: string }> = {
  running: { label: "Running", className: "text-blue-400" },
  done: { label: "Finished", className: "text-green-400" },
  stopped: { label: "Stopped: switched off", className: "text-yellow-400" },
  failed: { label: "Failed", className: "text-red-400" },
  interrupted: { label: "Did not finish", className: "text-red-400" },
};

/** "sent 12 · failed 0" from the numbers of a run. */
const summaryText = (summary: Record<string, unknown> | null) =>
  Object.entries(summary ?? {})
    .filter(([, v]) => typeof v === "number")
    .map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()} ${v}`)
    .join(" · ");

export default function ScheduledJobsPage() {
  const { data: jobs, isLoading, error } = useScheduledJobs();
  const [open, setOpen] = useState<{ job: ScheduledJob; turnOn: boolean } | null>(null);
  const setJob = useSetScheduledJob();

  const save = (job: ScheduledJob, enabled: boolean) =>
    setJob.mutate(
      { key: job.key, enabled },
      {
        onSuccess: () => {
          toast.success(`${job.name} is ${enabled ? "on" : "off"}`);
          setOpen(null);
        },
        onError: (e: any) => toast.error(e?.message || "Could not save"),
      },
    );

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="font-rajdhani text-2xl font-bold uppercase tracking-widest text-[#f0f0f0]">Scheduled Jobs</h1>
          <p className="mt-1 text-sm text-[#a0a0a0]">
            Work the app does on its own. A job runs only while it is on. All times are IST.
          </p>
        </div>

        {isLoading && <p className="text-sm text-[#a0a0a0]">Loading…</p>}
        {error && (
          <p role="alert" className="rounded-lg border border-[#2a2a2a] bg-[#181818] p-4 text-sm text-red-400">
            {(error as any)?.message || "Could not load the jobs."}
          </p>
        )}

        <ul className="space-y-3">
          {jobs?.map((job) => {
            const status = job.lastRun ? STATUS[job.lastRun.status] : null;
            return (
              <li key={job.key} className="rounded-xl border border-[#2a2a2a] bg-[#181818] p-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold text-[#f0f0f0]">{job.name}</h2>
                      {job.messagesMembers && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#2a2a2a] px-2 py-0.5 text-[11px] text-[#f0f0f0]">
                          <MessageSquare className="h-3 w-3" aria-hidden /> Messages members
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-[#a0a0a0]">{job.description}</p>
                    <p className="mt-2 text-xs text-[#a0a0a0]">
                      {job.scheduleText}
                      {job.nextRunAt && ` · next ${when(job.nextRunAt)}`}
                    </p>
                    {job.lastRun && status && (
                      <p className="mt-1 text-xs text-[#a0a0a0]">
                        Last run {when(job.lastRun.startedAt)}: <span className={status.className}>{status.label}</span>
                        {summaryText(job.lastRun.summary) && ` · ${summaryText(job.lastRun.summary)}`}
                        {job.lastRun.error && ` · ${job.lastRun.error}`}
                      </p>
                    )}
                    {job.updatedAt && (
                      <p className="mt-1 text-xs text-[#a0a0a0]">
                        Switched {job.enabled ? "on" : "off"} {job.updatedBy ? `by ${job.updatedBy} ` : ""}
                        {when(job.updatedAt)}
                      </p>
                    )}
                    {job.blockedReason && <p className="mt-1 text-xs text-yellow-400">{job.blockedReason}</p>}
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setOpen({ job, turnOn: false })}
                      className="rounded-lg border border-[#333] px-3 py-2 text-sm text-[#f0f0f0] hover:bg-[#2a2a2a]"
                    >
                      Preview
                    </button>
                    <button
                      role="switch"
                      aria-checked={job.enabled}
                      aria-label={job.name}
                      disabled={setJob.isPending || (!job.enabled && !!job.blockedReason)}
                      onClick={() => (job.enabled ? save(job, false) : setOpen({ job, turnOn: true }))}
                      className={cn(
                        "relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                        job.enabled ? "bg-green-600" : "bg-[#333]",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform",
                          job.enabled && "translate-x-5",
                        )}
                      />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {open && (
        <PreviewDialog
          job={open.job}
          turnOn={open.turnOn}
          saving={setJob.isPending}
          onClose={() => setOpen(null)}
          onConfirm={() => save(open.job, true)}
        />
      )}
    </DashboardLayout>
  );
}

function PreviewDialog({ job, turnOn, saving, onClose, onConfirm }: {
  job: ScheduledJob;
  turnOn: boolean;
  saving: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { data, isFetching, error } = useScheduledJobPreview(job.key);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={job.name}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl border border-[#2a2a2a] bg-[#141414] p-6"
      >
        <h2 className="text-lg font-semibold text-[#f0f0f0]">{turnOn ? `Switch on ${job.name}?` : job.name}</h2>
        <p className="mt-1 text-sm text-[#a0a0a0]">If it ran right now. Nothing is sent or changed by this preview.</p>

        {isFetching ? (
          <p className="mt-4 text-sm text-[#a0a0a0]">Counting…</p>
        ) : error ? (
          <p role="alert" className="mt-4 text-sm text-red-400">{(error as any)?.message || "Could not load the preview."}</p>
        ) : data ? (
          <>
            <p className="mt-4 text-[#f0f0f0]">
              <span className="text-3xl font-bold">{data.count}</span> {data.unit}
            </p>
            <ul className="mt-3 space-y-1 text-sm text-[#a0a0a0]">
              {data.notes.map((n) => <li key={n}>{n}</li>)}
            </ul>
          </>
        ) : null}

        <div className="mt-6 flex justify-end gap-3">
          <button
            autoFocus
            onClick={onClose}
            className="rounded-lg border border-[#333] px-4 py-2 text-sm text-[#f0f0f0] hover:bg-[#2a2a2a]"
          >
            {turnOn ? "Cancel" : "Close"}
          </button>
          {turnOn && (
            <button
              onClick={onConfirm}
              disabled={saving || isFetching || !data}
              className="rounded-lg bg-[#dc2626] px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-40"
            >
              Switch on
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
