import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import apiClient from "../api/apiClient";

export interface ScheduledJob {
  key: string;
  name: string;
  description: string;
  scheduleText: string;
  messagesMembers: boolean;
  enabled: boolean;
  blockedReason: string | null;
  nextRunAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  lastRun: {
    status: "running" | "done" | "stopped" | "failed" | "interrupted";
    startedAt: string;
    finishedAt: string | null;
    summary: Record<string, unknown> | null;
    error: string | null;
  } | null;
}

export interface ScheduledJobPreview {
  count: number;
  unit: string;
  notes: string[];
}

export const useScheduledJobs = () =>
  useQuery({
    queryKey: ["scheduled-jobs"],
    queryFn: async () => ((await apiClient.get("/api/scheduled-jobs")) as any)?.data as ScheduledJob[],
    refetchInterval: 30_000,
    retry: false,
  });

export const useScheduledJobPreview = (key: string | null) =>
  useQuery({
    queryKey: ["scheduled-jobs", "preview", key],
    queryFn: async () => ((await apiClient.get(`/api/scheduled-jobs/${key}/preview`)) as any)?.data as ScheduledJobPreview,
    enabled: !!key,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

export const useSetScheduledJob = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      apiClient.put(`/api/scheduled-jobs/${key}`, { enabled }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["scheduled-jobs"], exact: true }),
  });
};
