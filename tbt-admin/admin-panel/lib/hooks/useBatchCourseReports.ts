import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import apiClient from "../api/apiClient";

export interface BatchReportRow {
  memberId: string;
  name: string;
  status: "due" | "sent" | "skipped";
  reason?: string;
  message?: string;
}

const url = (batchId: string) => `/api/course-reports/admin/batch/${batchId}/last-week`;

export const useBatchCourseReports = (batchId: string) =>
  useQuery({
    queryKey: ["batch-course-reports", batchId],
    queryFn: async () =>
      ((await apiClient.get(url(batchId))) as any)?.data as { weekKey: string; weekLabel: string; rows: BatchReportRow[] },
    enabled: !!batchId,
    staleTime: 0,
    retry: false,
  });

export const useSendBatchCourseReports = (batchId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { weekKey: string; memberIds: string[] }) =>
      ((await apiClient.post(`${url(batchId)}/send`, body)) as any)?.data as { sent: number; skipped: number; failed: string[] },
    onSettled: () => qc.invalidateQueries({ queryKey: ["batch-course-reports", batchId] }),
  });
};
