import { keepPreviousData, useQuery } from "@tanstack/react-query";
import apiClient from "../api/apiClient";

export interface HomeSignup {
  phone: string;
  fullName: string;
  /** Asked before the survey questions replaced it; old sign-ups only. */
  businessName: string | null;
  state: string | null;
  city: string;
  email: string | null;
  currentLocation: string | null;
  /** The survey answers; only the questions shown were answered. */
  survey: Record<string, string> | null;
  utm: Record<string, string> | null;
  /** Null until the person answered the questions. */
  surveyAt: string | null;
  path: string | null;
  memberId: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export const useHomeSignups = (params: { search?: string; page: number; limit: number }) =>
  useQuery({
    queryKey: ["home-signups", params],
    queryFn: async () =>
      (await apiClient.get("/api/home/admin/signups", { params })) as unknown as {
        data: HomeSignup[];
        meta: { total: number };
      },
    placeholderData: keepPreviousData,
  });
