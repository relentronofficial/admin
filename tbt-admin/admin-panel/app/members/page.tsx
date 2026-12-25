"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { 
  Search, 
  Plus, 
  MoreVertical, 
  Filter, 
  Download,
  ChevronLeft,
  ChevronRight,
  User,
  Shield,
  Mail,
  Phone,
  Calendar,
  MapPin,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Users,
  Eye,
  EyeOff,
  Pencil,
  Trash2,
  X,
  AlertCircle,
  Building2,
  Briefcase,
  Target,
  Trophy,
  MessageSquare,
  UploadCloud,
  Camera,
  UserCheck
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { lastSeenExact, lastSeenLabel } from "@/lib/utils/presence";
import { MemberCallAllocationSection, endDateAfter, type MemberCallAllocationHandle } from "@/components/members/MemberCallAllocationSection";
import { useOnlineMembers, useListMembers, useUpdateMember, useDeleteMember, useGetManagers, useApproveMember, countActiveFacets, encodeMemberFilters, type MemberFilters } from "@/lib/hooks/useMembers";
import MembersFilterDrawer from "@/components/members/MembersFilterDrawer";
import apiClient from "@/lib/api/apiClient";
import { useUploadImage } from "@/lib/hooks/useAdmin";
import { useMemberProgress, useListMemberBadges, useListAllBadges, useAssignBadge, useRemoveBadge, useListTiers, useListWorkshops, useMemberEnrollments, useEnrollMemberInWorkshop, useRemoveMemberEnrollment, useListBatches, useAdminMemberRevenue, useAdminMemberRevenueHistory, useAdminUpsertMemberRevenue, useModuleConfigs, type AdminMemberRevenue } from "@/lib/hooks/useTbt";
import { cn } from "@/lib/utils";
import { format, isValid } from "date-fns";
import { toast } from "react-hot-toast";
import { useForm, Controller } from "react-hook-form";
import CreatableSelect from "@/components/shared/CreatableSelect";
import {
  useCities, useStates, useBusinessTypes,
  useCreateCity, useCreateBusinessType,
  useLocationStates, useLocationCities,
} from "@/lib/hooks/useMasters";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

const MARKETING_CHANNELS = ["SEO", "Paid Ads", "Social Media", "Email", "Referral", "Offline"];

const safeFormatDate = (dateStr: any) => {
  if (!dateStr) return 'N/A';
  try {
    const d = new Date(dateStr);
    return isValid(d) ? format(d, 'dd MMM yyyy') : 'N/A';
  } catch (e) {
    return 'N/A';
  }
};

const memberUpdateSchema = z.object({
  firstName: z.string().min(1, "First Name is required"),
  lastName: z.string().optional().or(z.literal("")),
  dob: z.string().optional().or(z.literal("")).nullable(),
  gender: z.string().optional().or(z.literal("")),
  email: z.string().email("Valid email is required"),
  phone: z.string().optional().or(z.literal("")),
  city: z.string().optional().or(z.literal("")),
  state: z.string().optional().or(z.literal("")),
  pincode: z.string().optional().or(z.literal("")),
  businessName: z.string().optional().or(z.literal("")),
  businessEstablishedOn: z.string().optional().or(z.literal("")).nullable(),
  productServiceType: z.string().optional().or(z.literal("")),
  instagramLink: z.string().optional().or(z.literal("")),
  annualTurnover: z.string().optional().or(z.literal("")),
  goalAfter90Days: z.string().optional().or(z.literal("")),
  preferredSessionMode: z.string().optional().or(z.literal("")),
  gstNumber: z.string().optional().or(z.literal("")),
  marketingChannels: z.array(z.string()).default([]),
  marketingChannelName: z.string().optional().or(z.literal("")),
  domainHostingDetails: z.string().optional().or(z.literal("")),
  businessAddress: z.string().optional().or(z.literal("")),
  challenge1: z.string().optional().or(z.literal("")),
  challenge2: z.string().optional().or(z.literal("")),
  challenge3: z.string().optional().or(z.literal("")),
  hasMarketingTeam: z.boolean().default(false),
  marketingTeamDetails: z.string().optional().or(z.literal("")),
  hasVideoEditing: z.boolean().default(false),
  videoEditingDetails: z.string().optional().or(z.literal("")),
  notes: z.string().optional().or(z.literal("")),
  membershipPlan: z.string().default("free"),
  status: z.string().default("active"),
  verificationStatus: z.string().default("awaiting_kyc"),
  accountManagerId: z.string().optional().or(z.literal("")),
  batchId: z.string().optional().or(z.literal("")),
  currentTier: z.number().int().min(1).default(1),
  password: z.string().min(8, "Password must be at least 8 characters").optional().or(z.literal("")),
  subscriptionEndsAt: z.string().optional().or(z.literal("")).nullable(),
  hasWebsite: z.boolean().default(false),
  weeklyWebsiteOrders: z.number().int().min(0).optional().nullable(),
  skillBusinessFoundation: z.number().int().min(1).max(10).default(1),
  skillContent: z.number().int().min(1).max(10).default(1),
  skillFunnels: z.number().int().min(1).max(10).default(1),
  skillAds: z.number().int().min(1).max(10).default(1),
  skillSales: z.number().int().min(1).max(10).default(1),
  skillOverallMarketing: z.number().int().min(1).max(10).default(1),
  weeklyLearningHours: z.number().int().min(1).max(80).default(1), // hours per day (slider 1–24; ≤80 keeps legacy per-week values valid)
  teamSize: z.string().optional().or(z.literal("")),
  businessStartedFrom: z.string().optional().or(z.literal("")),
  instagramStats: z.string().optional().or(z.literal("")),
  facebookStats: z.string().optional().or(z.literal("")),
  websiteUrl: z.string().optional().or(z.literal("")),
  revenueGoalAfterTbt: z.string().optional().or(z.literal("")),
});

type MemberUpdateInput = z.infer<typeof memberUpdateSchema>;

export default function MembersListPage() {
  const router = useRouter();
  // The same list serves /users: general /home sign-ups, kept apart from members.
  const isUsers = usePathname()?.startsWith("/users") ?? false;
  const audience = isUsers ? "users" : "members";
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const limit = 10;

  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [viewingMember, setViewingMember] = useState<any | null>(null);
  const [progressMemberId, setProgressMemberId] = useState<string | null>(null);
  const [editingMember, setEditingMember] = useState<any | null>(null);
  const [deletingMemberId, setDeletingMemberId] = useState<string | null>(null);
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [editKycDoc, setEditKycDoc] = useState<File | null>(null);
  const [editIsUploading, setEditIsUploading] = useState(false);
  const [editProfilePhotoUrl, setEditProfilePhotoUrl] = useState<string>("");
  const [editIsUploadingPhoto, setEditIsUploadingPhoto] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [pendingBadge, setPendingBadge] = useState(0);
  // Multi-dimensional facet state (batch, plan, verification, etc.).
  // Applied on top of the search + status-tab filter. Owns nothing
  // itself — MembersFilterDrawer emits changes here and useListMembers
  // encodes them into the query string.
  const [facets, setFacets] = useState<MemberFilters>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  // FIX-03: track original batch to warn on reassignment
  const [originalBatchId, setOriginalBatchId] = useState<string>("");
  // FIX-12: batch selected during approval (separate from edit form)
  const [approveBatchId, setApproveBatchId] = useState<string>("");

  // CP-14: per-member course module override state
  const [editModuleOverride, setEditModuleOverride] = useState<boolean>(false);
  const [editAllowedModules, setEditAllowedModules] = useState<string[]>([]);
  // CV-09: admin-assigned business category visibility
  const [editBusinessCategories, setEditBusinessCategories] = useState<string[]>([]);

  const menuRef = useRef<HTMLDivElement>(null);
  const editKycRef = useRef<HTMLInputElement>(null);
  const editPhotoRef = useRef<HTMLInputElement>(null);
  const callAllocRef = useRef<MemberCallAllocationHandle>(null);

  const onlineOnly = statusFilter === "__online";
  const { data, isLoading, isError, refetch } = useListMembers({ page, limit, search, status: onlineOnly ? "" : statusFilter, facets, audience, online: onlineOnly });
  const { data: onlineData } = useOnlineMembers(audience, 1);
  const onlineCount = audience === "users" ? onlineData?.users : onlineData?.members;
  const { data: pendingData, refetch: refetchPending } = useListMembers({ page: 1, limit: 1, status: 'pending', audience });
  const updateMember = useUpdateMember();
  const deleteMember = useDeleteMember();
  const approveMember = useApproveMember();
  const { data: managers } = useGetManagers();
  const uploadImage = useUploadImage();
  const { data: tiersData } = useListTiers();
  const tiers = (tiersData as any)?.data || [];
  const { data: workshopsData } = useListWorkshops();
  const allWorkshops = (workshopsData as any)?.data || [];
  const { data: batchesData } = useListBatches();
  const batches = (batchesData as any)?.data || [];
  const { data: moduleConfigs = [] } = useModuleConfigs();

  const members = data?.data || [];
  const total = data?.meta?.total || 0;
  const totalPages = Math.ceil(total / (limit || 10));

  // Distinct facet-option lists derived from whatever members are
  // currently loaded. Good enough as a "quick-start" — the drawer can
  // narrow to values that are actually present rather than showing a
  // long list of every string ever entered. Refreshes automatically
  // as the list re-fetches.
  const facetOptionLists = useMemo(() => {
    const uniq = (key: keyof typeof members[number]) => {
      const set = new Set<string>();
      for (const m of members as any[]) {
        const v = m?.[key];
        if (typeof v === 'string' && v.trim()) set.add(v.trim());
      }
      return Array.from(set).sort();
    };
    return {
      states: uniq('state'),
      cities: uniq('city'),
      businessTypes: uniq('businessType' as any),
      sectors: uniq('sector'),
      industries: uniq('industry'),
    };
  }, [members]);

  // Master-data lists power the filter drawer facets.
  const { data: cities } = useCities();
  const { data: states } = useStates();
  const { data: businessTypes, isLoading: businessTypesLoading } = useBusinessTypes();
  const createCity = useCreateCity();
  const createBusinessType = useCreateBusinessType();

  // States list fetched early — independent of form, powers the edit modal dropdown.
  const { data: locationStates, isLoading: locationStatesLoading } = useLocationStates();

  /**
   * Union master-data lists (authoritative) with distinct values found
   * on the currently loaded members. Master is the source of truth but
   * we merge to catch any brand-new value a page hasn't refreshed yet.
   */
  const filterFacetLists = useMemo(() => {
    const merge = (masterNames: string[], derived: string[]) => {
      const set = new Set<string>();
      for (const s of masterNames) if (s?.trim()) set.add(s.trim());
      for (const s of derived) if (s?.trim()) set.add(s.trim());
      return Array.from(set).sort((a, b) => a.localeCompare(b));
    };
    return {
      states: merge((states ?? []).map((o) => o.name), facetOptionLists.states),
      cities: merge((cities ?? []).map((o) => o.name), facetOptionLists.cities),
      businessTypes: merge((businessTypes ?? []).map((o) => o.name), facetOptionLists.businessTypes),
    };
  }, [states, cities, businessTypes, facetOptionLists]);

  const activeFacetCount = countActiveFacets(facets);

  /**
   * Export the current filter selection as a CSV. Uses fetch (not
   * apiClient) because we want the raw blob, not the JSON-unwrapped
   * response. Authorization header comes from apiClient's Clerk
   * interceptor by first triggering a lightweight authenticated call
   * — cheaper than replicating the token-fetch pattern here.
   */
  const handleExport = async () => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      // The same facet + status + search params the list endpoint sees.
      // Backend `buildMembersWhereClause` handles them identically for
      // /api/members and /api/members/export.
      let qs = `audience=${audience}&`;
      if (search) qs += `search=${encodeURIComponent(search)}&`;
      if (statusFilter) qs += `status=${statusFilter}&`;
      const facetQs = encodeMemberFilters(facets);
      if (facetQs) qs += facetQs;
      // apiClient normally unwraps response.data; for a CSV blob we
      // bypass it and call fetch directly with the same base URL +
      // Bearer token attached by the interceptor's onFulfilled hook.
      // Trick: apiClient's baseURL is what we want to prefix.
      const url = `/api/members/export${qs ? `?${qs.replace(/&$/, '')}` : ''}`;
      const res = await apiClient.get(url, { responseType: 'blob' as any });
      // apiClient response interceptor may still unwrap; handle both shapes.
      const blob: Blob = res instanceof Blob ? res : (res as any)?.data ?? res;
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = `members-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(href);
    } catch (err) {
      console.error('Export failed', err);
      alert('Export failed — check the console for details.');
    } finally {
      setExportBusy(false);
    }
  };

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    control,
    formState: { errors, isSubmitting: isUpdating }
  } = useForm<MemberUpdateInput>({
    resolver: zodResolver(memberUpdateSchema)
  });

  const watchChannels = watch("marketingChannels") || [];
  const watchHasSMM = watch("hasMarketingTeam");

  // Cascading city dropdown — depends on the watched state field.
  const skipCityClearRef = useRef(false);
  const watchEditState = watch("state");
  const editStateIsoCode = locationStates?.find((s) => s.name === watchEditState)?.id ?? "";
  const { data: locationCities, isLoading: locationCitiesLoading } = useLocationCities(editStateIsoCode);

  useEffect(() => {
    if (skipCityClearRef.current) { skipCityClearRef.current = false; return; }
    setValue("city", "");
  }, [watchEditState]); // eslint-disable-line react-hooks/exhaustive-deps
  const watchHasVideo = watch("hasVideoEditing");
  const watchPlan = watch("membershipPlan");
  const watchHasWebsite = watch("hasWebsite");
  const watchSkillBF = watch("skillBusinessFoundation");
  const watchSkillContent = watch("skillContent");
  const watchSkillFunnels = watch("skillFunnels");
  const watchSkillAds = watch("skillAds");
  const watchSkillSales = watch("skillSales");
  const watchSkillOM = watch("skillOverallMarketing");
  const watchLearningHours = watch("weeklyLearningHours");

  const toggleChannel = (channel: string) => {
    if (watchChannels.includes(channel)) {
      setValue("marketingChannels", watchChannels.filter(c => c !== channel), { shouldDirty: true });
    } else {
      setValue("marketingChannels", [...watchChannels, channel], { shouldDirty: true });
    }
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setActiveMenuId(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    const count = (pendingData as any)?.meta?.total ?? 0;
    setPendingBadge(count);
  }, [pendingData]);


  useEffect(() => {
    if (editingMember) {
      setOriginalBatchId(editingMember.batchId || "");
      setApproveBatchId(editingMember.batchId || "");
      setEditProfilePhotoUrl(editingMember.profilePhotoUrl || "");
      setEditBusinessCategories(Array.isArray((editingMember as any).businessCategories) ? (editingMember as any).businessCategories : []);
      skipCityClearRef.current = true;
      reset({
        firstName: editingMember.firstName || "",
        lastName: editingMember.lastName || "",
        dob: editingMember.dob ? new Date(editingMember.dob).toISOString().split('T')[0] : "",
        gender: editingMember.gender || "",
        email: editingMember.email || "",
        phone: editingMember.phone || "",
        city: editingMember.city || "",
        state: editingMember.state || "",
        pincode: editingMember.pincode || "",
        businessName: editingMember.businessName || "",
        businessEstablishedOn: editingMember.businessEstablishedOn ? new Date(editingMember.businessEstablishedOn).toISOString().split('T')[0] : "",
        productServiceType: editingMember.productServiceType || "",
        instagramLink: editingMember.instagramLink || "",
        annualTurnover: editingMember.annualTurnover || "",
        goalAfter90Days: editingMember.goalAfter90Days || "",
        preferredSessionMode: editingMember.preferredSessionMode || "",
        gstNumber: editingMember.gstNumber || "",
        marketingChannels: editingMember.marketingChannels || [],
        marketingChannelName: editingMember.marketingChannelName || "",
        domainHostingDetails: editingMember.domainHostingDetails || "",
        businessAddress: editingMember.businessAddress || "",
        challenge1: editingMember.currentChallenges?.[0] || "",
        challenge2: editingMember.currentChallenges?.[1] || "",
        challenge3: editingMember.currentChallenges?.[2] || "",
        hasMarketingTeam: editingMember.hasMarketingTeam || false,
        marketingTeamDetails: editingMember.marketingTeamDetails || "",
        hasVideoEditing: editingMember.hasVideoEditing || false,
        videoEditingDetails: editingMember.videoEditingDetails || "",
        notes: editingMember.notes || "",
        status: editingMember.status || "active",
        membershipPlan: editingMember.membershipPlan || "free",
        verificationStatus: editingMember.verificationStatus || "awaiting_kyc",
        accountManagerId: editingMember.accountManagerId || "",
        batchId: editingMember.batchId || "",
        currentTier: editingMember.currentTier ?? 1,
        subscriptionEndsAt: "",
        hasWebsite: editingMember.hasWebsite || false,
        weeklyWebsiteOrders: editingMember.weeklyWebsiteOrders ?? null,
        skillBusinessFoundation: editingMember.skillBusinessFoundation ?? 1,
        skillContent: editingMember.skillContent ?? 1,
        skillFunnels: editingMember.skillFunnels ?? 1,
        skillAds: editingMember.skillAds ?? 1,
        skillSales: editingMember.skillSales ?? 1,
        skillOverallMarketing: editingMember.skillOverallMarketing ?? 1,
        weeklyLearningHours: editingMember.weeklyLearningHours ?? 1,
        teamSize: editingMember.teamSize || "",
        businessStartedFrom: editingMember.businessStartedFrom || "",
        instagramStats: editingMember.instagramStats || "",
        facebookStats: editingMember.facebookStats || "",
        websiteUrl: editingMember.websiteUrl || "",
        revenueGoalAfterTbt: editingMember.revenueGoalAfterTbt || "",
      });
    }
  }, [editingMember, reset]);

  if (isLoading && page === 1 && !search) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center py-40">
          <Loader2 size={40} className="animate-spin text-[#dc2626]" />
        </div>
      </DashboardLayout>
    );
  }

  const formatLabel = (value: string) =>
    value === 'account_manager' ? 'Business Coach' : value.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active': return 'text-green-500 bg-green-500/10 border-green-500/20';
      case 'inactive': return 'text-yellow-500 bg-yellow-500/10 border-yellow-500/20';
      case 'suspended': return 'text-red-500 bg-red-500/10 border-red-500/20';
      case 'paused': return 'text-gray-400 bg-gray-400/10 border-gray-400/20';
      case 'pending': return 'text-orange-400 bg-orange-400/10 border-orange-400/20';
      default: return 'text-gray-500 bg-gray-500/10 border-gray-500/20';
    }
  };

  const getPlanColor = (plan: string) => {
    switch (plan) {
      case 'premium': return 'text-purple-500 border-purple-500/30 bg-purple-500/5';
      case 'vip': return 'text-yellow-500 border-yellow-500/30 bg-yellow-500/5';
      case 'enterprise': return 'text-orange-500 border-orange-500/30 bg-orange-500/5';
      case 'starter': return 'text-blue-500 border-blue-500/30 bg-blue-500/5';
      default: return 'text-gray-400 border-gray-400/30 bg-gray-400/5';
    }
  };

  const handleEditPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast.error("Please upload an image file"); return; }
    setEditIsUploadingPhoto(true);
    try {
      const result = await uploadImage.mutateAsync({ file, pathPrefix: "members/avatars" });
      setEditProfilePhotoUrl(result.publicUrl);
      toast.success("Photo uploaded");
    } catch {
      toast.error("Photo upload failed");
    } finally {
      setEditIsUploadingPhoto(false);
      e.target.value = "";
    }
  };

  const onUpdateSubmit = async (formData: MemberUpdateInput) => {
    try {
      setEditIsUploading(true);
      const { challenge1, challenge2, challenge3, password, ...rest } = formData;
      const payload: any = {
        ...rest,
        currentChallenges: [challenge1, challenge2, challenge3].filter(Boolean),
      };
      if (password && password.trim() !== "") {
        payload.password = password;
      }
      if (editProfilePhotoUrl !== (editingMember.profilePhotoUrl || "")) {
        payload.profilePhotoUrl = editProfilePhotoUrl;
      }
      if (editKycDoc) {
        try {
          const { publicUrl } = await uploadImage.mutateAsync({ file: editKycDoc, pathPrefix: "members/kyc" });
          payload.kycDocumentUrl = publicUrl;
        } catch {
          toast.error("KYC document upload failed — other changes will still be saved");
        }
      }
      // CP-14: send module override only if the admin explicitly changed it
      const originalMods = (editingMember as any).allowedModules;
      const hadOverride = Array.isArray(originalMods);
      if (editModuleOverride) {
        payload.overrideModules = true;
        payload.allowedModules = editAllowedModules;
      } else if (hadOverride) {
        payload.overrideModules = false;
      }
      // CV-09: always send businessCategories (empty array = no restriction)
      payload.businessCategories = editBusinessCategories;
      await updateMember.mutateAsync({ id: editingMember.id, data: payload });
      // Support calls (plan duration + own numbers) save through their own endpoint,
      // which only lets an Admin, Super Admin or the member's Business Coach change them.
      try {
        await callAllocRef.current?.saveIfChanged();
      } catch (err: any) {
        toast.error(`Member saved, but support calls were not: ${err?.message || "please try again"}`);
        return;
      }
      toast.success("Member updated successfully");
      setEditingMember(null);
      setShowEditPassword(false);
      setEditKycDoc(null);
      setEditProfilePhotoUrl("");
      refetch();
    } catch (err: any) {
      toast.error(err.message || "Failed to update member");
    } finally {
      setEditIsUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (deleteMember.isPending) return;
    try {
      const result: any = await deleteMember.mutateAsync(id);
      if (result?.clerkDeleted === false) {
        toast("Member deleted, but their Clerk account could not be removed — delete it in the Clerk dashboard.", { icon: "⚠️", duration: 8000 });
      } else {
        toast.success("Member deleted permanently");
      }
      setDeletingMemberId(null);
      refetch();
    } catch (err: any) {
      toast.error(err.message || "Failed to delete member");
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6 font-sans">
        
        {/* Header Section */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex gap-3 items-start">
            <div className="w-1 bg-[#dc2626] rounded-full min-h-[44px]" />
            <div>
              <h1 className="font-rajdhani text-2xl font-bold tracking-tight text-[#f0f0f0] uppercase">{isUsers ? "Users" : "Community Members"}</h1>
              <p className="text-[12px] text-[#888] font-medium uppercase tracking-[1px] font-rajdhani">
                {isUsers
                  ? "General users who signed up on /home. They move to Members once they submit the onboarding form, are approved, or are put in a batch."
                  : "Manage TBT member profiles and business records."}
              </p>
            </div>
          </div>

          <button 
            onClick={() => router.push("/members/add")}
            className="flex items-center gap-2 bg-[#dc2626] text-white px-6 py-2.5 rounded-md font-rajdhani font-bold text-[13px] tracking-[1.5px] uppercase hover:bg-red-700 transition-all shadow-[0_0_20px_rgba(220,38,38,0.2)] active:scale-95 shrink-0"
          >
            <Plus size={16} strokeWidth={3} />
            Add New Member
          </button>
        </div>

        {/* Stats Summary */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
           {[
             { label: 'Total Members', value: total, icon: Users, color: 'text-[#dc2626]' },
             { label: 'Online Now', value: onlineCount ?? '—', icon: Clock, color: 'text-green-500' },
             { label: 'Premium Plans', value: members.filter((m:any) => ['premium', 'vip', 'enterprise'].includes(m.membershipPlan)).length, icon: Shield, color: 'text-purple-500' },
             { label: 'Pending Approval', value: pendingBadge, icon: Clock, color: 'text-orange-400' }
           ].map((stat, i) => (
             <div key={i} className="bg-[#181818] border border-[#2a2a2a] p-4 rounded-xl flex items-center gap-4">
               <div className={cn("p-2.5 rounded-lg bg-[#1a1a1a] border border-[#333]", stat.color)}>
                 <stat.icon size={20} />
               </div>
               <div>
                 <p className="text-[10px] text-[#888] uppercase font-bold tracking-wider font-rajdhani">{stat.label}</p>
                 <p className="text-xl font-bold text-[#f0f0f0] font-rajdhani">{stat.value}</p>
               </div>
             </div>
           ))}
        </div>

        {/* Table Section */}
        <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden shadow-2xl relative">
          
          {/* Status Filter Tabs */}
          <div className="px-4 pt-4 flex gap-2 border-b border-[#2a2a2a] pb-0 flex-wrap">
            {[
              { label: 'All', value: '' },
              { label: 'Active', value: 'active' },
              { label: 'Pending', value: 'pending', badge: pendingBadge },
              { label: 'Inactive', value: 'inactive' },
              { label: 'Suspended', value: 'suspended' },
              { label: '● Online now', value: '__online', badge: onlineCount, badgeClass: 'bg-[#22c55e]' },
            ].map((tab: { label: string; value: string; badge?: number | null; badgeClass?: string }) => (
              <button
                key={tab.value}
                onClick={() => { setStatusFilter(tab.value); setPage(1); }}
                className={cn(
                  "relative px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest font-rajdhani border-b-2 transition-all flex items-center gap-1.5",
                  statusFilter === tab.value
                    ? "text-[#dc2626] border-[#dc2626]"
                    : "text-[#888] border-transparent hover:text-[#a0a0a0]"
                )}
              >
                {tab.label}
                {tab.badge != null && tab.badge > 0 && (
                  <span className={cn(tab.badgeClass ?? "bg-orange-500", "text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none")}>
                    {tab.badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="p-4 border-b border-[#2a2a2a] flex flex-col md:flex-row gap-4 items-center justify-between bg-[#1a1a1a]/50">
            <div className="relative w-full md:w-[400px]">
              <input
                type="text"
                placeholder="SEARCH MEMBERS..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full bg-[#141414] border border-[#333] rounded-md py-2.5 pl-10 pr-4 text-[12px] font-rajdhani font-bold tracking-wider outline-none focus:border-[#dc2626] transition-all text-[#f0f0f0] placeholder:text-[#777]"
              />
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#777]" />
            </div>

            <div className="flex items-center gap-3 w-full md:w-auto">
              <button
                onClick={() => setFilterOpen(true)}
                className={cn(
                  "flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-[11px] font-bold font-rajdhani uppercase tracking-widest transition-all",
                  activeFacetCount > 0
                    ? "bg-[#dc2626]/10 border border-[#dc2626] text-[#dc2626]"
                    : "bg-[#141414] border border-[#333] text-[#a0a0a0] hover:border-[#606060]",
                )}
              >
                <Filter size={14} /> Filter
                {activeFacetCount > 0 && (
                  <span className="bg-[#dc2626] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none">
                    {activeFacetCount}
                  </span>
                )}
              </button>
              <button
                onClick={handleExport}
                disabled={exportBusy}
                className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-2.5 bg-[#141414] border border-[#333] rounded-md text-[11px] font-bold text-[#a0a0a0] font-rajdhani uppercase tracking-widest hover:border-[#606060] transition-all disabled:opacity-50 disabled:cursor-wait"
              >
                <Download size={14} /> {exportBusy ? "Exporting…" : "Export"}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto min-h-[400px]">
            {isError ? (
              <div className="text-center py-20 space-y-4">
                <XCircle size={40} className="mx-auto text-[#dc2626] opacity-50" />
                <p className="text-[#dc2626] font-rajdhani font-bold uppercase tracking-widest">Connection Error</p>
              </div>
            ) : members.length === 0 ? (
               <div className="text-center py-20 space-y-4">
                <Users size={40} className="mx-auto text-[#666]" />
                <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest">No Members Found</p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#1a1a1a] border-b border-[#2a2a2a]">
                    <th className="px-6 py-4 text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Member Profile</th>
                    <th className="px-6 py-4 text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Member ID</th>
                    <th className="px-6 py-4 text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Business Coach</th>
                    <th className="px-6 py-4 text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani text-center">Status</th>
                    <th className="px-6 py-4 text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Plan</th>
                    <th className="px-6 py-4 text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani text-right">Joined Date</th>
                    <th className="px-6 py-4 w-[50px]"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2a2a2a]">
                  {members.map((member: any) => (
                    <tr key={member.id} className="group hover:bg-white/[0.02] transition-colors relative">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-lg bg-[#1f1f1f] border border-[#333] flex-shrink-0 overflow-hidden relative group-hover:border-[#dc2626]/30 transition-colors">
                            {member.profilePhotoUrl ? (
                              <img src={member.profilePhotoUrl} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#666]">
                                <User size={20} />
                              </div>
                            )}
                          </div>
                          <div>
                            <p className="text-[13.5px] font-bold text-[#f0f0f0] group-hover:text-[#dc2626] transition-colors flex items-center gap-1.5">
                              <span
                                className={cn("inline-block w-2 h-2 rounded-full flex-shrink-0", member.onlineNow ? "bg-[#22c55e] shadow-[0_0_6px_#22c55e]" : "bg-[#3f3f3f]")}
                                title={member.onlineNow ? "Online now" : lastSeenExact(member.presenceLastSeenAt)}
                                aria-label={member.onlineNow ? "Online now" : "Offline"}
                              />
                              {member.firstName} {member.lastName}
                            </p>
                            <p
                              className={cn("text-[10.5px] mt-0.5", member.onlineNow ? "text-[#22c55e] font-semibold" : "text-[#777]")}
                              title={lastSeenExact(member.presenceLastSeenAt)}
                            >
                              {member.onlineNow ? "Online now" : lastSeenLabel(member.presenceLastSeenAt)}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5">
                               <Mail size={10} className="text-[#777]" />
                               <p className="text-[11px] text-[#888] truncate max-w-[150px]">{member.email}</p>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-rajdhani font-bold text-[12px] tracking-[1px] text-[#a0a0a0] bg-[#1a1a1a] px-2 py-1 rounded border border-[#333]">
                          {member.memberId}
                        </span>
                      </td>
                      <td className="px-6 py-4" data-testid="member-account-manager">
                        {member.accountManager?.fullName ? (
                          <div className="flex items-center gap-2 min-w-0">
                            <UserCheck size={13} className="text-[#a0a0a0] shrink-0" />
                            <span className="text-[12.5px] text-[#e0e0e0] font-medium truncate max-w-[160px]" title={member.accountManager.fullName}>
                              {member.accountManager.fullName}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#666] italic">Unassigned</span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-center">
                        <div className={cn(
                          "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold uppercase tracking-wider font-rajdhani",
                          getStatusColor(member.status || 'active')
                        )}>
                          {member.status === 'active' ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                          {formatLabel(member.status || 'active')}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className={cn(
                          "inline-flex items-center gap-1.5 px-3 py-1 rounded border text-[11px] font-bold font-rajdhani tracking-wider uppercase",
                          getPlanColor(member.membershipPlan || '')
                        )}>
                          {formatLabel(member.membershipPlan || 'free')}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <p className="text-[11px] text-[#f0f0f0] font-medium font-rajdhani">
                          {safeFormatDate(member.createdAt)}
                        </p>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="relative">
                          <button 
                            onClick={(e) => {
                                e.stopPropagation();
                                setActiveMenuId(activeMenuId === member.id ? null : member.id);
                            }}
                            className="text-[#777] hover:text-white p-1 rounded hover:bg-[#2a2a2a] transition-all"
                          >
                            <MoreVertical size={16} />
                          </button>

                          {activeMenuId === member.id && (
                            <div 
                              ref={menuRef}
                              className="absolute right-0 mt-2 w-48 bg-[#141414] border border-[#2a2a2a] rounded-lg shadow-2xl z-[100] py-1 overflow-hidden"
                            >
                              <button
                                onClick={() => { router.push(`/members/${member.id}`); setActiveMenuId(null); }}
                                className="w-full flex items-center gap-3 px-4 py-2.5 text-[12px] text-[#a0a0a0] hover:text-white hover:bg-[#2a2a2a] transition-colors font-bold uppercase tracking-wider font-rajdhani"
                              >
                                <Eye size={14} className="text-blue-500" /> View Details
                              </button>
                              <button
                                onClick={() => {
                                    setViewingMember(member);
                                    setActiveMenuId(null);
                                }}
                                className="w-full flex items-center gap-3 px-4 py-2.5 text-[12px] text-[#a0a0a0] hover:text-white hover:bg-[#2a2a2a] transition-colors font-bold uppercase tracking-wider font-rajdhani"
                              >
                                <Eye size={14} className="text-blue-500" /> View Member
                              </button>
                              <button
                                onClick={() => { setProgressMemberId(member.id); setActiveMenuId(null); }}
                                className="w-full flex items-center gap-3 px-4 py-2.5 text-[12px] text-[#a0a0a0] hover:text-white hover:bg-[#2a2a2a] transition-colors font-bold uppercase tracking-wider font-rajdhani"
                              >
                                <Trophy size={14} className="text-yellow-500" /> View Progress
                              </button>
                              <button
                                onClick={() => {
                                    setEditingMember(member);
                                    const mods = (member as any).allowedModules;
                                    setEditModuleOverride(Array.isArray(mods));
                                    setEditAllowedModules(Array.isArray(mods) ? mods : []);
                                    setEditBusinessCategories(Array.isArray((member as any).businessCategories) ? (member as any).businessCategories : []);
                                    setActiveMenuId(null);
                                }}
                                className="w-full flex items-center gap-3 px-4 py-2.5 text-[12px] text-[#a0a0a0] hover:text-white hover:bg-[#2a2a2a] transition-colors font-bold uppercase tracking-wider font-rajdhani"
                              >
                                <Pencil size={14} className="text-green-500" /> Edit Member
                              </button>
                              <button 
                                onClick={() => {
                                    setDeletingMemberId(member.id);
                                    setActiveMenuId(null);
                                }}
                                className="w-full flex items-center gap-3 px-4 py-2.5 text-[12px] text-[#a0a0a0] hover:text-red-500 hover:bg-red-500/10 transition-colors font-bold uppercase tracking-wider font-rajdhani"
                              >
                                <Trash2 size={14} className="text-red-500" /> Delete Member
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {!isLoading && members.length > 0 && (
            <div className="px-6 py-4 border-t border-[#2a2a2a] bg-[#1a1a1a]/30 flex items-center justify-between">
              <p className="text-[11px] text-[#888] font-medium uppercase tracking-[1px] font-rajdhani">
                Showing <span className="text-[#a0a0a0] font-bold">{(page-1)*limit + 1}</span> to <span className="text-[#a0a0a0] font-bold">{Math.min(page*limit, total)}</span> of <span className="text-[#a0a0a0] font-bold">{total}</span> members
              </p>
              
              <div className="flex items-center gap-1.5">
                <button 
                  onClick={() => setPage(p => Math.max(1, p-1))}
                  disabled={page === 1}
                  className="w-8 h-8 flex items-center justify-center bg-[#141414] border border-[#333] rounded text-[#888] hover:text-white disabled:opacity-20 transition-all"
                >
                  <ChevronLeft size={16} />
                </button>
                <button 
                  onClick={() => setPage(p => Math.min(totalPages, p+1))}
                  disabled={page === totalPages || totalPages === 0}
                  className="w-8 h-8 flex items-center justify-center bg-[#141414] border border-[#333] rounded text-[#888] hover:text-white disabled:opacity-20 transition-all"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* VIEW MODAL - ALL FIELDS */}
      {viewingMember && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-5xl rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-8 py-6 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <div className="flex items-center gap-3">
                <Eye className="text-blue-500" size={20} />
                <h3 className="font-rajdhani text-xl font-bold uppercase tracking-widest">Complete Member Dossier</h3>
              </div>
              <button onClick={() => setViewingMember(null)} className="text-[#888] hover:text-white transition-colors">
                <X size={20} />
              </button>
            </div>
            <div className="p-8 max-h-[80vh] overflow-y-auto font-sans">
              <div className="space-y-10">
                
                <div className="flex items-center gap-8 bg-[#1a1a1a] p-6 rounded-2xl border border-[#2a2a2a]">
                  <div className="w-28 h-28 rounded-2xl bg-[#0a0a0a] border border-[#333] overflow-hidden shadow-xl">
                    {viewingMember.profilePhotoUrl ? (
                      <img src={viewingMember.profilePhotoUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#222]">
                        <User size={50} />
                      </div>
                    )}
                  </div>
                  <div>
                    <h2 className="text-3xl font-bold text-white tracking-tight leading-none mb-3">
                      {viewingMember.firstName} {viewingMember.lastName}
                    </h2>
                    <div className="flex flex-wrap gap-3">
                      <span className="font-rajdhani font-bold text-[12px] tracking-[1.5px] text-[#a0a0a0] bg-[#0a0a0a] px-3 py-1 rounded border border-[#333] uppercase">
                        {viewingMember.memberId}
                      </span>
                      <div className={cn(
                        "inline-flex items-center gap-2 px-3 py-1 rounded-full border text-[11px] font-bold uppercase tracking-wider font-rajdhani",
                        getStatusColor(viewingMember.status)
                      )}>
                        {formatLabel(viewingMember.status || '')}
                      </div>
                      <div className={cn(
                        "inline-flex items-center px-3 py-1 rounded border text-[11px] font-bold font-rajdhani tracking-wider uppercase",
                        getPlanColor(viewingMember.membershipPlan)
                      )}>
                        {formatLabel(viewingMember.membershipPlan || 'free')}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
                  <section>
                    <h4 className="flex items-center gap-2 text-[#dc2626] font-rajdhani font-bold text-[13px] uppercase tracking-[2px] mb-5">
                      <User size={16} /> Identity & Context
                    </h4>
                    <div className="space-y-4 bg-[#0a0a0a]/30 p-5 rounded-xl border border-[#1f1f1f]">
                      <InfoItem label="Email Address" value={viewingMember.email} />
                      <InfoItem label="Phone Contact" value={viewingMember.phone || 'N/A'} />
                      <InfoItem label="Date of Birth" value={safeFormatDate(viewingMember.dob)} />
                      <InfoItem label="Gender" value={viewingMember.gender || 'N/A'} />
                      <InfoItem label="Location" value={`${viewingMember.city || ''}${viewingMember.state ? `, ${viewingMember.state}` : ''} ${viewingMember.pincode || ''}` || 'N/A'} />
                      <InfoItem label="Address" value={viewingMember.businessAddress || 'N/A'} />
                    </div>
                  </section>

                  <section>
                    <h4 className="flex items-center gap-2 text-[#dc2626] font-rajdhani font-bold text-[13px] uppercase tracking-[2px] mb-5">
                      <Building2 size={16} /> Business Profile
                    </h4>
                    <div className="space-y-4 bg-[#0a0a0a]/30 p-5 rounded-xl border border-[#1f1f1f]">
                      <InfoItem label="Enterprise Name" value={viewingMember.businessName || 'N/A'} />
                      <InfoItem label="Business Type" value={viewingMember.productServiceType || 'N/A'} />
                      <InfoItem
                        label="Assigned Categories"
                        value={
                          Array.isArray((viewingMember as any).businessCategories) && (viewingMember as any).businessCategories.length > 0
                            ? (viewingMember as any).businessCategories.join(", ")
                            : "All courses (no restriction)"
                        }
                      />
                      <InfoItem label="Established" value={safeFormatDate(viewingMember.businessEstablishedOn)} />
                      <InfoItem label="Annual Turnover" value={viewingMember.annualTurnover || 'N/A'} />
                      <InfoItem label="GST Identifier" value={viewingMember.gstNumber || 'N/A'} />
                      <InfoItem label="Instagram" value={viewingMember.instagramLink ? `@${viewingMember.instagramLink}` : 'N/A'} />
                    </div>
                  </section>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
                  <section>
                    <h4 className="flex items-center gap-2 text-[#dc2626] font-rajdhani font-bold text-[13px] uppercase tracking-[2px] mb-5">
                      <AlertCircle size={16} /> Challenges & Strategy
                    </h4>
                    <div className="space-y-4 bg-[#0a0a0a]/30 p-5 rounded-xl border border-[#1f1f1f]">
                      <InfoItem label="Challenge 1" value={viewingMember.currentChallenges?.[0] || 'None'} />
                      <InfoItem label="Challenge 2" value={viewingMember.currentChallenges?.[1] || 'None'} />
                      <InfoItem label="Challenge 3" value={viewingMember.currentChallenges?.[2] || 'None'} />
                      <InfoItem label="90-Day Goal" value={viewingMember.goalAfter90Days || 'N/A'} />
                      <InfoItem label="Preferred Session" value={viewingMember.preferredSessionMode || 'N/A'} />
                    </div>
                  </section>

                  <section>
                    <h4 className="flex items-center gap-2 text-[#dc2626] font-rajdhani font-bold text-[13px] uppercase tracking-[2px] mb-5">
                      <Target size={16} /> Marketing & Assets
                    </h4>
                    <div className="space-y-4 bg-[#0a0a0a]/30 p-5 rounded-xl border border-[#1f1f1f]">
                      <InfoItem label="Marketing Channels" value={viewingMember.marketingChannels?.join(", ") || 'None'} />
                      <InfoItem label="Secondary Channel" value={viewingMember.marketingChannelName || 'N/A'} />
                      <InfoItem label="Domain/Hosting" value={viewingMember.domainHostingDetails || 'N/A'} />
                      <InfoItem label="SMM Support" value={viewingMember.hasMarketingTeam ? 'Yes' : 'No'} />
                      <InfoItem label="Video Editing" value={viewingMember.hasVideoEditing ? 'Yes' : 'No'} />
                    </div>
                  </section>
                </div>

                <section>
                   <h4 className="flex items-center gap-2 text-[#dc2626] font-rajdhani font-bold text-[13px] uppercase tracking-[2px] mb-5">
                      <Shield size={16} /> System Control
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-5 bg-[#0a0a0a]/30 p-5 rounded-xl border border-[#1f1f1f]">
                       <InfoItem label="Verification" value={formatLabel(viewingMember.verificationStatus || '')} />
                       <InfoItem label="Business Coach" value={viewingMember.accountManager?.fullName || 'Unassigned'} />
                       <InfoItem label="Active Task" value={viewingMember.task || 'None'} />
                    </div>
                </section>

                {viewingMember.notes && (
                  <section className="pt-4 border-t border-[#2a2a2a]">
                    <label className="block text-[10px] text-[#888] font-bold uppercase tracking-widest mb-2 font-rajdhani">Administrative Observations</label>
                    <p className="text-[13px] text-[#a0a0a0] leading-relaxed italic">&quot;{viewingMember.notes}&quot;</p>
                  </section>
                )}
              </div>
            </div>
            <div className="px-8 py-6 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end">
              <button 
                onClick={() => setViewingMember(null)}
                className="bg-[#333] hover:bg-[#444] text-white px-8 py-2.5 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT MODAL */}
      {editingMember && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-5xl rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-8 py-6 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <div className="flex items-center gap-3">
                <Pencil className="text-green-500" size={20} />
                <h3 className="font-rajdhani text-xl font-bold uppercase tracking-widest">Edit Member</h3>
              </div>
              <button onClick={() => setEditingMember(null)} className="text-[#888] hover:text-white transition-colors">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmit(onUpdateSubmit)}>
              <div className="p-8 max-h-[75vh] overflow-y-auto font-sans space-y-10">

                {/* ── 01. Basic Info ─────────────────────────────────────── */}
                <section>
                  <h4 className="text-[11px] font-bold text-[#777] uppercase tracking-[3px] mb-6 border-b border-[#1f1f1f] pb-2">01. Basic Info</h4>
                  <div className="space-y-5">
                    {/* Profile Photo */}
                    <div className="flex items-start gap-5">
                      <div className="relative w-20 h-20 shrink-0">
                        <div className="w-20 h-20 rounded-xl bg-[#1a1a1a] border border-[#333] overflow-hidden flex items-center justify-center">
                          {editProfilePhotoUrl ? (
                            <img src={editProfilePhotoUrl} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <User size={28} className="text-[#666]" />
                          )}
                        </div>
                        {editProfilePhotoUrl && (
                          <button
                            type="button"
                            onClick={() => setEditProfilePhotoUrl("")}
                            className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-600 rounded-full flex items-center justify-center text-white hover:bg-red-700"
                          >
                            <X size={10} />
                          </button>
                        )}
                      </div>
                      <div className="space-y-2 pt-1">
                        <label className={cn(
                          "flex items-center gap-2 px-4 py-2 rounded-lg border border-[#333] text-[11px] font-bold font-rajdhani uppercase tracking-widest cursor-pointer transition-all",
                          editIsUploadingPhoto ? "text-[#777] pointer-events-none" : "text-[#a0a0a0] hover:border-[#606060] hover:text-white"
                        )}>
                          {editIsUploadingPhoto ? <Loader2 size={12} className="animate-spin" /> : <Camera size={12} />}
                          {editIsUploadingPhoto ? "Uploading..." : "Change Photo"}
                          <input
                            type="file"
                            ref={editPhotoRef}
                            accept="image/*"
                            className="hidden"
                            onChange={handleEditPhotoChange}
                            disabled={editIsUploadingPhoto}
                          />
                        </label>
                        <p className="text-[10px] text-[#777] uppercase tracking-wider font-rajdhani font-bold">JPG, PNG, WEBP · Max 2MB</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">First Name</label>
                        <input {...register("firstName")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                        {errors.firstName && <p className="text-[12px] text-red-500 mt-1">{errors.firstName.message}</p>}
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Last Name</label>
                        <input {...register("lastName")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">DOB</label>
                        <input type="date" {...register("dob")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm color-scheme-dark" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Gender</label>
                        <select {...register("gender")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="">Select...</option>
                          <option value="male">Male</option>
                          <option value="female">Female</option>
                          <option value="other">Other</option>
                          <option value="prefer_not_to_say">Prefer not to say</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Email</label>
                        <input {...register("email")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                        {errors.email && <p className="text-[12px] text-red-500 mt-1">{errors.email.message}</p>}
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Phone</label>
                        <div className="flex items-center bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 overflow-hidden focus-within:border-[#dc2626]">
                          <span className="px-4 text-[#888] font-bold text-sm border-r border-[#2a2a2a]">+91</span>
                          <input {...register("phone")} className="w-full h-full bg-transparent px-4 text-white text-sm outline-none" />
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">State</label>
                        <Controller
                          name="state"
                          control={control}
                          render={({ field }) => (
                            <CreatableSelect
                              value={field.value ?? ""}
                              onChange={field.onChange}
                              options={locationStates ?? []}
                              isLoading={locationStatesLoading}
                              placeholder="Search state…"
                            />
                          )}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">City</label>
                        <Controller
                          name="city"
                          control={control}
                          render={({ field }) => (
                            <CreatableSelect
                              value={field.value ?? ""}
                              onChange={field.onChange}
                              options={locationCities ?? []}
                              onCreate={(name) => createCity.mutateAsync(name)}
                              isLoading={locationCitiesLoading}
                              placeholder={editStateIsoCode ? "Search or add city…" : "Select a state first"}
                              disabled={!editStateIsoCode}
                            />
                          )}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Pincode</label>
                        <input {...register("pincode")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                    </div>
                  </div>
                </section>

                {/* ── 02. Business Info ──────────────────────────────────── */}
                <section>
                  <h4 className="text-[11px] font-bold text-[#777] uppercase tracking-[3px] mb-6 border-b border-[#1f1f1f] pb-2">02. Business Info</h4>
                  <div className="space-y-5">
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Business Name</label>
                        <input {...register("businessName")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Business Established On</label>
                        <input type="date" {...register("businessEstablishedOn")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm color-scheme-dark" />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Business Type</label>
                        <select {...register("productServiceType")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="">Select...</option>
                          <option value="Product-based">Product-based</option>
                          <option value="Service-based">Service-based</option>
                          <option value="Coaching">Coaching</option>
                          <option value="Both">Both</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Instagram Link</label>
                        <div className="flex items-center bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 overflow-hidden focus-within:border-[#dc2626]">
                          <span className="px-4 text-[#888] font-bold text-sm">@</span>
                          <input {...register("instagramLink")} className="w-full h-full bg-transparent pr-4 text-white text-sm outline-none" />
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Annual Turnover</label>
                        <select {...register("annualTurnover")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="">Select...</option>
                          <option value="Under 10L">Under 10L</option>
                          <option value="10L - 25L">10L - 25L</option>
                          <option value="25L - 50L">25L - 50L</option>
                          <option value="50L - 1Cr">50L - 1Cr</option>
                          <option value="1Cr - 5Cr">1Cr - 5Cr</option>
                          <option value="5Cr+">5Cr+</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Goal after 90 Days</label>
                        <input {...register("goalAfter90Days")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Preferred Session Mode</label>
                        <select {...register("preferredSessionMode")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="">Select...</option>
                          <option value="online">Online</option>
                          <option value="offline">Offline</option>
                          <option value="hybrid">Hybrid</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">GST Number</label>
                        <input {...register("gstNumber")} placeholder="22AAAAA0000A1Z5" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-3 font-rajdhani">Existing Marketing Channel</label>
                      <div className="flex flex-wrap gap-3">
                        {MARKETING_CHANNELS.map(ch => (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => toggleChannel(ch)}
                            className={cn(
                              "px-5 py-2 rounded-full text-[13px] font-medium transition-all border",
                              watchChannels.includes(ch)
                                ? "bg-[#dc2626] text-white border-[#dc2626]"
                                : "bg-[#2a2a2a] text-[#aaa] border-transparent hover:bg-[#333]"
                            )}
                          >
                            {ch}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Name of the Marketing Channel</label>
                      <input {...register("marketingChannelName")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Domain & Hosting Details</label>
                      <input {...register("domainHostingDetails")} placeholder="Provider, expiry dates, etc." className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Business Address</label>
                      <textarea {...register("businessAddress")} rows={3} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Total Members in Team</label>
                        <input {...register("teamSize")} placeholder="e.g. 5" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Business Started From</label>
                        <input {...register("businessStartedFrom")} placeholder="e.g. 2019 or Yet to Start" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Website URL</label>
                        <input {...register("websiteUrl")} placeholder="https://yourbrand.com" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Revenue Goal After TBT</label>
                        <input {...register("revenueGoalAfterTbt")} placeholder="e.g. 1Cr in 12 months" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Instagram Posts &amp; Followers</label>
                        <input {...register("instagramStats")} placeholder="e.g. 120 posts, 4.2K followers" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Facebook Posts &amp; Followers</label>
                        <input {...register("facebookStats")} placeholder="e.g. 80 posts, 2K followers" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                      </div>
                    </div>
                  </div>
                </section>

                {/* ── 03. Key Challenges & Support ──────────────────────── */}
                <section>
                  <h4 className="text-[11px] font-bold text-[#777] uppercase tracking-[3px] mb-6 border-b border-[#1f1f1f] pb-2">03. Key Challenges & Support</h4>
                  <div className="space-y-5">
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Challenge 1</label>
                      <input {...register("challenge1")} placeholder="Primary business obstacle" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Challenge 2</label>
                      <input {...register("challenge2")} placeholder="Secondary concern" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Challenge 3</label>
                      <input {...register("challenge3")} placeholder="Other support needed" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl p-5">
                        <div className="flex items-center justify-between mb-4">
                          <div>
                            <h4 className="text-[14px] text-white font-bold">Social Media Manager</h4>
                            <p className="text-[12px] text-[#888] mt-0.5">Existing support available?</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setValue("hasMarketingTeam", !watchHasSMM, { shouldDirty: true })}
                            className={cn("w-[44px] h-[24px] rounded-full relative transition-colors duration-300", watchHasSMM ? "bg-[#dc2626]" : "bg-[#444]")}
                          >
                            <div className={cn("w-[18px] h-[18px] bg-white rounded-full absolute top-[3px] transition-all duration-300", watchHasSMM ? "right-[3px]" : "left-[3px]")} />
                          </button>
                        </div>
                        <input {...register("marketingTeamDetails")} placeholder="Details..." className="w-full bg-[#141414] border border-[#2a2a2a] rounded-md h-9 px-3 text-white text-[13px] outline-none focus:border-[#dc2626]" />
                      </div>
                      <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl p-5">
                        <div className="flex items-center justify-between mb-4">
                          <div>
                            <h4 className="text-[14px] text-white font-bold">Video Editing</h4>
                            <p className="text-[12px] text-[#888] mt-0.5">In-house or outsourced?</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setValue("hasVideoEditing", !watchHasVideo, { shouldDirty: true })}
                            className={cn("w-[44px] h-[24px] rounded-full relative transition-colors duration-300", watchHasVideo ? "bg-[#dc2626]" : "bg-[#444]")}
                          >
                            <div className={cn("w-[18px] h-[18px] bg-white rounded-full absolute top-[3px] transition-all duration-300", watchHasVideo ? "right-[3px]" : "left-[3px]")} />
                          </button>
                        </div>
                        <input {...register("videoEditingDetails")} placeholder="Details..." className="w-full bg-[#141414] border border-[#2a2a2a] rounded-md h-9 px-3 text-white text-[13px] outline-none focus:border-[#dc2626]" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Notes</label>
                      <textarea {...register("notes")} rows={3} placeholder="Administrative observations..." className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
                    </div>
                  </div>
                </section>

                {/* ── 04. Skills & Growth ─────────────────────────────────── */}
                <section>
                  <h4 className="text-[11px] font-bold text-[#777] uppercase tracking-[3px] mb-6 border-b border-[#1f1f1f] pb-2">04. Skills & Growth</h4>
                  <div className="space-y-6">
                    <div>
                      <p className="text-[11px] font-bold text-[#888] uppercase tracking-widest mb-3 font-rajdhani">Does the member have a website?</p>
                      <div className="flex gap-3">
                        {([{ label: "Yes", val: true }, { label: "No", val: false }] as const).map(({ label, val }) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => {
                              setValue("hasWebsite", val, { shouldDirty: true });
                              if (!val) setValue("weeklyWebsiteOrders", null as any, { shouldDirty: true });
                            }}
                            className={cn("px-6 h-[40px] rounded-lg text-[13px] font-semibold border transition-colors",
                              watchHasWebsite === val
                                ? "bg-[#dc2626] text-white border-[#dc2626]"
                                : "bg-[#1a1a1a] text-[#888] border-[#2a2a2a] hover:border-[#555]"
                            )}
                          >{label}</button>
                        ))}
                      </div>
                    </div>
                    {watchHasWebsite && (
                      <div className="w-1/2">
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Weekly orders from website</label>
                        <input type="number" min={0}
                          {...register("weeklyWebsiteOrders", { valueAsNumber: true })}
                          placeholder="e.g. 50"
                          className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm"
                        />
                      </div>
                    )}
                    <div>
                      <p className="text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Rate skills (1–10)</p>
                      <p className="text-[12px] text-[#555] mb-5">1 = Beginner · 10 = Expert</p>
                      <div className="grid grid-cols-2 gap-x-10 gap-y-6">
                        {([
                          { name: "skillBusinessFoundation" as const, label: "Business Foundation", val: watchSkillBF },
                          { name: "skillContent" as const, label: "Content", val: watchSkillContent },
                          { name: "skillFunnels" as const, label: "Funnels", val: watchSkillFunnels },
                          { name: "skillAds" as const, label: "Ads", val: watchSkillAds },
                          { name: "skillSales" as const, label: "Sales", val: watchSkillSales },
                          { name: "skillOverallMarketing" as const, label: "Overall Marketing", val: watchSkillOM },
                        ] as const).map(({ name, label, val }) => (
                          <div key={name}>
                            <div className="flex justify-between items-center mb-2">
                              <label className="text-[12px] text-[#aaa]">{label}</label>
                              <span className="text-[14px] font-bold text-white tabular-nums">{val ?? 1}<span className="text-[#555] font-normal">/10</span></span>
                            </div>
                            <input type="range" min={1} max={10} step={1}
                              {...register(name, { valueAsNumber: true })}
                              className="w-full h-[6px] rounded-full cursor-pointer accent-[#dc2626]"
                            />
                            <div className="flex justify-between text-[11px] text-[#555] mt-1"><span>Beginner</span><span>Expert</span></div>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between items-center mb-2">
                        <p className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">Hours per day for learning</p>
                        <span className="text-[16px] font-bold text-white tabular-nums">{watchLearningHours ?? 1} <span className="text-[#555] text-[13px] font-normal">{(watchLearningHours ?? 1) === 1 ? "hr/day" : "hrs/day"}</span></span>
                      </div>
                      <input type="range" min={1} max={24} step={1}
                        {...register("weeklyLearningHours", { valueAsNumber: true })}
                        className="w-full h-[6px] rounded-full cursor-pointer accent-[#dc2626]"
                      />
                      <div className="flex justify-between text-[11px] text-[#555] mt-1"><span>1 hr</span><span>12 hrs</span><span>24 hrs</span></div>
                    </div>
                  </div>
                </section>

                {/* ── 05. Account Management ─────────────────────────────── */}
                <section>
                  <h4 className="text-[11px] font-bold text-[#777] uppercase tracking-[3px] mb-6 border-b border-[#1f1f1f] pb-2">05. Account Management</h4>
                  <div className="space-y-5">
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Membership Plan</label>
                        <select {...register("membershipPlan")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="free">Free</option>
                          <option value="starter">Starter</option>
                          <option value="premium">Premium</option>
                          <option value="vip">VIP</option>
                          <option value="enterprise">Enterprise</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Status</label>
                        <select {...register("status")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="active">Active</option>
                          <option value="inactive">Inactive</option>
                          <option value="paused">Paused</option>
                          <option value="suspended">Suspended</option>
                          <option value="pending">Pending</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Verification Status</label>
                        <select {...register("verificationStatus")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="awaiting_kyc">Awaiting KYC</option>
                          <option value="under_review">Under Review</option>
                          <option value="verified">Verified</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Business Coach</label>
                        <select {...register("accountManagerId")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="">Unassigned</option>
                          {managers?.map((m: any) => <option key={m.id} value={m.id}>{m.fullName}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Batch</label>
                        <select {...register("batchId")} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                          <option value="">No batch</option>
                          {batches.map((b: any) => (
                            <option key={b.id} value={b.id}>
                              {b.name}{b.startsAt ? ` · ${new Date(b.startsAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}` : ""}
                            </option>
                          ))}
                        </select>
                        {/* FIX-03: warn when batch is being changed on an existing member */}
                        {(() => {
                          const newBatchId = watch("batchId") || "";
                          if (originalBatchId && newBatchId && newBatchId !== originalBatchId) {
                            const oldBatch = batches.find((b: any) => b.id === originalBatchId);
                            const newBatch = batches.find((b: any) => b.id === newBatchId);
                            return (
                              <div className="mt-2 p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-lg text-[11px] text-yellow-400 leading-relaxed">
                                ⚠ Moving from <strong>{oldBatch?.name ?? "previous batch"}</strong> to <strong>{newBatch?.name ?? "new batch"}</strong>.
                                Their existing progress in the old batch will remain in the database but will no longer be visible to the member.
                              </div>
                            );
                          }
                          return null;
                        })()}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">
                        Access Tier <span className="normal-case text-[#777] font-normal">(controls locked content)</span>
                      </label>
                      <select {...register("currentTier", { valueAsNumber: true })} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                        {tiers.length === 0
                          ? <option value={1}>Tier 1 (Default)</option>
                          : tiers.map((t: any) => (
                            <option key={t.id} value={t.tierNumber}>{t.label} (Tier {t.tierNumber})</option>
                          ))
                        }
                      </select>
                    </div>
                    {watchPlan && watchPlan !== 'free' && (
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">
                          Subscription End Date <span className="normal-case text-[#777] font-normal">(set to create or extend access)</span>
                        </label>
                        <input
                          type="date"
                          {...register("subscriptionEndsAt")}
                          min={new Date().toISOString().split('T')[0]}
                          className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm color-scheme-dark"
                        />
                        <p className="text-[11px] text-[#888] mt-1.5">Leave blank to keep existing subscription unchanged.</p>
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">
                        Password <span className="normal-case text-[#777] font-normal">(leave blank to keep unchanged)</span>
                      </label>
                      <div className="flex items-center bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 overflow-hidden focus-within:border-[#dc2626]">
                        <input
                          type={showEditPassword ? "text" : "password"}
                          {...register("password")}
                          placeholder="Enter new password..."
                          className="w-full h-full bg-transparent px-4 text-white text-sm outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditPassword(p => !p)}
                          className="px-3 text-[#888] hover:text-white transition-colors"
                        >
                          {showEditPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                      {errors.password && <p className="text-[12px] text-red-500 mt-1">{errors.password.message}</p>}
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">KYC Document</label>
                      <div
                        onClick={() => editKycRef.current?.click()}
                        className="border-2 border-dashed border-[#333] hover:border-[#dc2626]/50 rounded-xl p-6 flex flex-col items-center justify-center text-center cursor-pointer transition-colors bg-[#1a1a1a]"
                      >
                        <UploadCloud size={24} className="text-[#666] mb-2" />
                        <p className="text-[13px] text-white font-medium mb-1">
                          {editKycDoc ? editKycDoc.name : editingMember?.kycDocumentUrl ? "Replace existing document" : "Click to upload Aadhaar / GST Certificate"}
                        </p>
                        <p className="text-[11px] text-[#888] uppercase tracking-wider">PDF, JPG up to 10MB</p>
                        <input
                          type="file"
                          ref={editKycRef}
                          accept=".pdf,.jpg,.jpeg,.png"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file && file.size <= 10 * 1024 * 1024) {
                              setEditKycDoc(file);
                            } else if (file) {
                              toast.error("File exceeds 10MB limit");
                            }
                          }}
                        />
                      </div>
                      {editKycDoc && (
                        <button
                          type="button"
                          onClick={() => setEditKycDoc(null)}
                          className="mt-2 text-[12px] text-red-500 hover:underline flex items-center gap-1"
                        >
                          <X size={12} /> Remove file
                        </button>
                      )}
                      {!editKycDoc && editingMember?.kycDocumentUrl && (
                        <a
                          href={editingMember.kycDocumentUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 text-[12px] text-blue-400 hover:underline flex items-center gap-1"
                        >
                          View current document
                        </a>
                      )}
                    </div>
                  </div>
                </section>

                {/* ── 06. Support Calls (plan duration + member's own call numbers) ── */}
                <MemberCallAllocationSection
                  ref={callAllocRef}
                  memberId={editingMember.id}
                  selectedPlan={watchPlan}
                  onDurationPicked={(days) => {
                    if (watchPlan && watchPlan !== "free") setValue("subscriptionEndsAt", endDateAfter(days));
                  }}
                />

                {/* CV-09: Assigned Business Categories */}
                <section className="px-8 py-6 border-b border-[#2a2a2a]">
                  <h3 className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-4">
                    Assigned Business Categories
                  </h3>
                  <p className="text-[#606060] text-xs mb-4">
                    Controls which courses are visible to this member. Leave all unchecked to show all courses.
                  </p>
                  <div className="space-y-2">
                    {(["Product", "Service", "Coaching"] as const).map((cat) => (
                      <label key={cat} className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={editBusinessCategories.includes(cat)}
                          onChange={(e) => {
                            setEditBusinessCategories(prev =>
                              e.target.checked ? [...prev, cat] : prev.filter((c) => c !== cat)
                            );
                          }}
                          className="accent-[#dc2626] w-4 h-4"
                        />
                        <span className="text-sm text-[#f0f0f0]">
                          {cat === "Product" ? "Product-Based Business" : cat === "Service" ? "Service-Based Business" : "Coaching Business"}
                        </span>
                      </label>
                    ))}
                  </div>
                  {editBusinessCategories.length === 0 && (
                    <p className="text-[11px] text-[#606060] mt-2">No restriction — member sees all courses.</p>
                  )}
                </section>

                {/* CP-14: Course Module Access Override */}
                <section className="px-8 py-6 border-b border-[#2a2a2a]">
                  <h3 className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-4">
                    Course Module Access
                  </h3>
                  <p className="text-[#606060] text-xs mb-4">
                    By default, this member sees modules based on their assigned program. Enable an override to grant or restrict specific modules regardless of the program.
                  </p>
                  <div className="mb-4 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-3">
                    <p className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Member's mentorship selection</p>
                    <p className="text-sm text-[#f0f0f0]">
                      {Array.isArray((editingMember as any)?.mentorshipModules)
                        ? ((editingMember as any).mentorshipModules.length > 0
                            ? (editingMember as any).mentorshipModules
                                .map((n: string) => moduleConfigs.find((mc: any) => mc.moduleName === n)?.displayName || n)
                                .join(', ')
                            : 'None')
                        : 'Not chosen yet'}
                    </p>
                    <p className="text-[#606060] text-xs mt-1">Chosen by the member during onboarding. It narrows what they see within the access set here; it never grants more.</p>
                  </div>
                  <label className="flex items-center gap-3 mb-4 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={editModuleOverride}
                      onChange={e => setEditModuleOverride(e.target.checked)}
                      className="w-4 h-4 accent-[#dc2626]"
                    />
                    <span className="text-sm text-[#a0a0a0]">Override program module access for this member</span>
                  </label>
                  {editModuleOverride && (
                    <div className="ml-7">
                      <p className="text-[#606060] text-xs mb-3">Select which modules this member can access (empty = all modules):</p>
                      <div className="flex flex-wrap gap-3">
                        {(moduleConfigs.length > 0 ? moduleConfigs : [{ moduleName: 'Product' }, { moduleName: 'Service' }, { moduleName: 'Coaching' }]).map((mc: any) => {
                          const name = mc.moduleName;
                          const checked = editAllowedModules.includes(name);
                          return (
                            <label key={name} className="flex items-center gap-2 cursor-pointer select-none bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={e => {
                                  if (e.target.checked) {
                                    setEditAllowedModules(prev => [...prev, name]);
                                  } else {
                                    setEditAllowedModules(prev => prev.filter(m => m !== name));
                                  }
                                }}
                                className="w-4 h-4 accent-[#dc2626]"
                              />
                              <span className="text-sm text-[#f0f0f0]">{mc.displayName || name}</span>
                            </label>
                          );
                        })}
                      </div>
                      {editAllowedModules.length === 0 && (
                        <p className="text-[#606060] text-xs mt-2">No modules selected — member will see all available modules.</p>
                      )}
                    </div>
                  )}
                </section>

              </div>
              <div className="px-8 py-6 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-between items-center gap-4">
                {editingMember?.status === 'pending' ? (
                  <div className="flex items-center gap-3">
                    {/* FIX-12: batch assignment during approval */}
                    <select
                      value={approveBatchId}
                      onChange={e => setApproveBatchId(e.target.value)}
                      className="bg-[#0f0f0f] border border-[#333] rounded-md h-10 px-3 text-[12px] text-[#a0a0a0] font-rajdhani font-bold uppercase tracking-wider outline-none focus:border-green-600 transition-all min-w-[180px]"
                    >
                      <option value="">Assign batch (optional)</option>
                      {batches.filter((b: any) => b.isActive).map((b: any) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  <button
                    type="button"
                    disabled={approveMember.isPending}
                    onClick={async () => {
                      try {
                        const formValues = watch();
                        const { challenge1, challenge2, challenge3, password, ...rest } = formValues as any;
                        const payload: any = { ...rest, currentChallenges: [challenge1, challenge2, challenge3].filter(Boolean) };
                        if (approveBatchId) payload.batchId = approveBatchId;
                        if (password && password.trim() !== "") payload.password = password;
                        if (editProfilePhotoUrl !== (editingMember.profilePhotoUrl || "")) {
                          payload.profilePhotoUrl = editProfilePhotoUrl;
                        }
                        if (editKycDoc) {
                          const { publicUrl } = await uploadImage.mutateAsync({ file: editKycDoc, pathPrefix: "members/kyc" });
                          payload.kycDocumentUrl = publicUrl;
                        }
                        const approved: any = await approveMember.mutateAsync({ id: editingMember.id, data: payload });
                        toast.success(approved?.onboardingOpen
                          ? "Member activated. They haven't filled the onboarding form yet, so they'll be asked to complete it."
                          : "Member approved and activated");
                        setEditingMember(null);
                        setEditKycDoc(null);
                        setEditProfilePhotoUrl("");
                        setApproveBatchId("");
                        refetch();
                        refetchPending();
                      } catch (err: any) {
                        toast.error(err.message || "Failed to approve member");
                      }
                    }}
                    className="flex items-center gap-2 bg-green-600 hover:bg-green-700 text-white px-8 py-2.5 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-[2px] transition-all shadow-xl active:scale-95 disabled:opacity-50"
                  >
                    {approveMember.isPending ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                    Approve Member
                  </button>
                  </div>
                ) : <div />}
                <div className="flex gap-4">
                  <button
                    type="button"
                    onClick={() => setEditingMember(null)}
                    className="px-8 py-2.5 rounded-md font-rajdhani font-bold text-[12px] text-[#888] hover:text-white uppercase tracking-widest transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isUpdating || editIsUploading}
                    className="bg-[#dc2626] hover:bg-red-700 text-white px-10 py-2.5 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-[2px] transition-all shadow-xl flex items-center gap-2 active:scale-95"
                  >
                    {(isUpdating || editIsUploading) && <Loader2 size={16} className="animate-spin" />}
                    Save Changes
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PROGRESS MODAL */}
      {progressMemberId && <MemberProgressModal memberId={progressMemberId} allWorkshops={allWorkshops} onClose={() => setProgressMemberId(null)} />}

      {/* DELETE CONFIRMATION */}
      {deletingMemberId && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[250] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-md rounded-2xl overflow-hidden shadow-2xl">
            <div className="p-8 text-center">
              <div className="w-16 h-16 bg-red-500/10 border border-red-500/20 rounded-full flex items-center justify-center mx-auto mb-6">
                <AlertCircle className="text-red-500" size={32} />
              </div>
              <h3 className="font-rajdhani text-xl font-bold uppercase tracking-widest mb-2 text-[#f0f0f0]">Delete Member Permanently?</h3>
              <p className="text-[#888] text-sm leading-relaxed mb-8">
                This permanently deletes the member, their login account, and all their records —
                progress, points, payments, enrollments, and history. This cannot be undone.
              </p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => handleDelete(deletingMemberId)}
                  disabled={deleteMember.isPending}
                  className="w-full flex items-center justify-center gap-2 bg-[#dc2626] hover:bg-red-700 text-white py-3 rounded-lg font-rajdhani font-bold text-[13px] uppercase tracking-[2px] transition-all shadow-lg active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100 disabled:hover:bg-[#dc2626]"
                >
                  {deleteMember.isPending && <Loader2 size={14} className="animate-spin" />}
                  {deleteMember.isPending ? "Deleting..." : "Delete Permanently"}
                </button>
                <button
                  onClick={() => setDeletingMemberId(null)}
                  disabled={deleteMember.isPending}
                  className="w-full bg-[#1a1a1a] border border-[#333] hover:border-[#444] text-[#a0a0a0] hover:text-white py-3 rounded-lg font-rajdhani font-bold text-[13px] uppercase tracking-[2px] transition-all disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:border-[#333] disabled:hover:text-[#a0a0a0]"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Multi-dimensional filter drawer — slides in from the right when
          the Filter button is tapped. Live-updates useListMembers via
          the `facets` state; export uses the same facets. */}
      <MembersFilterDrawer
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        filters={facets}
        onChange={(next) => { setFacets(next); setPage(1); }}
        batches={batches}
        states={filterFacetLists.states}
        cities={filterFacetLists.cities}
        businessTypes={filterFacetLists.businessTypes}
        sectors={facetOptionLists.sectors}
        industries={facetOptionLists.industries}
      />
    </DashboardLayout>
  );
}

function InfoItem({ label, value, valueClassName = "text-white" }: { label: string; value: string | React.ReactNode; valueClassName?: string }) {
  return (
    <div>
      <label className="block text-[10px] text-[#888] font-bold uppercase tracking-widest mb-1 font-rajdhani">{label}</label>
      <div className={cn("text-[14px] font-medium tracking-tight", valueClassName)}>{value}</div>
    </div>
  );
}

// ─── ARM-03: Revenue helpers + components ─────────────────────────────────────

const REV_WEEK_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type AdminRevForm = {
  revenueGenerated: string; revenuePrev: string;
  numberOfOrders: string; ordersPrev: string;
  adBudgetSpent: string; roas: string;
  customerAcqCost: string; organicLeads: string;
  leadsPrev: string; avgOrderValue: string;
  rtoReturnsPercent: string; conversionRate: string;
  platformBadge: string;
  dailyRevenue: string[];
  dailyOrders: string[];
};
const EMPTY_REV_FORM: AdminRevForm = {
  revenueGenerated: "", revenuePrev: "", numberOfOrders: "", ordersPrev: "",
  adBudgetSpent: "", roas: "", customerAcqCost: "", organicLeads: "",
  leadsPrev: "", avgOrderValue: "", rtoReturnsPercent: "", conversionRate: "",
  platformBadge: "",
  dailyRevenue: ["", "", "", "", "", "", ""],
  dailyOrders:  ["", "", "", "", "", "", ""],
};

function getIsoWeekOffset(offsetWeeks: number): { weekNumber: number; year: number } {
  const target = new Date(Date.now() + offsetWeeks * 7 * 24 * 60 * 60 * 1000);
  // IST +5:30
  const ist = new Date(target.getTime() + 5.5 * 60 * 60 * 1000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { weekNumber, year: d.getUTCFullYear() };
}

function revGrowthPct(cur: number | null, prev: number | null): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

function AdminWeeklyRevenueChart({ dailyRevenue, dailyOrders }: { dailyRevenue: (number | null)[]; dailyOrders: (number | null)[] }) {
  const W = 620, H = 160, PL = 50, PR = 10, PT = 14, PB = 26;
  const PW = W - PL - PR, PH = H - PT - PB;
  const nums = (a: (number | null)[]) => a.filter((v): v is number => v != null);
  const maxRev = Math.max(...nums(dailyRevenue), 1);
  const maxOrd = Math.max(...nums(dailyOrders), 1);
  const xOf = (i: number) => PL + (i / 6) * PW;
  const yRev = (v: number) => PT + (1 - v / maxRev) * PH;
  const yOrd = (v: number) => PT + (1 - v / maxOrd) * PH;

  const buildSegs = (a: (number | null)[], yFn: (v: number) => number) => {
    const out: { idxs: number[] }[] = [];
    let cur: number[] = [];
    const flush = () => { if (cur.length) { out.push({ idxs: [...cur] }); cur = []; } };
    a.forEach((v, i) => { if (v == null) flush(); else cur.push(i); });
    flush();
    return out.map(seg => ({
      pts: seg.idxs.map(i => `${xOf(i).toFixed(1)},${yFn(a[i] as number).toFixed(1)}`).join(" "),
      first: seg.idxs[0],
      last: seg.idxs[seg.idxs.length - 1],
    }));
  };
  const revSegs = buildSegs(dailyRevenue, yRev);
  const ordSegs = buildSegs(dailyOrders, yOrd);
  const fmtY = (v: number) => v >= 1000 ? `₹${(v / 1000).toFixed(0)}K` : `₹${v}`;
  const yTicks = [0, 0.33, 0.67, 1].map(p => ({ val: Math.round(maxRev * p), y: PT + (1 - p) * PH }));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 160 }} preserveAspectRatio="xMidYMid meet" aria-label="Weekly revenue chart">
      <defs>
        <linearGradient id="adminRevGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#dc2626" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#dc2626" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {yTicks.map(({ val, y }, i) => (
        <g key={i}>
          <line x1={PL} y1={y} x2={W - PR} y2={y} stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
          <text x={PL - 4} y={y + 4} textAnchor="end" fontSize="8" fill="rgba(255,255,255,0.25)">{fmtY(val)}</text>
        </g>
      ))}
      {revSegs.map((seg, i) => (
        <polygon key={i} points={`${xOf(seg.first).toFixed(1)},${(PT + PH).toFixed(1)} ${seg.pts} ${xOf(seg.last).toFixed(1)},${(PT + PH).toFixed(1)}`} fill="url(#adminRevGrad)" />
      ))}
      {ordSegs.map((seg, i) => (
        <polyline key={i} points={seg.pts} fill="none" stroke="#eab308" strokeWidth="1.5" strokeDasharray="4 3" strokeLinejoin="round" />
      ))}
      {revSegs.map((seg, i) => (
        <polyline key={i} points={seg.pts} fill="none" stroke="#dc2626" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {dailyRevenue.map((v, i) => v != null && (
        <circle key={i} cx={xOf(i)} cy={yRev(v)} r="2.5" fill="#dc2626" stroke="#1a1a1a" strokeWidth="1.5" />
      ))}
      {REV_WEEK_LABELS.map((label, i) => (
        <text key={i} x={xOf(i)} y={H - 5} textAnchor="middle" fontSize="8" fill="rgba(255,255,255,0.3)">{label}</text>
      ))}
    </svg>
  );
}

function MemberRevenueDashboard({ memberId }: { memberId: string }) {
  const [weekOffset, setWeekOffset] = useState(0);
  const [showEdit, setShowEdit] = useState(false);
  const [form, setForm] = useState<AdminRevForm>(EMPTY_REV_FORM);
  const [isDirty, setIsDirty] = useState(false);

  const { weekNumber, year } = getIsoWeekOffset(weekOffset);
  const { data: revenue, isLoading } = useAdminMemberRevenue(memberId, weekNumber, year);
  const { data: history } = useAdminMemberRevenueHistory(memberId);
  const upsert = useAdminUpsertMemberRevenue(memberId);

  useEffect(() => {
    if (!revenue) { setForm(EMPTY_REV_FORM); setIsDirty(false); return; }
    setForm({
      revenueGenerated:  revenue.revenueGenerated?.toString()  ?? "",
      revenuePrev:       revenue.revenuePrev?.toString()       ?? "",
      numberOfOrders:    revenue.numberOfOrders?.toString()    ?? "",
      ordersPrev:        revenue.ordersPrev?.toString()        ?? "",
      adBudgetSpent:     revenue.adBudgetSpent?.toString()     ?? "",
      roas:              revenue.roas?.toString()              ?? "",
      customerAcqCost:   revenue.customerAcqCost?.toString()   ?? "",
      organicLeads:      revenue.organicLeads?.toString()      ?? "",
      leadsPrev:         revenue.leadsPrev?.toString()         ?? "",
      avgOrderValue:     revenue.avgOrderValue?.toString()     ?? "",
      rtoReturnsPercent: revenue.rtoReturnsPercent?.toString() ?? "",
      conversionRate:    revenue.conversionRate?.toString()    ?? "",
      platformBadge:     revenue.platformBadge ?? "",
      dailyRevenue:      (revenue.dailyRevenue as any[])?.map(String) ?? ["", "", "", "", "", "", ""],
      dailyOrders:       (revenue.dailyOrders  as any[])?.map(String) ?? ["", "", "", "", "", "", ""],
    });
    setIsDirty(false);
  }, [weekNumber, year, revenue]);

  const n = (v: string): number | null => (v === "" ? null : Number(v));
  const rev = n(form.revenueGenerated);
  const revPrev = n(form.revenuePrev);
  const orders = n(form.numberOfOrders);
  const ordersPrev = n(form.ordersPrev);
  const adSpend = n(form.adBudgetSpent);
  const roas = n(form.roas);
  const cac = n(form.customerAcqCost);
  const leads = n(form.organicLeads);
  const leadsPrevVal = n(form.leadsPrev);
  const aov = n(form.avgOrderValue);

  const revGrowth = revGrowthPct(rev, revPrev);
  const ordersGrowth = revGrowthPct(orders, ordersPrev);
  const leadsGrowth = revGrowthPct(leads, leadsPrevVal);
  const autoAov = rev != null && orders != null && orders > 0 ? Math.round(rev / orders) : null;
  const effectiveAov = aov ?? autoAov;
  const btoRatio = adSpend != null && rev != null && rev > 0 ? Math.round((adSpend / rev) * 1000) / 10 : null;
  const roasLabel = roas != null ? (roas >= 3 ? "Highly Profitable" : roas >= 1.5 ? "Moderate" : "Watch Out") : null;
  const roasColor = roas != null ? (roas >= 3 ? "#22c55e" : roas >= 1.5 ? "#fb923c" : "#ef4444") : null;

  const dailyRevData = form.dailyRevenue.map(v => n(v));
  const dailyOrdData = form.dailyOrders.map(v => { const x = n(v); return x != null ? Math.round(x) : null; });

  const setField = (key: keyof AdminRevForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm(f => ({ ...f, [key]: e.target.value }));
    setIsDirty(true);
  };

  const handleSave = async () => {
    try {
      await upsert.mutateAsync({
        weekNumber, year,
        revenueGenerated:  rev,
        revenuePrev:       revPrev,
        numberOfOrders:    orders   != null ? Math.round(orders)   : null,
        ordersPrev:        ordersPrev != null ? Math.round(ordersPrev) : null,
        adBudgetSpent:     adSpend,
        roas,
        customerAcqCost:   cac,
        organicLeads:      leads    != null ? Math.round(leads)    : null,
        leadsPrev:         leadsPrevVal != null ? Math.round(leadsPrevVal) : null,
        avgOrderValue:     aov,
        rtoReturnsPercent: n(form.rtoReturnsPercent),
        conversionRate:    n(form.conversionRate),
        platformBadge:     form.platformBadge || null,
        dailyRevenue:      dailyRevData,
        dailyOrders:       dailyOrdData,
      });
      setIsDirty(false);
      toast.success("Revenue stats saved!");
    } catch {
      toast.error("Failed to save.");
    }
  };

  const growthBadge = (pct: number | null) => {
    if (pct === null) return null;
    const pos = pct >= 0;
    return (
      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ml-1 ${pos ? "bg-green-500/10 text-green-400" : "bg-red-500/10 text-red-400"}`}>
        {pos ? "+" : ""}{pct}%
      </span>
    );
  };
  const fmtINR = (v: number | null) => v != null ? `₹${v.toLocaleString("en-IN")}` : "—";

  const inputCls = "w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded-lg h-9 px-3 text-[#f0f0f0] text-sm outline-none focus:border-[#dc2626] transition-all";
  const labelCls = "text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1 block";
  const hasChartData = dailyRevData.some(v => v != null) || dailyOrdData.some(v => v != null);

  return (
    <div className="space-y-5">
      {/* Week Selector */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setWeekOffset(w => w - 1)}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#1a1a1a] border border-[#2a2a2a] text-[#888] hover:text-white hover:border-[#444] transition-all"
          >
            <ChevronLeft size={14} />
          </button>
          <span className="text-sm font-semibold text-[#f0f0f0] px-3 py-1.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg font-rajdhani">
            Week {weekNumber}, {year}
          </span>
          <button
            onClick={() => setWeekOffset(w => Math.min(0, w + 1))}
            disabled={weekOffset >= 0}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#1a1a1a] border border-[#2a2a2a] text-[#888] hover:text-white hover:border-[#444] transition-all disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <ChevronRight size={14} />
          </button>
        </div>
        {revenue?.updatedAt && (
          <span className="text-[10px] text-[#606060]">
            Updated {new Date(revenue.updatedAt).toLocaleDateString("en-IN")}
          </span>
        )}
      </div>

      {isLoading && (
        <div className="flex justify-center py-8"><Loader2 size={22} className="animate-spin text-[#dc2626]" /></div>
      )}

      {!isLoading && (
        <>
          {/* Revenue Stats Cards 2×2 */}
          <div className="grid grid-cols-2 gap-3">
            {/* Revenue Generated */}
            <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl p-3.5">
              <p className={labelCls}>Revenue Generated</p>
              <div className="flex items-baseline gap-0.5 flex-wrap">
                <span className="text-xl font-bold text-[#f0f0f0]">{fmtINR(rev)}</span>
                {growthBadge(revGrowth)}
              </div>
              {effectiveAov != null && (
                <p className="text-[11px] text-[#606060] mt-0.5">
                  AOV: ₹{effectiveAov.toLocaleString("en-IN")}
                  {autoAov != null && aov == null && <span className="text-[9px] ml-1 opacity-40">auto</span>}
                </p>
              )}
              {form.platformBadge && (
                <span className="inline-block text-[9px] font-bold mt-1.5 px-2 py-0.5 rounded-full bg-[#dc2626]/10 text-[#dc2626] border border-[#dc2626]/20">
                  {form.platformBadge}
                </span>
              )}
            </div>

            {/* Number of Orders */}
            <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl p-3.5">
              <p className={labelCls}>Number of Orders</p>
              <div className="flex items-baseline gap-0.5 flex-wrap">
                <span className="text-xl font-bold text-[#f0f0f0]">{orders ?? "—"}</span>
                <span className="text-[#606060] text-xs ml-0.5">orders</span>
                {growthBadge(ordersGrowth)}
              </div>
              {btoRatio != null && (
                <p className="text-[11px] text-[#606060] mt-0.5 flex items-center gap-1">
                  BTO: {btoRatio}%
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${btoRatio < 5 ? "bg-green-500/10 text-green-400" : btoRatio < 20 ? "bg-orange-400/10 text-orange-400" : "bg-red-500/10 text-red-400"}`}>
                    {btoRatio < 5 ? "Low Risk" : btoRatio < 20 ? "Moderate" : "High Risk"}
                  </span>
                </p>
              )}
            </div>

            {/* Ad Budget */}
            <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl p-3.5">
              <p className={labelCls}>Ad Budget Spent</p>
              <span className="text-xl font-bold text-[#f0f0f0]">{fmtINR(adSpend)}</span>
              <div className="mt-0.5 space-y-0.5">
                {roasLabel && roasColor && (
                  <p className="text-[11px] text-[#606060] flex items-center gap-1.5">
                    ROAS: {roas?.toFixed(1)}×
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: `${roasColor}20`, color: roasColor }}>
                      {roasLabel}
                    </span>
                  </p>
                )}
                {cac != null && <p className="text-[11px] text-[#606060]">CAC: ₹{cac.toLocaleString("en-IN")}</p>}
              </div>
            </div>

            {/* Organic Leads */}
            <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl p-3.5">
              <p className={labelCls}>Organic Inbound Leads</p>
              <div className="flex items-baseline gap-0.5 flex-wrap">
                <span className="text-xl font-bold text-[#f0f0f0]">{leads ?? "—"}</span>
                <span className="text-[#606060] text-xs ml-0.5">leads</span>
                {growthBadge(leadsGrowth)}
              </div>
              {n(form.conversionRate) != null && (
                <p className="text-[11px] text-[#606060] mt-0.5">Conv: {form.conversionRate}%</p>
              )}
              {n(form.rtoReturnsPercent) != null && (
                <p className="text-[11px] text-[#606060]">RTO: {form.rtoReturnsPercent}%</p>
              )}
            </div>
          </div>

          {/* Weekly Revenue & Order Trajectory */}
          {hasChartData && (
            <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl p-4">
              <div className="flex items-center gap-3 mb-3 flex-wrap">
                <p className={`${labelCls} mb-0`}>Weekly Revenue & Order Trajectory</p>
                <div className="flex items-center gap-3 text-[9px] text-[#606060]">
                  <span className="flex items-center gap-1">
                    <span className="inline-block w-5 h-0.5 bg-[#dc2626] rounded" /> Revenue
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="inline-block w-5 border-t border-dashed border-yellow-400" /> Orders
                  </span>
                </div>
              </div>
              <AdminWeeklyRevenueChart dailyRevenue={dailyRevData} dailyOrders={dailyOrdData} />
            </div>
          )}

          {/* Empty state */}
          {revenue === null && (
            <div className="text-center py-8 bg-[#1a1a1a] border border-[#2a2a2a] border-dashed rounded-xl">
              <p className="text-[#606060] text-sm">No revenue data for this week</p>
              <button
                onClick={() => setShowEdit(true)}
                className="mt-3 px-4 py-2 bg-[#dc2626] hover:bg-red-700 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all"
              >
                Add Stats
              </button>
            </div>
          )}

          {/* Edit toggle */}
          <div className="flex justify-end">
            <button
              onClick={() => setShowEdit(v => !v)}
              className={`text-[11px] font-semibold px-3 py-1.5 rounded-lg border transition-all font-rajdhani uppercase tracking-widest ${showEdit ? "bg-[#dc2626]/10 border-[#dc2626] text-[#dc2626]" : "bg-transparent border-[#2a2a2a] text-[#888] hover:border-[#444] hover:text-[#a0a0a0]"}`}
            >
              {showEdit ? "Close Editor" : "Edit Stats"}
            </button>
          </div>

          {/* Edit Form */}
          {showEdit && (
            <div className="bg-[#0f0f0f] border border-[#2a2a2a] rounded-xl p-4 space-y-4">
              <h4 className={labelCls}>Weekly Revenue Metrics — Week {weekNumber}, {year}</h4>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div><label className={labelCls}>Revenue (₹)</label><input type="number" min={0} step="any" placeholder="0" value={form.revenueGenerated} onChange={setField("revenueGenerated")} className={inputCls} /></div>
                <div><label className={labelCls}>Revenue Prev Week</label><input type="number" min={0} step="any" placeholder="0" value={form.revenuePrev} onChange={setField("revenuePrev")} className={inputCls} /></div>
                <div><label className={labelCls}>Orders</label><input type="number" min={0} step="1" placeholder="0" value={form.numberOfOrders} onChange={setField("numberOfOrders")} className={inputCls} /></div>
                <div><label className={labelCls}>Orders Prev Week</label><input type="number" min={0} step="1" placeholder="0" value={form.ordersPrev} onChange={setField("ordersPrev")} className={inputCls} /></div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div><label className={labelCls}>Ad Budget (₹)</label><input type="number" min={0} step="any" placeholder="0" value={form.adBudgetSpent} onChange={setField("adBudgetSpent")} className={inputCls} /></div>
                <div><label className={labelCls}>ROAS (×)</label><input type="number" min={0} step="0.1" placeholder="0" value={form.roas} onChange={setField("roas")} className={inputCls} /></div>
                <div><label className={labelCls}>CAC (₹)</label><input type="number" min={0} step="any" placeholder="0" value={form.customerAcqCost} onChange={setField("customerAcqCost")} className={inputCls} /></div>
                <div><label className={labelCls}>Avg Order Value (₹)</label><input type="number" min={0} step="any" placeholder="auto" value={form.avgOrderValue} onChange={setField("avgOrderValue")} className={inputCls} /></div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div><label className={labelCls}>Organic Leads</label><input type="number" min={0} step="1" placeholder="0" value={form.organicLeads} onChange={setField("organicLeads")} className={inputCls} /></div>
                <div><label className={labelCls}>Leads Prev Week</label><input type="number" min={0} step="1" placeholder="0" value={form.leadsPrev} onChange={setField("leadsPrev")} className={inputCls} /></div>
                <div><label className={labelCls}>Conv. Rate (%)</label><input type="number" min={0} max={100} step="0.1" placeholder="0" value={form.conversionRate} onChange={setField("conversionRate")} className={inputCls} /></div>
                <div><label className={labelCls}>RTO Returns (%)</label><input type="number" min={0} max={100} step="0.1" placeholder="0" value={form.rtoReturnsPercent} onChange={setField("rtoReturnsPercent")} className={inputCls} /></div>
              </div>

              <div className="max-w-xs">
                <label className={labelCls}>Platform (e.g. Amazon, Meesho)</label>
                <input type="text" placeholder="Platform name..." value={form.platformBadge} onChange={e => { setForm(f => ({ ...f, platformBadge: e.target.value })); setIsDirty(true); }} className={inputCls} />
              </div>

              <div>
                <p className={labelCls}>Daily Revenue (₹) — Mon to Sun</p>
                <div className="grid grid-cols-7 gap-2">
                  {REV_WEEK_LABELS.map((day, i) => (
                    <div key={day}>
                      <div className="text-[9px] text-center text-[#606060] mb-1">{day}</div>
                      <input type="number" min={0} step="any" placeholder="—" value={form.dailyRevenue[i]}
                        onChange={e => { setForm(f => { const arr = [...f.dailyRevenue]; arr[i] = e.target.value; return { ...f, dailyRevenue: arr }; }); setIsDirty(true); }}
                        className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded-lg h-9 px-1 text-[#f0f0f0] text-xs text-center outline-none focus:border-[#dc2626] transition-all" />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <p className={labelCls}>Daily Orders — Mon to Sun</p>
                <div className="grid grid-cols-7 gap-2">
                  {REV_WEEK_LABELS.map((day, i) => (
                    <div key={day}>
                      <div className="text-[9px] text-center text-[#606060] mb-1">{day}</div>
                      <input type="number" min={0} step="1" placeholder="—" value={form.dailyOrders[i]}
                        onChange={e => { setForm(f => { const arr = [...f.dailyOrders]; arr[i] = e.target.value; return { ...f, dailyOrders: arr }; }); setIsDirty(true); }}
                        className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded-lg h-9 px-1 text-[#f0f0f0] text-xs text-center outline-none focus:border-[#dc2626] transition-all" />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  onClick={handleSave}
                  disabled={!isDirty || upsert.isPending}
                  className="flex items-center gap-2 px-5 py-2 bg-[#dc2626] hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all"
                >
                  {upsert.isPending && <Loader2 size={13} className="animate-spin" />}
                  Save Stats
                </button>
              </div>
            </div>
          )}

          {/* History Strip */}
          {(history ?? []).length > 0 && (
            <div>
              <p className={labelCls}>Past Weeks</p>
              <div className="space-y-1.5">
                {(history ?? [])
                  .filter(w => !(w.weekNumber === weekNumber && w.year === year))
                  .slice(0, 6)
                  .map(w => (
                    <div
                      key={`${w.year}-${w.weekNumber}`}
                      className="flex items-center justify-between px-3 py-2 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg"
                    >
                      <span className="text-[11px] font-semibold text-[#a0a0a0] font-rajdhani">
                        Week {w.weekNumber}, {w.year}
                      </span>
                      <div className="flex items-center gap-4 text-[10px] text-[#606060]">
                        <span>₹{(w.revenueGenerated ?? 0).toLocaleString("en-IN")}</span>
                        <span>{w.numberOfOrders ?? 0} orders</span>
                        {w.adBudgetSpent != null && <span>Ad: ₹{w.adBudgetSpent.toLocaleString("en-IN")}</span>}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function MemberProgressModal({ memberId, allWorkshops, onClose }: { memberId: string; allWorkshops: any[]; onClose: () => void }) {
  const { data, isLoading } = useMemberProgress(memberId);
  const progress = (data as any)?.data;
  const allBadges = (useListAllBadges().data as any)?.data || [];
  const { data: badgesData, refetch: refetchBadges } = useListMemberBadges(memberId);
  const memberBadges = (badgesData as any)?.data || [];
  const assignBadge = useAssignBadge(memberId);
  const removeBadge = useRemoveBadge(memberId);
  const { data: enrollmentsData, refetch: refetchEnrollments } = useMemberEnrollments(memberId);
  const memberEnrollments = (enrollmentsData as any)?.data || [];
  const enrollInWorkshop = useEnrollMemberInWorkshop(memberId);
  const removeEnrollment = useRemoveMemberEnrollment(memberId);
  const [selectedBadgeId, setSelectedBadgeId] = useState("");
  const [selectedWorkshopId, setSelectedWorkshopId] = useState("");
  const [activeTab, setActiveTab] = useState<"info" | "enrollments" | "progress" | "revenue">("info");
  const [expandedWorkshop, setExpandedWorkshop] = useState<string | null>(null);
  const [removingEnrollmentId, setRemovingEnrollmentId] = useState<string | null>(null);

  const handleAssign = async () => {
    if (!selectedBadgeId) return;
    try { await assignBadge.mutateAsync(selectedBadgeId); toast.success("Badge assigned"); setSelectedBadgeId(""); refetchBadges(); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleRemove = async (badgeId: string) => {
    try { await removeBadge.mutateAsync(badgeId); toast.success("Badge removed"); refetchBadges(); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleEnroll = async () => {
    if (!selectedWorkshopId) return;
    try { await enrollInWorkshop.mutateAsync(selectedWorkshopId); toast.success("Enrolled"); setSelectedWorkshopId(""); refetchEnrollments(); }
    catch (e: any) { toast.error(e.message || "Failed to enroll"); }
  };

  const handleRemoveEnrollment = async (workshopId: string) => {
    try { await removeEnrollment.mutateAsync(workshopId); toast.success("Enrollment removed"); setRemovingEnrollmentId(null); refetchEnrollments(); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const enrolledWorkshopIds = new Set(memberEnrollments.map((e: any) => e.workshopId));
  const unenrolledWorkshops = allWorkshops.filter((w: any) => !enrolledWorkshopIds.has(w.id));

  const getStatusChip = (status: string) => {
    const map: Record<string, string> = {
      active: "bg-green-500/10 text-green-400 border-green-500/20",
      completed: "bg-blue-500/10 text-blue-400 border-blue-500/20",
      paused: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
      expired: "bg-red-500/10 text-red-400 border-red-500/20",
    };
    return map[status] || "bg-[#222] text-[#888] border-[#333]";
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
      <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-4xl rounded-2xl overflow-hidden shadow-2xl">
        <div className="px-8 py-6 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
          <div className="flex items-center gap-3">
            <Trophy className="text-yellow-500" size={20} />
            <h3 className="font-rajdhani text-xl font-bold uppercase tracking-widest">Member Progress & Badges</h3>
          </div>
          <button onClick={onClose} className="text-[#888] hover:text-white transition-colors"><X size={20} /></button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-[#2a2a2a] bg-[#1a1a1a]">
          {([
            { key: "info", label: "Info & Badges" },
            { key: "enrollments", label: `Enrollments${memberEnrollments.length ? ` (${memberEnrollments.length})` : ""}` },
            { key: "progress", label: "Progress" },
            { key: "revenue", label: "Revenue" },
          ] as const).map(tab => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`px-6 py-3.5 font-rajdhani font-bold text-[11px] uppercase tracking-[2px] border-b-2 transition-all ${activeTab === tab.key ? "border-[#dc2626] text-[#f0f0f0]" : "border-transparent text-[#888] hover:text-[#a0a0a0]"}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-8 max-h-[65vh] overflow-y-auto">
          {/* INFO TAB */}
          {activeTab === "info" && (
            <div className="space-y-6">
              <div>
                <h4 className="flex items-center gap-2 text-[#dc2626] font-rajdhani font-bold text-[13px] uppercase tracking-[2px] mb-4"><Trophy size={16} /> Assigned Badges</h4>
                <div className="flex flex-wrap gap-2 mb-4">
                  {memberBadges.length === 0
                    ? <p className="text-[#777] text-sm italic">No badges assigned yet.</p>
                    : memberBadges.map((mb: any) => (
                      <div key={mb.id} className="flex items-center gap-2 px-3 py-1.5 bg-[#1a1a1a] border border-[#333] rounded-lg">
                        {mb.badge?.iconUrl && <img src={mb.badge.iconUrl} alt="" className="w-4 h-4 object-contain" />}
                        <span className="text-[12px] font-bold text-[#f0f0f0]">{mb.badge?.label || mb.badge?.name}</span>
                        <button onClick={() => handleRemove(mb.badgeId)} className="text-[#777] hover:text-red-400 transition-colors"><X size={12} /></button>
                      </div>
                    ))}
                </div>
                {allBadges.length > 0 && (
                  <div className="flex gap-2">
                    <select value={selectedBadgeId} onChange={e => setSelectedBadgeId(e.target.value)} className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-4 text-white text-sm outline-none focus:border-[#dc2626] transition-all appearance-none">
                      <option value="">Select a badge to assign...</option>
                      {allBadges.map((b: any) => <option key={b.id} value={b.id}>{b.label || b.name}</option>)}
                    </select>
                    <button onClick={handleAssign} disabled={!selectedBadgeId || assignBadge.isPending} className="px-5 py-2 bg-[#dc2626] hover:bg-red-700 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2">
                      {assignBadge.isPending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Assign
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ENROLLMENTS TAB */}
          {activeTab === "enrollments" && (
            <div className="space-y-4">
              {/* Enroll in workshop */}
              <div className="flex gap-2">
                <select
                  value={selectedWorkshopId}
                  onChange={e => setSelectedWorkshopId(e.target.value)}
                  className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-4 text-white text-sm outline-none focus:border-[#dc2626] transition-all appearance-none"
                >
                  <option value="">Select workshop to enroll...</option>
                  {unenrolledWorkshops.map((w: any) => (
                    <option key={w.id} value={w.id}>{w.title}</option>
                  ))}
                </select>
                <button
                  onClick={handleEnroll}
                  disabled={!selectedWorkshopId || enrollInWorkshop.isPending}
                  className="px-5 py-2 bg-[#dc2626] hover:bg-red-700 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2 shrink-0 disabled:opacity-50"
                >
                  {enrollInWorkshop.isPending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Enroll
                </button>
              </div>

              {/* Enrolled workshops list */}
              {memberEnrollments.length === 0 ? (
                <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl text-center py-10 space-y-2">
                  <Briefcase size={28} className="mx-auto text-[#666]" />
                  <p className="text-[#777] text-sm font-rajdhani font-bold uppercase tracking-widest">Not enrolled in any workshops</p>
                </div>
              ) : (
                <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl overflow-hidden">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-[#2a2a2a]">
                        <th className="px-4 py-3 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Workshop</th>
                        <th className="px-4 py-3 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Status</th>
                        <th className="px-4 py-3 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Enrolled</th>
                        <th className="px-4 py-3 w-[48px]" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#222]">
                      {memberEnrollments.map((e: any) => (
                        <tr key={e.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="px-4 py-3 font-bold text-[#f0f0f0] text-[13px]">{e.workshop?.title || "—"}</td>
                          <td className="px-4 py-3">
                            <span className={`inline-flex px-2 py-0.5 rounded border text-[9px] font-bold uppercase tracking-widest font-rajdhani ${getStatusChip(e.status)}`}>
                              {e.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-[#888] text-[12px]">{safeFormatDate(e.enrolledAt)}</td>
                          <td className="px-4 py-3">
                            <button
                              onClick={() => setRemovingEnrollmentId(e.workshopId)}
                              className="p-1.5 text-[#777] hover:text-red-400 hover:bg-red-400/10 rounded transition-all"
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* PROGRESS TAB */}
          {activeTab === "progress" && (
            <div className="space-y-4">
              {isLoading ? (
                <div className="flex items-center gap-2 text-[#888] py-10 justify-center"><Loader2 size={20} className="animate-spin" /> Loading progress...</div>
              ) : !progress?.workshops?.length ? (
                <div className="text-center py-12 space-y-3">
                  <Target size={32} className="mx-auto text-[#666]" />
                  <p className="text-[#777] text-sm font-rajdhani font-bold uppercase tracking-widest">Not enrolled in any workshops yet.</p>
                </div>
              ) : (
                progress.workshops.map((w: any) => {
                  const isExpanded = expandedWorkshop === w.workshopId;
                  const pct = w.overallPercent ?? 0;
                  const pctColor = pct >= 100 ? "#22c55e" : pct > 50 ? "#eab308" : "#dc2626";
                  return (
                    <div key={w.workshopId} className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl overflow-hidden">
                      {/* Workshop header row */}
                      <button
                        className="w-full px-5 py-4 flex items-center gap-4 hover:bg-white/[0.02] transition-colors text-left"
                        onClick={() => setExpandedWorkshop(isExpanded ? null : w.workshopId)}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-3 mb-2">
                            <p className="font-bold text-[#f0f0f0] text-sm truncate">{w.workshopTitle}</p>
                            {w.status && (
                              <span className={`inline-flex px-2 py-0.5 rounded border text-[9px] font-bold uppercase tracking-widest font-rajdhani ${getStatusChip(w.status)}`}>
                                {w.status}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="flex-1 h-1.5 bg-[#111] rounded-full overflow-hidden">
                              <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: pctColor }} />
                            </div>
                            <span className="text-[11px] font-bold font-rajdhani shrink-0" style={{ color: pctColor }}>{pct}%</span>
                            <span className="text-[10px] text-[#888] shrink-0">{w.completedCount}/{w.totalCount} eps</span>
                          </div>
                        </div>
                        <MessageSquare size={14} className={`shrink-0 transition-transform ${isExpanded ? "rotate-180 text-[#dc2626]" : "text-[#777]"}`} />
                      </button>

                      {/* Expanded details */}
                      {isExpanded && (
                        <div className="border-t border-[#2a2a2a] px-5 py-4 space-y-5">
                          {/* Last active */}
                          {w.lastActiveAt && (
                            <p className="text-[10px] text-[#888] font-rajdhani uppercase tracking-widest">
                              Last active: <span className="text-[#a0a0a0]">{safeFormatDate(w.lastActiveAt)}</span>
                            </p>
                          )}

                          {/* Challenge breakdown */}
                          {w.challenges?.length > 0 && (
                            <div>
                              <p className="text-[11px] font-bold text-[#888] uppercase tracking-[2px] font-rajdhani mb-2">Challenge Breakdown</p>
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-left">
                                    <th className="py-1.5 pr-4 text-[10px] text-[#777] font-bold uppercase tracking-widest font-rajdhani">Challenge</th>
                                    <th className="py-1.5 pr-4 text-[10px] text-[#777] font-bold uppercase tracking-widest font-rajdhani text-center">Episodes</th>
                                    <th className="py-1.5 text-[10px] text-[#777] font-bold uppercase tracking-widest font-rajdhani text-right">%</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1f1f1f]">
                                  {w.challenges.map((ch: any, i: number) => {
                                    const cp = ch.percent ?? (ch.totalCount ? Math.round((ch.completedCount / ch.totalCount) * 100) : 0);
                                    return (
                                      <tr key={i}>
                                        <td className="py-2 pr-4 text-[#a0a0a0] text-[12px] truncate max-w-[200px]">{ch.title}</td>
                                        <td className="py-2 pr-4 text-center">
                                          <span className="text-[11px] text-[#888]">{ch.completedCount}/{ch.totalCount}</span>
                                        </td>
                                        <td className="py-2 text-right">
                                          <span className="text-[11px] font-bold font-rajdhani" style={{ color: cp >= 100 ? "#22c55e" : cp > 50 ? "#eab308" : "#dc2626" }}>{cp}%</span>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {/* Assignment submissions */}
                          {w.assignments?.length > 0 && (
                            <div>
                              <p className="text-[11px] font-bold text-[#888] uppercase tracking-[2px] font-rajdhani mb-2">Assignment Submissions</p>
                              <div className="space-y-1.5">
                                {w.assignments.map((a: any, i: number) => (
                                  <div key={i} className="flex items-center justify-between bg-[#141414] border border-[#222] rounded-lg px-3 py-2">
                                    <span className="text-[12px] text-[#a0a0a0] truncate max-w-[250px]">{a.title}</span>
                                    <div className="flex items-center gap-2 shrink-0">
                                      {a.isSubmitted ? (
                                        <>
                                          <CheckCircle2 size={13} className="text-green-400" />
                                          <span className="text-[10px] text-[#888]">{a.submittedAt ? safeFormatDate(a.submittedAt) : "Submitted"}</span>
                                        </>
                                      ) : (
                                        <span className="text-[10px] text-[#777] font-rajdhani uppercase tracking-widest">Pending</span>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* REVENUE TAB */}
          {activeTab === "revenue" && (
            <MemberRevenueDashboard memberId={memberId} />
          )}
        </div>

        <div className="px-8 py-5 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end">
          <button onClick={onClose} className="bg-[#333] hover:bg-[#444] text-white px-8 py-2.5 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all">Close</button>
        </div>
      </div>

      {/* Remove enrollment confirm */}
      {removingEnrollmentId && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[210] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-sm rounded-2xl p-8 text-center shadow-2xl">
            <AlertCircle className="text-red-500 mx-auto mb-4" size={32} />
            <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0] mb-2">Remove Enrollment?</h3>
            <p className="text-[#888] text-sm mb-6">The member will lose access to this workshop.</p>
            <div className="flex gap-3">
              <button onClick={() => setRemovingEnrollmentId(null)} className="flex-1 py-2.5 bg-[#1a1a1a] border border-[#333] rounded-lg text-[#a0a0a0] font-rajdhani font-bold text-[12px] uppercase tracking-widest hover:text-white transition-all">Cancel</button>
              <button onClick={() => handleRemoveEnrollment(removingEnrollmentId)} disabled={removeEnrollment.isPending} className="flex-1 py-2.5 bg-[#dc2626] hover:bg-red-700 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center justify-center gap-2">
                {removeEnrollment.isPending && <Loader2 size={13} className="animate-spin" />} Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
