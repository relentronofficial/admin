"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { plannerService, type PlannerOrder } from "@/lib/api/services/planner.service";
import { loadRazorpayCheckout, openRazorpayCheckout } from "@/lib/razorpayCheckout";

const KEY = ["planner"] as const;

/** localStorage: when the member last opened the calendar (header "new" dot). */
export const CALENDAR_SEEN_KEY = "tbt_calendar_seen";

/** The member's calendar: line-up ahead, upcoming and past events (GET /api/planner). */
export function usePlanner() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (await plannerService.get()).data,
    staleTime: 60_000,
  });
}

/** When the newest upcoming event was added — drives the header's "new" dot. */
export function usePlannerLatest(enabled = true) {
  return useQuery({
    queryKey: [...KEY, "latest"],
    queryFn: async () => (await plannerService.latest()).data?.latest ?? null,
    staleTime: 5 * 60_000,
    enabled,
    retry: false,
  });
}

export type PayOutcome = "confirmed" | "dismissed" | "failed" | "waitlisted";

/** Open Razorpay for a held seat and confirm it server-side once paid. */
async function payOrder(eventId: string, order: PlannerOrder): Promise<PayOutcome> {
  if (!(await loadRazorpayCheckout())) throw new Error("Could not load the payment window. Check your connection and try again.");
  const out = await openRazorpayCheckout({
    key: order.keyId, amount: order.amount, currency: order.currency, orderId: order.orderId, description: order.title,
  });
  if (out.kind === "dismissed") return "dismissed";
  if (out.kind === "failed") return "failed";
  await plannerService.verify(eventId, {
    razorpayOrderId: out.razorpayOrderId, razorpayPaymentId: out.razorpayPaymentId, razorpaySignature: out.razorpaySignature,
  });
  return "confirmed";
}

/** Ask for an add-on event. Paid add-ons open Razorpay straight away. */
export function useRequestPlannerEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, note }: { eventId: string; note?: string }) => {
      const res = (await plannerService.request(eventId, note)).data;
      if (res?.payment) return { status: res.status, pay: await payOrder(eventId, res.payment) };
      return { status: res?.status ?? "pending", pay: null as PayOutcome | null };
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** Pay for a held or offered seat. */
export function usePayPlannerEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (eventId: string): Promise<PayOutcome> => {
      const res = (await plannerService.pay(eventId)).data;
      if (!res?.payment) return res?.status === "waitlisted" ? "waitlisted" : "failed";
      return payOrder(eventId, res.payment);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** Withdraw an open request (DELETE /api/planner/events/:id/request). */
export function useCancelPlannerRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (eventId: string) => plannerService.cancel(eventId),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** Check in at the venue with the code from the QR. */
export function useCheckInPlannerEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, code }: { eventId: string; code: string }) => (await plannerService.checkIn(eventId, code)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ["user", "me"] });
    },
  });
}

/** Download the event as an .ics file (adds it to the phone/computer calendar). */
export async function downloadEventIcs(eventId: string) {
  const res = (await plannerService.ics(eventId)).data;
  if (!res) return;
  const url = URL.createObjectURL(new Blob([res.content], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = res.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
