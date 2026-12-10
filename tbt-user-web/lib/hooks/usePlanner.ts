"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { plannerService } from "@/lib/api/services/planner.service";

const KEY = ["planner"] as const;

/** The member's calendar: line-up ahead + every upcoming event (GET /api/planner). */
export function usePlanner() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (await plannerService.get()).data,
    staleTime: 60_000,
  });
}

/** Ask for an add-on event (POST /api/planner/events/:id/request). */
export function useRequestPlannerEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, note }: { eventId: string; note?: string }) => plannerService.request(eventId, note),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** Withdraw a pending request (DELETE /api/planner/events/:id/request). */
export function useCancelPlannerRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (eventId: string) => plannerService.cancel(eventId),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
