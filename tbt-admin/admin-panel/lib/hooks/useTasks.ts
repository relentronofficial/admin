import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '../api/apiClient';
import { fetchAllPages } from '../api/fetchAllPages';

export interface TaskInitiativeInput {
  programId: string;
  stepId?: string;
  dayNumber: number;
  title: string;
  description?: string;
  deliverables?: string;
  contentUrl?: string;
  basePoints?: number;
  proofType?: string;
  estimatedMinutes?: number;
  timerSeconds?: number | null;
  isMilestone?: boolean;
  milestoneLabel?: string;
  bonusPoints?: number;
  sortOrder?: number;
  isRequired?: boolean;
  isActive?: boolean;
  memberId?: string | null;
}

export const useCreateTaskInitiative = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: TaskInitiativeInput) => {
      const res: any = await apiClient.post('/api/tasks/initiative', data);
      return res.data || res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
};

export const useListTasks = (params?: { programId?: string; stepId?: string; archived?: boolean }) => {
  return useQuery({
    queryKey: ['tasks', params],
    // The Tasks tab searches, filters and counts on the client, so it needs every
    // task, not just the API's first page of 500.
    queryFn: () =>
      fetchAllPages<any>((page, limit) => apiClient.get('/api/tasks', { params: { ...params, page, limit } }) as any),
  });
};

export const useUpdateTask = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<TaskInitiativeInput> }) => {
      const res: any = await apiClient.put(`/api/tasks/${id}`, data);
      return res.data || res;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['tasks'] }); },
  });
};

/** Archive (hide, keeping submissions and points) or restore many tasks at once. */
const useSetTasksArchived = (action: 'archive' | 'restore') => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]): Promise<{ changed: number; skipped: number }> => {
      const res: any = await apiClient.post(`/api/tasks/${action}`, { ids });
      return res.data || res;
    },
    // Archived tasks also leave the batch checklists and lesson task lists.
    onSuccess: () => { queryClient.invalidateQueries(); },
  });
};
export const useArchiveTasks = () => useSetTasksArchived('archive');
export const useRestoreTasks = () => useSetTasksArchived('restore');

export const useDeleteTask = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/api/tasks/${id}`);
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['tasks'] }); },
  });
};

// ── Inline batch task hooks (tasks table with batchId, no programId) ──────────

export const useListBatchTasks = (batchId: string, dayNumber?: number) => {
  return useQuery({
    queryKey: ['batch-tasks', batchId, dayNumber],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/batches/${batchId}/tasks`, {
        params: dayNumber != null ? { dayNumber } : undefined,
      });
      return (res.data ?? res) as any[];
    },
    enabled: !!batchId,
    staleTime: 1000 * 60 * 5,
  });
};

export const useCreateBatchTask = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, data }: { batchId: string; data: Omit<TaskInitiativeInput, 'programId'> }) => {
      const res: any = await apiClient.post(`/api/batches/${batchId}/tasks`, data);
      return res.data ?? res;
    },
    onSuccess: (_r, vars) => {
      queryClient.invalidateQueries({ queryKey: ['batch-tasks', vars.batchId] });
      queryClient.invalidateQueries({ queryKey: ['all-batch-tasks', vars.batchId] });
    },
  });
};

export const useUpdateBatchTask = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, taskId, data }: { batchId: string; taskId: string; data: Partial<TaskInitiativeInput> }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/tasks/${taskId}`, data);
      return res.data ?? res;
    },
    onSuccess: (_r, vars) => {
      queryClient.invalidateQueries({ queryKey: ['batch-tasks', vars.batchId] });
      queryClient.invalidateQueries({ queryKey: ['all-batch-tasks', vars.batchId] });
    },
  });
};

export const useDeleteBatchTask = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, taskId }: { batchId: string; taskId: string }) => {
      await apiClient.delete(`/api/batches/${batchId}/tasks/${taskId}`);
    },
    onSuccess: (_r, vars) => {
      queryClient.invalidateQueries({ queryKey: ['batch-tasks', vars.batchId] });
      queryClient.invalidateQueries({ queryKey: ['all-batch-tasks', vars.batchId] });
    },
  });
};

export const useReorderBatchTasks = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, ids }: { batchId: string; ids: string[] }) => {
      await apiClient.put(`/api/batches/${batchId}/tasks/reorder`, { ids });
    },
    onSuccess: (_r, vars) => {
      queryClient.invalidateQueries({ queryKey: ['batch-tasks', vars.batchId] });
      queryClient.invalidateQueries({ queryKey: ['all-batch-tasks', vars.batchId] });
    },
  });
};

export const useMigrateJsonTasks = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (batchId: string) => {
      const res: any = await apiClient.post(`/api/batches/${batchId}/tasks/migrate-json`);
      return res.data ?? res;
    },
    onSuccess: (_r, batchId) => {
      queryClient.invalidateQueries({ queryKey: ['batch-tasks', batchId] });
      queryClient.invalidateQueries({ queryKey: ['batch-days', batchId] });
    },
  });
};

export const useGetBatchSubmissions = (
  batchId: string,
  params?: { dayNumber?: number; memberId?: string; status?: string; page?: number; limit?: number },
) => {
  return useQuery({
    queryKey: ['batch-submissions', batchId, params],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/batches/${batchId}/submissions`, { params });
      return res ?? {};
    },
    enabled: !!batchId,
    staleTime: 1000 * 60 * 2,
  });
};

export const useGetAllBatchTasks = (batchId: string) => {
  return useQuery({
    queryKey: ['all-batch-tasks', batchId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/batches/${batchId}/all-tasks`);
      return (res.data ?? res) as any[];
    },
    enabled: !!batchId,
    staleTime: 1000 * 60 * 5,
  });
};

export const useGetWeekAnalytics = (batchId: string, week?: number) => {
  return useQuery({
    queryKey: ['batch-week-analytics', batchId, week],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/batches/${batchId}/week-analytics`, {
        params: week != null ? { week } : undefined,
      });
      return res.data ?? res;
    },
    enabled: !!batchId,
    staleTime: 1000 * 60 * 2,
  });
};

export const useReviewTaskSubmission = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      subId,
      action,
      feedback,
      feedbackVoiceUrl,
    }: {
      subId: string;
      action: 'approve' | 'reject';
      feedback?: string;
      /** Public URL of a voice note uploaded to R2 (components/shared/VoiceNoteRecorder). */
      feedbackVoiceUrl?: string;
    }) => {
      const res: any = await apiClient.put(`/api/tasks/submissions/${subId}/review`, { action, feedback, feedbackVoiceUrl });
      return res.data ?? res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['batch-submissions'] });
      queryClient.invalidateQueries({ queryKey: ['task-submissions'] });
      queryClient.invalidateQueries({ queryKey: ['member-overview'] });
      queryClient.invalidateQueries({ queryKey: ['my-workspace'] });
    },
  });
};

export type TaskSubmissionFilters = {
  batchId?: string;       // batch uuid, or "none" for submissions with no batch
  memberId?: string;      // one member's submissions (member page → Tasks tab)
  status?: string;        // pending | approved | rejected | resubmission_required
  from?: string;          // YYYY-MM-DD (IST, inclusive)
  to?: string;            // YYYY-MM-DD (IST, inclusive)
  dayNumber?: number;
  search?: string;
  limit?: number;
  page?: number;              // 1-based
  order?: 'batch' | 'recent'; // default 'batch'
  id?: string;                // one submission
};

/** All task submissions across batches — GET /api/tasks/submissions */
export const useListAllTaskSubmissions = (filters: TaskSubmissionFilters) => {
  return useQuery({
    queryKey: ['task-submissions', filters],
    queryFn: async () => {
      const params = Object.fromEntries(
        Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''),
      );
      const res: any = await apiClient.get('/api/tasks/submissions', { params });
      return res as {
        data: any[];
        meta: {
          total: number; returned: number; limit: number; page: number; totalPages: number;
          statusCounts: Record<string, number>;
        };
      };
    },
    staleTime: 1000 * 30,
    placeholderData: (prev) => prev,
  });
};

/** One task submission by id (Member Activity → open a task to review it). */
export const useTaskSubmission = (id: string | null) =>
  useQuery({
    queryKey: ['task-submissions', 'one', id],
    enabled: !!id,
    queryFn: async () => {
      const res: any = await apiClient.get('/api/tasks/submissions', { params: { id, limit: 1, order: 'recent' } });
      return ((res?.data ?? []) as any[])[0] ?? null;
    },
  });

/** Edit a review comment (text and/or voice note) after it was sent — PUT /api/tasks/submissions/:subId/feedback. */
export const useUpdateTaskFeedback = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ subId, feedback, feedbackVoiceUrl }: { subId: string; feedback: string; feedbackVoiceUrl: string | null }) => {
      const res: any = await apiClient.put(`/api/tasks/submissions/${subId}/feedback`, { feedback, feedbackVoiceUrl });
      return res.data ?? res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['task-submissions'] });
      queryClient.invalidateQueries({ queryKey: ['batch-submissions'] });
      queryClient.invalidateQueries({ queryKey: ['my-workspace'] });
    },
  });
};
