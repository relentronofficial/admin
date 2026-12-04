"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { coursesService, type ListCoursesParams } from "@/lib/api/services/courses.service";
import { invalidateCoinBalance } from "./useCoins";
import { DIRECT_UPLOAD_ABOVE_BYTES, safeFileName, type ProofItem } from "@/lib/taskProofItems";
export type { EpisodeResource, EpisodeTask, EpisodeTaskSubmission, TaskCompletionMode, TaskSubmissionStatus, StreakPointsSummary, StreakPointsHistoryEntry, EpisodeTimerSession, EpisodeLifelineState, CourseLifelineState, RazorpayOrderResult, CoinOrderResult } from "@/lib/api/services/courses.service";

export const useCourses = (params: ListCoursesParams = {}) =>
  useQuery({
    queryKey: ["courses", params],
    queryFn: async () => {
      const res = await coursesService.list(params);
      return res;
    },
    staleTime: 60 * 1000,
  });

export const useCourse = (id: string) =>
  useQuery({
    queryKey: ["courses", id],
    queryFn: async () => {
      const res = await coursesService.getById(id);
      return res.data;
    },
    enabled: !!id,
    staleTime: 0,
  });

export const useMyEnrollments = () =>
  useQuery({
    queryKey: ["user", "enrollments"],
    queryFn: async () => {
      const res = await coursesService.getEnrollments();
      return res.data;
    },
    staleTime: 60 * 1000,
  });

export const useEnrollCourse = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (courseId: string) => coursesService.enroll(courseId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user", "enrollments"] });
    },
  });
};

export const useLessonProgress = (courseId: string) =>
  useQuery({
    queryKey: ["user", "progress", courseId],
    queryFn: async () => {
      const res = await coursesService.getLessonProgress(courseId);
      return res.data;
    },
    enabled: !!courseId,
  });

export const useMarkLessonComplete = (courseId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    // optimistic: false — don't show the lesson as completed until the server confirms it
    // (automatic 90% completion; a refused or failed save must never show the green tick).
    mutationFn: ({ lessonId, watchedSeconds, deltaSeconds, isCompleted, videoDuration, timerStartedAt, timerSeconds, interactionResponse }: { lessonId: string; watchedSeconds?: number; deltaSeconds?: number; isCompleted?: boolean; videoDuration?: number; timerStartedAt?: number; timerSeconds?: number; optimistic?: boolean; interactionResponse?: string }) =>
      coursesService.markLessonComplete(courseId, lessonId, watchedSeconds, deltaSeconds, isCompleted, videoDuration, timerStartedAt, timerSeconds, interactionResponse),
    onMutate: async ({ lessonId, isCompleted, optimistic }) => {
      if (!isCompleted || optimistic === false) return;
      await queryClient.cancelQueries({ queryKey: ["user", "progress", courseId] });
      const previous = queryClient.getQueryData(["user", "progress", courseId]);
      queryClient.setQueryData(["user", "progress", courseId], (old: any) => {
        if (!Array.isArray(old)) return old;
        const exists = old.some((p: any) => p.lessonId === lessonId);
        if (exists) return old.map((p: any) => p.lessonId === lessonId ? { ...p, completed: true } : p);
        return [...old, { lessonId, completed: true, completedAt: new Date().toISOString() }];
      });
      return { previous };
    },
    onError: (_err, { isCompleted }, context: any) => {
      if (isCompleted && context?.previous !== undefined) {
        queryClient.setQueryData(["user", "progress", courseId], context.previous);
      }
    },
    onSuccess: (res: any, { lessonId, isCompleted }) => {
      // A lesson can become complete on ANY progress post — the 30 s heartbeat crossing the
      // server threshold too, not only an explicit isCompleted call. Whenever the server
      // reports a completion it hadn't before, refresh everything that depends on it —
      // above all the course query, which carries each lesson's `locked` flag. Otherwise the
      // green tick (progress query) and the unlock state (course query) disagree until reload.
      const prevProgress = queryClient.getQueryData<any[]>(["user", "progress", courseId]);
      const wasCompleted = Array.isArray(prevProgress) && prevProgress.some((p: any) => p.lessonId === lessonId && p.completed);
      const serverCompleted = (res?.data ?? res)?.completed === true;
      queryClient.invalidateQueries({ queryKey: ["user", "progress", courseId] });
      if (isCompleted || (serverCompleted && !wasCompleted)) {
        // Invalidate course data so the `locked` field on subsequent lessons
        // refreshes immediately (sequential-unlock UI update).
        queryClient.invalidateQueries({ queryKey: ["courses", courseId] });
        queryClient.invalidateQueries({ queryKey: ["user", "dashboard"] });
        // Completing a lesson can start/extend the daily streak (navbar flame).
        queryClient.invalidateQueries({ queryKey: ["user", "streak"] });
        queryClient.invalidateQueries({ queryKey: ["user", "mentorship-stats"] }); // Tier Access active days
        queryClient.invalidateQueries({ queryKey: ["user", "enrollments"] });
        queryClient.invalidateQueries({ queryKey: ["course-xp", courseId] });
        queryClient.invalidateQueries({ queryKey: ["course-leaderboard", courseId] });
        queryClient.invalidateQueries({ queryKey: ["certificate-eligibility", courseId] });
        // awardVideoStreakPoints fires fire-and-forget on the backend — bust
        // the cache so the profile streak-points section reflects the award.
        queryClient.invalidateQueries({ queryKey: ["user", "streak-points"] });
        void invalidateCoinBalance(queryClient); // course XP is credited as TBT coins
      }
    },
  });
};

export const useSubmitCourseQuiz = (courseId: string, episodeId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (answers: Record<string, string>) => coursesService.submitQuiz(courseId, episodeId, answers),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["course-xp", courseId] });
      queryClient.invalidateQueries({ queryKey: ["course-leaderboard", courseId] });
      queryClient.invalidateQueries({ queryKey: ["user", "streak"] });
      queryClient.invalidateQueries({ queryKey: ["user", "mentorship-stats"] }); // Tier Access active days
      queryClient.invalidateQueries({ queryKey: ["user", "streak-points"] });
      void invalidateCoinBalance(queryClient);
    },
  });
};

export const useCourseXp = (courseId: string) =>
  useQuery({
    queryKey: ["course-xp", courseId],
    queryFn: async () => {
      const res = await coursesService.getCourseXp(courseId);
      return res.data;
    },
    enabled: !!courseId,
    staleTime: 30 * 1000,
  });

export const useCourseLeaderboard = (courseId: string) =>
  useQuery({
    queryKey: ["course-leaderboard", courseId],
    queryFn: async () => {
      const res = await coursesService.getCourseLeaderboard(courseId);
      return res.data;
    },
    enabled: !!courseId,
    staleTime: 60 * 1000,
  });

export const useUserBadges = () =>
  useQuery({
    queryKey: ["user", "badges"],
    queryFn: async () => {
      const res = await coursesService.getUserBadges();
      return res.data;
    },
    staleTime: 5 * 60 * 1000,
  });

export const useCertificateEligibility = (courseId: string) =>
  useQuery({
    queryKey: ["certificate-eligibility", courseId],
    queryFn: async () => {
      const res = await coursesService.getCertificateEligibility(courseId);
      return res.data;
    },
    enabled: !!courseId,
    staleTime: 30 * 1000,
  });

export const useRequestCourseAccess = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (courseId: string) => coursesService.requestAccess(courseId),
    onSuccess: (_data, courseId) => {
      queryClient.invalidateQueries({ queryKey: ["courses", courseId] });
    },
  });
};

export const useCreateRazorpayOrder = () =>
  useMutation({
    mutationFn: (courseId: string) => coursesService.createRazorpayOrder(courseId),
  });

export const useVerifyRazorpayPayment = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      courseId: string;
      razorpayOrderId: string;
      razorpayPaymentId: string;
      razorpaySignature: string;
      paymentRecordId: string;
    }) => coursesService.verifyRazorpayPayment(params),
    onSuccess: (_data, { courseId }) => {
      queryClient.invalidateQueries({ queryKey: ["courses", courseId] });
      queryClient.invalidateQueries({ queryKey: ["user", "me"] });
      queryClient.invalidateQueries({ queryKey: ["user", "enrollments"] });
    },
  });
};

export const useCreateBundleOrder = () =>
  useMutation({
    mutationFn: (courseId: string) => coursesService.createBundleOrder(courseId),
  });

export const useVerifyBundlePayment = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      courseId: string;
      razorpayOrderId: string;
      razorpayPaymentId: string;
      razorpaySignature: string;
      paymentRecordId: string;
    }) => coursesService.verifyBundlePayment(params),
    onSuccess: (_data, { courseId }) => {
      queryClient.invalidateQueries({ queryKey: ["courses", courseId] });
      queryClient.invalidateQueries({ queryKey: ["user", "me"] });
      queryClient.invalidateQueries({ queryKey: ["user", "enrollments"] });
    },
  });
};

export const useCreateAllAccessOrder = () =>
  useMutation({
    mutationFn: (courseId: string) => coursesService.createAllAccessOrder(courseId),
  });

export const useVerifyAllAccessPayment = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      courseId: string;
      razorpayOrderId: string;
      razorpayPaymentId: string;
      razorpaySignature: string;
      paymentRecordId: string;
    }) => coursesService.verifyAllAccessPayment(params),
    onSuccess: (_data, { courseId }) => {
      queryClient.invalidateQueries({ queryKey: ["courses", courseId] });
      queryClient.invalidateQueries({ queryKey: ["user", "me"] });
      queryClient.invalidateQueries({ queryKey: ["user", "enrollments"] });
    },
  });
};

export const useCreateCoinOrder = () =>
  useMutation({ mutationFn: () => coursesService.createCoinOrder() });

export const useVerifyCoinPayment = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string }) =>
      coursesService.verifyCoinPayment(params),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user", "me"] });
      void invalidateCoinBalance(queryClient);
    },
  });
};

export const useCourseCategories = () =>
  useQuery({
    queryKey: ["course-categories"],
    queryFn: async () => {
      const res = await coursesService.getCategories();
      return res.data ?? [];
    },
    staleTime: 10 * 60 * 1000,
  });

export const useCourseModuleTabs = () =>
  useQuery({
    queryKey: ["course-module-tabs"],
    queryFn: async () => {
      const res = await coursesService.getModuleTabs();
      return res.data ?? [];
    },
    staleTime: 10 * 60 * 1000,
  });

export const useReflections = (courseId: string) =>
  useQuery({
    queryKey: ["course-reflections", courseId],
    queryFn: async () => {
      const res = await coursesService.getReflections(courseId);
      return res.data ?? [];
    },
    enabled: !!courseId,
    staleTime: 5 * 60 * 1000,
  });

export const useSaveReflection = (courseId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ lessonId, text }: { lessonId: string; text: string }) =>
      coursesService.saveReflection(courseId, lessonId, text),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["course-reflections", courseId] });
    },
  });
};

export const useLessonFeedback = (courseId: string) =>
  useQuery({
    queryKey: ["lesson-feedback", courseId],
    queryFn: async () => {
      const res = await coursesService.getLessonFeedback(courseId);
      return res.data ?? [];
    },
    enabled: !!courseId,
    staleTime: 5 * 60 * 1000,
  });

export const useSaveLessonFeedback = (courseId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ lessonId, rating, feedbackText, liked }: { lessonId: string; rating: number; feedbackText?: string; liked?: boolean }) =>
      coursesService.saveLessonFeedback(courseId, lessonId, { rating, feedbackText, liked }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["lesson-feedback", courseId] });
    },
  });
};

export const useEpisodeResources = (episodeId: string | null | undefined) =>
  useQuery({
    queryKey: ["episode-resources", episodeId],
    queryFn: async () => {
      const res = await coursesService.getEpisodeResources(episodeId!);
      return res.data ?? [];
    },
    enabled: !!episodeId,
    // Short so resources an admin adds show up on the next lesson switch or tab focus
    staleTime: 30 * 1000,
  });

export const useAllCourseEpisodeResources = (courseId: string | null | undefined) =>
  useQuery({
    queryKey: ["course-all-episode-resources", courseId],
    queryFn: async () => {
      const res = await coursesService.getAllCourseEpisodeResources(courseId!);
      return (res.data ?? {}) as Record<string, import("@/lib/api/services/courses.service").EpisodeResource[]>;
    },
    enabled: !!courseId,
    staleTime: 30 * 1000,
  });

export const useEpisodeTasks = (episodeId: string | null | undefined) =>
  useQuery({
    queryKey: ["episode-tasks", episodeId],
    queryFn: async () => {
      const res = await coursesService.getEpisodeTasks(episodeId!);
      return res.data ?? [];
    },
    enabled: !!episodeId,
    staleTime: 5 * 60 * 1000,
  });

export const useSubmitEpisodeTask = (episodeId: string | null | undefined) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { taskId: string; responseValue?: string; proofUrl?: string; proofType?: string; proofItems?: ProofItem[] }) =>
      coursesService.submitEpisodeTask(episodeId!, body.taskId, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["episode-tasks", episodeId] });
      // Submitting a lesson task counts toward the daily streak.
      queryClient.invalidateQueries({ queryKey: ["user", "streak"] });
      queryClient.invalidateQueries({ queryKey: ["user", "mentorship-stats"] }); // Tier Access active days
      void invalidateCoinBalance(queryClient); // course_task points
    },
  });
};

export const useMyStreakPoints = () =>
  useQuery({
    queryKey: ["user", "streak-points"],
    queryFn: async () => {
      const res = await coursesService.getStreakPoints();
      return res.data;
    },
    staleTime: 30 * 1000,
  });

/**
 * Uploads one task proof file and returns it as a proof item. Files up to 25 MB
 * go through the API (images are converted to WebP there); bigger files go
 * straight to storage with a signed URL, since the API takes at most 32 MB.
 */
export const useUploadEpisodeTaskProof = (episodeId: string | null | undefined) => {
  return async (file: File, taskId: string): Promise<ProofItem> => {
    const pathPrefix = `task-proofs/${episodeId}/${taskId}`;
    const filename = safeFileName(file.name);
    const contentType = file.type || "application/octet-stream";
    let publicUrl: string | undefined;
    if (file.size <= DIRECT_UPLOAD_ABOVE_BYTES) {
      const params = new URLSearchParams({ pathPrefix, filename }).toString();
      const res = await coursesService.uploadTaskProofFile(params, file);
      publicUrl = (res as any)?.data?.publicUrl ?? (res as any)?.publicUrl;
    } else {
      const res = await coursesService.presignTaskProofFile({ filename, contentType, pathPrefix });
      const signed = (res as any)?.data ?? res;
      const put = await fetch(signed.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": contentType } });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      publicUrl = signed.publicUrl;
    }
    if (!publicUrl) throw new Error("Upload failed: no public URL returned");
    return { kind: "file", url: publicUrl, name: file.name, mimeType: contentType, size: file.size };
  };
};

export const useEpisodeTimerSession = (episodeId: string | null | undefined) =>
  useQuery({
    queryKey: ["episode-timer-session", episodeId],
    queryFn: async () => {
      const res = await coursesService.getEpisodeTimerSession(episodeId!);
      return res.data ?? null;
    },
    enabled: !!episodeId,
    staleTime: 0,
    gcTime: 0,
  });

export const useStartEpisodeTimer = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ episodeId, durationSeconds }: { episodeId: string; durationSeconds: number }) =>
      coursesService.startEpisodeTimer(episodeId, durationSeconds),
    onSuccess: (_, { episodeId }) => {
      queryClient.invalidateQueries({ queryKey: ["episode-timer-session", episodeId] });
    },
  });
};

export const useHeartbeatEpisodeTimer = () =>
  useMutation({
    mutationFn: ({ episodeId, completed }: { episodeId: string; completed?: boolean }) =>
      coursesService.heartbeatEpisodeTimer(episodeId, completed),
  });

export const useEpisodeLifelines = (episodeId: string | null | undefined) =>
  useQuery({
    queryKey: ["episode-lifelines", episodeId],
    queryFn: async () => {
      const res = await coursesService.getEpisodeLifelines(episodeId!);
      return res.data ?? null;
    },
    enabled: !!episodeId,
    staleTime: 30 * 1000,
  });

export const useUseEpisodeLifeline = (episodeId: string | null | undefined) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (type: 'free' | 'coin') =>
      coursesService.useEpisodeLifeline(episodeId!, type),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["episode-lifelines", episodeId] });
      queryClient.invalidateQueries({ queryKey: ["user", "me"] });
      void invalidateCoinBalance(queryClient);
    },
  });
};

export const useCourseFaqs = () =>
  useQuery({
    queryKey: ["pub", "course-faqs"],
    queryFn: async () => {
      const apiClient = (await import("@/lib/api/client")).default;
      const res: any = await apiClient.get("/api/pub/course-faqs");
      return (res.data ?? []) as Array<{ id: string; question: string; answerType: 'text' | 'video'; answerText: string | null; answerVideoUrl: string | null }>;
    },
    staleTime: 5 * 60 * 1000,
  });


export const useSubmitEpisodeForm = (episodeId: string | null | undefined) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      coursesService.submitEpisodeForm(episodeId!, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["episode-form-submission", episodeId] });
    },
  });
};

export const useMyEpisodeFormSubmission = (episodeId: string | null | undefined) =>
  useQuery({
    queryKey: ["episode-form-submission", episodeId],
    queryFn: async () => {
      const res = await coursesService.getMyEpisodeFormSubmission(episodeId!);
      return res.data ?? null;
    },
    enabled: !!episodeId,
  });

// ── Course-scoped lifeline pool ───────────────────────────────────────────────
export const useCourseLifelines = (courseId: string | null | undefined) =>
  useQuery({
    queryKey: ["course-lifelines", courseId],
    queryFn: async () => {
      const res = await coursesService.getCourseLifelines(courseId!);
      return res.data ?? null;
    },
    enabled: !!courseId,
    staleTime: 0,
  });

export const useConsumeCourseLifeline = (courseId: string | null | undefined) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => coursesService.consumeCourseLifeline(courseId!),
    onSuccess: (res) => {
      queryClient.setQueryData(["course-lifelines", courseId], (res as any)?.data ?? null);
    },
  });
};

export const usePurchaseCourseLifelines = (courseId: string | null | undefined) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { quantity: number; expectedCoinCostEach: number }) =>
      coursesService.purchaseCourseLifelines(courseId!, body),
    onSuccess: (res) => {
      const data = (res as any)?.data;
      if (data?.lifelines) queryClient.setQueryData(["course-lifelines", courseId], data.lifelines);
      void invalidateCoinBalance(queryClient);
    },
  });
};
