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
};
