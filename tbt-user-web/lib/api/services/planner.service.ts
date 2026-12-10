import apiClient from "../client";
import type { ApiResponse } from "@/types";

/** What the member sees on a planner event (backend lib/plannerLogic.ts). */
export type PlannerStatus = "included" | "confirmed" | "pending" | "declined" | "addon";

export interface PlannerEvent {
  id: string;
  title: string;
  description: string | null;
  audienceNote: string | null;
  tagLabel: string | null;
  city: string | null;
  coverImageUrl: string | null;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  sortOrder: number;
  status: PlannerStatus;
  canRequest: boolean;
  daysUntil: number;
  ongoing: boolean;
  forYouCount: number;
  adminNote: string | null;
  children: PlannerEvent[];
}

export interface MemberPlanner {
  today: string;
  events: PlannerEvent[];
  lineup: PlannerEvent[];
}

export const plannerService = {
  get: () => apiClient.get<never, ApiResponse<MemberPlanner>>("/api/planner"),
  request: (eventId: string, note?: string) =>
    apiClient.post<never, ApiResponse<{ id: string; status: string }>>(`/api/planner/events/${eventId}/request`, { note }),
  cancel: (eventId: string) =>
    apiClient.delete<never, ApiResponse<{ id: string; status: string }>>(`/api/planner/events/${eventId}/request`),
};
