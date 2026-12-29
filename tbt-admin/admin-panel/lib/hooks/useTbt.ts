import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import apiClient from '../api/apiClient';

// ── WORKSHOPS ─────────────────────────────────────────────────────────

export const useListWorkshops = (params: any = {}) =>
  useQuery({
    queryKey: ['workshops', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/workshops', { params });
      return res;
    },
  });

export const useGetWorkshop = (id: string) =>
  useQuery({
    queryKey: ['workshop', id],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/${id}`);
      return res;
    },
    enabled: !!id,
  });

export const useCreateWorkshop = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => {
      const res: any = await apiClient.post('/api/workshops', data);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshops'] }),
  });
};

export const useUpdateWorkshop = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: any) => {
      const res: any = await apiClient.put(`/api/workshops/${id}`, data);
      return res.data;
    },
    onSuccess: (_: any, { id }: any) => {
      qc.invalidateQueries({ queryKey: ['workshops'] });
      qc.invalidateQueries({ queryKey: ['workshop', id] });
    },
  });
};

export const useDeleteWorkshop = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await apiClient.delete(`/api/workshops/${id}`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshops'] }),
  });
};

export const useWorkshopFlow = (id: string, tabActive = true) =>
  useQuery({
    queryKey: ['workshop-flow', id],
    queryFn: async () => { const res: any = await apiClient.get(`/api/workshops/${id}/flow`); return res; },
    enabled: !!id && tabActive,
  });

export const useWorkshopChallenges = (id: string, tabActive = true) =>
  useQuery({
    queryKey: ['workshop-challenges', id],
    queryFn: async () => { const res: any = await apiClient.get(`/api/workshops/${id}/challenges`); return res; },
    enabled: !!id && tabActive,
  });

export const useWorkshopLiveCalls = (id: string, tabActive = true) =>
  useQuery({
    queryKey: ['workshop-live-calls', id],
    queryFn: async () => { const res: any = await apiClient.get(`/api/workshops/${id}/live-calls`); return res; },
    enabled: !!id && tabActive,
  });

export const useWorkshopAssignments = (id: string, tabActive = true) =>
  useQuery({
    queryKey: ['workshop-assignments', id],
    queryFn: async () => { const res: any = await apiClient.get(`/api/workshops/${id}/assignments`); return res; },
    enabled: !!id && tabActive,
  });

export const useWorkshopQA = (id: string, page = 1, limit = 20, tabActive = true) =>
  useQuery({
    queryKey: ['workshop-qa', id, page, limit],
    queryFn: async () => { const res: any = await apiClient.get(`/api/workshops/${id}/qa`, { params: { page, limit } }); return res; },
    enabled: !!id && tabActive,
  });

export const useWorkshopEnrollments = (id: string, tabActive = true) =>
  useQuery({
    queryKey: ['workshop-enrollments', id],
    queryFn: async () => { const res: any = await apiClient.get(`/api/workshops/${id}/enrollments`); return res; },
    enabled: !!id && tabActive,
  });

export const useEnrollMembers = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (memberIds: string[]) => {
      const res: any = await apiClient.post(`/api/workshops/${workshopId}/enroll`, { memberIds });
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-enrollments', workshopId] }),
  });
};

export const useCreateChallenge = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/workshops/${workshopId}/challenges`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-challenges', workshopId] }),
  });
};

export const useUpdateChallenge = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/workshops/challenges/${id}`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-challenges', workshopId] }),
  });
};

export const useDeleteChallenge = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await apiClient.delete(`/api/workshops/challenges/${id}`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-challenges', workshopId] }),
  });
};

export const useCreateEpisode = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ challengeId, data }: any) => { const res: any = await apiClient.post(`/api/workshops/challenges/${challengeId}/episodes`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-challenges', workshopId] }),
  });
};

export const useUpdateEpisode = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/workshops/episodes/${id}`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-challenges', workshopId] }),
  });
};

export const useDeleteEpisode = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await apiClient.delete(`/api/workshops/episodes/${id}`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-challenges', workshopId] }),
  });
};

export const useCreateLiveCall = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/workshops/${workshopId}/live-calls`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-live-calls', workshopId] }),
  });
};

export const useUpdateLiveCall = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/workshops/live-calls/${id}`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-live-calls', workshopId] }),
  });
};

export const useDeleteLiveCall = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await apiClient.delete(`/api/workshops/live-calls/${id}`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-live-calls', workshopId] }),
  });
};

export const useCreateAssignment = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/workshops/${workshopId}/assignments`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-assignments', workshopId] }),
  });
};

export const useUpdateAssignment = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/workshops/assignments/${id}`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-assignments', workshopId] }),
  });
};

export const useDeleteAssignment = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await apiClient.delete(`/api/workshops/assignments/${id}`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-assignments', workshopId] }),
  });
};

export const useReplyQA = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ postId, replyText }: any) => { const res: any = await apiClient.post(`/api/workshops/qa/${postId}/reply`, { replyText }); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-qa', workshopId] }),
  });
};

export const useDeleteQAPost = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => { await apiClient.delete(`/api/workshops/qa/${postId}`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-qa', workshopId] }),
  });
};

export const useUpdateEnrollment = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ enrollmentId, status }: any) => {
      const res: any = await apiClient.put(`/api/workshops/${workshopId}/enrollments/${enrollmentId}`, { status });
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-enrollments', workshopId] }),
  });
};

export const useAddFlowItem = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/workshops/${workshopId}/flow`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-flow', workshopId] }),
  });
};

export const useUpdateFlowItem = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, data }: any) => { const res: any = await apiClient.put(`/api/workshops/${workshopId}/flow/${itemId}`, data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-flow', workshopId] }),
  });
};

export const useDeleteFlowItem = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (itemId: string) => { await apiClient.delete(`/api/workshops/${workshopId}/flow/${itemId}`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-flow', workshopId] }),
  });
};

export const useReorderFlowItems = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => { await apiClient.put(`/api/workshops/${workshopId}/flow/reorder`, { ids }); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-flow', workshopId] }),
  });
};

// ── HERO SLIDES ───────────────────────────────────────────────────────

export const useListHeroSlides = () =>
  useQuery({ queryKey: ['hero-slides'], queryFn: async () => { const res: any = await apiClient.get('/api/hero-slides'); return res; } });

export const useCreateHeroSlide = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/hero-slides', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['hero-slides'] }) });
};

export const useUpdateHeroSlide = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/hero-slides/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['hero-slides'] }) });
};

export const useDeleteHeroSlide = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/hero-slides/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['hero-slides'] }) });
};

export const useReorderHeroSlides = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (ids: string[]) => { await apiClient.put('/api/hero-slides/reorder', { ids }); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['hero-slides'] }) });
};

// ── CONTENT SECTIONS ─────────────────────────────────────────────────

export const useListContentSections = () =>
  useQuery({ queryKey: ['content-sections'], queryFn: async () => { const res: any = await apiClient.get('/api/content-sections'); return res; } });

export const useCreateContentSection = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/content-sections', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['content-sections'] }) });
};

export const useUpdateContentSection = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/content-sections/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['content-sections'] }) });
};

export const useDeleteContentSection = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/content-sections/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['content-sections'] }) });
};

export const useContentSectionItems = (sectionId: string) =>
  useQuery({ queryKey: ['content-items', sectionId], queryFn: async () => { const res: any = await apiClient.get(`/api/content-sections/${sectionId}/items`); return res; }, enabled: !!sectionId });

export const useCreateContentItem = (sectionId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/content-sections/${sectionId}/items`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['content-items', sectionId] }) });
};

export const useUpdateContentItem = (sectionId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/content-sections/items/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['content-items', sectionId] }) });
};

export const useDeleteContentItem = (sectionId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/content-sections/items/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['content-items', sectionId] }) });
};

export const useReorderContentSections = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (ids: string[]) => { await apiClient.put('/api/content-sections/reorder', { ids }); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['content-sections'] }) });
};

export const useReorderContentItems = (sectionId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (ids: string[]) => { await apiClient.put(`/api/content-sections/${sectionId}/items/reorder`, { ids }); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['content-items', sectionId] }) });
};

// ── TIERS ─────────────────────────────────────────────────────────────

export const useListTiers = () =>
  useQuery({ queryKey: ['tiers'], queryFn: async () => { const res: any = await apiClient.get('/api/tiers'); return res; } });

export const useCreateTier = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/tiers', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['tiers'] }) });
};

export const useUpdateTier = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/tiers/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['tiers'] }) });
};

export const useDeleteTier = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/tiers/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['tiers'] }) });
};

// ── DISPLAY BADGES ───────────────────────────────────────────────────

export const useListDisplayBadges = () =>
  useQuery({ queryKey: ['display-badges'], queryFn: async () => { const res: any = await apiClient.get('/api/display-badges'); return res; } });

export const useCreateDisplayBadge = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/display-badges', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['display-badges'] }) });
};

export const useUpdateDisplayBadge = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/display-badges/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['display-badges'] }) });
};

export const useDeleteDisplayBadge = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/display-badges/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['display-badges'] }) });
};

// ── PRODUCTS ─────────────────────────────────────────────────────────

export const useListProducts = () =>
  useQuery({ queryKey: ['products'], queryFn: async () => { const res: any = await apiClient.get('/api/products'); return res; } });

export const useCreateProduct = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/products', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }) });
};

export const useUpdateProduct = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/products/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }) });
};

export const useDeleteProduct = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/products/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }) });
};

// ── APP RESOURCES ─────────────────────────────────────────────────────

export const useListAppResources = (search?: string) =>
  useQuery({ queryKey: ['app-resources', search], queryFn: async () => { const res: any = await apiClient.get('/api/app-resources', { params: { search } }); return res; } });

export const useCreateAppResource = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/app-resources', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['app-resources'] }) });
};

export const useUpdateAppResource = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/app-resources/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['app-resources'] }) });
};

export const useDeleteAppResource = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/app-resources/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['app-resources'] }) });
};

// ── APP NOTIFICATIONS ─────────────────────────────────────────────────

export const useListAppNotifications = () =>
  useQuery({ queryKey: ['app-notifications'], queryFn: async () => { const res: any = await apiClient.get('/api/app-notifications'); return res; } });

export const useSendAppNotification = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/app-notifications', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['app-notifications'] }) });
};

export const useDeleteAppNotification = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/app-notifications/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['app-notifications'] }) });
};

// ── SITE CONFIG ───────────────────────────────────────────────────────

export const useGetSiteConfig = () =>
  useQuery({ queryKey: ['site-config'], queryFn: async () => { const res: any = await apiClient.get('/api/config/site'); return res; } });

export const useUpdateSiteConfig = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.put('/api/config/site', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['site-config'] }) });
};

// ── UI STRINGS ────────────────────────────────────────────────────────

export const useGetUiStrings = () =>
  useQuery({ queryKey: ['ui-strings'], queryFn: async () => { const res: any = await apiClient.get('/api/config/ui-strings'); return res; } });

export const useUpdateUiStrings = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.put('/api/config/ui-strings', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['ui-strings'] }) });
};

// ── NAV ITEMS ─────────────────────────────────────────────────────────

export const useListNavItems = () =>
  useQuery({ queryKey: ['nav-items'], queryFn: async () => { const res: any = await apiClient.get('/api/config/nav'); return res; } });

export const useCreateNavItem = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/config/nav', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['nav-items'] }) });
};

export const useUpdateNavItem = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/config/nav/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['nav-items'] }) });
};

export const useDeleteNavItem = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/config/nav/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['nav-items'] }) });
};

export const useReorderNavItems = () => {
  const qc = useQueryClient();
  // ids may include "section:<key>" tokens; the combined order is stored as
  // site_configs.nav_order, so the site-config query is refreshed too.
  return useMutation({ mutationFn: async (ids: string[]) => { await apiClient.put('/api/config/nav/reorder', { ids }); }, onSuccess: () => { qc.invalidateQueries({ queryKey: ['nav-items'] }); qc.invalidateQueries({ queryKey: ['site-config'] }); } });
};

// ── PRODUCTS PAGE CONFIG ──────────────────────────────────────────────

export const useGetProductsPageConfig = () =>
  useQuery({ queryKey: ['products-page-config'], queryFn: async () => { const res: any = await apiClient.get('/api/config/products-page'); return res; } });

export const useUpdateProductsPageConfig = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.put('/api/config/products-page', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['products-page-config'] }) });
};

// ── VOD COURSES ───────────────────────────────────────────────────────

export const useListVodCourses = (params: any = {}) =>
  useQuery({ queryKey: ['vod-courses', params], queryFn: async () => { const res: any = await apiClient.get('/api/courses', { params }); return res; } });

export const useCreateVodCourse = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/courses', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['vod-courses'] }) });
};

export const useUpdateVodCourse = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/courses/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['vod-courses'] }) });
};

export const useDeleteVodCourse = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/courses/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['vod-courses'] }) });
};

// ── COURSE EPISODES ───────────────────────────────────────────────────

export const useListCourseEpisodes = (courseId: string) =>
  useQuery({ queryKey: ['course-episodes', courseId], queryFn: async () => { const res: any = await apiClient.get(`/api/courses/${courseId}/episodes`); return res; }, enabled: !!courseId });

export const useCreateCourseEpisode = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/courses/${courseId}/episodes`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-episodes', courseId] }) });
};

export const useUpdateCourseEpisode = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ id, data }: any) => { const res: any = await apiClient.put(`/api/courses/episodes/${id}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-episodes', courseId] }) });
};

export const useDeleteCourseEpisode = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (id: string) => { await apiClient.delete(`/api/courses/episodes/${id}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-episodes', courseId] }) });
};

export const useReorderCourseEpisodes = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (ids: string[]) => { await apiClient.put(`/api/courses/${courseId}/episodes/reorder`, { ids }); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-episodes', courseId] }) });
};

// ── COURSE ACCESS & PAYMENTS (admin) ──────────────────────────────────

export const useListCourseAccess = (courseId: string) =>
  useQuery({ queryKey: ['course-access', courseId], queryFn: async () => { const res: any = await apiClient.get(`/api/courses/${courseId}/access`); return res; }, enabled: !!courseId });

export const useGrantCourseAccess = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/courses/${courseId}/grant-access`, data); return res.data; }, onSuccess: () => { qc.invalidateQueries({ queryKey: ['course-access', courseId] }); qc.invalidateQueries({ queryKey: ['vod-courses'] }); } });
};

export const useRevokeCourseAccess = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (accessId: string) => { await apiClient.delete(`/api/courses/${courseId}/access/${accessId}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-access', courseId] }) });
};

export const useCourseAnalyticsAdmin = (courseId: string) =>
  useQuery({ queryKey: ['course-analytics', courseId], queryFn: async () => { const res: any = await apiClient.get(`/api/courses/${courseId}/analytics`); return res; }, enabled: !!courseId });

export const useListCoursePayments = (params: any = {}) =>
  useQuery({ queryKey: ['course-payments', params], queryFn: async () => { const res: any = await apiClient.get('/api/courses/payments', { params }); return res; } });

export const useApproveCoursePayment = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (paymentId: string) => { await apiClient.post(`/api/courses/${courseId}/payments/${paymentId}/approve`); },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['course-payments'] });
      qc.invalidateQueries({ queryKey: ['course-access', courseId] });
    },
  });
};

export const useRefundCoursePayment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ courseId, paymentId }: { courseId: string; paymentId: string }) => {
      await apiClient.post(`/api/courses/${courseId}/payments/${paymentId}/refund`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['course-payments'] });
      qc.invalidateQueries({ queryKey: ['course-access'] });
    },
  });
};

// ── Per-member progression admin controls ─────────────────────────────
// Two mutations for the sequential-unlock feature. Both call
// backend endpoints under /api/courses/:id/members/:memberId/... —
// see backend/src/modules/courses/controller.ts.

/** Wipes every CourseEpisodeProgress row for (member, course) so the
 *  member restarts from lesson 1. Idempotent. */
export const useResetMemberCourseProgress = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (memberId: string) => {
      const res: any = await apiClient.post(
        `/api/courses/${courseId}/members/${memberId}/reset-progress`,
      );
      return res?.data ?? null;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['course-enrollments', courseId] });
      qc.invalidateQueries({ queryKey: ['member-progress'] });
    },
  });
};

/** Grants "all lessons unlocked" for the target member on this course
 *  by writing completed=true rows for every episode. Effectively an
 *  admin override of the sequential gate. */
export const useUnlockAllLessonsForMember = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (memberId: string) => {
      const res: any = await apiClient.post(
        `/api/courses/${courseId}/members/${memberId}/unlock-all`,
      );
      return res?.data ?? null;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['course-enrollments', courseId] });
      qc.invalidateQueries({ queryKey: ['member-progress'] });
    },
  });
};

// ── COURSE BADGES (admin) ─────────────────────────────────────────────

export const useListCourseBadges = (courseId: string) =>
  useQuery({ queryKey: ['course-badges', courseId], queryFn: async () => { const res: any = await apiClient.get(`/api/courses/${courseId}/badges`); return res; }, enabled: !!courseId });

export const useCreateCourseBadge = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/courses/${courseId}/badges`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-badges', courseId] }) });
};

export const useUpdateCourseBadge = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ badgeId, data }: { badgeId: string; data: any }) => { const res: any = await apiClient.put(`/api/courses/${courseId}/badges/${badgeId}`, data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-badges', courseId] }) });
};

export const useDeleteCourseBadge = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (badgeId: string) => { await apiClient.delete(`/api/courses/${courseId}/badges/${badgeId}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-badges', courseId] }) });
};

export const useAwardCourseBadge = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ badgeId, memberId }: { badgeId: string; memberId: string }) => { const res: any = await apiClient.post(`/api/courses/${courseId}/badges/${badgeId}/award`, { memberId }); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['course-badges', courseId] }) });
};

// ── MISSING WORKSHOP HOOKS ────────────────────────────────────────────

export const useDeleteEnrollment = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (enrollmentId: string) => { await apiClient.delete(`/api/workshops/${workshopId}/enrollments/${enrollmentId}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-enrollments', workshopId] }) });
};

export const useDeleteQAReply = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (replyId: string) => { await apiClient.delete(`/api/workshops/qa/replies/${replyId}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-qa', workshopId] }) });
};

export const useReorderChallengeEpisodes = (workshopId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async ({ challengeId, ids }: any) => { await apiClient.put(`/api/workshops/challenges/${challengeId}/episodes/reorder`, { ids }); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['workshop-challenges', workshopId] }) });
};

// ── MEMBER PROGRESS ───────────────────────────────────────────────────

export const useMemberProgress = (memberId: string) =>
  useQuery({ queryKey: ['member-progress', memberId], queryFn: async () => { const res: any = await apiClient.get(`/api/members/${memberId}/progress`); return res; }, enabled: !!memberId });

// ── ASSIGNMENT SUBMISSIONS ────────────────────────────────────────────

export const useListSubmissions = (assignmentId: string) =>
  useQuery({ queryKey: ['submissions', assignmentId], queryFn: async () => { const res: any = await apiClient.get(`/api/workshops/assignments/${assignmentId}/submissions`); return res; }, enabled: !!assignmentId });

// ── NOTIFICATION STATS ────────────────────────────────────────────────

export const useGetNotificationStats = (notifId: string) =>
  useQuery({ queryKey: ['notif-stats', notifId], queryFn: async () => { const res: any = await apiClient.get(`/api/app-notifications/${notifId}/stats`); return res; }, enabled: !!notifId });

// ── MEMBER BADGES ─────────────────────────────────────────────────────

export const useListAllBadges = () =>
  useQuery({ queryKey: ['all-badges'], queryFn: async () => { const res: any = await apiClient.get('/api/members/badges/all'); return res; } });

export const useListMemberBadges = (memberId: string) =>
  useQuery({ queryKey: ['member-badges', memberId], queryFn: async () => { const res: any = await apiClient.get(`/api/members/${memberId}/badges`); return res; }, enabled: !!memberId });

export const useAssignBadge = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (badgeId: string) => { const res: any = await apiClient.post(`/api/members/${memberId}/badges`, { badgeId }); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['member-badges', memberId] }) });
};

export const useRemoveBadge = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (badgeId: string) => { await apiClient.delete(`/api/members/${memberId}/badges/${badgeId}`); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['member-badges', memberId] }) });
};

// ── REORDER ───────────────────────────────────────────────────────────

export const useReorderAppResources = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (ids: string[]) => { await apiClient.put('/api/app-resources/reorder', { ids }); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['app-resources'] }) });
};

export const useReorderProducts = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (ids: string[]) => { await apiClient.put('/api/products/reorder', { ids }); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }) });
};

// ── RESOURCES PAGE CONFIG ─────────────────────────────────────────────

export const useGetResourcesPageConfig = () =>
  useQuery({ queryKey: ['resources-page-config'], queryFn: async () => { const res: any = await apiClient.get('/api/config/resources-page'); return res; } });

export const useUpdateResourcesPageConfig = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (data: any) => { const res: any = await apiClient.put('/api/config/resources-page', data); return res.data; }, onSuccess: () => qc.invalidateQueries({ queryKey: ['resources-page-config'] }) });
};

export const useListBatches = (params?: { status?: string }) =>
  useQuery({ queryKey: ['batches', params], queryFn: async () => { const res: any = await apiClient.get('/api/batches', { params }); return res; } });

export const useGetBatch = (id: string) =>
  useQuery({ queryKey: ['batch', id], queryFn: async () => { const res: any = await apiClient.get(`/api/batches/${id}`); return res; }, enabled: !!id });

export const useCreateBatch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => { const res: any = await apiClient.post('/api/batches', data); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['batches'] }),
  });
};

export const useUpdateBatch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: any) => { const res: any = await apiClient.put(`/api/batches/${id}`, data); return res.data; },
    onSuccess: (_: any, vars: any) => {
      qc.invalidateQueries({ queryKey: ['batches'] });
      qc.invalidateQueries({ queryKey: ['batch', vars.id] });
    },
  });
};

export const useDeleteBatch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { const res: any = await apiClient.delete(`/api/batches/${id}`); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['batches'] }),
  });
};

// ── BATCH PROGRAM (DAYS + PROGRESS) ──────────────────────────────────

export const useListBatchDays = (batchId: string) =>
  useQuery({
    queryKey: ['batch-days', batchId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/batches/${batchId}/days`); return res; },
    enabled: !!batchId,
    staleTime: 30_000,
  });

export const useGetBatchDayDetail = (batchId: string, dayNumber: number | null) =>
  useQuery({
    queryKey: ['batch-day-detail', batchId, dayNumber],
    queryFn: async () => { const res: any = await apiClient.get(`/api/batches/${batchId}/days/${dayNumber}`); return res; },
    enabled: !!batchId && dayNumber !== null,
    staleTime: 10_000,
  });

export const useUpsertBatchDay = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, dayNumber, ...data }: { batchId: string; dayNumber: number; title?: string; notes?: string; resourceUrl?: string; tasks?: any[]; category?: string }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/days/${dayNumber}`, data);
      return res.data;
    },
    onSuccess: (_: any, vars: any) => {
      qc.invalidateQueries({ queryKey: ['batch-days', vars.batchId] });
      qc.invalidateQueries({ queryKey: ['batch-day-detail', vars.batchId, vars.dayNumber] });
    },
  });
};

export const useGetBatchProgress = (
  batchId: string,
  params?: { page?: number; limit?: number; memberId?: string; status?: string; dayNumber?: number },
) =>
  useQuery({
    queryKey: ['batch-progress', batchId, params],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/batches/${batchId}/progress`, { params });
      return res;
    },
    enabled: !!batchId,
    staleTime: 15_000,
  });

export const useGetMemberProgress = (batchId: string, memberId: string | null) =>
  useQuery({
    queryKey: ['member-day-progress', batchId, memberId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/batches/${batchId}/progress/${memberId}`); return res; },
    enabled: !!batchId && !!memberId,
    staleTime: 10_000,
  });

export const useUpsertMemberProgress = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, memberId, dayNumber, ...data }: {
      batchId: string; memberId: string; dayNumber: number;
      isCompleted?: boolean; journalEntry?: string; journalFileUrl?: string; completedTaskIds?: string[];
    }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/progress/${memberId}/${dayNumber}`, data);
      return res.data;
    },
    onSuccess: (_: any, vars: any) => {
      qc.invalidateQueries({ queryKey: ['batch-progress', vars.batchId] });
      qc.invalidateQueries({ queryKey: ['member-day-progress', vars.batchId, vars.memberId] });
      qc.invalidateQueries({ queryKey: ['batch-day-detail', vars.batchId, vars.dayNumber] });
    },
  });
};

export const useApproveBatchDay = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, memberId, dayNumber, ...review }: { batchId: string; memberId: string; dayNumber: number; reviewNote?: string; reviewVoiceUrl?: string }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/progress/${memberId}/${dayNumber}/approve`, review);
      return res.data;
    },
    onSuccess: (_: any, vars: any) => {
      qc.invalidateQueries({ queryKey: ['batch-progress', vars.batchId] });
      qc.invalidateQueries({ queryKey: ['batch-pending', vars.batchId] });
      qc.invalidateQueries({ queryKey: ['member-day-progress', vars.batchId, vars.memberId] });
    },
  });
};

export const useRejectBatchDay = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, memberId, dayNumber, ...review }: { batchId: string; memberId: string; dayNumber: number; reviewNote?: string; reviewVoiceUrl?: string }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/progress/${memberId}/${dayNumber}/reject`, review);
      return res.data;
    },
    onSuccess: (_: any, vars: any) => {
      qc.invalidateQueries({ queryKey: ['batch-progress', vars.batchId] });
      qc.invalidateQueries({ queryKey: ['batch-pending', vars.batchId] });
      qc.invalidateQueries({ queryKey: ['member-day-progress', vars.batchId, vars.memberId] });
    },
  });
};

export const useGetBatchPending = (batchId: string) =>
  useQuery({
    queryKey: ['batch-pending', batchId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/batches/${batchId}/pending`); return res; },
    enabled: !!batchId,
    staleTime: 10_000,
  });

export const useListPrograms = () =>
  useQuery({
    queryKey: ['programs'],
    queryFn: async () => { const res: any = await apiClient.get('/api/batches/programs'); return res; },
    staleTime: 60_000,
  });

export const useCreateProgram = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string; description?: string; durationDays?: number; allowedModules?: string[] }) => {
      const res: any = await apiClient.post('/api/batches/programs', data);
      return res.data || res;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['programs'] }),
  });
};

export const useUpdateProgram = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: { name?: string; description?: string; durationDays?: number; allowedModules?: string[] } }) => {
      const res: any = await apiClient.put(`/api/batches/programs/${id}`, data);
      return res.data || res;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['programs'] }),
  });
};

export const useDeleteProgram = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/api/batches/programs/${id}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['programs'] }),
  });
};

export const useGetBatchMemberAttendance = (batchId: string, memberId: string | null) =>
  useQuery({
    queryKey: ['batch-attendance', batchId, memberId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/batches/${batchId}/attendance/${memberId}`); return res; },
    enabled: !!batchId && !!memberId,
    staleTime: 15_000,
  });

export const useUpsertBatchAttendance = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, memberId, dayNumber, status, notes }: { batchId: string; memberId: string; dayNumber: number; status: string; notes?: string }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/attendance/${memberId}/${dayNumber}`, { status, notes });
      return res.data;
    },
    onSuccess: (_: any, vars: any) => qc.invalidateQueries({ queryKey: ['batch-attendance', vars.batchId, vars.memberId] }),
  });
};

export const useGetBatchBreaks = (batchId: string) =>
  useQuery({
    queryKey: ['batch-breaks', batchId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/batches/${batchId}/breaks`); return res; },
    enabled: !!batchId,
    staleTime: 15_000,
  });

export const useApproveBreak = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, reqId }: { batchId: string; reqId: string }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/breaks/${reqId}/approve`);
      return res.data;
    },
    onSuccess: (_: any, vars: any) => qc.invalidateQueries({ queryKey: ['batch-breaks', vars.batchId] }),
  });
};

export const useRejectBreak = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, reqId, adminNote }: { batchId: string; reqId: string; adminNote?: string }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/breaks/${reqId}/reject`, { adminNote });
      return res.data;
    },
    onSuccess: (_: any, vars: any) => qc.invalidateQueries({ queryKey: ['batch-breaks', vars.batchId] }),
  });
};

export const useUpsertMemberBatchSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, memberId, extendedDays, notes }: { batchId: string; memberId: string; extendedDays: number; notes?: string }) => {
      const res: any = await apiClient.put(`/api/batches/${batchId}/members/${memberId}/settings`, { extendedDays, notes });
      return res.data;
    },
    onSuccess: (_: any, vars: any) => {
      qc.invalidateQueries({ queryKey: ['batch-progress', vars.batchId] });
      qc.invalidateQueries({ queryKey: ['member-day-progress', vars.batchId, vars.memberId] });
    },
  });
};

export const useBulkApproveBatchDays = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, items }: { batchId: string; items: Array<{ memberId: string; dayNumber: number }> }) => {
      const res: any = await apiClient.post(`/api/batches/${batchId}/pending/bulk-approve`, { items });
      return res.data;
    },
    onSuccess: (_: any, vars: any) => {
      qc.invalidateQueries({ queryKey: ['batch-pending', vars.batchId] });
      qc.invalidateQueries({ queryKey: ['batch-progress', vars.batchId] });
    },
  });
};

export const useBatchDayAnalytics = (batchId: string) =>
  useQuery({
    queryKey: ['batch-day-analytics', batchId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/batches/${batchId}/day-analytics`); return res; },
    enabled: !!batchId,
    staleTime: 5 * 60 * 1_000,
  });

export const useCloneBatch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name, startsAt }: { id: string; name: string; startsAt: string }) => {
      const res: any = await apiClient.post(`/api/batches/${id}/clone`, { name, startsAt });
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['batches'] }),
  });
};

export const useMarkBatchComplete = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { const res: any = await apiClient.post(`/api/batches/${id}/complete`); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['batches'] }),
  });
};

export const useArchiveBatch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { const res: any = await apiClient.post(`/api/batches/${id}/archive`); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['batches'] }),
  });
};

// ── MEMBER ENROLLMENTS ────────────────────────────────────────────────

export const useMemberEnrollments = (memberId: string) =>
  useQuery({ queryKey: ['member-enrollments', memberId], queryFn: async () => { const res: any = await apiClient.get(`/api/members/${memberId}/enrollments`); return res; }, enabled: !!memberId });

export const useEnrollMemberInWorkshop = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (workshopId: string) => { const res: any = await apiClient.post(`/api/members/${memberId}/enrollments`, { workshopId }); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['member-enrollments', memberId] }); qc.invalidateQueries({ queryKey: ['member-progress', memberId] }); },
  });
};

export const useRemoveMemberEnrollment = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (workshopId: string) => { await apiClient.delete(`/api/members/${memberId}/enrollments/${workshopId}`); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['member-enrollments', memberId] }); qc.invalidateQueries({ queryKey: ['member-progress', memberId] }); },
  });
};

// ── SECURITY LOGS ─────────────────────────────────────────────────────

export const useSecurityLogs = (params: { page?: number; limit?: number; eventType?: string; memberId?: string; search?: string } = {}) =>
  useQuery({
    queryKey: ['security-logs', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/security-logs', { params });
      return res;
    },
    staleTime: 30_000,
  });

export const useSecurityLogStats = () =>
  useQuery({
    queryKey: ['security-logs-stats'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/security-logs/stats');
      return res;
    },
    staleTime: 60_000,
  });

// ── ANALYTICS ─────────────────────────────────────────────────────────

export const useMemberWatchAnalytics = (memberId: string, page = 1) =>
  useQuery({
    queryKey: ['member-watch-analytics', memberId, page],
    queryFn: async () => { const res: any = await apiClient.get(`/api/members/${memberId}/watch-analytics`, { params: { page, limit: 25 } }); return res; },
    enabled: !!memberId,
    staleTime: 30_000,
  });

export const useMemberActivityTimeline = (memberId: string, page = 1) =>
  useQuery({
    queryKey: ['member-activity-timeline', memberId, page],
    queryFn: async () => { const res: any = await apiClient.get(`/api/members/${memberId}/activity-timeline`, { params: { page, limit: 30 } }); return res; },
    enabled: !!memberId,
    staleTime: 30_000,
  });

export const useAnalyticsOverview = () =>
  useQuery({
    queryKey: ['analytics-overview'],
    queryFn: async () => { const res: any = await apiClient.get('/api/members/analytics/overview'); return res; },
    staleTime: 60_000,
  });

export const useAtRiskMembers = (params: { inactiveDays?: number; completionThreshold?: number; page?: number; limit?: number } = {}) =>
  useQuery({
    queryKey: ['at-risk-members', params],
    queryFn: async () => { const res: any = await apiClient.get('/api/members/analytics/at-risk', { params }); return res; },
    staleTime: 60_000,
  });

export const useCompletionMatrix = (workshopId: string, page = 1) =>
  useQuery({
    queryKey: ['completion-matrix', workshopId, page],
    queryFn: async () => { const res: any = await apiClient.get(`/api/members/analytics/workshop/${workshopId}/matrix`, { params: { page, limit: 50 } }); return res; },
    enabled: !!workshopId,
    staleTime: 30_000,
  });

export const useAllAssignmentSubmissions = (params: { page?: number; limit?: number; reviewed?: string; workshopId?: string } = {}) =>
  useQuery({
    queryKey: ['assignment-submissions', params],
    queryFn: async () => { const res: any = await apiClient.get('/api/members/assignments', { params }); return res; },
    staleTime: 30_000,
  });

export const useReviewAssignment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ submissionId, reviewNote }: { submissionId: string; reviewNote?: string }) => {
      const res: any = await apiClient.patch(`/api/members/assignments/${submissionId}/review`, { reviewNote });
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assignment-submissions'] }),
  });
};

export const useGetLiveCallHostToken = () =>
  useMutation({
    mutationFn: async (liveCallId: string) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${liveCallId}/host-token`);
      return res.data as { token: string; wsUrl: string; roomName: string };
    },
  });

export const useEndLiveCall = () =>
  useMutation({
    mutationFn: async (liveCallId: string) => {
      await apiClient.post(`/api/workshops/live-calls/${liveCallId}/end`);
    },
  });

export const useLiveCallAdminStatus = (liveCallId: string, enabled = true) =>
  useQuery({
    queryKey: ['live-call-status', liveCallId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${liveCallId}/status`);
      return res.data as { isLive: boolean; participantCount: number; startedAt: string | null; endedAt: string | null };
    },
    enabled: !!liveCallId && enabled,
    refetchInterval: 10_000,
    staleTime: 8_000,
  });

// ── Host Controls ──────────────────────────────────────────────────────────────

export const useMuteParticipant = () =>
  useMutation({
    mutationFn: async ({ liveCallId, identity, trackSid, muted = true }: { liveCallId: string; identity: string; trackSid: string; muted?: boolean }) => {
      await apiClient.post(`/api/workshops/live-calls/${liveCallId}/participants/${identity}/mute`, { trackSid, muted });
    },
  });

export const useRemoveParticipant = () =>
  useMutation({
    mutationFn: async ({ liveCallId, identity }: { liveCallId: string; identity: string }) => {
      await apiClient.delete(`/api/workshops/live-calls/${liveCallId}/participants/${identity}`);
    },
  });

export const useMuteAll = () =>
  useMutation({
    mutationFn: async (liveCallId: string) => {
      await apiClient.post(`/api/workshops/live-calls/${liveCallId}/mute-all`);
    },
  });

export const useLockRoom = () =>
  useMutation({
    mutationFn: async ({ liveCallId, locked }: { liveCallId: string; locked: boolean }) => {
      await apiClient.post(`/api/workshops/live-calls/${liveCallId}/lock`, { locked });
    },
  });

export const useAdmitParticipant = () =>
  useMutation({
    mutationFn: async ({ liveCallId, memberId }: { liveCallId: string; memberId: string }) => {
      await apiClient.post(`/api/workshops/live-calls/${liveCallId}/admit`, { memberId });
    },
  });

// ── Recording ─────────────────────────────────────────────────────────────────

export const useStartRecording = () =>
  useMutation({
    mutationFn: async (liveCallId: string) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${liveCallId}/recording/start`);
      return res.data as { egressId: string };
    },
  });

export const useStopRecording = () =>
  useMutation({
    mutationFn: async (liveCallId: string) => {
      await apiClient.post(`/api/workshops/live-calls/${liveCallId}/recording/stop`);
    },
  });

// ── Polls (admin) ─────────────────────────────────────────────────────────────

export const useGetAdminPolls = (liveCallId: string, enabled = true) =>
  useQuery({
    queryKey: ['admin-polls', liveCallId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${liveCallId}/polls`);
      return res.data as Array<{ id: string; question: string; isActive: boolean; options: Array<{ id: string; optionText: string; _count: { votes: number } }> }>;
    },
    enabled: !!liveCallId && enabled,
    refetchInterval: 8_000,
  });

export const useCreatePoll = () =>
  useMutation({
    mutationFn: async ({ liveCallId, question, options }: { liveCallId: string; question: string; options: string[] }) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${liveCallId}/polls`, { question, options });
      return res.data;
    },
  });

export const useClosePoll = () =>
  useMutation({
    mutationFn: async (pollId: string) => {
      await apiClient.post(`/api/workshops/polls/${pollId}/close`);
    },
  });

// ── Attendance ────────────────────────────────────────────────────────────────

export const useGetAttendance = (liveCallId: string, enabled = true) =>
  useQuery({
    queryKey: ['attendance', liveCallId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${liveCallId}/attendance`);
      return res.data as Array<{ id: string; identity: string; joinedAt: string; leftAt: string | null; durationSec: number | null; member: { firstName: string; lastName: string; email: string; memberId: string } | null }>;
    },
    enabled: !!liveCallId && enabled,
  });

// ── Reminders ─────────────────────────────────────────────────────────────────

export const useSendReminders = () =>
  useMutation({
    mutationFn: async (liveCallId: string) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${liveCallId}/reminders`);
      return res.data as { emailsSent: number; smsSent: number; notified: number };
    },
  });

// ── PRODUCT INQUIRIES ─────────────────────────────────────────────────────────

export const useListProductInquiries = (params: { status?: string; page?: number; limit?: number } = {}) =>
  useQuery({
    queryKey: ['product-inquiries', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/products/inquiries', { params });
      return res;
    },
    staleTime: 30_000,
  });

export const useUpdateInquiryStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const res: any = await apiClient.patch(`/api/products/inquiries/${id}`, { status });
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['product-inquiries'] }),
  });
};

export const useSyncEpisodeDurations = () =>
  useMutation({
    mutationFn: async () => {
      const res: any = await apiClient.post('/api/workshops/sync-durations');
      return res.data as { total: number; updated: number };
    },
  });

// ── Pre-Session Resources (admin) ─────────────────────────────────────────────

export type LiveCallResource = { id: string; liveCallId: string; title: string; url: string; type: string; order: number };

export const useListLiveCallResources = (lcid: string, enabled = true) =>
  useQuery({
    queryKey: ['live-call-resources', lcid],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${lcid}/resources`);
      return res.data as LiveCallResource[];
    },
    enabled: !!lcid && enabled,
  });

export const useCreateLiveCallResource = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, title, url, type }: { lcid: string; title: string; url: string; type: string }) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${lcid}/resources`, { title, url, type });
      return res.data as LiveCallResource;
    },
    onSuccess: (_d, { lcid }) => qc.invalidateQueries({ queryKey: ['live-call-resources', lcid] }),
  });
};

export const useUpdateLiveCallResource = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, rid, ...fields }: { lcid: string; rid: string; title?: string; url?: string; type?: string }) => {
      const res: any = await apiClient.put(`/api/workshops/live-calls/${lcid}/resources/${rid}`, fields);
      return res.data as LiveCallResource;
    },
    onSuccess: (_d, { lcid }) => qc.invalidateQueries({ queryKey: ['live-call-resources', lcid] }),
  });
};

export const useDeleteLiveCallResource = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, rid }: { lcid: string; rid: string }) => {
      await apiClient.delete(`/api/workshops/live-calls/${lcid}/resources/${rid}`);
    },
    onSuccess: (_d, { lcid }) => qc.invalidateQueries({ queryKey: ['live-call-resources', lcid] }),
  });
};

export const useReorderLiveCallResources = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, ids }: { lcid: string; ids: string[] }) => {
      await apiClient.put(`/api/workshops/live-calls/${lcid}/resources/reorder`, { ids });
    },
    onSuccess: (_d, { lcid }) => qc.invalidateQueries({ queryKey: ['live-call-resources', lcid] }),
  });
};

// ── Live Call RSVPs ────────────────────────────────────────────────────────────

export const useLiveCallRsvps = (lcid: string, enabled = true) =>
  useQuery({
    queryKey: ['live-call-rsvps', lcid],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${lcid}/rsvps`);
      return res.data as {
        confirmed: number;
        declined: number;
        members: Array<{ id: string; status: string; confirmedAt: string; member: { id: string; firstName: string; lastName: string; email: string; memberId: string } }>;
      };
    },
    enabled: !!lcid && enabled,
  });

// ── Live Call Analytics ────────────────────────────────────────────────────────

export const useLiveCallAnalytics = (lcid: string, enabled = true) =>
  useQuery({
    queryKey: ['live-call-analytics', lcid],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${lcid}/analytics`);
      return res.data as {
        totalAttendees: number;
        avgStaySeconds: number;
        sessionDurationSeconds: number | null;
        pollParticipation: number;
        polls: Array<{ question: string; totalVotes: number; options: Array<{ text: string; votes: number }> }>;
      };
    },
    enabled: !!lcid && enabled,
  });

// ── AI Summary ─────────────────────────────────────────────────────────────────

export const useSummarizeLiveCall = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lcid: string) => {
      await apiClient.post(`/api/workshops/live-calls/${lcid}/summarize`);
    },
    onSuccess: (_data, lcid) => qc.invalidateQueries({ queryKey: ['live-calls', lcid] }),
  });
};

// ── Live Call Q&A (admin) ─────────────────────────────────────────────────────

export const useGetAdminLiveCallQuestions = (lcid: string, enabled = true) =>
  useQuery({
    queryKey: ['admin-live-call-questions', lcid],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${lcid}/questions`);
      return (res.data ?? []) as Array<{
        id: string; question: string; isAnswered: boolean; isHidden: boolean;
        answeredAt: string | null; submittedAt: string;
        member: { id: string; firstName: string | null; lastName: string | null; memberId: string };
      }>;
    },
    enabled: !!lcid && enabled,
  });

export const useUpdateLiveCallQuestion = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, qid, isAnswered, isHidden }: { lcid: string; qid: string; isAnswered?: boolean; isHidden?: boolean }) => {
      const res: any = await apiClient.put(`/api/workshops/live-calls/${lcid}/questions/${qid}`, { isAnswered, isHidden });
      return res.data;
    },
    onSuccess: (_data, { lcid }) => qc.invalidateQueries({ queryKey: ['admin-live-call-questions', lcid] }),
  });
};

// ── Recording Chapters (admin) ────────────────────────────────────────────────

export type RecordingChapter = { id: string; liveCallId: string; label: string; timestampSeconds: number; order: number };

export const useGetChapters = (lcid: string, enabled = true) =>
  useQuery({
    queryKey: ['recording-chapters', lcid],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${lcid}/chapters`);
      return (res.data ?? []) as RecordingChapter[];
    },
    enabled: !!lcid && enabled,
  });

export const useCreateChapter = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, label, timestampSeconds }: { lcid: string; label: string; timestampSeconds: number }) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${lcid}/chapters`, { label, timestampSeconds });
      return res.data as RecordingChapter;
    },
    onSuccess: (_data, { lcid }) => qc.invalidateQueries({ queryKey: ['recording-chapters', lcid] }),
  });
};

export const useDeleteChapter = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, chapterId }: { lcid: string; chapterId: string }) => {
      await apiClient.delete(`/api/workshops/live-calls/${lcid}/chapters/${chapterId}`);
    },
    onSuccess: (_data, { lcid }) => qc.invalidateQueries({ queryKey: ['recording-chapters', lcid] }),
  });
};

export const useReorderChapters = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, ids }: { lcid: string; ids: string[] }) => {
      await apiClient.put(`/api/workshops/live-calls/${lcid}/chapters/reorder`, { ids });
    },
    onSuccess: (_data, { lcid }) => qc.invalidateQueries({ queryKey: ['recording-chapters', lcid] }),
  });
};

// ── Live Call Feedback (admin) ────────────────────────────────────────────────

export const useGetLiveCallFeedbackAdmin = (lcid: string, enabled = true) =>
  useQuery({
    queryKey: ['live-call-feedback-admin', lcid],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${lcid}/feedback`);
      return res.data as {
        avgRating: number; totalResponses: number;
        breakdown: Record<string, number>;
        comments: Array<{ memberName: string; comment: string | null; rating: number; submittedAt: string }>;
      };
    },
    enabled: !!lcid && enabled,
  });

// ── Co-host Promotion ─────────────────────────────────────────────────────────

export const usePromoteCoHost = () =>
  useMutation({
    mutationFn: async ({ lcid, memberId }: { lcid: string; memberId: string }) => {
      await apiClient.post(`/api/workshops/live-calls/${lcid}/co-host/${memberId}`);
    },
  });

// ── Attendance Certificates ───────────────────────────────────────────────────

export const useGenerateCertificates = () =>
  useMutation({
    mutationFn: async ({ lcid, minAttendancePercent }: { lcid: string; minAttendancePercent: number }) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${lcid}/certificates/generate`, { minAttendancePercent });
      return res.data as { generated: number; errors: number };
    },
  });

// ── Breakout Rooms ────────────────────────────────────────────────────────────

export const useGetBreakoutRooms = (lcid: string, enabled = true) =>
  useQuery({
    queryKey: ['breakout-rooms', lcid],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/live-calls/${lcid}/breakout-rooms`);
      return (res.data ?? []) as Array<{ id: string; liveCallId: string; name: string; roomName: string; isActive: boolean; createdAt: string }>;
    },
    enabled: !!lcid && enabled,
  });

export const useCreateBreakoutRooms = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, count, names }: { lcid: string; count: number; names?: string[] }) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${lcid}/breakout-rooms`, { count, names });
      return res.data;
    },
    onSuccess: (_d, { lcid }) => qc.invalidateQueries({ queryKey: ['breakout-rooms', lcid] }),
  });
};

export const useAssignToBreakout = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, brid, identity }: { lcid: string; brid: string; identity: string }) => {
      const res: any = await apiClient.post(`/api/workshops/live-calls/${lcid}/breakout-rooms/${brid}/assign`, { identity });
      return res.data;
    },
    onSuccess: (_d, { lcid }) => qc.invalidateQueries({ queryKey: ['breakout-rooms', lcid] }),
  });
};

export const useRecallAll = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lcid: string) => {
      await apiClient.post(`/api/workshops/live-calls/${lcid}/breakout-rooms/recall-all`);
    },
    onSuccess: (_d, lcid) => qc.invalidateQueries({ queryKey: ['breakout-rooms', lcid] }),
  });
};

export const useDeleteBreakoutRoom = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lcid, brid }: { lcid: string; brid: string }) => {
      await apiClient.delete(`/api/workshops/live-calls/${lcid}/breakout-rooms/${brid}`);
    },
    onSuccess: (_d, { lcid }) => qc.invalidateQueries({ queryKey: ['breakout-rooms', lcid] }),
  });
};

// ── Live Call Templates ───────────────────────────────────────────────────────

export interface LiveCallTemplate {
  id: string;
  workshopId: string;
  title: string;
  label: string;
  labelColor: string;
  recurrence: string;
  dayOfWeek: number;
  timeHour: number;
  timeMinute: number;
  durationMinutes: number;
  liveUrlUnlocksMinutesBefore: number;
  facilitatorName: string | null;
  stayTunedMessage: string;
  stayTunedColor: string;
  isActive: boolean;
  lastGeneratedAt: string | null;
  weeksAhead: number;
  createdAt: string;
}

export const useListLiveCallTemplates = (workshopId: string, enabled = true) =>
  useQuery({
    queryKey: ['live-call-templates', workshopId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/workshops/${workshopId}/live-call-templates`);
      return (res.data ?? []) as LiveCallTemplate[];
    },
    enabled: !!workshopId && enabled,
  });

export const useCreateLiveCallTemplate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ workshopId, ...body }: Partial<LiveCallTemplate> & { workshopId: string }) => {
      const res: any = await apiClient.post(`/api/workshops/${workshopId}/live-call-templates`, body);
      return res.data as LiveCallTemplate;
    },
    onSuccess: (_d, { workshopId }) => qc.invalidateQueries({ queryKey: ['live-call-templates', workshopId] }),
  });
};

export const useUpdateLiveCallTemplate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tid, workshopId, ...body }: Partial<LiveCallTemplate> & { tid: string; workshopId: string }) => {
      const res: any = await apiClient.put(`/api/workshops/live-call-templates/${tid}`, body);
      return res.data as LiveCallTemplate;
    },
    onSuccess: (_d, { workshopId }) => qc.invalidateQueries({ queryKey: ['live-call-templates', workshopId] }),
  });
};

export const useDeleteLiveCallTemplate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tid, workshopId }: { tid: string; workshopId: string }) => {
      await apiClient.delete(`/api/workshops/live-call-templates/${tid}`);
    },
    onSuccess: (_d, { workshopId }) => qc.invalidateQueries({ queryKey: ['live-call-templates', workshopId] }),
  });
};

export const useGenerateNow = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tid, workshopId }: { tid: string; workshopId: string }) => {
      const res: any = await apiClient.post(`/api/workshops/live-call-templates/${tid}/generate-now`);
      return res.data as { created: number };
    },
    onSuccess: (_d, { workshopId }) => {
      qc.invalidateQueries({ queryKey: ['live-call-templates', workshopId] });
      qc.invalidateQueries({ queryKey: ['workshop-live-calls'] });
    },
  });
};

export const useCourseLeaderboardAdmin = (courseId: string, limit = 20) =>
  useQuery({
    queryKey: ['course-leaderboard', courseId, limit],
    queryFn: async () => { const res: any = await apiClient.get(`/api/courses/${courseId}/leaderboard`, { params: { limit } }); return res; },
    enabled: !!courseId,
    staleTime: 60_000,
  });

// ── Admin Notifications ───────────────────────────────────────────────────────

export const useAdminNotifications = (page = 1, limit = 30) =>
  useQuery({
    queryKey: ['admin-notifications', page, limit],
    queryFn: async () => { const res: any = await apiClient.get('/api/admin-notifications', { params: { page, limit } }); return res; },
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

export const useAdminUnreadCount = () =>
  useQuery({
    queryKey: ['admin-notifications-unread'],
    queryFn: async () => { const res: any = await apiClient.get('/api/admin-notifications/unread-count'); return (res?.data?.count ?? 0) as number; },
    staleTime: 0,
    refetchInterval: 30_000,
  });

export const useMarkAdminNotificationRead = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await apiClient.put(`/api/admin-notifications/${id}/read`); },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-notifications'] });
      qc.invalidateQueries({ queryKey: ['admin-notifications-unread'] });
    },
  });
};

export const useMarkAllAdminNotificationsRead = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => { await apiClient.put('/api/admin-notifications/read-all'); },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-notifications'] });
      qc.invalidateQueries({ queryKey: ['admin-notifications-unread'] });
    },
  });
};

// ── Ad Campaigns (TBT_ADS_SPECKIT.md §8.1) ────────────────────────────────────
//
// Client routes live at /api/ads/* and are optional-auth; everything below is
// the ADMIN scope at /api/ads/admin/* behind Clerk. Getting the prefix wrong is
// the easiest mistake here — it 401s rather than 404s, which reads like an auth
// bug instead of a wrong path.

const ADS_ADMIN = '/api/ads/admin';

export type AdCampaignStatus =
  | 'draft' | 'scheduled' | 'active' | 'paused' | 'completed' | 'archived';

export interface AdCampaignListParams {
  page?: number;
  limit?: number;
  status?: AdCampaignStatus;
  mediaType?: 'image' | 'video';
  platform?: 'web' | 'mobile';
  placement?: string;
  triggerType?: string;
  search?: string;
  startFrom?: string;
  startTo?: string;
  includeDeleted?: boolean;
}

export const useListAdCampaigns = (params: AdCampaignListParams = {}) =>
  useQuery({
    queryKey: ['ad-campaigns', params],
    queryFn: async () => {
      const res: any = await apiClient.get(`${ADS_ADMIN}/campaigns`, { params });
      return res;
    },
  });

export const useGetAdCampaign = (id: string) =>
  useQuery({
    queryKey: ['ad-campaign', id],
    queryFn: async () => {
      const res: any = await apiClient.get(`${ADS_ADMIN}/campaigns/${id}`);
      return res;
    },
    enabled: !!id,
  });

export const useCreateAdCampaign = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: any) => {
      const res: any = await apiClient.post(`${ADS_ADMIN}/campaigns`, body);
      return res;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ad-campaigns'] }); },
  });
};

export const useUpdateAdCampaign = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: any) => {
      const res: any = await apiClient.put(`${ADS_ADMIN}/campaigns/${id}`, body);
      return res;
    },
    onSuccess: (_res, vars: any) => {
      qc.invalidateQueries({ queryKey: ['ad-campaigns'] });
      qc.invalidateQueries({ queryKey: ['ad-campaign', vars.id] });
    },
  });
};

/**
 * Status is its own endpoint, not part of the update payload — the backend
 * runs the activation gate here and rejects an incoherent campaign going live.
 * A failed activation returns NOT_ACTIVATABLE with the specific reason; surface
 * `error.message` rather than a generic toast.
 */
export const useUpdateAdCampaignStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: AdCampaignStatus }) => {
      const res: any = await apiClient.patch(`${ADS_ADMIN}/campaigns/${id}/status`, { status });
      return res;
    },
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['ad-campaigns'] });
      qc.invalidateQueries({ queryKey: ['ad-campaign', vars.id] });
    },
  });
};

export const useDuplicateAdCampaign = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res: any = await apiClient.post(`${ADS_ADMIN}/campaigns/${id}/duplicate`);
      return res;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ad-campaigns'] }); },
  });
};

/** Soft delete by default; `hard: true` also reaps the Bunny creative when no
 *  other campaign still references it. */
export const useDeleteAdCampaign = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, hard }: { id: string; hard?: boolean }) => {
      const res: any = await apiClient.delete(`${ADS_ADMIN}/campaigns/${id}`, {
        params: hard ? { hard: 'true' } : undefined,
      });
      return res;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ad-campaigns'] }); },
  });
};

export const useAdCampaignAnalytics = (id: string, range?: { from?: string; to?: string }) =>
  useQuery({
    queryKey: ['ad-campaign-analytics', id, range],
    queryFn: async () => {
      const res: any = await apiClient.get(`${ADS_ADMIN}/campaigns/${id}/analytics`, { params: range });
      return res;
    },
    enabled: !!id,
  });

export const useAdAnalyticsOverview = (range?: { from?: string; to?: string }) =>
  useQuery({
    queryKey: ['ad-analytics-overview', range],
    queryFn: async () => {
      const res: any = await apiClient.get(`${ADS_ADMIN}/analytics/overview`, { params: range });
      return res;
    },
  });

// ── Batch reports (weekly/monthly WhatsApp delivery) ──────────────────

export const useReportDeliveryHistory = (params: { page?: number; limit?: number; reportType?: string; status?: string; memberId?: string } = {}) =>
  useQuery({
    queryKey: ['batch-report-history', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/batches/reports/history', { params });
      return res;
    },
    staleTime: 30_000,
  });

export const usePreviewBatchReport = () =>
  useMutation({
    mutationFn: async (data: { memberId: string; reportType: 'weekly' | 'monthly' }) => {
      const res: any = await apiClient.post('/api/batches/reports/preview', data);
      return res.data;
    },
  });

export const useSendTestBatchReport = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { memberId: string; reportType: 'weekly' | 'monthly'; force?: boolean }) => {
      const res: any = await apiClient.post('/api/batches/reports/send-test', data);
      return res.data;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['batch-report-history'] }); },
  });
};

// ── Weekly Course Reports & Feedback ────────────────────────────────────

export const useListCourseWeeklyReports = (params: { page?: number; limit?: number; memberId?: string; courseId?: string; week?: number; status?: string } = {}) =>
  useQuery({
    queryKey: ['course-weekly-reports', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/course-reports/admin/reports', { params });
      return res;
    },
    staleTime: 30_000,
  });

export const useCreateOrSendCourseReport = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { memberId: string; courseId: string; remarks?: string | null; force?: boolean }) => {
      const res: any = await apiClient.post('/api/course-reports/admin/reports/send', data);
      return res.data;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['course-weekly-reports'] }); },
  });
};

export const useUpdateCourseReportRemarks = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, remarks }: { id: string; remarks: string | null }) => {
      const res: any = await apiClient.patch(`/api/course-reports/admin/reports/${id}/remarks`, { remarks });
      return res.data;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['course-weekly-reports'] }); },
  });
};

export const useListCourseWeeklyFeedback = (params: { page?: number; limit?: number; memberId?: string; courseId?: string; week?: number; status?: string } = {}) =>
  useQuery({
    queryKey: ['course-weekly-feedback', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/course-reports/admin/feedback', { params });
      return res;
    },
    staleTime: 30_000,
  });

export const useUpdateCourseFeedbackStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'new' | 'reviewed' }) => {
      const res: any = await apiClient.patch(`/api/course-reports/admin/feedback/${id}/status`, { status });
      return res.data;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['course-weekly-feedback'] }); },
  });
};

/** One weekly report, full detail (lesson titles, remarks, delivery). */
export const useGetCourseWeeklyReport = (id: string | null) =>
  useQuery({
    queryKey: ['course-weekly-reports', 'detail', id],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/course-reports/admin/reports/${id}`);
      return res.data;
    },
    enabled: !!id,
    staleTime: 30_000,
  });

/** One member weekly report (feedback) submission, full text. */
export const useGetCourseWeeklyFeedback = (id: string | null) =>
  useQuery({
    queryKey: ['course-weekly-feedback', 'detail', id],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/course-reports/admin/feedback/${id}`);
      return res.data;
    },
    enabled: !!id,
    staleTime: 30_000,
  });

// ── Course video (episode) feedback — member → admin per-video feedback ──

export const useListCourseEpisodeFeedback = (params: { page?: number; limit?: number; memberId?: string; courseId?: string; episodeId?: string; status?: string } = {}) =>
  useQuery({
    queryKey: ['course-episode-feedback', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/course-reports/admin/episode-feedback', { params });
      return res;
    },
    staleTime: 30_000,
  });

export const useUpdateCourseEpisodeFeedbackStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'new' | 'reviewed' }) => {
      const res: any = await apiClient.patch(`/api/course-reports/admin/episode-feedback/${id}/status`, { status });
      return res.data;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['course-episode-feedback'] }); },
  });
};

// ── Episode Resources & Tasks ──────────────────────────────────────────

export const useListEpisodeResources = (episodeId: string) =>
  useQuery({
    queryKey: ['episode-resources', episodeId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/courses/episodes/${episodeId}/resources`); return res; },
    enabled: !!episodeId,
  });

export const useCreateEpisodeResource = (episodeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/courses/episodes/${episodeId}/resources`, data); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-resources', episodeId] }); },
  });
};

export const useUpdateEpisodeResource = (episodeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => { const res: any = await apiClient.put(`/api/courses/episodes/${episodeId}/resources/${id}`, data); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-resources', episodeId] }); },
  });
};

export const useDeleteEpisodeResource = (episodeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { const res: any = await apiClient.delete(`/api/courses/episodes/${episodeId}/resources/${id}`); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-resources', episodeId] }); },
  });
};

export const useReorderEpisodeResources = (episodeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => { const res: any = await apiClient.put(`/api/courses/episodes/${episodeId}/resources/reorder`, { ids }); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-resources', episodeId] }); },
  });
};

export const useListEpisodeTasks = (episodeId: string) =>
  useQuery({
    queryKey: ['episode-tasks', episodeId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/courses/episodes/${episodeId}/tasks`); return res; },
    enabled: !!episodeId,
  });

export const useCreateEpisodeTask = (episodeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => { const res: any = await apiClient.post(`/api/courses/episodes/${episodeId}/tasks`, data); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-tasks', episodeId] }); },
  });
};

export const useUpdateEpisodeTask = (episodeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => { const res: any = await apiClient.put(`/api/courses/episodes/${episodeId}/tasks/${id}`, data); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-tasks', episodeId] }); },
  });
};

export const useDeleteEpisodeTask = (episodeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { const res: any = await apiClient.delete(`/api/courses/episodes/${episodeId}/tasks/${id}`); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-tasks', episodeId] }); },
  });
};

export const useReorderEpisodeTasks = (episodeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => { const res: any = await apiClient.put(`/api/courses/episodes/${episodeId}/tasks/reorder`, { ids }); return res.data; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-tasks', episodeId] }); },
  });
};

// ── EPISODE TASK SUBMISSIONS (admin) ──────────────────────────────────

export const useListEpisodeTaskSubmissions = (episodeId: string, taskId: string | null) =>
  useQuery({
    queryKey: ['episode-task-submissions', episodeId, taskId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/courses/episodes/${episodeId}/tasks/${taskId}/submissions`); return res; },
    enabled: !!episodeId && !!taskId,
    staleTime: 30 * 1000,
  });

export const useReviewEpisodeTaskSubmission = (episodeId: string, taskId: string | null) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...review }: { id: string; status: string; feedback?: string; feedbackVoiceUrl?: string }) => {
      const res: any = await apiClient.put(`/api/courses/episodes/${episodeId}/tasks/${taskId}/submissions/${id}/review`, review);
      return res.data;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['episode-task-submissions', episodeId, taskId] }); },
  });
};

// ── MG-01: SUPPORT ENTITLEMENTS (admin) ──────────────────────────────

export const useGetPlanEntitlements = () =>
  useQuery({
    queryKey: ['plan-entitlements'],
    queryFn: async () => { const res: any = await apiClient.get('/api/support-entitlements'); return res; },
    staleTime: 60_000,
  });

export const useUpdatePlanEntitlement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ plan, data }: { plan: string; data: { techSupportDays: number; adSupportDays: number; groupCallCount: number; callCreditCount: number; oneToOneEnabled: boolean; salesCallCount?: number; contentCallCount?: number } }) => {
      const res: any = await apiClient.put(`/api/support-entitlements/${plan}`, data);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['plan-entitlements'] }),
  });
};

export const useListSupportUsage = (params: { memberId?: string; type?: string; page?: number; limit?: number } = {}) =>
  useQuery({
    queryKey: ['support-usage', params],
    queryFn: async () => { const res: any = await apiClient.get('/api/support-entitlements/usage', { params }); return res; },
    staleTime: 30_000,
  });

export const useRecordSupportUsage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { memberId: string; type: string; batchId?: string; notes?: string }) => {
      const res: any = await apiClient.post('/api/support-entitlements/usage', data);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support-usage'] }),
  });
};

export const useDeleteSupportUsage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { const res: any = await apiClient.delete(`/api/support-entitlements/usage/${id}`); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support-usage'] }),
  });
};

// ── VIDEO FEEDBACK (admin) ─────────────────────────────────────────────

export const useVideoFeedbackQuestions = (episodeId: string, episodeType = 'course') =>
  useQuery({
    queryKey: ['vf-questions', episodeId, episodeType],
    queryFn: async () => { const res: any = await apiClient.get(`/api/video-feedback/admin/episodes/${episodeId}/questions`, { params: { episodeType } }); return res; },
    enabled: !!episodeId,
  });

export const useCreateVideoFeedbackQuestion = (episodeId: string, episodeType = 'course') => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { questionText: string; questionType: string; sortOrder?: number }) => {
      const res: any = await apiClient.post(`/api/video-feedback/admin/episodes/${episodeId}/questions`, { ...data, episodeType });
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vf-questions', episodeId, episodeType] }),
  });
};

export const useUpdateVideoFeedbackQuestion = (episodeId: string, episodeType = 'course') => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ questionId, ...data }: { questionId: string; questionText?: string; questionType?: string; sortOrder?: number; isActive?: boolean }) => {
      const res: any = await apiClient.put(`/api/video-feedback/admin/questions/${questionId}`, data);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vf-questions', episodeId, episodeType] }),
  });
};

export const useDeleteVideoFeedbackQuestion = (episodeId: string, episodeType = 'course') => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (questionId: string) => { await apiClient.delete(`/api/video-feedback/admin/questions/${questionId}`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vf-questions', episodeId, episodeType] }),
  });
};

export const useReorderVideoFeedbackQuestions = (episodeId: string, episodeType = 'course') => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => { const res: any = await apiClient.put(`/api/video-feedback/admin/episodes/${episodeId}/questions/reorder`, { ids }); return res.data; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vf-questions', episodeId, episodeType] }),
  });
};

export const useVideoFeedbackResponses = (episodeId: string, episodeType = 'course') =>
  useQuery({
    queryKey: ['vf-responses', episodeId, episodeType],
    queryFn: async () => { const res: any = await apiClient.get(`/api/video-feedback/admin/episodes/${episodeId}/responses`, { params: { episodeType } }); return res; },
    enabled: !!episodeId,
  });

// ── COURSE SECTIONS ───────────────────────────────────────────────────

export const useListCourseSections = (courseId: string) =>
  useQuery({
    queryKey: ['course-sections', courseId],
    queryFn: async () => { const res: any = await apiClient.get(`/api/courses/${courseId}/sections`); return res?.data ?? []; },
    enabled: !!courseId,
  });

export const useCreateCourseSection = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { title: string; description?: string; timerSeconds?: number | null }) => {
      const res: any = await apiClient.post(`/api/courses/${courseId}/sections`, body); return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['course-sections', courseId] }),
  });
};

export const useUpdateCourseSection = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sectionId, ...body }: { sectionId: string; title?: string; description?: string; timerSeconds?: number | null; accessSet?: number | null }) => {
      const res: any = await apiClient.put(`/api/courses/${courseId}/sections/${sectionId}`, body); return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['course-sections', courseId] }),
  });
};

export const useDeleteCourseSection = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (sectionId: string) => {
      const res: any = await apiClient.delete(`/api/courses/${courseId}/sections/${sectionId}`); return res.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['course-sections', courseId] });
      qc.invalidateQueries({ queryKey: ['course-episodes', courseId] });
    },
  });
};

export const useReorderCourseSections = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res: any = await apiClient.put(`/api/courses/${courseId}/sections/reorder`, { ids }); return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['course-sections', courseId] }),
  });
};

export const useGrantCoins = () =>
  useMutation({
    mutationFn: async (body: { amount: number; reason?: string; scope: 'bulk' | 'batch'; batchId?: string; skipExisting?: boolean }) => {
      const res: any = await apiClient.post('/api/members/coins/grant', body);
      return res.data as { granted: number; skipped: number; memberIds: string[] };
    },
  });

export const useAddMemberCoins = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ amount, reason }: { amount: number; reason?: string }) => {
      const res: any = await apiClient.post(`/api/members/${memberId}/coins`, { amount, reason });
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['member', memberId] }),
  });
};

// ── MG-03: Multi-Stage Process Tasks ────────────────────────────────────────

export const useListBatchProcesses = (batchId: string, dayNumber?: number) =>
  useQuery({
    queryKey: ['batch-processes', batchId, dayNumber],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/batches/${batchId}/processes`, { params: dayNumber !== undefined ? { dayNumber } : undefined });
      return (res?.data ?? []) as any[];
    },
    enabled: !!batchId,
  });

export const useCreateBatchProcess = (batchId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { title: string; description?: string; dayNumber?: number; stages: any[] }) => {
      const res: any = await apiClient.post(`/api/batches/${batchId}/processes`, body);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['batch-processes', batchId] }),
  });
};

export const useUpdateBatchProcess = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, pid, ...body }: { batchId: string; pid: string; title?: string; description?: string; position?: number }) => {
      await apiClient.put(`/api/batches/processes/${pid}`, body);
    },
    onSuccess: (_data, { batchId }) => qc.invalidateQueries({ queryKey: ['batch-processes', batchId] }),
  });
};

export const useDeleteBatchProcess = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, pid }: { batchId: string; pid: string }) => {
      await apiClient.delete(`/api/batches/processes/${pid}`);
    },
    onSuccess: (_data, { batchId }) => qc.invalidateQueries({ queryKey: ['batch-processes', batchId] }),
  });
};

export const useReorderBatchProcessStages = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, pid, ids }: { batchId: string; pid: string; ids: string[] }) => {
      await apiClient.put(`/api/batches/processes/${pid}/reorder`, { ids });
    },
    onSuccess: (_data, { batchId }) => qc.invalidateQueries({ queryKey: ['batch-processes', batchId] }),
  });
};

// ── MG-05: Buy Extra Credits ──────────────────────────────────────────────────

export const useListCreditPurchases = (params?: { status?: string; memberId?: string }) =>
  useQuery({
    queryKey: ['credit-purchases', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/credits/all', { params });
      return res;
    },
    staleTime: 30_000,
  });

export const useListPendingCreditPurchases = () =>
  useQuery({
    queryKey: ['credit-purchases', 'pending'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/credits/pending');
      return res;
    },
    staleTime: 30_000,
  });

export const useApproveCreditPurchase = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res: any = await apiClient.post(`/api/credits/${id}/approve`);
      return res;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['credit-purchases'] });
    },
  });
};

export const useRejectCreditPurchase = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, adminNote }: { id: string; adminNote?: string }) => {
      const res: any = await apiClient.post(`/api/credits/${id}/reject`, { adminNote });
      return res;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['credit-purchases'] });
    },
  });
};

export const useGetCreditPricing = () =>
  useQuery({
    queryKey: ['credit-pricing'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/credits/pricing');
      return (res?.data ?? []) as Array<{ credit_type: string; price_inr: number; label: string; description: string }>;
    },
    staleTime: 300_000,
  });

export const useUpdateCreditPricing = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ creditType, priceInr, label, description }: { creditType: string; priceInr: number; label: string; description?: string }) => {
      const res: any = await apiClient.put(`/api/credits/pricing/${creditType}`, { priceInr, label, description });
      return res;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['credit-pricing'] }),
  });
};

// ── MG-01: Member support quota (admin view) ──────────────────────────────────

export const useMemberSupportQuota = (memberId: string) =>
  useQuery({
    queryKey: ['member-support-quota', memberId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/support-entitlements/member/${memberId}`);
      return res?.data ?? null;
    },
    enabled: !!memberId,
  });

// ── Course Modules ──────────────────────────────────────────────────────────

export const useListCourseModules = (courseId: string) =>
  useQuery({
    queryKey: ['course-modules', courseId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/courses/${courseId}/modules`);
      return (res?.data ?? []) as Array<{ id: string; courseId: string; title: string; description: string | null; sortOrder: number; thumbnailUrl: string | null; episodeIds: string[]; createdAt: string }>;
    },
    enabled: !!courseId,
    staleTime: 60_000,
  });

export const useCreateCourseModule = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { title: string; description?: string; thumbnailUrl?: string | null }) => {
      const res: any = await apiClient.post(`/api/courses/${courseId}/modules`, data);
      return res?.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['course-modules', courseId] }),
  });
};

export const useUpdateCourseModule = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ moduleId, ...data }: { moduleId: string; title?: string; description?: string; thumbnailUrl?: string | null; episodeIds?: string[] }) => {
      const res: any = await apiClient.put(`/api/courses/${courseId}/modules/${moduleId}`, data);
      return res?.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['course-modules', courseId] }),
  });
};

export const useDeleteCourseModule = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (moduleId: string) => {
      await apiClient.delete(`/api/courses/${courseId}/modules/${moduleId}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['course-modules', courseId] }),
  });
};

export const useReorderCourseModules = (courseId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      await apiClient.put(`/api/courses/${courseId}/modules/reorder`, { ids });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['course-modules', courseId] }),
  });
};

// ── Psychometric Admin ────────────────────────────────────────────────────────

export const useAdminPsychometricQuestions = () =>
  useQuery({
    queryKey: ['psychometric', 'questions'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/psychometric/admin/questions');
      return res?.data ?? [];
    },
    staleTime: 60_000,
  });

export const useAdminCreatePsychometricQuestion = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { questionText: string; category: string; options: any[]; sortOrder?: number; isActive?: boolean }) => {
      const res: any = await apiClient.post('/api/psychometric/admin/questions', data);
      return res?.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['psychometric', 'questions'] }),
  });
};

export const useAdminUpdatePsychometricQuestion = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id: string; questionText?: string; category?: string; options?: any[]; sortOrder?: number; isActive?: boolean }) => {
      const res: any = await apiClient.put(`/api/psychometric/admin/questions/${id}`, data);
      return res?.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['psychometric', 'questions'] }),
  });
};

export const useAdminDeletePsychometricQuestion = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/api/psychometric/admin/questions/${id}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['psychometric', 'questions'] }),
  });
};

export const useAdminPsychometricResponses = (params?: { page?: number; limit?: number; memberId?: string }) =>
  useQuery({
    queryKey: ['psychometric', 'responses', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/psychometric/admin/responses', { params });
      return res ?? { data: [], meta: { total: 0 } };
    },
    staleTime: 30_000,
  });

// ── RZ-04: Payments Dashboard Hooks ───────────────────────────────────────────

export const usePaymentStats = () =>
  useQuery({
    queryKey: ['payments', 'stats'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/payments/stats');
      return res?.data ?? {};
    },
    staleTime: 60_000,
  });

export const usePaymentList = (params?: {
  page?: number; limit?: number; method?: string; status?: string;
  courseId?: string; memberId?: string; dateFrom?: string; dateTo?: string; search?: string;
}) =>
  useQuery({
    queryKey: ['payments', 'list', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/payments/list', { params });
      return res ?? { data: [], meta: { total: 0, page: 1, limit: 25, totalRevenue: 0 } };
    },
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

export const usePaymentAnalytics = (params?: { days?: number; groupBy?: 'day' | 'month' }) =>
  useQuery({
    queryKey: ['payments', 'analytics', params],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/payments/analytics', { params });
      return res?.data ?? { series: [], summary: { totalRevenue: 0, razorpayRevenue: 0, manualRevenue: 0, growthPercent: null } };
    },
    staleTime: 60_000,
  });

export const useSyncRazorpayPayment = () => {
  return useMutation({
    mutationFn: async (paymentId: string) => {
      const res: any = await apiClient.get(`/api/payments/${paymentId}/razorpay-sync`);
      return res?.data ?? {};
    },
  });
};

export const useApprovePayment = () => {
  const qc = useQueryClient();
  return useMutation({
    /** `force` = approve a Razorpay checkout Razorpay has no payment for (member paid another way). */
    mutationFn: async (arg: string | { paymentId: string; force?: boolean }) => {
      const { paymentId, force } = typeof arg === 'string' ? { paymentId: arg, force: false } : arg;
      const res: any = await apiClient.post(`/api/payments/${paymentId}/approve`, force ? { force: true } : {});
      return res?.data ?? {};
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
};

export const useRefundPayment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ paymentId, amount, note, speed }: { paymentId: string; amount?: number; note?: string; speed?: string }) => {
      const res: any = await apiClient.post(`/api/payments/${paymentId}/refund`, { amount, note, speed });
      return res?.data ?? {};
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
};

/** Relabel a hand-approved "Razorpay" payment that Razorpay never received (server re-checks Razorpay). */
export const useMarkPaymentManual = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ paymentId, method, note }: { paymentId: string; method?: string; note?: string }) => {
      const res: any = await apiClient.post(`/api/payments/${paymentId}/mark-manual`, { method, note });
      return res?.data ?? {};
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['payments'] }),
  });
};

/** Read-only check of every Razorpay course order against Razorpay's records. Runs only when asked. */
export const useRazorpayReconcile = (enabled: boolean) =>
  useQuery({
    queryKey: ['payments', 'razorpay-reconcile'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/payments/razorpay-reconcile', { params: { fresh: '1' } });
      return res?.data ?? null;
    },
    enabled,
    staleTime: 2 * 60_000,
    retry: false,
  });

export const useRevenueByCourse = () =>
  useQuery({
    queryKey: ['payments', 'revenue-by-course'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/payments/revenue-by-course');
      return (res?.data ?? []) as Array<{
        courseId: string; courseTitle: string; paymentCount: number;
        totalRevenue: number; razorpayRevenue: number; manualRevenue: number;
        pendingCount: number; completedCount: number;
      }>;
    },
    staleTime: 60_000,
  });

// ─── ARM-02: Admin member revenue management ───────────────────────────────────

export type AdminMemberRevenue = {
  weekNumber: number; year: number;
  revenueGenerated: number | null; revenuePrev: number | null;
  numberOfOrders: number | null; ordersPrev: number | null;
  adBudgetSpent: number | null; roas: number | null;
  customerAcqCost: number | null; organicLeads: number | null;
  leadsPrev: number | null; avgOrderValue: number | null;
  rtoReturnsPercent: number | null; conversionRate: number | null;
  platformBadge: string | null;
  dailyRevenue: (number | null)[] | null;
  dailyOrders: (number | null)[] | null;
  updatedAt: string | null;
};

export const useAdminMemberRevenue = (memberId: string, weekNumber: number, year: number) =>
  useQuery({
    queryKey: ['members', memberId, 'revenue', weekNumber, year],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/members/${memberId}/mentorship/revenue`, {
        params: { week: weekNumber, year },
      });
      return (res?.data ?? null) as AdminMemberRevenue | null;
    },
    enabled: !!memberId,
    staleTime: 60_000,
  });

export const useAdminMemberRevenueHistory = (memberId: string) =>
  useQuery({
    queryKey: ['members', memberId, 'revenue-history'],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/members/${memberId}/mentorship/revenue/history`);
      return ((res?.data?.weeks) ?? []) as AdminMemberRevenue[];
    },
    enabled: !!memberId,
    staleTime: 300_000,
  });

export const useAdminUpsertMemberRevenue = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<AdminMemberRevenue>) =>
      apiClient.put(`/api/members/${memberId}/mentorship/revenue`, data),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['members', memberId, 'revenue', vars.weekNumber, vars.year] });
      qc.invalidateQueries({ queryKey: ['members', memberId, 'revenue-history'] });
    },
  });
};

// ── MODULE CONFIG (CP-15) ─────────────────────────────────────────────

export interface ModuleConfig {
  moduleName: string;
  displayName: string | null;
  tagline: string | null;
  description: string | null;
  bannerUrl: string | null;
  iconUrl: string | null;
  accentColor: string | null;
  sortOrder: number;
  /** Offered to members in the onboarding mentorship-module selection. */
  isActive?: boolean;
  /** members.business_type values that automatically map to this module. */
  businessTypeKeys?: string[];
}

export const useModuleConfigs = () =>
  useQuery<ModuleConfig[]>({
    queryKey: ['config', 'modules'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/config/modules');
      return (res?.data ?? []) as ModuleConfig[];
    },
    staleTime: 300_000,
  });

export const useUpdateModuleConfig = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<ModuleConfig> & { moduleName: string }) => {
      const { moduleName, ...rest } = payload;
      return apiClient.put(`/api/config/modules/${moduleName}`, rest);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['config', 'modules'] });
    },
  });
};

// ── Member Daily Time Spent (GET /api/members/:id/daily-activity) ─────────────
// Calculated from recorded activity minutes — read-only, never edited by admins.
export const useMemberDailyActivity = (memberId: string, days = 30) =>
  useQuery({
    queryKey: ['member-daily-activity', memberId, days],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/members/${memberId}/daily-activity`, { params: { days } });
      return res?.data ?? null;
    },
    enabled: !!memberId,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

// ── Expert Support Call sessions (/api/support-entitlements/sessions) ─────────
// Admin/super_admin see every session; mentors only the ones they host (server-enforced).
export type SupportCallCategory =
  | 'sales_support' | 'tech_support' | 'content_support' | 'ad_support' | 'one_to_one' | 'group_call';

export interface SupportSession {
  id: string;
  category: SupportCallCategory;
  title: string;
  description: string | null;
  hostAdminId: string | null;
  hostName: string | null;
  /** "Admin" / "Business Coach" / "Mentor" for the assigned person. */
  hostRoleLabel?: string | null;
  /** The signed-in admin may change this slot: it is theirs (or unassigned and they are an Admin). */
  canManage?: boolean;
  startsAt: string;
  durationMinutes: number;
  capacity: number;
  status: 'scheduled' | 'cancelled';
  meetingUrl: string | null;
  hasMeetingUrl: boolean;
  activeBookings: number;
  pendingAttendance: number;
  seatsLeft: number;
  /** Bookings ever made, including cancelled ones (a slot with any can't be deleted). */
  totalBookings: number;
  /** Server-computed: available | booked (every seat taken) | cancelled | in_progress | completed. */
  slotStatus: SupportSlotStatus;
  /** True only when nobody ever booked the slot. Otherwise it must be cancelled. */
  canDelete: boolean;
}

export type SupportSlotStatus = 'available' | 'booked' | 'cancelled' | 'in_progress' | 'completed';

/** One publish of admin-chosen slots: shared details + every start time (ISO, with offset). */
export interface PublishSupportSlotsInput extends Omit<SupportSessionInput, 'startsAt'> {
  category: SupportCallCategory;
  title: string;
  durationMinutes: number;
  capacity: number;
  startsAt: string[];
}

// Sample-data mode for /support-calls (lib/mocks/supportCallsDemo.ts), `next dev` only.
// The two list queries repeat the env check inline instead of using this constant:
// webpack can only drop a branch, and the import() inside it, when the condition is
// written out in place, which keeps the sample data out of production bundles.
export const SUPPORT_CALLS_DEMO =
  process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SUPPORT_CALLS_DEMO === '1';
const SUPPORT_CALLS_DEMO_READONLY =
  'Sample data mode: changes are not saved. Unset NEXT_PUBLIC_SUPPORT_CALLS_DEMO to manage real sessions.';

export interface SupportSessionBooking {
  id: string;
  status: 'booked' | 'cancelled' | 'attended' | 'no_show';
  bookedAt: string;
  cancelledAt: string | null;
  memberId: string;
  memberName: string;
  phone: string | null;
  email: string | null;
  coinCost?: number | null;
}

export interface SupportSessionInput {
  category?: SupportCallCategory;
  title?: string;
  description?: string | null;
  hostAdminId?: string | null;
  hostName?: string | null;
  startsAt?: string;
  durationMinutes?: number;
  capacity?: number;
  meetingUrl?: string | null;
}

export const useListSupportSessions = (params: {
  category?: string;
  /** Assigned person's admin id, or 'unassigned' (admins only). */
  host?: string;
  scope?: 'upcoming' | 'past' | 'all';
  /** IST dates (YYYY-MM-DD, inclusive); when set, scope is ignored. */
  from?: string;
  to?: string;
}) =>
  useQuery({
    queryKey: ['support-sessions', params],
    queryFn: async () => {
      if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SUPPORT_CALLS_DEMO === '1') {
        return (await import('../mocks/supportCallsDemo')).demoSupportSessions(params);
      }
      const res: any = await apiClient.get('/api/support-entitlements/sessions', { params });
      return (res?.data ?? []) as SupportSession[];
    },
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

export const useCreateSupportSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: SupportSessionInput) => {
      if (SUPPORT_CALLS_DEMO) throw new Error(SUPPORT_CALLS_DEMO_READONLY);
      const res: any = await apiClient.post('/api/support-entitlements/sessions', data);
      return res?.data as SupportSession;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support-sessions'] }),
  });
};

export const useUpdateSupportSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: SupportSessionInput }) => {
      if (SUPPORT_CALLS_DEMO) throw new Error(SUPPORT_CALLS_DEMO_READONLY);
      const res: any = await apiClient.put(`/api/support-entitlements/sessions/${id}`, data);
      return res?.data as SupportSession;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support-sessions'] }),
  });
};

export const useCancelSupportSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (SUPPORT_CALLS_DEMO) throw new Error(SUPPORT_CALLS_DEMO_READONLY);
      const res: any = await apiClient.post(`/api/support-entitlements/sessions/${id}/cancel`);
      return res?.data as { id: string; status: string; cancelledBookings: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['support-sessions'] });
      qc.invalidateQueries({ queryKey: ['support-session-bookings'] });
    },
  });
};

export const useSupportSessionBookings = (sessionId: string | null) =>
  useQuery({
    queryKey: ['support-session-bookings', sessionId],
    queryFn: async () => {
      if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SUPPORT_CALLS_DEMO === '1') {
        return (await import('../mocks/supportCallsDemo')).demoSupportSessionBookings(sessionId!);
      }
      const res: any = await apiClient.get(`/api/support-entitlements/sessions/${sessionId}/bookings`);
      return (res?.data ?? []) as SupportSessionBooking[];
    },
    enabled: !!sessionId,
    staleTime: 15_000,
  });

export const useMarkSupportBooking = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'attended' | 'no_show' }) => {
      if (SUPPORT_CALLS_DEMO) throw new Error(SUPPORT_CALLS_DEMO_READONLY);
      const res: any = await apiClient.put(`/api/support-entitlements/bookings/${id}/status`, { status });
      return res?.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['support-session-bookings'] });
      qc.invalidateQueries({ queryKey: ['support-sessions'] });
    },
  });
};

/** Publish several admin-chosen slots at once (all or nothing). */
export const usePublishSupportSlots = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: PublishSupportSlotsInput) => {
      if (SUPPORT_CALLS_DEMO) throw new Error(SUPPORT_CALLS_DEMO_READONLY);
      const res: any = await apiClient.post('/api/support-entitlements/sessions/bulk', data);
      return (res?.data ?? []) as SupportSession[];
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support-sessions'] }),
  });
};

/** Removes a slot nobody ever booked; the server refuses (409) once it has any booking. */
export const useDeleteSupportSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (SUPPORT_CALLS_DEMO) throw new Error(SUPPORT_CALLS_DEMO_READONLY);
      const res: any = await apiClient.delete(`/api/support-entitlements/sessions/${id}`);
      return res?.data as { id: string; deleted: boolean };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support-sessions'] }),
  });
};

/** People a support-call slot can be assigned to. Admins get every active
 *  Admin / Business Coach / Mentor; a mentor or business coach only themselves. */
export interface SupportCallHost { id: string; fullName: string; role: string; roleLabel: string | null }
export const useSupportCallHosts = (enabled = true) =>
  useQuery({
    queryKey: ['support-call-hosts'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/support-entitlements/sessions/hosts');
      return (res?.data ?? []) as SupportCallHost[];
    },
    enabled,
    staleTime: 5 * 60_000,
  });

// ─── Admin-configurable Weekly Activity Graph (/api/weekly-graph/admin) ───────
// Per-program weeks (X axis), milestones (Y axis), activities and admin-recorded
// member milestones. Role checks are server-side (edits: admin/super_admin;
// member records: + mentor).

export type GraphMilestoneKind = 'activity' | 'revenue';
export interface GraphWeekItem { id: string | null; label: string; startDay: number; endDay: number; sortOrder: number; isActive: boolean }
export interface GraphMilestoneItem {
  id: string | null; label: string; kind: GraphMilestoneKind; sortOrder: number; isActive: boolean;
  /** Revenue milestones: cumulative member-reported revenue (₹) that reaches it; null = none (reached only by an admin record). */
  threshold?: number | null;
}
export interface GraphActivityItem {
  id: string; title: string; dayNumber: number; sortOrder: number; isRequired: boolean; isActive: boolean;
  memberId: string | null; weekId: string | null; milestoneId: string | null; isMilestone: boolean; milestoneLabel: string | null;
}
export interface WeeklyGraphConfig {
  /** id null = the shared Default graph (members whose batch has no program, or no batch). */
  program: { id: string | null; name: string; durationDays: number };
  scope?: 'program' | 'default';
  /** false = the program still uses the built-in defaults (items have id null until saved) */
  saved: boolean;
  weeks: GraphWeekItem[];
  milestones: GraphMilestoneItem[];
  activities: GraphActivityItem[];
}
export interface GraphMemberRecord {
  id: string; milestoneId: string; milestoneLabel: string; kind: GraphMilestoneKind;
  /** The program the record's milestone belongs to (may differ from the member's current program after a batch move). */
  programId: string | null;
  weekId: string | null; weekLabel: string | null; note: string | null; recordedBy: string | null; recordedAt: string;
}

const weeklyGraphKey = (programId: string) => ['weekly-graph-config', programId];
const wgBase = (programId: string) => `/api/weekly-graph/admin/programs/${programId}`;

export const useWeeklyGraphConfig = (programId: string) =>
  useQuery({
    queryKey: weeklyGraphKey(programId),
    queryFn: async () => { const res: any = await apiClient.get(`${wgBase(programId)}/config`); return res.data as WeeklyGraphConfig; },
    enabled: !!programId,
    staleTime: 10_000,
  });

/** Every config mutation refetches the program's config, and any member graph shown, afterwards. */
const useWeeklyGraphMutation = <V,>(programId: string, fn: (v: V) => Promise<any>) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: weeklyGraphKey(programId) });
      qc.invalidateQueries({ queryKey: ['weekly-graph-member-graph'] });
    },
  });
};

export const useInitializeWeeklyGraph = (programId: string) =>
  useWeeklyGraphMutation(programId, async (_: void) => (await apiClient.post(`${wgBase(programId)}/initialize`) as any).data);

export const useSaveGraphWeek = (programId: string) =>
  useWeeklyGraphMutation(programId, async ({ id, ...body }: { id?: string | null; label?: string; startDay?: number; endDay?: number; isActive?: boolean }) =>
    ((id ? await apiClient.put(`${wgBase(programId)}/weeks/${id}`, body) : await apiClient.post(`${wgBase(programId)}/weeks`, body)) as any).data);

// moveTo: for a week in use — the week that takes over its activities and member records.
export const useDeleteGraphWeek = (programId: string) =>
  useWeeklyGraphMutation(programId, async ({ id, moveTo }: { id: string; moveTo?: string }) =>
    (await apiClient.delete(`${wgBase(programId)}/weeks/${id}`, moveTo ? { params: { moveTo } } : undefined) as any).data);

export const useReorderGraphWeeks = (programId: string) =>
  useWeeklyGraphMutation(programId, async (ids: string[]) => (await apiClient.put(`${wgBase(programId)}/weeks/reorder`, { ids }) as any).data);

export const useSaveGraphMilestone = (programId: string) =>
  useWeeklyGraphMutation(programId, async ({ id, ...body }: { id?: string | null; label?: string; kind?: GraphMilestoneKind; isActive?: boolean; threshold?: number | null }) =>
    ((id ? await apiClient.put(`${wgBase(programId)}/milestones/${id}`, body) : await apiClient.post(`${wgBase(programId)}/milestones`, body)) as any).data);

export const useDeleteGraphMilestone = (programId: string) =>
  useWeeklyGraphMutation(programId, async (id: string) => (await apiClient.delete(`${wgBase(programId)}/milestones/${id}`) as any).data);

export const useReorderGraphMilestones = (programId: string) =>
  useWeeklyGraphMutation(programId, async (ids: string[]) => (await apiClient.put(`${wgBase(programId)}/milestones/reorder`, { ids }) as any).data);

export const useSaveGraphActivity = (programId: string) =>
  useWeeklyGraphMutation(programId, async ({ id, ...body }: { id?: string; title?: string; weekId?: string | null; milestoneId?: string | null; isRequired?: boolean; isActive?: boolean }) =>
    ((id ? await apiClient.put(`${wgBase(programId)}/activities/${id}`, body) : await apiClient.post(`${wgBase(programId)}/activities`, body)) as any).data);

// archive: true is the admin's explicit confirmation to delete an activity that has
// submissions — the server archives it and keeps every submission.
export const useDeleteGraphActivity = (programId: string) =>
  useWeeklyGraphMutation(programId, async ({ id, archive }: { id: string; archive?: boolean }) =>
    (await apiClient.delete(`${wgBase(programId)}/activities/${id}`, archive ? { params: { archive: "true" } } : undefined) as any).data);

const graphRecordsKey = (memberId: string) => ['weekly-graph-records', memberId];

export const useGraphMemberRecords = (memberId: string) =>
  useQuery({
    queryKey: graphRecordsKey(memberId),
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/weekly-graph/admin/members/${memberId}/records`);
      // scope 'default' = no program on the member's batch (or no batch): the shared Default graph.
      return res.data as { member: GraphMemberProgram; scope: 'program' | 'default'; records: GraphMemberRecord[] };
    },
    enabled: !!memberId,
  });

/** The selected member with their batch and program, resolved server-side (members.batch_id → batches.program_id). */
export interface GraphMemberProgram {
  id: string; firstName: string; lastName: string | null; phone: string | null; email: string | null;
  /** members.member_id (human-readable code) and members.status */
  memberCode: string | null; status: string | null;
  batchId: string | null; batchName: string | null; programId: string | null; programName: string | null;
}

export const useSaveGraphMemberRecord = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { milestoneId: string; weekId: string; note?: string }) =>
      (await apiClient.put(`/api/weekly-graph/admin/members/${memberId}/records`, body) as any).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: graphRecordsKey(memberId) });
      qc.invalidateQueries({ queryKey: memberGraphKey(memberId) });
      // Saving can write the program's default rows (ensureProgramGraphConfig) — refresh any loaded config.
      qc.invalidateQueries({ queryKey: ['weekly-graph-config'] });
    },
  });
};

export const useDeleteGraphMemberRecord = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (recordId: string) =>
      (await apiClient.delete(`/api/weekly-graph/admin/members/${memberId}/records/${recordId}`) as any).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: graphRecordsKey(memberId) });
      qc.invalidateQueries({ queryKey: memberGraphKey(memberId) });
    },
  });
};

/** One member's graph exactly as they see it on /batch-program (subset of backend lib/weeklyGraphLogic.ts WeeklyGraph). */
export interface MemberWeeklyGraph {
  currentWeek: number;
  hasActivities: boolean;
  weeks: Array<{
    weekNumber: number; label: string; isCurrent: boolean; total: number; completed: number;
    completionPercent: number | null; progressLevel: number | null;
    activities: Array<{ taskId: string; title: string; completed: boolean; level: number; milestoneLabel: string | null }>;
  }>;
  summary: { total: number; completed: number; completionPercent: number | null };
  config: { source: 'program' | 'default'; milestones: Array<{ id: string | null; label: string; kind: GraphMilestoneKind; reached: boolean; reachedBy: 'activity' | 'revenue' | 'record' | null; reachedWeek: number | null }> };
  revenue: { totalToDate: number | null };
}

const memberGraphKey = (memberId: string) => ['weekly-graph-member-graph', memberId];

/** Read-only: GET /api/weekly-graph/admin/members/:memberId/graph. graph is null when the member has no batch. */
export const useGraphMemberGraph = (memberId: string) =>
  useQuery({
    queryKey: memberGraphKey(memberId),
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/weekly-graph/admin/members/${memberId}/graph`);
      return res.data as { memberId: string; graph: MemberWeeklyGraph | null };
    },
    enabled: !!memberId,
  });

// ── Course Page FAQs ──────────────────────────────────────────────────────

const faqsKey = ['course-page-faqs'];

export const useListCourseFaqsAdmin = () =>
  useQuery({ queryKey: faqsKey, queryFn: async () => (await apiClient.get('/api/courses/faqs') as any).data });

export const useCreateCourseFaq = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { question: string; answerType: string; answerText?: string; answerVideoUrl?: string; isActive?: boolean }) =>
      (await apiClient.post('/api/courses/faqs', body) as any).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: faqsKey }),
  });
};

export const useUpdateCourseFaq = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: { id: string; question?: string; answerType?: string; answerText?: string; answerVideoUrl?: string; isActive?: boolean }) =>
      (await apiClient.put(`/api/courses/faqs/${id}`, body) as any).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: faqsKey }),
  });
};

export const useDeleteCourseFaq = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await apiClient.delete(`/api/courses/faqs/${id}`) as any).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: faqsKey }),
  });
};

export const useReorderCourseFaqs = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) =>
      (await apiClient.put('/api/courses/faqs/reorder', { ids }) as any).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: faqsKey }),
  });
};

// ── Modules page FAQ (admin) ─────────────────────────────────────────────────

export type ModuleFaq = {
  id: string; question: string; answer: string; isPublished: boolean; sortOrder: number; updatedAt: string | null;
  /** Optional Bunny Stream video (embed URL + video id). */
  videoUrl?: string | null; bunnyVideoId?: string | null;
  /** Section in the member FAQ popup; null for older FAQs created before categories. */
  category?: ModuleFaqCategory | null;
  /** Optional thumbnail image (public URL of the uploaded image). */
  thumbnailUrl?: string | null;
};
export type ModuleFaqCategory = 'ecommerce' | 'service' | 'coachx';
export type ModuleFaqInput = {
  question: string; answer: string; isPublished?: boolean; videoUrl?: string | null; bunnyVideoId?: string | null; category?: ModuleFaqCategory;
  thumbnailUrl?: string | null;
};
const moduleFaqsKey = ['module-faqs-admin'];

export const useListModuleFaqs = () =>
  useQuery({
    queryKey: moduleFaqsKey,
    queryFn: async () => ((await apiClient.get('/api/module-faqs/admin')) as any)?.data as ModuleFaq[],
    staleTime: 30_000,
  });

export const useSaveModuleFaq = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id?: string } & ModuleFaqInput) =>
      ((id
        ? await apiClient.put(`/api/module-faqs/admin/${id}`, data)
        : await apiClient.post('/api/module-faqs/admin', data)) as any).data as ModuleFaq,
    onSuccess: () => qc.invalidateQueries({ queryKey: moduleFaqsKey }),
  });
};

/** Several new FAQs saved together (one transaction server-side). */
export const useCreateModuleFaqsBulk = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (items: ModuleFaqInput[]) =>
      ((await apiClient.post('/api/module-faqs/admin/bulk', { items })) as any).data as ModuleFaq[],
    onSuccess: () => qc.invalidateQueries({ queryKey: moduleFaqsKey }),
  });
};

export const useSetModuleFaqPublished = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, isPublished }: { id: string; isPublished: boolean }) =>
      ((await apiClient.patch(`/api/module-faqs/admin/${id}/publish`, { isPublished })) as any).data as ModuleFaq,
    onSuccess: () => qc.invalidateQueries({ queryKey: moduleFaqsKey }),
  });
};

export const useReorderModuleFaqs = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => ((await apiClient.put('/api/module-faqs/admin/reorder', { ids })) as any).data as ModuleFaq[],
    onSuccess: () => qc.invalidateQueries({ queryKey: moduleFaqsKey }),
  });
};

export const useDeleteModuleFaq = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => ((await apiClient.delete(`/api/module-faqs/admin/${id}`)) as any).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: moduleFaqsKey }),
  });
};

// ── Support calls unlocked with TBT coins + coin packages ────────────────────

export type CallCoinPrice = { category: string; coinCost: number | null };
export type CoinPackageRow = { id: string; label: string; coins: number; priceInr: number; isActive: boolean; sortOrder: number };

export const useGetCallCoinPricing = () =>
  useQuery({
    queryKey: ['support-call-coin-pricing'],
    queryFn: async () => ((await apiClient.get('/api/support-entitlements/coin-pricing')) as any)?.data as CallCoinPrice[],
    staleTime: 60_000,
  });

export const useUpdateCallCoinPrice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ category, coinCost }: CallCoinPrice) =>
      ((await apiClient.put(`/api/support-entitlements/coin-pricing/${category}`, { coinCost })) as any).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support-call-coin-pricing'] }),
  });
};

export const useListCoinPackages = () =>
  useQuery({
    queryKey: ['coin-packages'],
    queryFn: async () => ((await apiClient.get('/api/credits/coin-packages')) as any)?.data as CoinPackageRow[],
    staleTime: 60_000,
  });

export const useSaveCoinPackage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: Omit<CoinPackageRow, 'id'> & { id?: string }) =>
      ((id
        ? await apiClient.put(`/api/credits/coin-packages/${id}`, data)
        : await apiClient.post('/api/credits/coin-packages', data)) as any).data as CoinPackageRow,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['coin-packages'] }),
  });
};

export const useDeleteCoinPackage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => ((await apiClient.delete(`/api/credits/coin-packages/${id}`)) as any).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['coin-packages'] }),
  });
};

// ── AL-02 Member Points & Activity Log (/api/members/:id/tbt-activity-log) ────
export interface ActivityPeriodRow {
  periodKey: string;
  label: string;
  earned: number;
  spent: number;
  net: number;
  activeLearningEvents: number;
  topSources: string[];
}
export interface ActivitySourceBreakdown {
  source: string;
  events: number;
  points: number;
  isLearning: boolean;
}
export interface ActivityLogSummary {
  totalPoints: number;
  totalEarned: number;
  totalSpent: number;
  activeDays: number;
  currentStreak: number;
  rangeLabel: string;
}
export interface MemberTbtActivityLogData {
  summary: ActivityLogSummary;
  rows: ActivityPeriodRow[];
  sources: ActivitySourceBreakdown[];
}

export const useMemberTbtActivityLog = (
  memberId: string,
  params: { view: 'daily' | 'weekly' | 'monthly'; from: string; to: string; sourceGroup: 'all' | 'learning' | 'coins' },
) =>
  useQuery({
    queryKey: ['member-tbt-activity-log', memberId, params],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/members/${memberId}/tbt-activity-log`, { params });
      return (res?.data ?? null) as MemberTbtActivityLogData | null;
    },
    enabled: !!memberId,
    staleTime: 60_000,
  });

// ── Episode Form Submissions (admin read) ─────────────────────────────────────

export const useEpisodeFormSubmissions = (episodeId: string, page = 1) =>
  useQuery({
    queryKey: ['episode-form-submissions', episodeId, page],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/courses/episodes/${episodeId}/form-submissions`, { params: { page, limit: 50 } });
      return { data: res?.data ?? [], meta: res?.meta ?? { total: 0 } };
    },
    enabled: !!episodeId,
  });

// ── MY WORKSPACE (data mapped to the logged-in admin) ──────────────────
// /api/my-workspace/* — assigned members, their tickets, hosted calls, team.

export const useMyWorkspaceSummary = () =>
  useQuery({
    queryKey: ['my-workspace', 'summary'],
    queryFn: async () => { const res: any = await apiClient.get('/api/my-workspace/summary'); return res?.data ?? null; },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

export const useMyWorkspaceMembers = (params: { filter?: string; search?: string; page?: number; limit?: number } = {}) =>
  useQuery({
    queryKey: ['my-workspace', 'members', params],
    queryFn: async () => (await apiClient.get('/api/my-workspace/members', { params })) as any,
    placeholderData: keepPreviousData,
  });

export const useMyWorkspaceTickets = (params: { scope?: string; status?: string; page?: number; limit?: number } = {}) =>
  useQuery({
    queryKey: ['my-workspace', 'tickets', params],
    queryFn: async () => (await apiClient.get('/api/my-workspace/tickets', { params })) as any,
    placeholderData: keepPreviousData,
  });

export const useMyWorkspaceCalls = (params: { when?: string } = {}) =>
  useQuery({
    queryKey: ['my-workspace', 'calls', params],
    queryFn: async () => (await apiClient.get('/api/my-workspace/calls', { params })) as any,
  });

export const useMyWorkspaceTeam = () =>
  useQuery({
    queryKey: ['my-workspace', 'team'],
    queryFn: async () => (await apiClient.get('/api/my-workspace/team')) as any,
  });

// Admin analytics — searchable member activity table (GET /api/members/analytics/members).
export type MemberActivityAnalyticsParams = {
  search?: string; status?: string; plan?: string; batchId?: string; courseId?: string;
  activity?: string; weeklyReport?: string; rangeDays?: number;
  sort?: string; order?: 'asc' | 'desc'; page?: number; limit?: number;
};
export const useMemberActivityAnalytics = (params: MemberActivityAnalyticsParams) =>
  useQuery({
    queryKey: ['analytics-members', params],
    queryFn: async () => (await apiClient.get('/api/members/analytics/members', { params })) as any,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });

export const fetchMemberActivityAnalytics = async (params: MemberActivityAnalyticsParams) =>
  (await apiClient.get('/api/members/analytics/members', { params })) as any;

// ── In-app support-call voice call (host side) ────────────────────────────────
// POST /api/support-entitlements/sessions/:id/join → LiveKit audio token for the
// session's room. Only inside the join window; mentors only for their own slots.
export interface SupportSessionAudioJoin {
  mode: 'audio';
  token: string;
  wsUrl: string;
  roomName: string;
  sessionId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  memberNames: string[];
  /** Booked members (id + name), for the member panel. */
  members?: Array<{ id: string; name: string }>;
  legId: string | null;
  recordingId: string | null;
  canRecord: boolean;
}

export const useJoinSupportSessionAudio = () =>
  useMutation({
    mutationFn: async (sessionId: string) => {
      const res: any = await apiClient.post(`/api/support-entitlements/sessions/${sessionId}/join`);
      return res?.data as SupportSessionAudioJoin;
    },
  });

/** In-app voice calls a member is waiting on (no host in the room yet). Polled by the global ringer. */
export interface IncomingSupportCall {
  sessionId: string;
  title: string;
  category: SupportCallCategory;
  startsAt: string;
  endsAt: string;
  hostAdminId: string | null;
  memberNames: string[];
  /** Waiting members (id + name), for the member panel. */
  members?: Array<{ id: string; name: string }>;
  waitingSince: string | null;
}

// Pushed, not polled: the ringer refetches on admin:support_call_waiting and
// admin:support_incoming_calls_changed. The interval is only a safety net for
// a missed push (see IncomingCallRinger).
export const useIncomingSupportCalls = (enabled: boolean, refetchIntervalMs: number = 60_000) =>
  useQuery({
    queryKey: ['support-calls-incoming'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/support-entitlements/calls/incoming');
      return (res?.data ?? []) as IncomingSupportCall[];
    },
    enabled,
    refetchInterval: refetchIntervalMs,
    refetchIntervalInBackground: true,
    staleTime: 0,
    retry: false,
  });

// ── In-app voice call history, usage alert and recordings ─────────────────────

export interface SupportCallHistoryRow {
  sessionId: string;
  title: string;
  category: SupportCallCategory;
  hostName: string | null;
  startsAt: string;
  endsAt: string;
  outcome: 'answered' | 'missed' | 'not_joined';
  firstMemberJoinAt: string | null;
  answeredAt: string | null;
  endedAt: string | null;
  waitSeconds: number | null;
  talkSeconds: number;
  participantMinutes: number;
  memberNames: string[];
  hostNames: string[];
  missedAlertSent: boolean;
  recordings: Array<{ id: string; startedAt: string; stoppedAt: string | null; status: string }>;
}

export const useSupportCallHistory = (range: { from: string; to: string }) =>
  useQuery({
    queryKey: ['support-call-history', range],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/support-entitlements/calls/history', { params: range });
      return (res?.data ?? []) as SupportCallHistoryRow[];
    },
    staleTime: 30_000,
  });

export interface SupportCallUsage {
  month: string;
  minutes: number;
  allowanceMinutes: number;
  alertPercent: number;
  thresholdMinutes: number;
  alertSentThisMonth: boolean;
  canEdit: boolean;
}

export const useSupportCallUsage = () =>
  useQuery({
    queryKey: ['support-call-usage'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/support-entitlements/calls/usage');
      return res?.data as SupportCallUsage;
    },
    staleTime: 60_000,
  });

export const useUpdateSupportCallUsageSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { allowanceMinutes: number; alertPercent: number }) => {
      const res: any = await apiClient.put('/api/support-entitlements/calls/usage-settings', body);
      return res?.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support-call-usage'] }),
  });
};

/** One-hour signed link to play a call recording. */
export async function getSupportCallRecordingUrl(recordingId: string): Promise<string> {
  const res: any = await apiClient.get(`/api/support-entitlements/calls/recordings/${recordingId}/url`);
  return res?.data?.url as string;
}

// ── Member 360 (MEMBER_CALL_PROFILE_SPECKIT.md) ──────────────────────────────
// The panel beside an admin's call screen and the Overview tab of /members/:id.

export interface MemberOverviewOptions {
  /** Where it is shown, for the view log: "page" or "call:<call id>". */
  context?: string;
  /** The support session being taken, so "since your last call" skips it. */
  sessionId?: string | null;
}

export const useMemberOverview = (memberId: string | null | undefined, opts: MemberOverviewOptions = {}) =>
  useQuery({
    queryKey: ['member-overview', memberId, opts.sessionId ?? null],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/members/${memberId}/overview`, {
        params: { context: opts.context ?? 'page', sessionId: opts.sessionId ?? undefined },
      });
      return res?.data ?? null;
    },
    enabled: !!memberId,
    staleTime: 60_000,
    retry: (count, err: any) => count < 1 && ![403, 404].includes(err?.status ?? err?.response?.status),
  });

/** Reload the overview, skipping the server's 60-second cache. */
export async function fetchFreshMemberOverview(memberId: string, opts: MemberOverviewOptions = {}) {
  const res: any = await apiClient.get(`/api/members/${memberId}/overview`, {
    params: { context: opts.context ?? 'page', sessionId: opts.sessionId ?? undefined, fresh: '1' },
  });
  return res?.data ?? null;
}

export const useRevealMemberContact = (memberId: string) =>
  useMutation({
    mutationFn: async (context: string) => {
      const res: any = await apiClient.post(`/api/members/${memberId}/reveal-contact`, { context });
      return res?.data as { email: string | null; phone: string | null; alternatePhone: string | null };
    },
  });

export interface MemberCallNote { id: string; context: string; body: string; adminId: string | null; adminName: string | null; createdAt: string; updatedAt: string }
export interface MemberFollowUp { id: string; memberId: string; memberName: string | null; text: string; context: string | null; dueDate: string | null; doneAt: string | null; adminId: string | null; adminName: string | null; createdAt: string }

export const useMemberCallNotes = (memberId: string | null | undefined) =>
  useQuery({
    queryKey: ['member-call-notes', memberId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/members/${memberId}/call-notes`);
      return res?.data as { notes: MemberCallNote[]; followUps: MemberFollowUp[]; myAdminId: string };
    },
    enabled: !!memberId,
  });

export const useSaveMemberCallNote = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { context: string; body: string }) => {
      const res: any = await apiClient.put(`/api/members/${memberId}/call-notes`, body);
      return res?.data as MemberCallNote;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['member-call-notes', memberId] }),
  });
};

export const useCreateMemberFollowUp = (memberId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { text: string; dueDate?: string | null; context?: string }) => {
      const res: any = await apiClient.post(`/api/members/${memberId}/follow-ups`, body);
      return res?.data as MemberFollowUp;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['member-call-notes', memberId] });
      qc.invalidateQueries({ queryKey: ['my-follow-ups'] });
    },
  });
};

export const useUpdateMemberFollowUp = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, done }: { id: string; done: boolean }) => {
      const res: any = await apiClient.patch(`/api/members/follow-ups/${id}`, { done });
      return res?.data as MemberFollowUp;
    },
    onSuccess: (f) => {
      qc.invalidateQueries({ queryKey: ['member-call-notes', f?.memberId] });
      qc.invalidateQueries({ queryKey: ['my-follow-ups'] });
    },
  });
};

export const useMyFollowUps = () =>
  useQuery({
    queryKey: ['my-follow-ups'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/members/follow-ups/mine');
      return (res?.data ?? []) as MemberFollowUp[];
    },
    staleTime: 60_000,
  });

export const useMemberBrief = (memberId: string) =>
  useMutation({
    mutationFn: async (body: { context?: string; sessionId?: string | null }) => {
      const res: any = await apiClient.post(`/api/members/${memberId}/brief`, body);
      return res?.data as { brief: string; remainingToday: number };
    },
  });

// ── Member calendar / planner (/api/planner/admin) ─────────────────────────
export const usePlannerEvents = (scope: 'upcoming' | 'past' | 'all' = 'upcoming') =>
  useQuery({
    queryKey: ['planner', 'events', scope],
    queryFn: async () => { const res: any = await apiClient.get('/api/planner/admin/events', { params: { scope } }); return (res?.data ?? []) as any[]; },
  });

export const useSavePlannerEvent = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: { id?: string } & Record<string, unknown>) => {
      const res: any = id ? await apiClient.put(`/api/planner/admin/events/${id}`, body) : await apiClient.post('/api/planner/admin/events', body);
      return res?.data ?? res;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
};

export const useDeletePlannerEvent = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (arg: string | { id: string; force?: boolean }) => {
      const { id, force } = typeof arg === 'string' ? { id: arg, force: false } : arg;
      const res: any = await apiClient.delete(`/api/planner/admin/events/${id}`, { params: force ? { force: 'true' } : undefined });
      return res?.data ?? res;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
};

export const usePlannerRequests = (status: string = 'pending') =>
  useQuery({
    queryKey: ['planner', 'requests', status],
    queryFn: async () => { const res: any = await apiClient.get('/api/planner/admin/requests', { params: { status } }); return (res?.data ?? []) as any[]; },
  });

export const useDecidePlannerRequest = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status, adminNote }: { id: string; status: 'confirmed' | 'declined'; adminNote?: string }) => {
      const res: any = await apiClient.post(`/api/planner/admin/requests/${id}/decide`, { status, adminNote });
      return res?.data ?? res;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
};

export const usePlannerAttendees = (eventId: string | null) =>
  useQuery({
    queryKey: ['planner', 'attendees', eventId],
    enabled: !!eventId,
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/planner/admin/events/${eventId}/attendees`);
      return (res?.data ?? { event: null, attendees: [], checkInUrl: '' }) as { event: any; attendees: any[]; checkInUrl: string };
    },
  });

export const useMarkPlannerAttendance = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, memberId, attended }: { eventId: string; memberId: string; attended: boolean }) => {
      const res: any = await apiClient.post(`/api/planner/admin/events/${eventId}/attendance`, { memberId, attended });
      return res?.data ?? res;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
};

export const useResetPlannerCheckInCode = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (eventId: string) => {
      const res: any = await apiClient.post(`/api/planner/admin/events/${eventId}/check-in-code`, {});
      return res?.data ?? res;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
};

// ── Plan durations + per-member support-call numbers (backend lib/memberCallAllocation.ts) ──
export type CallAllocationCategory = 'sales_support' | 'tech_support' | 'content_support' | 'ad_support' | 'one_to_one' | 'group_call';
export type CallCounts = Record<CallAllocationCategory, number | null>;

export interface MemberCallAllocation {
  memberId: string;
  plan: string;
  durationDays: number | null;
  durations: number[];
  planCounts: CallCounts;
  durationCounts: CallCounts | null;
  overrides: CallCounts;
  effective: Record<CallAllocationCategory, number>;
  canEdit: boolean;
}

export const useMemberCallAllocation = (memberId: string | null | undefined) =>
  useQuery({
    queryKey: ['member-call-allocation', memberId],
    queryFn: async () => {
      const res: any = await apiClient.get(`/api/support-entitlements/member/${memberId}/allocation`);
      return res.data as MemberCallAllocation;
    },
    enabled: !!memberId,
    staleTime: 0,
  });

export const useUpdateMemberCallAllocation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ memberId, durationDays, overrides }: { memberId: string; durationDays: number | null; overrides: Partial<CallCounts> }) => {
      const res: any = await apiClient.put(`/api/support-entitlements/member/${memberId}/allocation`, { durationDays, overrides });
      return res.data as MemberCallAllocation;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['member-call-allocation', v.memberId] });
      qc.invalidateQueries({ queryKey: ['member-support-quota', v.memberId] });
    },
  });
};

export interface PlanDurationRow { plan: string; durationDays: number; counts: CallCounts; updatedAt: string }

export const usePlanDurations = () =>
  useQuery({
    queryKey: ['plan-durations'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/support-entitlements/durations');
      return res.data as { durations: number[]; rows: PlanDurationRow[] };
    },
    staleTime: 60_000,
  });

export const useUpdatePlanDuration = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ plan, durationDays, counts }: { plan: string; durationDays: number; counts: Partial<CallCounts> }) => {
      const res: any = await apiClient.put(`/api/support-entitlements/durations/${plan}/${durationDays}`, { counts });
      return res.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['plan-durations'] });
      qc.invalidateQueries({ queryKey: ['member-call-allocation'] });
    },
  });
};
// ── Milestone map (Tasks → Milestone Map; /api/weekly-graph/admin) ──────────
// Reuses the Weekly Graph milestones: a member reaches one exactly as their own
// graph shows it (approved linked task, reported revenue or admin record).

export type MilestoneMapStatus = 'completed' | 'in_progress' | 'yet_to_start' | 'skipped' | 'not_started';
export interface MilestoneMapCell { reached: boolean; reachedBy: 'activity' | 'revenue' | 'record' | null; status: MilestoneMapStatus;
  /** Skipped cells only: why, and who marked it when. */
  skip?: { reason: string | null; voiceUrl?: string | null; by: string | null; at: string | null };
}
export interface MilestoneMapMember {
  memberId: string; name: string; memberCode: string | null; batchId: string | null; batchName: string | null;
  /** Highest milestone position reached (1-based); 0 = none. */
  level: number; reachedCount: number; cells: MilestoneMapCell[];
}
export interface MilestoneMapData {
  program: { id: string | null; name: string };
  milestones: Array<{ id: string | null; label: string; kind: GraphMilestoneKind; threshold: number | null }>;
  members: MilestoneMapMember[];
  /** More than 1000 members: only the first 1000 are shown. */
  truncated: boolean;
  reachedPerMilestone: number[];
  inProgressPerMilestone: number[];
  skippedPerMilestone: number[];
  /** Index = level (0..N). */
  membersPerLevel: number[];
}

export const useMilestoneMap = (programId: string, batchId?: string) =>
  useQuery({
    queryKey: ['milestone-map', programId, batchId ?? ''],
    queryFn: async () => {
      const res: any = await apiClient.get(`${wgBase(programId)}/milestone-map`, { params: batchId ? { batchId } : undefined });
      return res.data as MilestoneMapData;
    },
    enabled: !!programId,
    staleTime: 30_000,
  });

/** Admin / Super Admin: set how many milestones the program maps (disables or adds; never deletes). */
export const useSetMilestoneCount = (programId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (count: number) => (await apiClient.put(`${wgBase(programId)}/milestones/count`, { count }) as any).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: weeklyGraphKey(programId) });
      qc.invalidateQueries({ queryKey: ['weekly-graph-member-graph'] });
      qc.invalidateQueries({ queryKey: ['milestone-map', programId] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
};

/**
 * Admin / Super Admin / Mentor: set one member's status for one milestone on the
 * Milestone Map. Completed saves an admin record (the member's graph shows it);
 * a milestone reached by an approved task or reported revenue stays Completed (409).
 */
export const useSetMemberMilestoneStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { memberId: string; milestoneId: string; status: MilestoneMapStatus; /** Skipped needs a reason: typed, spoken or both. */ reason?: string; reasonVoiceUrl?: string }) =>
      (await apiClient.put(`/api/weekly-graph/admin/members/${v.memberId}/milestones/${v.milestoneId}/status`, { status: v.status, reason: v.reason, reasonVoiceUrl: v.reasonVoiceUrl }) as any)
        .data as { memberId: string; milestoneId: string; cell: MilestoneMapCell },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['milestone-map'] });
      qc.invalidateQueries({ queryKey: ['weekly-graph-member-graph'] });
      qc.invalidateQueries({ queryKey: ['weekly-graph-records'] });
    },
  });
};

// ── Voice Broadcasts (Support → Voice Broadcasts; /api/voice-broadcasts) ─────
// A recorded message phoned to every active member of a batch at a set time.
// Calls are placed by the "voice_broadcasts" scheduled job, not by these calls.

export type VoiceBroadcastStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled' | 'missed';
export interface VoiceBroadcastCallSummary {
  total: number; answered: number; noAnswer: number; busy: number; failed: number; skipped: number; canceled: number;
  declined: number; notOpen: number; pending: number;
}
export interface VoiceBroadcast {
  id: string; title: string; batchId: string | null; batchName: string | null;
  audioUrl: string; audioName: string | null; audioSeconds: number;
  scheduledAt: string; status: VoiceBroadcastStatus; createdAt: string;
  startedAt: string | null; finishedAt: string | null; cancelledAt: string | null; lastError: string | null;
  createdByName: string | null; cancelledByName: string | null;
  calls: VoiceBroadcastCallSummary;
}
export interface VoiceBroadcastCall {
  id: string; memberId: string | null; memberName: string | null; phone: string | null; status: string;
  durationSeconds: number | null; error: string | null; placedAt: string | null; endedAt: string | null;
}
export interface VoiceBroadcastInput {
  title: string; batchId: string; audioUrl: string; audioName: string | null; audioSeconds: number; scheduledAt: string;
}

export const useVoiceBroadcasts = () =>
  useQuery({
    queryKey: ['voice-broadcasts'],
    queryFn: async () => {
      const res: any = await apiClient.get('/api/voice-broadcasts');
      return res.data as { broadcasts: VoiceBroadcast[]; provider: { ready: boolean; problem: string | null }; job: { key: string; enabled: boolean } };
    },
    refetchInterval: 20_000,
  });

export const useVoiceBroadcastRecipients = (batchId: string) =>
  useQuery({
    queryKey: ['voice-broadcast-recipients', batchId],
    queryFn: async () => ((await apiClient.get('/api/voice-broadcasts/recipients', { params: { batchId } })) as any).data as { members: number; callable: number; noPhone: number },
    enabled: !!batchId,
  });

export const useVoiceBroadcastCalls = (id: string | null) =>
  useQuery({
    queryKey: ['voice-broadcast-calls', id],
    queryFn: async () => ((await apiClient.get(`/api/voice-broadcasts/${id}/calls`)) as any).data as { broadcast: VoiceBroadcast; calls: VoiceBroadcastCall[] },
    enabled: !!id,
    refetchInterval: 15_000,
  });

export const useSaveVoiceBroadcast = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...input }: VoiceBroadcastInput & { id?: string }) =>
      ((id ? await apiClient.put(`/api/voice-broadcasts/${id}`, input) : await apiClient.post('/api/voice-broadcasts', input)) as any).data as VoiceBroadcast,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['voice-broadcasts'] }),
  });
};

export const useCancelVoiceBroadcast = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => ((await apiClient.post(`/api/voice-broadcasts/${id}/cancel`)) as any).data as VoiceBroadcast,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['voice-broadcasts'] });
      qc.invalidateQueries({ queryKey: ['voice-broadcast-calls'] });
    },
  });
};

export const useDeleteVoiceBroadcast = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => ((await apiClient.delete(`/api/voice-broadcasts/${id}`)) as any).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['voice-broadcasts'] }),
  });
};
