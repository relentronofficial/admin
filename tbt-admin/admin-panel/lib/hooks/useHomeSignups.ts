import { keepPreviousData, useQuery } from "@tanstack/react-query";
import apiClient from "../api/apiClient";

export interface HomeSignup {
  phone: string;
  fullName: string;
  businessName: string;
  state: string;
  city: string;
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
