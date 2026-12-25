import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '../api/apiClient';

export const useGetMember = (id: string) =>
  useQuery({
    queryKey: ['member', id],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/members/${id}`);
      return res;
    },
    enabled: !!id,
  });

/**
 * Multi-dimensional facets for the Members list. Every dimension is
 * optional and combinable; empty array or empty string = no filter on
 * that dimension. Mirrors the backend's [buildMembersWhereClause].
 */
export interface MemberFilters {
  batchId?: string[];
  membershipPlan?: string[];
  verificationStatus?: string[];
  gender?: string[];
  state?: string[];
  city?: string[];
  businessType?: string[];
  businessStage?: string[];
  churnRisk?: string[];
  currentTier?: number[];
  sector?: string[];
  industry?: string[];
  joinedFrom?: string;   // ISO YYYY-MM-DD
  joinedTo?: string;
  hasMarketingTeam?: boolean;
  hasVideoEditing?: boolean;
}

/**
 * Encode facet filters into repeated query params
 * (e.g. `?batchId=a&batchId=b`). Backend accepts either that shape or
 * comma-separated — repeated params round-trip cleanly through URL
 * parsers on both sides. Empty arrays / undefined / empty strings are
 * dropped so the URL only carries what's actually applied.
 */
export function encodeMemberFilters(f: MemberFilters | undefined): string {
  if (!f) return '';
  const parts: string[] = [];
  const pushArr = (key: string, arr?: Array<string | number>) => {
    if (!arr || arr.length === 0) return;
    for (const v of arr) parts.push(`${key}=${encodeURIComponent(String(v))}`);
  };
  pushArr('batchId', f.batchId);
  pushArr('membershipPlan', f.membershipPlan);
  pushArr('verificationStatus', f.verificationStatus);
  pushArr('gender', f.gender);
  pushArr('state', f.state);
  pushArr('city', f.city);
  pushArr('businessType', f.businessType);
  pushArr('businessStage', f.businessStage);
  pushArr('churnRisk', f.churnRisk);
  pushArr('currentTier', f.currentTier);
  pushArr('sector', f.sector);
  pushArr('industry', f.industry);
  if (f.joinedFrom) parts.push(`joinedFrom=${encodeURIComponent(f.joinedFrom)}`);
  if (f.joinedTo) parts.push(`joinedTo=${encodeURIComponent(f.joinedTo)}`);
  if (f.hasMarketingTeam !== undefined) parts.push(`hasMarketingTeam=${f.hasMarketingTeam}`);
  if (f.hasVideoEditing !== undefined) parts.push(`hasVideoEditing=${f.hasVideoEditing}`);
  return parts.join('&');
}

/** Count active facet dimensions — used for the badge on the Filter button. */
export function countActiveFacets(f: MemberFilters | undefined): number {
  if (!f) return 0;
  let n = 0;
  if (f.batchId?.length) n++;
  if (f.membershipPlan?.length) n++;
  if (f.verificationStatus?.length) n++;
  if (f.gender?.length) n++;
  if (f.state?.length) n++;
  if (f.city?.length) n++;
  if (f.businessType?.length) n++;
  if (f.businessStage?.length) n++;
  if (f.churnRisk?.length) n++;
  if (f.currentTier?.length) n++;
  if (f.sector?.length) n++;
  if (f.industry?.length) n++;
  if (f.joinedFrom || f.joinedTo) n++;
  if (f.hasMarketingTeam !== undefined) n++;
  if (f.hasVideoEditing !== undefined) n++;
  return n;
}

export const useListMembers = (params: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  facets?: MemberFilters;
  /** "members" or "users" (/home sign-ups). Omitted = every account (pickers elsewhere). */
  audience?: 'members' | 'users';
  /** Only members active in the last few minutes. */
  online?: boolean;
} = {}, options?: { enabled?: boolean }) => {
  return useQuery({
    queryKey: ['members', params],
    queryFn: async () => {
      const { page = 1, limit = 10, search = '', status = '', facets, audience } = params;
      let url = `/api/members?page=${page}&limit=${limit}&search=${encodeURIComponent(search)}`;
      if (status) url += `&status=${status}`;
      if (audience) url += `&audience=${audience}`;
      if (params.online) url += `&online=true`;
      const facetQs = encodeMemberFilters(facets);
      if (facetQs) url += `&${facetQs}`;
      const res: any = await apiClient.get(url);
      return res;
    },
    enabled: options?.enabled !== false,
  });
};

export const useCreateMember = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => {
      const res: any = await apiClient.post('/api/members', data);
      return res.data || res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
  });
};

export const useUpdateMember = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const res: any = await apiClient.put(`/api/members/${id}`, data);
      return res.data || res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
  });
};

export const useDeleteMember = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res: any = await apiClient.delete(`/api/members/${id}`);
      return res.data || res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
  });
};

export const useApproveMember = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const res: any = await apiClient.post(`/api/members/${id}/approve`, data);
      return res.data || res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
  });
};

export const useGetManagers = () => {
  return useQuery({
    queryKey: ['managers'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/members/managers');
      return res.data || res;
    },
  });
};

export const useCreateManager = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { fullName: string; email: string; phone?: string; designation?: string }) => {
      const res: any = await apiClient.post('/api/members/managers', data);
      return res.data || res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['managers'] });
    },
  });
};

// ── Restrict Access (admin-only monthly mentorship video sets) ──────────────
export const useMemberRestrictAccess = (memberId: string) => {
  return useQuery({
    queryKey: ['member-restrict-access', memberId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/members/${memberId}/restrict-access`);
      return res.data;
    },
    enabled: !!memberId,
  });
};

export const useSetMemberRestrictAccess = (memberId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const res: any = await apiClient.put(`/api/members/${memberId}/restrict-access`, { enabled });
      return res.data;
    },
    onSuccess: (data) => queryClient.setQueryData(['member-restrict-access', memberId], data),
  });
};

export const useUnlockNextVideoSet = (memberId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ courseId, fromSet }: { courseId: string; fromSet: number }) => {
      const res: any = await apiClient.post(`/api/members/${memberId}/restrict-access/courses/${courseId}/unlock-next`, { fromSet });
      return res.data;
    },
    onSuccess: (data) => queryClient.setQueryData(['member-restrict-access', memberId], data),
    onError: () => queryClient.invalidateQueries({ queryKey: ['member-restrict-access', memberId] }),
  });
};

// ── Shopify Tech Setup Form (e-commerce course) ─────────────────────────────
export type SetupFormReviewStatus = 'pending' | 'verified' | 'changes_requested';
export interface SetupFormSubmission {
  memberId: string;
  /** "Do you have an existing e-commerce website?" — null = submitted before the question was added. */
  hasExistingStore: boolean | null;
  websiteUrl: string | null; domainName: string | null;
  fullName: string | null; email: string | null; companyName: string | null; phone: string | null;
  address: string | null; streetAddress: string | null; country: string | null;
  city: string | null; state: string | null; postalCode: string | null;
  submittedAt: string; updatedAt: string;
  reviewStatus: SetupFormReviewStatus; reviewNote: string | null; reviewedAt: string | null; reviewedBy: string | null;
  member?: { id: string; name: string | null; phone: string | null; photoUrl: string | null };
}

export const useListSetupForms = (params: { search?: string; status?: string; page: number; limit: number }) =>
  useQuery({
    queryKey: ['ecommerce-setup-forms', params],
    queryFn: async () =>
      (await apiClient.get('/api/members/ecommerce-setup-forms', { params })) as unknown as {
        data: SetupFormSubmission[]; meta: { total: number; counts: Record<string, number> };
      },
  });

export const useMemberSetupForm = (memberId: string) =>
  useQuery({
    queryKey: ['ecommerce-setup-form', memberId],
    enabled: !!memberId,
    queryFn: async () => ((await apiClient.get(`/api/members/${memberId}/ecommerce-setup-form`)) as any).data as SetupFormSubmission | null,
  });

export const useReviewSetupForm = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ memberId, status, note }: { memberId: string; status: SetupFormReviewStatus; note?: string }) =>
      ((await apiClient.patch(`/api/members/${memberId}/ecommerce-setup-form/review`, { status, note })) as any).data as SetupFormSubmission,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['ecommerce-setup-forms'] });
      queryClient.setQueryData(['ecommerce-setup-form', data.memberId], data);
    },
  });
};

// Test accounts: unlock every course and mentorship video for one member.
export const useUnlockAllVideos = (memberId: string) =>
  useQuery({
    queryKey: ['unlock-all-videos', memberId],
    enabled: !!memberId,
    queryFn: async () => (((await apiClient.get(`/api/members/${memberId}/unlock-all-videos`)) as any).data?.unlockAllVideos ?? false) as boolean,
  });

export const useSetUnlockAllVideos = (memberId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (on: boolean) => ((await apiClient.put(`/api/members/${memberId}/unlock-all-videos`, { on })) as any).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['unlock-all-videos', memberId] }),
  });
};

export type OnlineMember = {
  id: string;
  name: string;
  memberCode: string | null;
  profilePhotoUrl: string | null;
  status: string;
  audience: 'members' | 'users';
  lastActiveAt: string | null;
  lastSeenAt: string | null;
  onlineNow?: boolean;
};

/** GET /api/members/online — who is online now (active in the last 3 minutes), refreshed every 30 s. */
export const useOnlineMembers = (audience?: 'members' | 'users', limit = 50) =>
  useQuery({
    queryKey: ['members', 'online', audience ?? 'all', limit],
    queryFn: async () => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (audience) qs.set('audience', audience);
      const res: any = await apiClient.get(`/api/members/online?${qs}`);
      return res.data as {
        total: number; members: number; users: number; windowMinutes: number; list: OnlineMember[];
        /** The 10 most recently active (online or not) per tab. */
        recent?: { all: OnlineMember[]; members: OnlineMember[]; users: OnlineMember[] };
      };
    },
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
  });
