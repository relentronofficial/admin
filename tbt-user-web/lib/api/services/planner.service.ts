import apiClient from "../client";
import type { ApiResponse } from "@/types";

/** What the member sees on a planner event (backend lib/plannerLogic.ts). */
export type PlannerStatus =
  | "included" | "confirmed" | "pending" | "declined" | "addon"
  | "waitlisted" | "awaiting_payment" | "offered";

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
  startTime: string | null; // HH:MM IST
  sortOrder: number;
  status: PlannerStatus;
  canRequest: boolean;
  canPay: boolean;
  canWithdraw: boolean;
  requestsClosed: boolean;
  requestDeadline: string | null;
  full: boolean;
  seatsLeft: number | null;
  capacity: number | null;
  priceInr: number | null;
  points: number;
  venueAddress: string | null;
  mapUrl: string | null;
  recordingUrl: string | null;
  photoUrls: string[] | null;
  attended: boolean;
  holdUntil: string | null;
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
  past: PlannerEvent[];
}

export interface PlannerOrder {
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  title: string;
}

export interface PlannerRequestResult {
  id: string;
  status: PlannerStatus | "cancelled";
  payment: PlannerOrder | null;
}

export const plannerService = {
  get: () => apiClient.get<never, ApiResponse<MemberPlanner>>("/api/planner"),
  latest: () => apiClient.get<never, ApiResponse<{ latest: string | null }>>("/api/planner/latest"),
  request: (eventId: string, note?: string) =>
    apiClient.post<never, ApiResponse<PlannerRequestResult>>(`/api/planner/events/${eventId}/request`, { note }),
  cancel: (eventId: string) =>
    apiClient.delete<never, ApiResponse<{ id: string; status: string }>>(`/api/planner/events/${eventId}/request`),
  pay: (eventId: string) =>
    apiClient.post<never, ApiResponse<PlannerRequestResult>>(`/api/planner/events/${eventId}/pay`, {}),
  verify: (eventId: string, body: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string }) =>
    apiClient.post<never, ApiResponse<{ id: string; status: string }>>(`/api/planner/events/${eventId}/pay/verify`, body),
  checkIn: (eventId: string, code: string) =>
    apiClient.post<never, ApiResponse<{ id: string; title: string; already: boolean; points: number }>>(
      `/api/planner/events/${eventId}/check-in`, { code },
    ),
  ics: (eventId: string) =>
    apiClient.get<never, ApiResponse<{ filename: string; content: string }>>(`/api/planner/events/${eventId}/ics`),
};
