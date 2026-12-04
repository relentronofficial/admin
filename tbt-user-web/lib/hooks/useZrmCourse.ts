"use client";

import { useQuery } from "@tanstack/react-query";
import { zrmCourseService } from "@/lib/api/services/zrmCourse.service";

export const zrmCourseKey = ["user", "zrm-course"] as const;

/** Which course sells the ZRM workshop, and the member's view of it. */
export function useZrmCourse(enabled = true) {
  return useQuery({
    queryKey: zrmCourseKey,
    queryFn: zrmCourseService.get,
    enabled,
    staleTime: 60_000,
  });
}
