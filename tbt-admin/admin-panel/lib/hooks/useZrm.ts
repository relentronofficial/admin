import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import apiClient from "../api/apiClient";

// ZRM (Zero Rupee Marketing) workshop shown on /home. Backend: /api/home/admin/zrm/*.

export interface ZrmBonusVideo {
  id: string;
  title: string;
  bunnyVideoId: string | null;
  embedUrl: string;
  thumbnailUrl: string | null;
  sortOrder: number;
}

/** A task in a day's list; people only read it, nothing is submitted. */
export interface ZrmTask {
  title: string;
  detail: string | null;
}

export interface ZrmDay {
  id: string;
  dayNumber: number;
  title: string;
  description: string | null;
  /** IST date YYYY-MM-DD and times HH:MM. */
  date: string;
  startTime: string;
  endTime: string;
  startsAt: string;
  endsAt: string;
  zoomJoinUrl: string | null;
  zoomRecordingUrl: string | null;
  recordingBunnyId: string | null;
  recordingEmbedUrl: string | null;
  tasks: ZrmTask[];
  bonusVideos: ZrmBonusVideo[];
}

export interface ZrmRun {
  id: string;
  title: string;
  subtitle: string | null;
  isLive: boolean;
  createdAt: string;
  /** People with an answer or attendance mark in this run. */
  people: number;
  days: ZrmDay[];
}

export interface ZrmDayInput {
  title: string;
  description: string;
  date: string;
  startTime: string;
  endTime: string;
  zoomJoinUrl: string;
  zoomRecordingUrl: string;
  recordingBunnyId: string | null;
  recordingEmbedUrl: string | null;
  tasks: Array<{ title: string; detail: string }>;
}

export interface ZrmRunInput {
  title: string;
  subtitle: string;
  days: ZrmDayInput[];
}

export interface ZrmAttendanceRow {
  phone: string;
  fullName: string;
  city: string | null;
  email: string | null;
  signedUpAt: string;
  days: Array<{ dayId: string; dayNumber: number; answer: "yes" | "no" | null; completed: boolean; verified: boolean }>;
}

export interface ZrmBonusInput {
  title: string;
  embedUrl: string;
  bunnyVideoId?: string | null;
  thumbnailUrl?: string | null;
}

const BASE = "/api/home/admin/zrm";
const RUNS_KEY = ["zrm", "runs"];

export const useZrmRuns = () =>
  useQuery({
    queryKey: RUNS_KEY,
    queryFn: async () => ((await apiClient.get(`${BASE}/runs`)) as unknown as { data: ZrmRun[] }).data,
  });

function useRunsMutation<T>(fn: (v: T) => Promise<unknown>, alsoInvalidate: string[][] = []) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: RUNS_KEY });
      for (const k of alsoInvalidate) void qc.invalidateQueries({ queryKey: k });
    },
  });
}

export const useSaveZrmRun = () =>
  useRunsMutation(({ id, body }: { id?: string; body: ZrmRunInput }) =>
    id ? apiClient.put(`${BASE}/runs/${id}`, body) : apiClient.post(`${BASE}/runs`, body),
  );

export const useDeleteZrmRun = () => useRunsMutation((id: string) => apiClient.delete(`${BASE}/runs/${id}`));

export const useSetZrmRunLive = () =>
  useRunsMutation(({ id, live }: { id: string; live: boolean }) => apiClient.post(`${BASE}/runs/${id}/live`, { live }));

export const useAddZrmBonus = () =>
  useRunsMutation(({ dayId, body }: { dayId: string; body: ZrmBonusInput }) =>
    apiClient.post(`${BASE}/days/${dayId}/bonus-videos`, body),
  );

export const useUpdateZrmBonus = () =>
  useRunsMutation(({ dayId, videoId, body }: { dayId: string; videoId: string; body: ZrmBonusInput }) =>
    apiClient.put(`${BASE}/days/${dayId}/bonus-videos/${videoId}`, body),
  );

export const useDeleteZrmBonus = () =>
  useRunsMutation(({ dayId, videoId }: { dayId: string; videoId: string }) =>
    apiClient.delete(`${BASE}/days/${dayId}/bonus-videos/${videoId}`),
  );

export const useReorderZrmBonus = () =>
  useRunsMutation(({ dayId, ids }: { dayId: string; ids: string[] }) =>
    apiClient.put(`${BASE}/days/${dayId}/bonus-videos/reorder`, { ids }),
  );

export const useZrmAttendance = (
  runId: string | null,
  params: { search?: string; page: number; limit: number; only: "all" | "answered" },
) =>
  useQuery({
    queryKey: ["zrm", "attendance", runId, params],
    enabled: !!runId,
    queryFn: async () =>
      (await apiClient.get(`${BASE}/runs/${runId}/attendance`, { params })) as unknown as {
        data: ZrmAttendanceRow[];
        meta: { total: number };
      },
    placeholderData: keepPreviousData,
  });

export const useMarkZrmAttendance = () =>
  useRunsMutation(
    ({ dayId, phones, verified }: { dayId: string; phones: string[]; verified: boolean }) =>
      apiClient.put(`${BASE}/days/${dayId}/attendance`, { phones, verified }),
    [["zrm", "attendance"]],
  );

// The course that sells the workshop (₹499 "Zero Rupee Marketing"). Its member
// page (/courses/:id) shows the workshop; buying it unlocks the 3 days.
export interface ZrmTestimonial {
  name: string;
  business: string | null;
  quote: string;
}

export interface ZrmSettings {
  courseId: string | null;
  course: { id: string; title: string; price: string | number | null } | null;
  /** Shown on the course page before paying (a Bunny or YouTube embed link). */
  previewVideoUrl: string | null;
  /** Real member quotes, shown before paying. */
  testimonials: ZrmTestimonial[];
}

const SETTINGS_KEY = ["zrm", "settings"];

export const useZrmSettings = () =>
  useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: async () => ((await apiClient.get(`${BASE}/settings`)) as unknown as { data: ZrmSettings }).data,
  });

export const useSaveZrmSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (courseId: string | null) => apiClient.put(`${BASE}/settings`, { courseId }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: SETTINGS_KEY }),
  });
};

/** The page before paying: preview video and member quotes. */
export const useSaveZrmSalesPage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { previewVideoUrl: string | null; testimonials: ZrmTestimonial[] }) =>
      apiClient.put(`${BASE}/sales-page`, body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: SETTINGS_KEY }),
  });
};

// ── Trym payments (Trym → ZRM course unlock webhook) ─────────────────────────
// Backend: /api/home/admin/zrm/trym/* (modules/home/trymAdmin.controller.ts).

export type TrymPaymentStatus = "granted" | "pending" | "held_product";

export interface TrymPayment {
  id: string;
  transactionId: string | null;
  orderId: string | null;
  contactId: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phoneRaw: string | null;
  phone: string | null;
  productName: string | null;
  productOk: boolean;
  amount: number | null;
  amountRaw: string | null;
  currency: string | null;
  paidAt: string;
  paidAtRaw: string | null;
  receivedAt: string;
  status: TrymPaymentStatus;
  needsReview: boolean;
  warnings: string[];
  member: { id: string; name: string | null; code: string | null } | null;
  grantedAt: string | null;
  grantedByName: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  adminNote: string | null;
  /** webhook = Trym called us; trym_check = found by the daily check against Trym. */
  source: "webhook" | "trym_check";
  /** Waiting for a member over 24 hours. */
  overdue: boolean;
  /** Members an admin took this payment away from (never matched again). */
  blockedMemberIds: string[];
  /** Detail only: exactly what Trym sent. */
  raw?: unknown;
  /** Detail only: what happened to it, oldest first. */
  events?: TrymPaymentEvent[];
}

export interface TrymPaymentEvent {
  id: string;
  at: string;
  kind: string;
  detail: Record<string, any>;
  adminName: string | null;
  memberName: string | null;
}

export interface TrymSuggestion {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  memberCode: string | null;
  status: string | null;
  score: number;
  reasons: string[];
}

export interface TrymHealth { level: "ok" | "quiet" | "refusing" | "never"; text: string }

export interface TrymSettings {
  expectedAmount: number;
  whatsappEnabled: boolean;
  apiKeySet: boolean;
  lastCheckAt: string | null;
  lastCheck: { ok: boolean; error?: string; checked: number; found: number; unlocked: number; waiting: number } | null;
}

export interface TrymDay { day: string; granted: number; pending: number; held: number; amount: number }

export interface TrymSummary {
  total: number;
  granted: number;
  pending: number;
  heldProduct: number;
  needsReview: number;
  today: number;
  amountTotal: number;
  lastReceivedAt: string | null;
  amountUnexpected: number;
  overdue: number;
  foundByCheck: number;
}

export interface TrymPaymentFilters {
  status?: TrymPaymentStatus;
  review?: boolean;
  flag?: "amount" | "overdue" | "found_by_check";
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface TrymRejection {
  id: string;
  receivedAt: string;
  reason: string;
  detail: string | null;
  ip: string | null;
  userAgent: string | null;
}

const TRYM_KEY = ["zrm", "trym"];

export function trymQuery(f: TrymPaymentFilters) {
  const q = new URLSearchParams();
  if (f.status) q.set("status", f.status);
  if (f.review) q.set("review", "1");
  if (f.flag) q.set("flag", f.flag);
  if (f.search) q.set("search", f.search);
  if (f.from) q.set("from", f.from);
  if (f.to) q.set("to", f.to);
  q.set("page", String(f.page ?? 1));
  q.set("limit", String(f.limit ?? 25));
  return q;
}

export const useTrymPayments = (f: TrymPaymentFilters) =>
  useQuery({
    queryKey: [...TRYM_KEY, "payments", f],
    queryFn: async () => {
      return (await apiClient.get(`${BASE}/trym/payments?${trymQuery(f)}`)) as unknown as {
        data: TrymPayment[];
        meta: {
          total: number; page: number; limit: number; totalPages: number; summary: TrymSummary;
          health: TrymHealth; settings: TrymSettings;
        };
      };
    },
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

export const useTrymPayment = (id: string | null) =>
  useQuery({
    queryKey: [...TRYM_KEY, "payment", id],
    enabled: !!id,
    queryFn: async () => ((await apiClient.get(`${BASE}/trym/payments/${id}`)) as unknown as { data: TrymPayment }).data,
  });

export const useTrymRejections = (enabled: boolean) =>
  useQuery({
    queryKey: [...TRYM_KEY, "rejections"],
    enabled,
    queryFn: async () =>
      (await apiClient.get(`${BASE}/trym/rejections?limit=50`)) as unknown as { data: TrymRejection[]; meta: { last24h: number } },
    refetchInterval: 60_000,
  });

const useTrymMutation = <V, R = unknown>(fn: (v: V) => Promise<R>) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => void qc.invalidateQueries({ queryKey: TRYM_KEY }) });
};

/** Unlock the ZRM course for a chosen member from this payment. */
export const useGrantTrymPayment = () =>
  useTrymMutation(({ id, memberId }: { id: string; memberId: string }) =>
    apiClient.post(`${BASE}/trym/payments/${id}/grant`, { memberId }));

/** Try email → phone → Trym contact id again. */
export const useRematchTrymPayment = () =>
  useTrymMutation(async (id: string) =>
    ((await apiClient.post(`${BASE}/trym/payments/${id}/rematch`)) as unknown as { data: { matched: boolean } }).data);

export const useReviewTrymPayment = () =>
  useTrymMutation(({ id, note }: { id: string; note?: string }) =>
    apiClient.post(`${BASE}/trym/payments/${id}/review`, { note: note || null }));

export const useTrymSuggestions = (id: string | null, enabled: boolean) =>
  useQuery({
    queryKey: [...TRYM_KEY, "suggestions", id],
    enabled: !!id && enabled,
    queryFn: async () =>
      ((await apiClient.get(`${BASE}/trym/payments/${id}/suggestions`)) as unknown as { data: TrymSuggestion[] }).data,
  });

export const useTrymDaily = (days = 30) =>
  useQuery({
    queryKey: [...TRYM_KEY, "daily", days],
    queryFn: async () => ((await apiClient.get(`${BASE}/trym/daily?days=${days}`)) as unknown as { data: TrymDay[] }).data,
    refetchInterval: 300_000,
  });

/** Creates a pending member from the buyer's details and unlocks the course for them. */
export const useCreateMemberFromTrymPayment = () =>
  useTrymMutation(({ id, ...body }: { id: string; firstName: string; lastName?: string; email: string; phone: string }) =>
    apiClient.post(`${BASE}/trym/payments/${id}/create-member`, body));

/** Takes an unlock back; the payment waits again and never matches that member again. */
export const useUndoTrymPayment = () =>
  useTrymMutation(async ({ id, reason }: { id: string; reason: string }) =>
    ((await apiClient.post(`${BASE}/trym/payments/${id}/undo`, { reason })) as unknown as {
      data: { accessRemoved: boolean; accessKeptReason: string | null };
    }).data);

/** Asks Trym now for payments the webhook missed (last 7 days). */
export const useRunTrymCheck = () =>
  useTrymMutation(async (_: void) =>
    ((await apiClient.post(`${BASE}/trym/check`)) as unknown as {
      data: { checked: number; found: number; unlocked: number; waiting: number };
    }).data);

export const useUpdateTrymSettings = () =>
  useTrymMutation((body: { expectedAmount?: number; whatsappEnabled?: boolean }) =>
    apiClient.put(`${BASE}/trym/settings`, body));

/** Downloads the filtered list as CSV (up to 5000 rows). */
export async function downloadTrymCsv(f: TrymPaymentFilters) {
  const q = trymQuery({ ...f, page: 1 });
  q.delete("page");
  q.delete("limit");
  const blob = (await apiClient.get(`${BASE}/trym/payments/export.csv?${q}`, { responseType: "blob" })) as unknown as Blob;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `trym-payments-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── 3-day completion bonus (ZRM-wide; shown once a person attended all 3 days) ──
const COMPLETION_BONUS_KEY = ["zrm", "completion-bonus"];

export const useZrmCompletionBonus = () =>
  useQuery({
    queryKey: COMPLETION_BONUS_KEY,
    queryFn: async () => ((await apiClient.get(`${BASE}/completion-bonus`)) as unknown as { data: ZrmBonusVideo[] }).data,
  });

function useCompletionBonusMutation<T>(fn: (v: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => void qc.invalidateQueries({ queryKey: COMPLETION_BONUS_KEY }) });
}

export const useAddZrmCompletionBonus = () =>
  useCompletionBonusMutation((body: ZrmBonusInput) => apiClient.post(`${BASE}/completion-bonus`, body));

export const useUpdateZrmCompletionBonus = () =>
  useCompletionBonusMutation(({ videoId, body }: { videoId: string; body: ZrmBonusInput }) =>
    apiClient.put(`${BASE}/completion-bonus/${videoId}`, body),
  );

export const useDeleteZrmCompletionBonus = () =>
  useCompletionBonusMutation((videoId: string) => apiClient.delete(`${BASE}/completion-bonus/${videoId}`));

export const useReorderZrmCompletionBonus = () =>
  useCompletionBonusMutation((ids: string[]) => apiClient.put(`${BASE}/completion-bonus/reorder`, { ids }));
