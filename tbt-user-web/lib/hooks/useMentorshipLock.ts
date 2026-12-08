"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { mentorshipLockService } from "@/lib/api/services/mentorshipLock.service";

export const mentorshipLockKey = ["user", "mentorship-lock"] as const;

/** Whether Mentorship must ask for the password on this sign-in. */
export function useMentorshipLock(enabled = true) {
  return useQuery({
    queryKey: mentorshipLockKey,
    queryFn: async () => (await mentorshipLockService.get()).data,
    enabled,
    staleTime: 60_000,
  });
}

function useOpens<T>(fn: (v: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.setQueryData(mentorshipLockKey, (old: any) => ({ ...(old ?? {}), locked: false, hasPassword: true })),
  });
}

export const useUnlockMentorship = () => useOpens((password: string) => mentorshipLockService.unlock(password));

export const useSendMentorshipPasswordCode = () =>
  useMutation({ mutationFn: async () => (await mentorshipLockService.sendCode()).data });

export const useSetMentorshipPassword = () =>
  useOpens(({ code, password }: { code: string; password: string }) => mentorshipLockService.setPassword(code, password));
