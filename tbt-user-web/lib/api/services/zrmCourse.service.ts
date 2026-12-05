import apiClient from "../client";
import type { ApiResponse } from "@/types";
import type { ZrmWorkshopView } from "@/components/home/ZrmWorkshop";

/**
 * The ZRM workshop as the member sees it on the ZRM course's page. `courseId`
 * is the course that sells it (admin: ZRM Workshop → Course); `hasAccess` is
 * false until the member has bought that course, and then no links or videos
 * are sent (backend: modules/home/zrm.controller.ts).
 */
export type ZrmCourseView = ZrmWorkshopView & { courseId: string | null; hasAccess: boolean };

export const zrmCourseService = {
  get: async (): Promise<ZrmCourseView> =>
    (await apiClient.get<never, ApiResponse<ZrmCourseView>>("/api/home/member/zrm")).data,
  answer: async (dayNumber: number, attended: boolean): Promise<ZrmCourseView> =>
    (await apiClient.post<never, ApiResponse<ZrmCourseView>>(`/api/home/member/zrm/days/${dayNumber}/answer`, { attended })).data,
  /** Ticks (or unticks) one of a day's tasks; returns the new view. */
  toggleTask: async (dayNumber: number, title: string, done: boolean): Promise<ZrmCourseView> =>
    (await apiClient.put<never, ApiResponse<ZrmCourseView>>(`/api/home/member/zrm/days/${dayNumber}/tasks`, { title, done })).data,
  /** Saves the "get ready for Day 1" ticks. */
  savePrep: async (items: string[]): Promise<{ items: string[] }> =>
    (await apiClient.put<never, ApiResponse<{ items: string[] }>>("/api/home/member/zrm/prep", { items })).data,
  /** Downloads the certificate PDF (all 3 days completed). */
  downloadCertificate: async (): Promise<void> => {
    let blob: Blob;
    try {
      blob = await apiClient.get<never, Blob>("/api/home/member/zrm/certificate", { responseType: "blob" });
    } catch {
      throw new Error("Your certificate could not be downloaded. Please try again.");
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "zrm-certificate.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
};
