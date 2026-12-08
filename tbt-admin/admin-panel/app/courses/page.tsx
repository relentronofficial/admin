"use client";

import { TaskProofItems, proofItemsOf } from "@/components/shared/TaskProofItems";
import { useState, useEffect, useRef, Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import {
  Plus, Trash2, Pencil, X, Loader2, BookOpen, Search, Film,
  Eye, EyeOff, AlertCircle, GripVertical, Save, Image as ImageIcon, Upload,
  Lock, BarChart2, Users, ShieldCheck, Trophy, CreditCard, Download, Filter,
  CheckCircle2, Clock, ChevronLeft, ChevronRight, ChevronDown, FileText, ListTodo, Link2,
  MessageSquare, Star, ThumbsUp, Layers, Copy, HelpCircle, Video, Type,
} from "lucide-react";
import { isWebLink, normalizeLink } from "@/lib/utils/resourceLink";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import {
  useListVodCourses, useCreateVodCourse, useUpdateVodCourse, useDeleteVodCourse,
  useListCourseEpisodes, useCreateCourseEpisode, useUpdateCourseEpisode,
  useDeleteCourseEpisode, useReorderCourseEpisodes,
  useListCourseSections, useCreateCourseSection, useUpdateCourseSection,
  useDeleteCourseSection, useReorderCourseSections,
  useListCourseModules, useCreateCourseModule, useUpdateCourseModule,
  useDeleteCourseModule, useReorderCourseModules,
  useListTiers,
  useListCourseAccess, useGrantCourseAccess, useRevokeCourseAccess,
  useListCoursePayments, useApproveCoursePayment, useRefundCoursePayment,
  useCourseAnalyticsAdmin, useCourseLeaderboardAdmin, useAtRiskMembers,
  useListCourseBadges, useCreateCourseBadge, useUpdateCourseBadge,
  useDeleteCourseBadge, useAwardCourseBadge,
  useListEpisodeResources, useCreateEpisodeResource, useUpdateEpisodeResource,
  useDeleteEpisodeResource, useReorderEpisodeResources,
  useListEpisodeTasks, useCreateEpisodeTask, useUpdateEpisodeTask,
  useDeleteEpisodeTask, useReorderEpisodeTasks,
  useListEpisodeTaskSubmissions, useReviewEpisodeTaskSubmission,
  useVideoFeedbackQuestions, useCreateVideoFeedbackQuestion, useUpdateVideoFeedbackQuestion,
  useDeleteVideoFeedbackQuestion, useReorderVideoFeedbackQuestions, useVideoFeedbackResponses,
  useListCourseEpisodeFeedback, useUpdateCourseEpisodeFeedbackStatus,
  useListCourseFaqsAdmin, useCreateCourseFaq, useUpdateCourseFaq, useDeleteCourseFaq, useReorderCourseFaqs,
} from "@/lib/hooks/useTbt";
import { useUploadImage, useCreateBunnyVideo, useGetPresignedUrl } from "@/lib/hooks/useAdmin";
// Bundled with the page, not lazy-loaded on click: a tab opened before an admin
// deploy would ask for the old build's chunk, which 404s (ChunkLoadError).
import { Upload as TusUpload } from "tus-js-client";
import { useListMembers } from "@/lib/hooks/useMembers";
import { useListBatches } from "@/lib/hooks/useTbt";
import { useBusinessTypes } from "@/lib/hooks/useMasters";
import { AllPackagesPriceControl } from "./AllPackagesPriceControl";
import apiClient from "@/lib/api/apiClient";
import { toast } from "react-hot-toast";
import { getAdminSocket } from "@/lib/socket/client";
import { format } from "date-fns";

const toSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const EMPTY_COURSE = {
  title: "", slug: "", description: "", thumbnailUrl: "",
  requiredTier: "1", isActive: true, isPublished: true,
  price: "", accessDurationDays: "", maxEnrollments: "",
  xpPerEpisode: "10", passingScorePercent: "70",
  requireSequential: true,
  completionThresholdPercent: "95",
  paymentLinkUrl: "",
  module: "" as string,
  applicableBusinessTypes: [] as string[],
  batchVisibilityIds: [] as string[],
  upsellCourseIds: [] as string[],
  crossSellCourseIds: [] as string[],
  courseType: "mentorship" as "mentorship" | "mini_course",
  purchaseHeadline: "",
  videoPreviewUrl: "",
  thankYouNote: "",
  keyHighlights: [] as string[],
  bundleCourseIds: [] as string[],
  bundlePrice: "",
  allAccessPrice: "",
  originalPrice: "",
  freeForApprovedMembers: false,
};
const uid = () => Math.random().toString(36).slice(2, 10);
const secsToTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const timeToSecs = (t: string) => {
  const [m, s] = t.split(":").map(Number);
  return (isNaN(m) ? 0 : m) * 60 + (isNaN(s) ? 0 : s);
};
const EMPTY_OPTION = () => ({ id: uid(), text: "", correct: false });
const EMPTY_QUESTION = () => ({ id: uid(), question: "", options: [EMPTY_OPTION(), EMPTY_OPTION()] });
const EMPTY_CUE = () => ({ id: uid(), atSeconds: 60, atTime: "1:00", questions: [EMPTY_QUESTION()] });

const EMPTY_SIDE_CONTENT = { enabled: false, text: "", buttons: [] as any[] };
const EMPTY_FORM_CONFIG = { enabled: false, title: "", description: "", submitLabel: "Submit", allowMultiple: false, fields: [] as any[] };
const EMPTY_FORM_FIELD = () => ({ id: crypto.randomUUID(), type: "text" as string, label: "", placeholder: "", required: false, options: [] as string[], validation: {} });

const FORM_FIELD_TYPES = [
  { value: "text", label: "Short Text" },
  { value: "email", label: "Email" },
  { value: "number", label: "Number" },
  { value: "textarea", label: "Long Text" },
  { value: "dropdown", label: "Dropdown" },
  { value: "radio", label: "Radio Buttons" },
  { value: "checkbox", label: "Checkboxes" },
  { value: "date", label: "Date" },
  { value: "file", label: "File Upload" },
];

const EMPTY_EP = {
  title: "", videoUrl: "", bunnyVideoId: "", thumbnailUrl: "",
  durationSeconds: "", isVisible: true,
  quizUnlockPercent: "80", drmEnabled: false, bunnyDrmToken: "",
  streakPoints: "0",
  quizData: null as any,
  timerSeconds: "" as string | number,
  sectionId: null as string | null,
  moduleIds: [] as string[],
  lifelineEnabled: true,
  lifelineCount: 3 as number,
  lifelineCoinCost: 50 as number,
  maxPurchasedLifelines: 5 as number,
  sideContent: { ...EMPTY_SIDE_CONTENT } as any,
  formConfig: { ...EMPTY_FORM_CONFIG } as any,
  lessonType: "video" as "video" | "text",
  assessmentType: "" as "" | "self" | "admin",
  assessmentTaskTitle: "",
};

// ── File upload button ─────────────────────────────────────────────────
function FileUploadBtn({
  label, value, accept, pathPrefix, onUploaded, uploading, setUploading, uploadKey,
}: {
  label: string; value: string; accept: string; pathPrefix: string;
  onUploaded: (url: string) => void; uploading: string | null;
  setUploading: (k: string | null) => void; uploadKey: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadImage = useUploadImage();
  const isUploading = uploading === uploadKey;

  const handleFile = async (file: File) => {
    try {
      setUploading(uploadKey);
      const { publicUrl } = await uploadImage.mutateAsync({ file, pathPrefix });
      onUploaded(publicUrl);
      toast.success(`${label} uploaded`);
    } catch (e: any) {
      toast.error(e.message || "Upload failed");
    } finally {
      setUploading(null);
    }
  };

  return (
    <div>
      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">{label}</label>
      <div className="flex items-center gap-2">
        {value && accept.startsWith("image") && (
          <img src={value} alt="" className="w-14 h-10 rounded object-cover border border-[#333] shrink-0" />
        )}
        <button type="button" onClick={() => inputRef.current?.click()} disabled={isUploading}
          className="flex items-center gap-1.5 bg-[#1a1a1a] border border-[#2a2a2a] text-[#a0a0a0] px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-widest font-rajdhani hover:border-[#dc2626] transition-all disabled:opacity-50">
          {isUploading ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />}
          {isUploading ? "Uploading..." : value ? "Replace" : "Upload"}
        </button>
        {value && (
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[10px] text-[#888] font-mono truncate max-w-[140px]">{value.split("/").pop()}</span>
            <button type="button" onClick={() => onUploaded("")} className="text-[#777] hover:text-red-400 shrink-0"><X size={12} /></button>
          </div>
        )}
      </div>
      <input ref={inputRef} type="file" accept={accept} className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }} />
    </div>
  );
}

// ── Main page ──────────────────────────────────────────────────────────
export default function CoursesPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  // limit: the course list also feeds the bundle / upsell pickers, which must see every course.
  const { data, isLoading } = useListVodCourses({ search, limit: 200 });
  const { data: tiersData } = useListTiers();
  const tiers: any[] = (tiersData as any)?.data || [];
  const { data: businessTypesData } = useBusinessTypes();
  const businessTypeOptions: string[] = (businessTypesData ?? []).map((b: any) => b.name);
  const { data: batchesData } = useListBatches();
  const batches: any[] = (batchesData as any)?.data || [];
  const createCourse = useCreateVodCourse();
  const updateCourse = useUpdateVodCourse();
  const deleteCourse = useDeleteVodCourse();

  const courses: any[] = (data as any)?.data || [];
  const total = (data as any)?.meta?.total || 0;

  // Pending access-request count — drives the badge on the Payments toggle
  const { data: pendingCountData } = useListCoursePayments({ status: "pending", limit: 1 });
  const pendingPaymentsTotal: number = (pendingCountData as any)?.meta?.total ?? 0;

  const [viewMode, setViewMode] = useState<"courses" | "payments">("courses");
  const [showCourseForm, setShowCourseForm] = useState(false);
  const [editingCourse, setEditingCourse] = useState<any>(null);
  const [deletingCourse, setDeletingCourse] = useState<string | null>(null);
  const [courseForm, setCourseForm] = useState<any>(EMPTY_COURSE);
  const [selectedCourse, setSelectedCourse] = useState<any>(null);
  const [courseUploading, setCourseUploading] = useState<string | null>(null);

  // Deep-link from notification: ?open=<courseId> → auto-select that course
  const [autoOpenId, setAutoOpenId] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("open");
    if (id) {
      setAutoOpenId(id);
      window.history.replaceState({}, "", "/courses");
    }
  }, []);
  useEffect(() => {
    if (!autoOpenId || courses.length === 0) return;
    const course = courses.find((c: any) => c.id === autoOpenId);
    if (course) {
      setViewMode("courses");
      setSelectedCourse(course);
      setAutoOpenId(null);
    }
  }, [autoOpenId, courses]);

  // Keep selectedCourse in sync with the latest data from the server list.
  // After a save, invalidateQueries re-fetches the course list; without this
  // effect the detail panel would display the stale pre-save values.
  useEffect(() => {
    if (!selectedCourse || courses.length === 0) return;
    const fresh = courses.find((c: any) => c.id === selectedCourse.id);
    if (fresh) setSelectedCourse(fresh);
  }, [courses]); // eslint-disable-line react-hooks/exhaustive-deps

  const setCourseField = (k: string, v: any) => setCourseForm((f: any) => ({ ...f, [k]: v }));

  const openCreateCourse = (courseType: "mentorship" | "mini_course" = "mentorship") => {
    setCourseForm({ ...EMPTY_COURSE, courseType });
    setEditingCourse(null);
    setShowCourseForm(true);
  };
  const openEditCourse = (c: any) => {
    setCourseForm({
      title: c.title, slug: c.slug, description: c.description || "",
      thumbnailUrl: c.thumbnailUrl || "", requiredTier: String(c.requiredTier ?? 1),
      isActive: c.isActive ?? true,
      isPublished: c.isPublished ?? false,
      price: c.price != null ? String(c.price) : "",
      accessDurationDays: c.accessDurationDays != null ? String(c.accessDurationDays) : "",
      maxEnrollments: c.maxEnrollments != null ? String(c.maxEnrollments) : "",
      xpPerEpisode: String(c.xpPerEpisode ?? 10),
      passingScorePercent: String(c.passingScorePercent ?? 70),
      requireSequential: c.requireSequential ?? true,
      completionThresholdPercent: String(c.completionThresholdPercent ?? 95),
      upsellCourseIds: c.upsellCourseIds ?? [],
      crossSellCourseIds: c.crossSellCourseIds ?? [],
      paymentLinkUrl: c.paymentLinkUrl || "",
      module: c.module || "",
      applicableBusinessTypes: c.applicableBusinessTypes ?? [],
      batchVisibilityIds: c.batchVisibilityIds ?? [],
      courseType: (c.courseType === 'mini_course' ? 'mini_course' : 'mentorship') as "mentorship" | "mini_course",
      purchaseHeadline: c.purchaseHeadline || "",
      videoPreviewUrl: c.videoPreviewUrl || "",
      thankYouNote: c.thankYouNote || "",
      keyHighlights: c.keyHighlights ?? [],
      bundleCourseIds: c.bundleCourseIds ?? [],
      bundlePrice: c.bundlePrice != null ? String(c.bundlePrice) : "",
      allAccessPrice: c.allAccessPrice != null ? String(c.allAccessPrice) : "",
      originalPrice: c.originalPrice != null ? String(c.originalPrice) : "",
      freeForApprovedMembers: c.freeForApprovedMembers === true,
    });
    setEditingCourse(c); setShowCourseForm(true);
  };

  const handleSaveCourse = async () => {
    if (!courseForm.title.trim()) return toast.error("Title is required");
    const slug = courseForm.slug.trim() || toSlug(courseForm.title);
    const payload: any = {
      ...courseForm, slug, requiredTier: Number(courseForm.requiredTier) || 1,
      xpPerEpisode: Number(courseForm.xpPerEpisode) || 10,
      passingScorePercent: Number(courseForm.passingScorePercent) || 70,
      requireSequential: !!courseForm.requireSequential,
      completionThresholdPercent: Math.min(100, Math.max(50,
        Number(courseForm.completionThresholdPercent) || 95)),
    };
    payload.price = courseForm.price !== "" ? Number(courseForm.price) : null;
    payload.accessDurationDays = courseForm.accessDurationDays !== "" ? Number(courseForm.accessDurationDays) : null;
    payload.maxEnrollments = courseForm.maxEnrollments !== "" ? Number(courseForm.maxEnrollments) : null;
    payload.paymentLinkUrl = courseForm.paymentLinkUrl.trim() || null;
    payload.module = courseForm.module || null;
    payload.applicableBusinessTypes = courseForm.applicableBusinessTypes?.length ? courseForm.applicableBusinessTypes : null;
    payload.batchVisibilityIds = courseForm.batchVisibilityIds ?? [];
    payload.upsellCourseIds = courseForm.upsellCourseIds;
    payload.crossSellCourseIds = courseForm.crossSellCourseIds;
    if (!editingCourse) payload.courseType = courseForm.courseType || 'mentorship';
    payload.purchaseHeadline = (courseForm as any).purchaseHeadline?.trim() || null;
    payload.videoPreviewUrl = (courseForm as any).videoPreviewUrl?.trim() || null;
    payload.thankYouNote = (courseForm as any).thankYouNote?.trim() || null;
    payload.keyHighlights = (courseForm as any).keyHighlights ?? [];
    payload.bundleCourseIds = (courseForm as any).bundleCourseIds ?? [];
    payload.bundlePrice = (courseForm as any).bundlePrice !== "" ? Number((courseForm as any).bundlePrice) : null;
    payload.allAccessPrice = (courseForm as any).allAccessPrice !== "" ? Number((courseForm as any).allAccessPrice) : null;
    payload.originalPrice = (courseForm as any).originalPrice !== "" ? Number((courseForm as any).originalPrice) : null;
    payload.freeForApprovedMembers = !!courseForm.freeForApprovedMembers;
    try {
      if (editingCourse) {
        const updated = await updateCourse.mutateAsync({ id: editingCourse.id, data: payload });
        toast.success("Course updated");
        // Refresh the detail panel so the price / fields don't appear to revert.
        // The mutation returns the saved course object; merge it into selectedCourse
        // when that course is currently open.
        if (updated && selectedCourse?.id === editingCourse.id) {
          setSelectedCourse((prev: any) => ({ ...prev, ...updated }));
        }
      } else { await createCourse.mutateAsync(payload); toast.success("Course created"); }
      setShowCourseForm(false);
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleDeleteCourse = async (id: string) => {
    try { await deleteCourse.mutateAsync(id); toast.success("Course deleted"); setDeletingCourse(null); if (selectedCourse?.id === id) setSelectedCourse(null); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  // Real-time: new course access request from member
  useEffect(() => {
    let mounted = true;
    getAdminSocket().then((socket) => {
      if (!mounted) return;
      socket.on('admin:course_access_request', (data: { courseId: string; courseTitle: string }) => {
        toast.success(`New access request for ${data.courseTitle}`);
        qc.invalidateQueries({ queryKey: ['course-payments'] });
      });
    });
    return () => {
      mounted = false;
      getAdminSocket().then((s) => s.off('admin:course_access_request'));
    };
  }, [qc]);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-3 items-start">
            <div className="w-1 bg-[#dc2626] rounded-full min-h-[44px]" />
            <div>
              <h1 className="font-rajdhani text-2xl font-bold tracking-tight text-[#f0f0f0] uppercase">Courses</h1>
              <p className="text-[12px] text-[#888] font-medium uppercase tracking-[1px] font-rajdhani">VOD course library with episodes.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="flex bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-0.5">
              <button onClick={() => setViewMode("courses")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all ${viewMode === "courses" ? "bg-[#dc2626] text-white" : "text-[#888] hover:text-[#f0f0f0]"}`}>
                <BookOpen size={12} /> Courses
              </button>
              <button onClick={() => setViewMode("payments")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all ${viewMode === "payments" ? "bg-[#dc2626] text-white" : "text-[#888] hover:text-[#f0f0f0]"}`}>
                <CreditCard size={12} /> Payments
                {pendingPaymentsTotal > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold bg-yellow-500 text-black">
                    {pendingPaymentsTotal}
                  </span>
                )}
              </button>
            </div>
            {viewMode === "courses" && (
              <div className="flex flex-wrap items-center gap-2">
                <AllPackagesPriceControl />
                <button onClick={() => openCreateCourse("mentorship")}
                  className="flex items-center gap-2 bg-[#dc2626] text-white px-4 py-2.5 rounded-md font-rajdhani font-bold text-[12px] tracking-widest uppercase hover:bg-red-700 transition-all">
                  <Plus size={15} /> Mentorship
                </button>
                <button onClick={() => openCreateCourse("mini_course")}
                  className="flex items-center gap-2 bg-[#1a1a1a] border border-[#3a3a3a] text-[#f0f0f0] px-4 py-2.5 rounded-md font-rajdhani font-bold text-[12px] tracking-widest uppercase hover:border-[#dc2626] hover:text-white transition-all">
                  <Plus size={15} /> Mini Course
                </button>
              </div>
            )}
          </div>
        </div>

        {viewMode === "payments" && <PaymentsDashboard courses={courses} />}

        {/* Stats + Course list (courses view only) */}
        {viewMode === "courses" && <>
        <div className="grid grid-cols-2 gap-4">
          <div className="bg-[#181818] border border-[#2a2a2a] p-4 rounded-xl flex items-center gap-4">
            <div className="p-2.5 rounded-lg bg-[#1a1a1a] border border-[#333] text-[#dc2626]"><BookOpen size={20} /></div>
            <div>
              <p className="text-[10px] text-[#888] uppercase font-bold tracking-wider font-rajdhani">Total Courses</p>
              <p className="text-xl font-bold text-[#f0f0f0] font-rajdhani">{total}</p>
            </div>
          </div>
          <div className="bg-[#181818] border border-[#2a2a2a] p-4 rounded-xl flex items-center gap-4">
            <div className="p-2.5 rounded-lg bg-[#1a1a1a] border border-[#333] text-blue-400"><Film size={20} /></div>
            <div>
              <p className="text-[10px] text-[#888] uppercase font-bold tracking-wider font-rajdhani">Showing</p>
              <p className="text-xl font-bold text-[#f0f0f0] font-rajdhani">{courses.length}</p>
            </div>
          </div>
        </div>

        {/* Course list + detail panel */}
        <div className={`grid gap-6 ${selectedCourse ? "grid-cols-[1fr_440px]" : "grid-cols-1"}`}>
          <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
            <div className="p-4 border-b border-[#2a2a2a] bg-[#1a1a1a]/50">
              <div className="relative w-full md:w-72">
                <input placeholder="Search courses..." value={search} onChange={e => setSearch(e.target.value)}
                  className="w-full bg-[#141414] border border-[#333] rounded-md py-2.5 pl-10 pr-4 text-[12px] font-rajdhani font-bold tracking-wider outline-none focus:border-[#dc2626] transition-all text-[#f0f0f0] placeholder:text-[#777]" />
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#777]" />
              </div>
            </div>

            {isLoading ? (
              <div className="flex items-center justify-center py-20"><Loader2 size={32} className="animate-spin text-[#dc2626]" /></div>
            ) : courses.length === 0 ? (
              <div className="text-center py-20 space-y-3">
                <BookOpen size={36} className="mx-auto text-[#666]" />
                <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-sm">No courses found</p>
              </div>
            ) : (
              <div className="divide-y divide-[#2a2a2a]">
                {courses.map((c: any) => (
                  <div key={c.id}
                    className={`flex items-center gap-4 px-5 py-4 hover:bg-white/[0.02] transition-colors group cursor-pointer
                      ${selectedCourse?.id === c.id ? "bg-[#dc2626]/5 border-l-2 border-[#dc2626]" : "border-l-2 border-transparent"}`}
                    onClick={() => setSelectedCourse(selectedCourse?.id === c.id ? null : c)}>
                    {c.thumbnailUrl ? (
                      <img src={c.thumbnailUrl} alt="" className="w-14 h-10 object-cover rounded border border-[#333] shrink-0" />
                    ) : (
                      <div className="w-14 h-10 rounded border border-[#333] bg-[#1a1a1a] flex items-center justify-center shrink-0">
                        <ImageIcon size={14} className="text-[#777]" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-[#f0f0f0] text-sm truncate group-hover:text-[#dc2626] transition-colors">{c.title}</p>
                        {!c.isActive && <span className="text-[10px] text-orange-400 bg-orange-400/10 border border-orange-400/20 px-2 py-0.5 rounded font-bold uppercase shrink-0">Inactive</span>}
                        {c.isActive && !c.isPublished && <span className="text-[10px] text-yellow-400 bg-yellow-400/10 border border-yellow-400/20 px-2 py-0.5 rounded font-bold uppercase shrink-0">Draft</span>}
                        {c.courseType === 'mini_course' && <span className="text-[10px] text-purple-400 bg-purple-400/10 border border-purple-400/20 px-2 py-0.5 rounded font-bold uppercase shrink-0">Mini</span>}
                        {c.price > 0 && <span className="text-[10px] text-green-400 bg-green-400/10 border border-green-400/20 px-2 py-0.5 rounded font-bold shrink-0">₹{c.price}</span>}
                        {c.module && <span className="text-[10px] text-[#dc2626] bg-[#dc2626]/10 border border-[#dc2626]/20 px-2 py-0.5 rounded font-bold uppercase shrink-0">{c.module}</span>}
                        {(c.applicableBusinessTypes ?? []).length === 0 ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-[#2a2a2a] text-[#888] shrink-0">General</span>
                        ) : (
                          (c.applicableBusinessTypes ?? []).map((t: string) => (
                            <span
                              key={t}
                              className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold shrink-0"
                              style={{
                                background: t === "Product" ? "#1e3a5f" : t === "Service" ? "#1a3d2b" : "#3d1a3d",
                                color: t === "Product" ? "#60a5fa" : t === "Service" ? "#4ade80" : "#c084fc",
                              }}
                            >
                              {t}
                            </span>
                          ))
                        )}
                        {(c.batchVisibilityIds ?? []).length > 0 && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-[#3a2a1a] text-[#fb923c] shrink-0">
                            +{c.batchVisibilityIds.length} batch{c.batchVisibilityIds.length > 1 ? "es" : ""}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#777] font-mono">/{c.slug}</p>
                      <p className="text-[11px] text-[#888]">{c._count?.courseEpisodes ?? 0} episodes · {c.xpPerEpisode ?? 10} XP/ep</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 opacity-0 group-hover:opacity-100 transition-all">
                      <button aria-label={`Edit ${c.title}`} title="Edit" onClick={e => { e.stopPropagation(); openEditCourse(c); }} className="p-1.5 text-[#777] hover:text-green-400 hover:bg-green-400/10 rounded transition-all"><Pencil size={14} /></button>
                      <button aria-label={`Delete ${c.title}`} title="Delete" onClick={e => { e.stopPropagation(); setDeletingCourse(c.id); }} className="p-1.5 text-[#777] hover:text-red-400 hover:bg-red-400/10 rounded transition-all"><Trash2 size={14} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {selectedCourse && (
            <PanelErrorBoundary key={selectedCourse.id} onClose={() => setSelectedCourse(null)}>
              <CourseDetailPanel
                course={selectedCourse}
                onClose={() => setSelectedCourse(null)}
              />
            </PanelErrorBoundary>
          )}
        </div>

        {/* Course Page FAQ Manager */}
        <CourseFaqManager />

        </>}
      </div>

      {/* Course form modal */}
      {showCourseForm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-6 py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <div className="flex items-center gap-3">
                <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0]">{editingCourse ? "Edit Course" : "New Course"}</h3>
                {courseForm.courseType === 'mini_course'
                  ? <span className="text-[10px] text-purple-400 bg-purple-400/10 border border-purple-400/20 px-2 py-0.5 rounded font-bold uppercase font-rajdhani">Mini Course</span>
                  : <span className="text-[10px] text-[#dc2626] bg-[#dc2626]/10 border border-[#dc2626]/20 px-2 py-0.5 rounded font-bold uppercase font-rajdhani">Mentorship</span>}
              </div>
              <button onClick={() => setShowCourseForm(false)} className="text-[#888] hover:text-white"><X size={18} /></button>
            </div>
            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Basic fields */}
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Title *</label>
                <input value={courseForm.title}
                  onChange={e => { setCourseField("title", e.target.value); if (!editingCourse) setCourseField("slug", toSlug(e.target.value)); }}
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Slug</label>
                <input value={courseForm.slug} onChange={e => setCourseField("slug", e.target.value)} placeholder="my-course"
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm font-mono" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Description</label>
                <textarea value={courseForm.description} onChange={e => setCourseField("description", e.target.value)} rows={3}
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-3 text-white outline-none focus:border-[#dc2626] transition-all text-sm resize-none" />
              </div>
              <FileUploadBtn label="Thumbnail" value={courseForm.thumbnailUrl} accept="image/png,image/jpeg,image/webp"
                pathPrefix="courses/thumbnails" uploadKey="courseThumbnail"
                uploading={courseUploading} setUploading={setCourseUploading}
                onUploaded={url => setCourseField("thumbnailUrl", url)} />
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Module</label>
                <select value={courseForm.module} onChange={e => setCourseField("module", e.target.value)}
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                  <option value="">— No module —</option>
                  <option value="Product">Product</option>
                  <option value="Service">Service</option>
                  <option value="Coaching">Coaching</option>
                </select>
              </div>
              {/* CV-10: Course Visibility */}
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Course Visibility</label>
                <p className="text-[11px] text-[#606060] mb-2">Who can see this course? Leave all unchecked (General Content) to show to all members.</p>
                <label className="flex items-center gap-2 mb-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={(courseForm.applicableBusinessTypes ?? []).length === 0}
                    onChange={() => setCourseField("applicableBusinessTypes", [])}
                    className="accent-[#dc2626] w-4 h-4"
                  />
                  <span className="text-sm text-[#f0f0f0] font-medium">General Content (visible to all members)</span>
                </label>
                <div className={`space-y-2 pl-1 transition-opacity ${(courseForm.applicableBusinessTypes ?? []).length === 0 ? "opacity-40 pointer-events-none" : ""}`}>
                  {(["Product", "Service", "Coaching"] as const).map((cat) => (
                    <label key={cat} className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={(courseForm.applicableBusinessTypes ?? []).includes(cat)}
                        onChange={(e) => {
                          const current: string[] = courseForm.applicableBusinessTypes ?? [];
                          setCourseField("applicableBusinessTypes",
                            e.target.checked ? [...current, cat] : current.filter((c) => c !== cat));
                        }}
                        className="accent-[#dc2626] w-4 h-4"
                      />
                      <span className="text-sm text-[#d0d0d0]">
                        {cat === "Product" ? "Product-Based Business" : cat === "Service" ? "Service-Based Business" : "Coaching Business"}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
              {/* CV-11: Batch Visibility */}
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Batch Visibility (Optional)</label>
                <p className="text-[11px] text-[#606060] mb-2">Members of selected batches can see this course regardless of their assigned business categories. Does not grant enrollment access.</p>
                {batches.length === 0 ? (
                  <p className="text-[11px] text-[#606060] italic">No batches configured yet.</p>
                ) : (
                  <div className="space-y-2">
                    {batches.map((batch: any) => (
                      <label key={batch.id} className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={(courseForm.batchVisibilityIds ?? []).includes(batch.id)}
                          onChange={(e) => {
                            const current: string[] = courseForm.batchVisibilityIds ?? [];
                            setCourseField("batchVisibilityIds",
                              e.target.checked ? [...current, batch.id] : current.filter((id: string) => id !== batch.id));
                          }}
                          className="accent-[#dc2626] w-4 h-4"
                        />
                        <span className="text-sm text-[#d0d0d0]">{batch.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Required Tier</label>
                <select value={courseForm.requiredTier} onChange={e => setCourseField("requiredTier", e.target.value)}
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] transition-all text-sm appearance-none">
                  <option value="">— Any tier —</option>
                  {tiers.map((t: any) => (
                    <option key={t.tierNumber} value={t.tierNumber}>Tier {t.tierNumber} — {t.label}</option>
                  ))}
                </select>
              </div>

              {/* Pricing & access */}
              <div className="border-t border-[#2a2a2a] pt-4">
                <p className="text-[10px] text-[#dc2626] font-bold uppercase tracking-widest font-rajdhani mb-3">Pricing & Access</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Price (₹)</label>
                    <input type="number" min="0" value={courseForm.price} onChange={e => setCourseField("price", e.target.value)} placeholder="0"
                      className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Access Days</label>
                    <input type="number" min="0" value={courseForm.accessDurationDays} onChange={e => setCourseField("accessDurationDays", e.target.value)} placeholder="∞ lifetime"
                      className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Max Enrollments</label>
                    <input type="number" min="0" value={courseForm.maxEnrollments} onChange={e => setCourseField("maxEnrollments", e.target.value)} placeholder="Unlimited"
                      className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  </div>
                </div>
              </div>

              {/* Gamification */}
              <div className="border-t border-[#2a2a2a] pt-4">
                <p className="text-[10px] text-[#dc2626] font-bold uppercase tracking-widest font-rajdhani mb-3">Gamification</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">XP / Episode</label>
                    <input type="number" min="0" value={courseForm.xpPerEpisode} onChange={e => setCourseField("xpPerEpisode", e.target.value)}
                      className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Pass Score %</label>
                    <input type="number" min="0" max="100" value={courseForm.passingScorePercent} onChange={e => setCourseField("passingScorePercent", e.target.value)}
                      className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  </div>
                </div>
              </div>

              {/* Progression (sequential unlock) */}
              <div className="border-t border-[#2a2a2a] pt-4">
                <p className="text-[10px] text-[#dc2626] font-bold uppercase tracking-widest font-rajdhani mb-3">Progression</p>
                <div className="grid grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={courseForm.requireSequential}
                        onChange={(e) => setCourseField("requireSequential", e.target.checked)}
                        className="w-4 h-4 accent-[#dc2626]"
                      />
                      <span className="text-[11px] font-bold text-[#f0f0f0] uppercase tracking-widest font-rajdhani">
                        Sequential Unlock
                      </span>
                    </label>
                    <p className="text-[10px] text-[#666] mt-1 leading-snug">
                      When on, each lesson is locked until the previous one is watched to the threshold.
                    </p>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">
                      Completion Threshold %
                    </label>
                    <input
                      type="number"
                      min="50"
                      max="100"
                      value={courseForm.completionThresholdPercent}
                      onChange={(e) => setCourseField("completionThresholdPercent", e.target.value)}
                      disabled={!courseForm.requireSequential}
                      className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                    <p className="text-[10px] text-[#666] mt-1 leading-snug">
                      Fraction of the video that must be watched to unlock the next lesson (50–100).
                    </p>
                  </div>
                </div>
              </div>

              {/* Payment */}
              <div className="border-t border-[#2a2a2a] pt-4">
                <p className="text-[10px] text-[#dc2626] font-bold uppercase tracking-widest font-rajdhani mb-3">Payment</p>
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">External Payment URL</label>
                  <input value={courseForm.paymentLinkUrl} onChange={e => setCourseField("paymentLinkUrl", e.target.value)} placeholder="https://tamilbusinesstribe.com/pay/..."
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  <p className="text-[10px] text-[#555] mt-1 font-rajdhani">Members will be redirected here when they click "Buy Now". Leave blank to use the default site.</p>
                </div>
                <div className="mt-3">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={courseForm.freeForApprovedMembers}
                      onChange={(e) => setCourseField("freeForApprovedMembers", e.target.checked)}
                      className="w-4 h-4 accent-[#dc2626]"
                    />
                    <span className="text-[11px] font-bold text-[#f0f0f0] uppercase tracking-widest font-rajdhani">
                      Free for approved members
                    </span>
                  </label>
                  <p className="text-[10px] text-[#666] mt-1 leading-snug">
                    Approved members (after the onboarding form) and active members added by an admin get lifetime access without paying — when they are approved or added, and right away for members already in. Turning this off later does not remove access already given.
                  </p>
                </div>
              </div>

              {/* Upsell / Cross-sell */}
              <div className="border-t border-[#2a2a2a] pt-4">
                <p className="text-[10px] text-[#dc2626] font-bold uppercase tracking-widest font-rajdhani mb-3">Upsell / Cross-sell</p>
                <div className="mb-3">
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Upsell — suggest instead</label>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1 bg-[#141414] border border-[#222] rounded p-2">
                    {courses.filter((c: any) => c.id !== editingCourse?.id).map((c: any) => {
                      const sel = courseForm.upsellCourseIds.includes(c.id);
                      return (
                        <label key={c.id} className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" checked={sel} className="accent-[#dc2626]"
                            onChange={() => setCourseField("upsellCourseIds", sel ? courseForm.upsellCourseIds.filter((id: string) => id !== c.id) : [...courseForm.upsellCourseIds, c.id])} />
                          <span className="text-[11px] text-[#a0a0a0] truncate">{c.title}</span>
                        </label>
                      );
                    })}
                    {courses.filter((c: any) => c.id !== editingCourse?.id).length === 0 && <p className="text-[10px] text-[#555]">No other courses</p>}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Cross-sell — suggest additionally</label>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1 bg-[#141414] border border-[#222] rounded p-2">
                    {courses.filter((c: any) => c.id !== editingCourse?.id).map((c: any) => {
                      const sel = courseForm.crossSellCourseIds.includes(c.id);
                      return (
                        <label key={c.id} className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" checked={sel} className="accent-[#dc2626]"
                            onChange={() => setCourseField("crossSellCourseIds", sel ? courseForm.crossSellCourseIds.filter((id: string) => id !== c.id) : [...courseForm.crossSellCourseIds, c.id])} />
                          <span className="text-[11px] text-[#a0a0a0] truncate">{c.title}</span>
                        </label>
                      );
                    })}
                    {courses.filter((c: any) => c.id !== editingCourse?.id).length === 0 && <p className="text-[10px] text-[#555]">No other courses</p>}
                  </div>
                </div>
              </div>

              {/* Purchase Page (mini courses only) */}
              {courseForm.courseType === 'mini_course' && (
                <div className="border-t border-[#2a2a2a] pt-4">
                  <p className="text-[10px] text-purple-400 font-bold uppercase tracking-widest font-rajdhani mb-3">Purchase Page</p>
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Headline</label>
                      <input value={(courseForm as any).purchaseHeadline} onChange={e => setCourseField("purchaseHeadline", e.target.value)} placeholder="Master the skill in 30 days"
                        className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-purple-500 text-sm" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Preview Video URL</label>
                      <input value={(courseForm as any).videoPreviewUrl} onChange={e => setCourseField("videoPreviewUrl", e.target.value)} placeholder="https://..."
                        className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-purple-500 text-sm font-mono" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Thank-You Note</label>
                      <textarea value={(courseForm as any).thankYouNote} onChange={e => setCourseField("thankYouNote", e.target.value)} rows={2} placeholder="Shown after purchase…"
                        className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2 text-white outline-none focus:border-purple-500 text-sm resize-none" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Key Highlights (one per line)</label>
                      <textarea
                        value={((courseForm as any).keyHighlights ?? []).join("\n")}
                        onChange={e => setCourseField("keyHighlights", e.target.value.split("\n").map((s: string) => s.trimStart()).filter(Boolean))}
                        rows={4} placeholder={"30 lessons\nLifetime access\nCertificate included"}
                        className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2 text-white outline-none focus:border-purple-500 text-sm resize-none font-mono" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Original Price (₹) <span className="text-[#555] normal-case">strikethrough</span></label>
                        <input type="number" min="0" value={(courseForm as any).originalPrice} onChange={e => setCourseField("originalPrice", e.target.value)} placeholder="—"
                          className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-purple-500 text-sm" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Bundle Price (₹)</label>
                        <input type="number" min="0" value={(courseForm as any).bundlePrice} onChange={e => setCourseField("bundlePrice", e.target.value)} placeholder="—"
                          className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-purple-500 text-sm" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">All Packages (₹) <span className="text-[#555] normal-case">override</span></label>
                        <input type="number" min="0" value={(courseForm as any).allAccessPrice} onChange={e => setCourseField("allAccessPrice", e.target.value)} placeholder="Global"
                          className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-purple-500 text-sm" />
                      </div>
                    </div>
                    <p className="text-[10px] text-[#666] -mt-1">
                      Every mini course page shows Standalone, Bundle and All Packages. With no Bundle Price the bundle card shows &quot;coming soon&quot;.
                      <b className="text-[#888]"> All Packages</b> (every published mini course) uses the global price next to the &quot;+ Mini Course&quot; button — fill the override only to charge differently on this course.
                    </p>
                    <div>
                      {(() => {
                        const others = courses.filter((c: any) => c.id !== editingCourse?.id && c.courseType === 'mini_course');
                        const selIds: string[] = (courseForm as any).bundleCourseIds ?? [];
                        const selected = others.filter((c: any) => selIds.includes(c.id));
                        const separateTotal = (Number(courseForm.price) || 0) + selected.reduce((s: number, c: any) => s + (Number(c.price) || 0), 0);
                        const bundlePrice = Number((courseForm as any).bundlePrice) || 0;
                        return (
                          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                            <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">
                              Bundle — mini courses included with this one ({selected.length} selected)
                            </label>
                            {selected.length > 0 && (
                              <span className="text-[10px] text-[#888]">
                                Bought separately: ₹{separateTotal.toLocaleString("en-IN")}
                                {bundlePrice > 0 && bundlePrice < separateTotal && (
                                  <span className="text-green-400"> · saves ₹{(separateTotal - bundlePrice).toLocaleString("en-IN")}</span>
                                )}
                              </span>
                            )}
                            {bundlePrice > 0 && selected.length === 0 && (
                              <span className="text-[10px] text-orange-400 w-full">
                                Bundle price is set but no courses are ticked — the bundle would only contain this course.
                              </span>
                            )}
                          </div>
                        );
                      })()}
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1 bg-[#141414] border border-[#222] rounded p-2">
                        {courses.filter((c: any) => c.id !== editingCourse?.id && c.courseType === 'mini_course').map((c: any) => {
                          const sel = ((courseForm as any).bundleCourseIds ?? []).includes(c.id);
                          return (
                            <label key={c.id} className="flex items-center gap-2 cursor-pointer">
                              <input type="checkbox" checked={sel} className="accent-purple-500"
                                onChange={() => {
                                  const cur: string[] = (courseForm as any).bundleCourseIds ?? [];
                                  setCourseField("bundleCourseIds", sel ? cur.filter((id: string) => id !== c.id) : [...cur, c.id]);
                                }} />
                              <span className="text-[11px] text-[#a0a0a0] truncate flex-1">{c.title}</span>
                              <span className="text-[10px] text-[#666] shrink-0">{c.price != null && Number(c.price) > 0 ? `₹${Number(c.price).toLocaleString("en-IN")}` : "Free"}</span>
                            </label>
                          );
                        })}
                        {courses.filter((c: any) => c.id !== editingCourse?.id && c.courseType === 'mini_course').length === 0 && (
                          <p className="text-[10px] text-[#555]">No other mini courses</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-6">
                <div className="flex items-center gap-3">
                  <button type="button" onClick={() => setCourseField("isActive", !courseForm.isActive)}
                    className={`w-10 h-5 rounded-full relative transition-all ${courseForm.isActive ? "bg-[#dc2626]" : "bg-[#333]"}`}>
                    <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-all ${courseForm.isActive ? "right-0.5" : "left-0.5"}`} />
                  </button>
                  <span className="text-[12px] text-[#a0a0a0] font-rajdhani">Active</span>
                </div>
                <div className="flex items-center gap-3">
                  <button type="button" onClick={() => setCourseField("isPublished", !courseForm.isPublished)}
                    className={`w-10 h-5 rounded-full relative transition-all ${courseForm.isPublished ? "bg-[#dc2626]" : "bg-[#333]"}`}>
                    <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-all ${courseForm.isPublished ? "right-0.5" : "left-0.5"}`} />
                  </button>
                  <span className="text-[12px] text-[#a0a0a0] font-rajdhani">Published</span>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3">
              <button onClick={() => setShowCourseForm(false)} className="px-6 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[12px] uppercase tracking-widest">Cancel</button>
              <button onClick={handleSaveCourse} disabled={createCourse.isPending || updateCourse.isPending || !!courseUploading}
                className="bg-[#dc2626] hover:bg-red-700 text-white px-8 py-2 rounded-md font-rajdhani font-bold text-[12px] uppercase tracking-widest flex items-center gap-2 disabled:opacity-60">
                {(createCourse.isPending || updateCourse.isPending) && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete course confirm */}
      {deletingCourse && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[250] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-sm rounded-2xl p-8 text-center shadow-2xl">
            <AlertCircle className="text-red-500 mx-auto mb-4" size={36} />
            <h3 className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0] mb-2">Delete Course?</h3>
            <p className="text-[#888] text-xs mb-6">All episodes will be removed.</p>
            <div className="flex gap-3">
              <button onClick={() => setDeletingCourse(null)} className="flex-1 py-2.5 bg-[#1a1a1a] border border-[#333] rounded-lg text-[#a0a0a0] font-rajdhani font-bold text-[12px] uppercase tracking-widest hover:text-white transition-all">Cancel</button>
              <button onClick={() => handleDeleteCourse(deletingCourse)} disabled={deleteCourse.isPending}
                className="flex-1 py-2.5 bg-[#dc2626] hover:bg-red-700 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-60">
                {deleteCourse.isPending && <Loader2 size={13} className="animate-spin" />} Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

// ── Panel-scoped error boundary (catches render errors without killing the whole page) ──
class PanelErrorBoundary extends Component<
  { onClose: () => void; children: ReactNode },
  { error: Error | null }
> {
  constructor(props: { onClose: () => void; children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("[CourseDetailPanel]", error, info); }
  render() {
    if (this.state.error) {
      return (
        <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl flex flex-col items-center justify-center gap-4 p-8" style={{ maxHeight: "82vh" }}>
          <AlertCircle size={28} className="text-red-500" />
          <div className="text-center space-y-1">
            <p className="text-[#f0f0f0] font-rajdhani font-bold text-sm uppercase tracking-widest">Error loading panel</p>
            <p className="text-[#888] text-xs max-w-xs">{this.state.error.message}</p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => this.setState({ error: null })}
              className="px-3 py-1.5 bg-[#dc2626] hover:bg-red-700 text-white font-rajdhani font-bold text-[10px] uppercase tracking-widest rounded"
            >Retry</button>
            <button
              onClick={this.props.onClose}
              className="px-3 py-1.5 bg-[#1a1a1a] border border-[#2a2a2a] text-[#888] hover:text-white font-rajdhani font-bold text-[10px] uppercase tracking-widest rounded"
            >Close</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Tabbed course detail panel ─────────────────────────────────────────
type DetailTab = "episodes" | "modules" | "access" | "analytics" | "badges" | "leaderboard";

function CourseDetailPanel({ course, onClose }: { course: any; onClose: () => void }) {
  const [activeTab, setActiveTab] = useState<DetailTab>("episodes");

  const tabs: { key: DetailTab; label: string; icon: React.ReactNode }[] = [
    { key: "episodes", label: "Episodes", icon: <Film size={12} /> },
    { key: "modules", label: "Modules", icon: <Layers size={12} /> },
    { key: "access", label: "Access", icon: <ShieldCheck size={12} /> },
    { key: "analytics", label: "Analytics", icon: <BarChart2 size={12} /> },
    { key: "leaderboard", label: "Top XP", icon: <Trophy size={12} /> },
    { key: "badges", label: "Badges", icon: <Users size={12} /> },
  ];

  return (
    <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden flex flex-col" style={{ maxHeight: "82vh" }}>
      <div className="p-4 border-b border-[#2a2a2a] bg-[#1a1a1a]/50 flex items-center justify-between shrink-0">
        <div className="min-w-0">
          <p className="text-[10px] text-[#888] uppercase font-bold tracking-wider font-rajdhani">Course</p>
          <p className="text-sm font-bold text-[#f0f0f0] truncate">{course.title}</p>
        </div>
        <button onClick={onClose} className="text-[#888] hover:text-white p-1 transition-colors shrink-0"><X size={16} /></button>
      </div>
      <div className="flex border-b border-[#2a2a2a] shrink-0 overflow-x-auto">
        {tabs.map(t => (
          <button key={t.key} onClick={() => setActiveTab(t.key)}
            className={`flex-shrink-0 flex items-center justify-center gap-1.5 px-3 py-2.5 text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all border-b-2 ${activeTab === t.key ? "border-[#dc2626] text-[#dc2626] bg-[#dc2626]/5" : "border-transparent text-[#888] hover:text-[#f0f0f0]"}`}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto">
        {activeTab === "episodes" && <EpisodesTab course={course} />}
        {activeTab === "modules" && <ModulesTab course={course} />}
        {activeTab === "access" && <AccessTab course={course} />}
        {activeTab === "analytics" && <AnalyticsTab course={course} />}
        {activeTab === "leaderboard" && <LeaderboardTab course={course} />}
        {activeTab === "badges" && <BadgesTab course={course} />}
      </div>
    </div>
  );
}

// ── Episodes tab (original EpisodesPanel content) ─────────────────────
// ── Episode task constants (shared by inline form + EpisodeTasksModal) ─
const PROOF_TYPES = ["text", "image", "video", "link", "file", "watch"];
const PROOF_BADGE: Record<string, string> = {
  text: "bg-blue-500/20 text-blue-400 border-blue-500/30",
  image: "bg-purple-500/20 text-purple-400 border-purple-500/30",
  video: "bg-red-500/20 text-red-400 border-red-500/30",
  link: "bg-cyan-500/20 text-cyan-400 border-cyan-500/30",
  file: "bg-orange-500/20 text-orange-400 border-orange-500/30",
  watch: "bg-green-500/20 text-green-400 border-green-500/30",
};
const COMPLETION_MODE_BADGE: Record<string, string> = {
  SELF_ASSESSMENT: "bg-blue-500/20 text-blue-400 border-blue-500/30",
  ADMIN_CHECK: "bg-amber-500/20 text-amber-400 border-amber-500/30",
};
const COMPLETION_MODE_LABEL: Record<string, string> = {
  SELF_ASSESSMENT: "Self Assessment",
  ADMIN_CHECK: "Admin Check",
};
const EMPTY_TASK_FORM = {
  title: "", description: "", deliverables: "", contentUrl: "",
  basePoints: 100, bonusPoints: 0, proofType: "text", estimatedMinutes: 15,
  timerSeconds: "", isActive: true, isRequired: true, isMilestone: false, milestoneLabel: "",
  completionMode: "ADMIN_CHECK",
};

function EpisodesTab({ course }: { course: any }) {
  const { data, isLoading } = useListCourseEpisodes(course.id);
  const createEp = useCreateCourseEpisode(course.id);
  const updateEp = useUpdateCourseEpisode(course.id);
  const deleteEp = useDeleteCourseEpisode(course.id);
  const reorderEp = useReorderCourseEpisodes(course.id);

  // Section hooks
  const { data: sectionsData } = useListCourseSections(course.id);
  const createSection = useCreateCourseSection(course.id);
  const updateSection = useUpdateCourseSection(course.id);
  const deleteSection = useDeleteCourseSection(course.id);
  const reorderSections = useReorderCourseSections(course.id);

  // Module hooks (for episode module assignment in the form)
  const { data: modulesData } = useListCourseModules(course.id);

  // Assessment type (2026-09) — reuses the episode-tasks endpoints the
  // "Tasks" modal already uses. Only fetches while a specific episode is
  // being edited (query is disabled via empty-string id otherwise).
  const qc = useQueryClient();
  const [editingEpId, setEditingEpId] = useState<string>("");
  const { data: epTasksData, isLoading: epTasksLoading } = useListEpisodeTasks(editingEpId);

  const serverEps: any[] = (data as any)?.data || [];
  const serverSections: any[] = (sectionsData as any) ?? [];
  const serverModules: any[] = (modulesData as any) ?? [];
  const [localEps, setLocalEps] = useState<any[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [localSections, setLocalSections] = useState<any[]>([]);
  const [isSectionsDirty, setIsSectionsDirty] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingEp, setEditingEp] = useState<any>(null);
  const [epForm, setEpForm] = useState<any>(EMPTY_EP);
  const [deletingEp, setDeletingEp] = useState<string | null>(null);
  const [epUploading, setEpUploading] = useState<string | null>(null);
  const [epErrors, setEpErrors] = useState<{ title?: string; video?: string }>({});
  const dragIdx = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [resourcesEp, setResourcesEp] = useState<any | null>(null);
  const [tasksEp, setTasksEp] = useState<any | null>(null);
  const [feedbackEp, setFeedbackEp] = useState<any | null>(null);

  // Inline task management (full task panel inside episode create/edit form)
  const createInlineTask = useCreateEpisodeTask(editingEpId);
  const updateInlineTask = useUpdateEpisodeTask(editingEpId);
  const deleteInlineTask = useDeleteEpisodeTask(editingEpId);
  const reorderInlineTasks = useReorderEpisodeTasks(editingEpId);
  const [inlineTasks, setInlineTasks] = useState<any[]>([]);
  const [inlineTaskDirty, setInlineTaskDirty] = useState(false);
  const [inlineShowTaskForm, setInlineShowTaskForm] = useState(false);
  const [inlineEditingTask, setInlineEditingTask] = useState<any>(null);
  const [inlineTaskForm, setInlineTaskForm] = useState<any>({ ...EMPTY_TASK_FORM });
  const inlineTaskDragIdx = useRef<number | null>(null);
  const [inlineTaskDragOver, setInlineTaskDragOver] = useState<number | null>(null);
  const [inlineDeletingTask, setInlineDeletingTask] = useState<string | null>(null);

  // Section management state
  const [showSectionForm, setShowSectionForm] = useState(false);
  const [editingSection, setEditingSection] = useState<any>(null);
  const [sectionForm, setSectionForm] = useState({ title: "", description: "", timerMinutes: "" as string | number, accessSet: "" as string | number });
  const [deletingSection, setDeletingSection] = useState<string | null>(null);
  // Sections start closed; a click on the title opens one. "none" = the Unsectioned group.
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const toggleSection = (id: string) => setExpandedSections(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const sectionDragIdx = useRef<number | null>(null);
  const [sectionDragOver, setSectionDragOver] = useState<number | null>(null);
  const dragType = useRef<'section' | 'episode' | null>(null);
  const [movingEpId, setMovingEpId] = useState<string | null>(null);
  const [epDropSection, setEpDropSection] = useState<string | null | undefined>(undefined);

  useEffect(() => { setLocalEps(serverEps); setIsDirty(false); }, [data]);
  useEffect(() => { setLocalSections(serverSections); setIsSectionsDirty(false); }, [sectionsData]);

  const setEpField = (k: string, v: any) => setEpForm((f: any) => ({ ...f, [k]: v }));

  const onDragStart = (i: number) => { dragIdx.current = i; };
  const onDragOver = (e: React.DragEvent, i: number) => { e.preventDefault(); setDragOver(i); };
  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const fromEp = localEps[from];
    const toEp = localEps[dropIdx];
    if (hasSections && fromEp && toEp && (fromEp.sectionId ?? null) !== (toEp.sectionId ?? null)) {
      void handleCrossSectionMove(fromEp.id, toEp.sectionId ?? null);
      dragIdx.current = null; setDragOver(null); setEpDropSection(undefined);
      return;
    }
    const next = [...localEps];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalEps(next); setIsDirty(true); dragIdx.current = null; setDragOver(null);
  };
  const onDragEnd = () => { dragIdx.current = null; setDragOver(null); dragType.current = null; setEpDropSection(undefined); };
  const handleSaveOrder = async () => {
    try { await reorderEp.mutateAsync(localEps.map((ep: any) => ep.id)); setIsDirty(false); toast.success("Order saved"); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleCrossSectionMove = async (epId: string, targetSectionId: string | null) => {
    setMovingEpId(epId);
    try {
      await updateEp.mutateAsync({ id: epId, data: { sectionId: targetSectionId } });
      toast.success("Episode moved");
    } catch (e: any) { toast.error(e.message || "Failed to move episode"); }
    finally { setMovingEpId(null); }
  };

  const detectDuration = (file: File): Promise<number> =>
    new Promise(resolve => {
      const video = document.createElement("video");
      video.preload = "metadata";
      const url = URL.createObjectURL(file);
      video.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(Math.round(video.duration)); };
      video.onerror = () => { URL.revokeObjectURL(url); resolve(0); };
      video.src = url;
    });

  const openCreate = (sectionId?: string | null) => {
    setEpForm({ ...EMPTY_EP, sectionId: sectionId ?? null });
    setEditingEp(null); setEditingEpId(""); setEpErrors({}); setShowForm(true);
    setInlineTasks([]); setInlineShowTaskForm(false); setInlineEditingTask(null);
    setInlineTaskForm({ ...EMPTY_TASK_FORM }); setInlineTaskDirty(false); setInlineDeletingTask(null);
  };
  const openEdit = (ep: any) => {
    // Normalise stored cues: add atTime display field
    const rawCues = ep.quizData?.cues ?? [];
    const cues = rawCues.map((c: any) => ({ ...c, atTime: secsToTime(c.atSeconds ?? 0) }));
    const isText = ep.videoUrl === "";
    setEpForm({
      title: ep.title, videoUrl: ep.videoUrl, bunnyVideoId: ep.bunnyVideoId || "",
      position: ep.position != null ? String(ep.position) : "",
      thumbnailUrl: ep.thumbnailUrl || "", durationSeconds: String(ep.durationSeconds || ""),
      isVisible: ep.isVisible,
      quizUnlockPercent: String(ep.quizUnlockPercent ?? 80),
      drmEnabled: ep.drmEnabled ?? false,
      bunnyDrmToken: ep.bunnyDrmToken || "",
      streakPoints: String(ep.streakPoints ?? 0),
      timerSeconds: ep.timerSeconds != null ? Math.round(ep.timerSeconds / 60) : "",
      sectionId: ep.sectionId ?? null,
      moduleIds: ep.moduleIds ?? [],
      lifelineEnabled: ep.lifelineEnabled !== false,
      lifelineCount: ep.lifelineCount ?? 3,
      lifelineCoinCost: ep.lifelineCoinCost ?? 50,
      maxPurchasedLifelines: ep.maxPurchasedLifelines ?? 5,
      sideContent: ep.sideContent ?? { ...EMPTY_SIDE_CONTENT },
      formConfig: ep.formConfig ?? { ...EMPTY_FORM_CONFIG },
      lessonType: isText ? "text" : "video",
      quizData: ep.quizData
        ? { questions: ep.quizData.questions ?? [], cues }
        : null,
    });
    setEditingEp(ep); setEditingEpId(ep.id); setEpErrors({}); setShowForm(true);
    setInlineTasks([]); setInlineShowTaskForm(false); setInlineEditingTask(null);
    setInlineTaskForm({ ...EMPTY_TASK_FORM }); setInlineTaskDirty(false); setInlineDeletingTask(null);
  };

  // Sync server tasks into the inline task list when editing an existing episode.
  useEffect(() => {
    if (!editingEp || editingEp.id !== editingEpId) return;
    const tasks: any[] = (epTasksData as any)?.data ?? [];
    setInlineTasks(tasks);
    setInlineTaskDirty(false);
  }, [epTasksData, editingEp, editingEpId]);

  const uploadImage = useUploadImage();
  const createBunnyVideo = useCreateBunnyVideo();
  const [uploadProgress, setUploadProgress] = useState<number>(0);

  const handleVideoUpload = async (file: File) => {
    try {
      setEpUploading("video"); setUploadProgress(0);
      const secs = await detectDuration(file);
      if (secs > 0) setEpField("durationSeconds", String(secs));
      const { videoId, tusUploadUrl, tusHeaders, embedUrl } = await createBunnyVideo.mutateAsync({ title: epForm.title || file.name });
      await new Promise<void>((resolve, reject) => {
        const upload = new TusUpload(file, {
          endpoint: tusUploadUrl,
          headers: { AuthorizationSignature: tusHeaders.AuthorizationSignature, AuthorizationExpire: String(tusHeaders.AuthorizationExpire), VideoId: tusHeaders.VideoId, LibraryId: tusHeaders.LibraryId },
          chunkSize: 5 * 1024 * 1024, retryDelays: [0, 3000, 5000, 10000],
          metadata: { filetype: file.type, title: epForm.title || file.name },
          onProgress(b: number, t: number) { setUploadProgress(Math.round((b / t) * 100)); },
          onSuccess() { resolve(); }, onError(err: any) { reject(err); },
        });
        upload.start();
      });
      setEpField("videoUrl", embedUrl); setEpField("bunnyVideoId", videoId);
      if (epErrors.video) setEpErrors(prev => ({ ...prev, video: undefined }));
      toast.success("Video uploaded to Bunny Stream");
    } catch (e: any) { toast.error(e.message || "Upload failed"); }
    finally { setEpUploading(null); setUploadProgress(0); }
  };

  const handleThumbUpload = async (file: File) => {
    try {
      setEpUploading("thumb");
      const { publicUrl } = await uploadImage.mutateAsync({ file, pathPrefix: "course-videos/episode-thumbs" });
      setEpField("thumbnailUrl", publicUrl); toast.success("Thumbnail uploaded");
    } catch (e: any) { toast.error(e.message || "Upload failed"); }
    finally { setEpUploading(null); }
  };

  // ── Inline task handlers ─────────────────────────────────────────────
  const handleInlineTaskSave = async () => {
    if (!inlineTaskForm.title.trim()) { toast.error("Task title is required"); return; }
    const payload = {
      ...inlineTaskForm,
      basePoints: Number(inlineTaskForm.basePoints),
      bonusPoints: Number(inlineTaskForm.bonusPoints || 0),
      estimatedMinutes: Number(inlineTaskForm.estimatedMinutes),
      timerSeconds: inlineTaskForm.timerSeconds !== "" && inlineTaskForm.timerSeconds != null ? Number(inlineTaskForm.timerSeconds) : null,
    };
    if (editingEpId) {
      try {
        if (inlineEditingTask?.id) {
          await updateInlineTask.mutateAsync({ id: inlineEditingTask.id, data: payload });
          toast.success("Task updated");
        } else {
          await createInlineTask.mutateAsync(payload);
          toast.success("Task created");
        }
        setInlineShowTaskForm(false); setInlineEditingTask(null);
      } catch (e: any) { toast.error(e.message || "Failed"); }
    } else {
      // Draft mode — no episode ID yet; task will be created after episode save
      if (inlineEditingTask?._localId) {
        setInlineTasks(prev => prev.map((t: any) => t._localId === inlineEditingTask._localId ? { ...payload, _localId: inlineEditingTask._localId } : t));
      } else {
        setInlineTasks(prev => [...prev, { ...payload, _localId: uid() }]);
      }
      setInlineShowTaskForm(false); setInlineEditingTask(null);
      toast.success(inlineEditingTask ? "Task updated" : "Task queued — will be saved with episode");
    }
  };

  const handleInlineTaskDelete = async (task: any) => {
    if (editingEpId && task.id) {
      try { await deleteInlineTask.mutateAsync(task.id); toast.success("Task deleted"); }
      catch (e: any) { toast.error(e.message || "Failed"); }
    } else {
      setInlineTasks(prev => prev.filter((t: any) => t._localId !== task._localId));
    }
    setInlineDeletingTask(null);
  };

  const handleInlineTaskReorder = async () => {
    if (editingEpId) {
      try { await reorderInlineTasks.mutateAsync(inlineTasks.map((t: any) => t.id)); setInlineTaskDirty(false); toast.success("Order saved"); }
      catch (e: any) { toast.error(e.message || "Failed"); }
    } else {
      setInlineTaskDirty(false);
    }
  };

  const onInlineTaskDragStart = (i: number) => { inlineTaskDragIdx.current = i; };
  const onInlineTaskDragOver = (e: React.DragEvent, i: number) => { e.preventDefault(); setInlineTaskDragOver(i); };
  const onInlineTaskDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = inlineTaskDragIdx.current;
    if (from === null || from === dropIdx) { setInlineTaskDragOver(null); return; }
    const next = [...inlineTasks];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setInlineTasks(next); setInlineTaskDirty(true); inlineTaskDragIdx.current = null; setInlineTaskDragOver(null);
  };
  const onInlineTaskDragEnd = () => { inlineTaskDragIdx.current = null; setInlineTaskDragOver(null); };

  const openInlineEditTask = (t: any) => {
    setInlineTaskForm({
      title: t.title, description: t.description || "", deliverables: t.deliverables || "",
      contentUrl: t.contentUrl || "", basePoints: t.basePoints ?? 100, bonusPoints: t.bonusPoints ?? 0,
      proofType: t.proofType || "text", estimatedMinutes: t.estimatedMinutes ?? 15,
      timerSeconds: t.timerSeconds != null ? String(t.timerSeconds) : "",
      isActive: t.isActive ?? true, isRequired: t.isRequired ?? true,
      isMilestone: t.isMilestone ?? false, milestoneLabel: t.milestoneLabel || "",
      completionMode: t.completionMode === "SELF_ASSESSMENT" ? "SELF_ASSESSMENT" : "ADMIN_CHECK",
    });
    setInlineEditingTask(t);
    setInlineShowTaskForm(true);
  };

  const handleSaveEp = async () => {
    const errs: { title?: string; video?: string; assessment?: string } = {};
    if (!epForm.title.trim()) errs.title = "Title is required";
    if (epForm.lessonType !== "text" && !epForm.videoUrl.trim()) errs.video = "Upload a video (or paste a Bunny URL) before saving";
    if (!editingEp && !epForm.assessmentType) errs.assessment = "Choose Self or Admin Assessment";
    if (errs.title || errs.video || errs.assessment) {
      setEpErrors(errs);
      toast.error(errs.title ? "Title is required" : errs.video ? "Video is required" : "Assessment Check By is required");
      return;
    }
    const rawPosition = String(epForm.position ?? "").trim();
    if (editingEp && rawPosition !== "" && !/^[1-9]\d*$/.test(rawPosition)) {
      setEpErrors({ position: "Enter a whole number of 1 or more" } as any);
      toast.error("Episode Order must be a whole number of 1 or more");
      return;
    }
    setEpErrors({});
    const normalizedVideoUrl = epForm.videoUrl.replace(/https?:\/\/player\.mediadelivery\.net\/play\/(\d+)\/([\w-]+)/, 'https://iframe.mediadelivery.net/embed/$1/$2');
    // Serialise quizData: strip atTime display field from cues, drop empty questions/options
    let quizData: any = null;
    if (epForm.quizData) {
      const questions = (epForm.quizData.questions ?? []).filter((q: any) => q.question.trim());
      const cues = (epForm.quizData.cues ?? [])
        .map((c: any) => ({
          id: c.id,
          atSeconds: timeToSecs(c.atTime ?? "") || c.atSeconds || 0,
          questions: (c.questions ?? []).filter((q: any) => q.question.trim()),
        }))
        .filter((c: any) => c.questions.length > 0);
      if (questions.length > 0 || cues.length > 0) quizData = { questions, cues };
    }
    const isTextLesson = epForm.lessonType === "text";
    const { position: _position, lessonType: _lessonType, assessmentType: _assessmentType, assessmentTaskTitle: _assessmentTaskTitle, ...epFields } = epForm;
    const finalSideContent = isTextLesson
      ? { ...(epForm.sideContent ?? {}), enabled: true }
      : epForm.sideContent;
    const payload: any = {
      ...epFields,
      videoUrl: isTextLesson ? "" : normalizedVideoUrl,
      ...(editingEp && rawPosition !== "" ? { position: Number(rawPosition) } : {}),
      durationSeconds: isTextLesson ? 0 : (Number(epForm.durationSeconds) || 0),
      bunnyVideoId: isTextLesson ? undefined : (epForm.bunnyVideoId || undefined),
      quizUnlockPercent: Number(epForm.quizUnlockPercent) || 80,
      drmEnabled: isTextLesson ? false : epForm.drmEnabled,
      bunnyDrmToken: isTextLesson ? undefined : (epForm.bunnyDrmToken || undefined),
      streakPoints: Number(epForm.streakPoints) || 0,
      quizData,
      timerSeconds: epForm.timerSeconds !== "" ? Math.max(1, parseInt(String(epForm.timerSeconds)) || 1) * 60 : null,
      sectionId: epForm.sectionId || null,
      moduleIds: epForm.moduleIds ?? [],
      lifelineEnabled: epForm.lifelineEnabled,
      lifelineCount: Number(epForm.lifelineCount) || 3,
      lifelineCoinCost: Number(epForm.lifelineCoinCost) || 50,
      maxPurchasedLifelines: Number(epForm.maxPurchasedLifelines) || 5,
      sideContent: finalSideContent,
      formConfig: epForm.formConfig,
      ...(!editingEp && {
        assessmentType: epForm.assessmentType,
        assessmentTaskTitle: epForm.assessmentTaskTitle.trim() || epForm.title.trim(),
      }),
    };
    try {
      if (editingEp) {
        await updateEp.mutateAsync({ id: editingEp.id, data: payload });
        toast.success("Episode updated");
      } else {
        const created: any = await createEp.mutateAsync(payload);
        const newEpisodeId: string = created.id;
        // Create any tasks that were queued while the episode didn't exist yet
        if (inlineTasks.length > 0) {
          for (const t of inlineTasks) {
            const { _localId: _lid, id: _id, ...taskData } = t;
            await apiClient.post(`/api/courses/episodes/${newEpisodeId}/tasks`, {
              ...taskData,
              basePoints: Number(taskData.basePoints),
              bonusPoints: Number(taskData.bonusPoints || 0),
              estimatedMinutes: Number(taskData.estimatedMinutes),
              timerSeconds: taskData.timerSeconds !== "" && taskData.timerSeconds != null ? Number(taskData.timerSeconds) : null,
            });
          }
          qc.invalidateQueries({ queryKey: ["episode-tasks", newEpisodeId] });
        }
        toast.success(`Episode created${inlineTasks.length > 0 ? ` with ${inlineTasks.length} task${inlineTasks.length > 1 ? "s" : ""}` : ""}`);
      }
      // Keep the saved episode in view.
      setExpandedSections(prev => new Set(prev).add(epForm.sectionId || "none"));
      setShowForm(false);
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleDeleteEp = async (id: string) => {
    try { await deleteEp.mutateAsync(id); toast.success("Episode deleted"); setDeletingEp(null); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const fmtDuration = (secs: number) => {
    if (!secs) return "—";
    const m = Math.floor(secs / 60), s = secs % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  const videoInputRef = useRef<HTMLInputElement>(null);
  const thumbInputRef = useRef<HTMLInputElement>(null);

  // Section drag handlers (type-aware: handle both section-reorder and episode-cross-section drops)
  const onSectionDragStart = (i: number) => { dragType.current = 'section'; sectionDragIdx.current = i; };
  const onSectionDragOver = (e: React.DragEvent, i: number) => {
    e.preventDefault();
    if (dragType.current === 'episode') {
      setEpDropSection(localSections[i]?.id ?? null);
    } else {
      setSectionDragOver(i);
    }
  };
  const onSectionDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    if (dragType.current === 'episode') {
      const from = dragIdx.current;
      if (from !== null) {
        const fromEp = localEps[from];
        const targetSectionId = localSections[dropIdx]?.id ?? null;
        if (fromEp && (fromEp.sectionId ?? null) !== targetSectionId) {
          void handleCrossSectionMove(fromEp.id, targetSectionId);
        }
        dragIdx.current = null;
      }
      setEpDropSection(undefined); dragType.current = null;
      return;
    }
    const from = sectionDragIdx.current;
    if (from === null || from === dropIdx) { setSectionDragOver(null); return; }
    const next = [...localSections];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalSections(next); setIsSectionsDirty(true); sectionDragIdx.current = null; setSectionDragOver(null);
    dragType.current = null;
  };
  const onSectionDragEnd = () => { sectionDragIdx.current = null; setSectionDragOver(null); dragType.current = null; setEpDropSection(undefined); };

  const handleSaveSectionOrder = async () => {
    try { await reorderSections.mutateAsync(localSections.map((s: any) => s.id)); setIsSectionsDirty(false); toast.success("Section order saved"); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleSaveSection = async () => {
    if (!sectionForm.title.trim()) { toast.error("Title required"); return; }
    const timerSeconds = sectionForm.timerMinutes !== "" ? Math.max(1, parseInt(String(sectionForm.timerMinutes)) || 1) * 60 : null;
    // Restrict Access video set (blank = Set 1) — only matters for members with Restrict Access on.
    const accessSet = sectionForm.accessSet !== "" ? Math.min(24, Math.max(1, parseInt(String(sectionForm.accessSet)) || 1)) : null;
    try {
      if (editingSection) {
        await updateSection.mutateAsync({ sectionId: editingSection.id, title: sectionForm.title, description: sectionForm.description || undefined, timerSeconds, accessSet });
        toast.success("Section updated");
      } else {
        const created: any = await createSection.mutateAsync({ title: sectionForm.title, description: sectionForm.description || undefined, timerSeconds });
        if (accessSet != null && accessSet > 1 && created?.id) await updateSection.mutateAsync({ sectionId: created.id, accessSet });
        toast.success("Section created");
      }
      setShowSectionForm(false); setEditingSection(null); setSectionForm({ title: "", description: "", timerMinutes: "", accessSet: "" });
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleDeleteSection = async (id: string) => {
    try { await deleteSection.mutateAsync(id); toast.success("Section deleted"); setDeletingSection(null); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const renderEpRow = (ep: any, i: number, inSection?: string | null, displayNo?: number) => (
    <div key={ep.id} draggable
      onDragStart={e => {
        if (inSection !== undefined) { e.stopPropagation(); dragType.current = 'episode'; }
        onDragStart(i);
      }}
      onDragOver={e => {
        e.preventDefault();
        if (inSection !== undefined) { e.stopPropagation(); setEpDropSection(inSection); }
        setDragOver(i);
      }}
      onDrop={e => {
        if (inSection !== undefined) e.stopPropagation();
        setEpDropSection(undefined);
        onDrop(e, i);
      }}
      onDragEnd={onDragEnd}
      className={`flex items-center gap-3 px-4 py-2.5 select-none transition-all group
        ${dragOver === i ? "bg-[#dc2626]/10 border-t-2 border-[#dc2626]" : "hover:bg-white/[0.02]"}
        ${movingEpId === ep.id ? "opacity-40" : dragIdx.current === i ? "opacity-30" : ""}`}>
      <GripVertical size={13} className="text-[#666] cursor-grab shrink-0" />
      <span className="text-[10px] text-[#777] font-mono w-4 shrink-0">{displayNo ?? i + 1}</span>
      {ep.thumbnailUrl && (
        <img src={ep.thumbnailUrl} alt="" className="w-10 h-7 object-cover rounded border border-[#333] shrink-0" />
      )}
      <div className="flex-1 min-w-0">
        <p className="text-[13px] font-medium text-[#f0f0f0] truncate">{ep.title}</p>
        <div className="flex items-center gap-2 mt-0.5">
          <p className="text-[10px] text-[#888]">{fmtDuration(ep.durationSeconds)}</p>
          {ep.videoUrl === "" && <span className="text-[9px] bg-purple-500/20 text-purple-400 border border-purple-500/30 px-1.5 rounded font-bold uppercase flex items-center gap-0.5"><Type size={8} /> Text</span>}
          {ep.quizData?.questions?.length > 0 && <span className="text-[9px] bg-blue-500/20 text-blue-400 border border-blue-500/30 px-1.5 rounded font-bold uppercase">Quiz</span>}
          {ep.quizData?.cues?.length > 0 && <span className="text-[9px] bg-amber-500/20 text-amber-400 border border-amber-500/30 px-1.5 rounded font-bold uppercase">Cues: {ep.quizData.cues.length}</span>}
          {ep.drmEnabled && <Lock size={9} className="text-[#888]" />}
          {(() => {
            const epModIds: string[] = ep.moduleIds ?? [];
            if (serverModules.length === 0 || epModIds.length === 0) return null;
            const allMods = serverModules.every((m: any) => epModIds.includes(m.id));
            if (allMods) return (
              <span className="text-[9px] bg-[#dc2626]/10 text-[#dc2626] border border-[#dc2626]/30 px-1.5 rounded font-bold uppercase flex items-center gap-0.5 shrink-0"><Layers size={8} /> All</span>
            );
            return epModIds.map(id => {
              const mod = serverModules.find((m: any) => m.id === id);
              return mod ? <span key={id} className="text-[9px] bg-white/5 text-[#888] border border-[#333] px-1.5 rounded font-bold truncate max-w-[60px]">{mod.title}</span> : null;
            });
          })()}
          {ep.timerSeconds != null ? (
            <span title="Episode timer (overrides section)" className="text-[9px] bg-[#dc2626]/15 text-[#dc2626] border border-[#dc2626]/30 px-1.5 rounded font-bold">⏱ {Math.round(ep.timerSeconds / 60)}m</span>
          ) : (() => {
            const sec = localSections.find((s: any) => s.id === ep.sectionId);
            return sec?.timerSeconds != null ? (
              <span title="Inheriting section timer" className="text-[9px] bg-white/5 text-[#666] border border-[#333] px-1.5 rounded font-bold">⏱ ~{Math.round(sec.timerSeconds / 60)}m</span>
            ) : null;
          })()}
        </div>
      </div>
      {!ep.isVisible && <EyeOff size={11} className="text-[#888] shrink-0" />}
      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all shrink-0">
        <button title="Resources" onClick={() => { setTasksEp(null); setFeedbackEp(null); setResourcesEp(ep); setShowForm(false); }} className="p-1 text-[#777] hover:text-blue-400 rounded"><FileText size={12} /></button>
        <button title="Tasks" onClick={() => { setResourcesEp(null); setFeedbackEp(null); setTasksEp(ep); setShowForm(false); }} className="p-1 text-[#777] hover:text-amber-400 rounded"><ListTodo size={12} /></button>
        <button title="Feedback" onClick={() => { setResourcesEp(null); setTasksEp(null); setFeedbackEp(ep); setShowForm(false); }} className="p-1 text-[#777] hover:text-purple-400 rounded"><MessageSquare size={12} /></button>
        <button title="Edit" onClick={() => { setResourcesEp(null); setTasksEp(null); setFeedbackEp(null); openEdit(ep); }} className="p-1 text-[#777] hover:text-green-400 rounded"><Pencil size={12} /></button>
        <button title="Delete" onClick={() => setDeletingEp(ep.id)} className="p-1 text-[#777] hover:text-red-400 rounded"><Trash2 size={12} /></button>
      </div>
    </div>
  );

  const hasSections = localSections.length > 0;
  // Group episodes by section when sections exist
  const epsBySection = new Map<string | null, any[]>();
  if (hasSections) {
    localSections.forEach((s: any) => epsBySection.set(s.id, []));
    epsBySection.set(null, []);
    localEps.forEach((ep: any) => {
      const key = ep.sectionId && epsBySection.has(ep.sectionId) ? ep.sectionId : null;
      epsBySection.get(key)!.push(ep);
    });
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header bar */}
      <div className="p-3 border-b border-[#222] flex items-center gap-2 shrink-0 bg-[#1a1a1a]/30 flex-wrap">
        {isSectionsDirty && (
          <button onClick={handleSaveSectionOrder} disabled={reorderSections.isPending}
            className="flex items-center gap-1 bg-purple-500/20 border border-purple-500/40 text-purple-400 px-2 py-1 rounded text-[10px] font-bold uppercase tracking-widest font-rajdhani hover:bg-purple-500/30">
            {reorderSections.isPending ? <Loader2 size={9} className="animate-spin" /> : <Save size={9} />} Save Sections
          </button>
        )}
        {isDirty && (
          <button onClick={handleSaveOrder} disabled={reorderEp.isPending}
            className="flex items-center gap-1 bg-[#dc2626]/20 border border-[#dc2626]/40 text-[#dc2626] px-2 py-1 rounded text-[10px] font-bold uppercase tracking-widest font-rajdhani hover:bg-[#dc2626]/30">
            {reorderEp.isPending ? <Loader2 size={9} className="animate-spin" /> : <Save size={9} />} Save Order
          </button>
        )}
        <div className="flex-1" />
        <button onClick={() => { setShowSectionForm(true); setEditingSection(null); setSectionForm({ title: "", description: "", timerMinutes: "", accessSet: "" }); }}
          className="flex items-center gap-1 bg-[#1a1a1a] border border-[#2a2a2a] text-[#a0a0a0] px-2 py-1.5 rounded font-rajdhani font-bold text-[10px] tracking-widest uppercase hover:border-purple-500/60 hover:text-purple-400">
          <Plus size={10} /> Section
        </button>
        <button onClick={() => openCreate()}
          className="flex items-center gap-1 bg-[#dc2626] text-white px-3 py-1.5 rounded font-rajdhani font-bold text-[11px] tracking-widest uppercase hover:bg-red-700">
          <Plus size={12} /> Episode
        </button>
      </div>

      {/* Episode list */}
      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="flex items-center justify-center py-12"><Loader2 size={24} className="animate-spin text-[#dc2626]" /></div>
        ) : !hasSections ? (
          // ── Flat list (no sections) ──────────────────────────────────
          localEps.length === 0 ? (
            <div className="text-center py-12 space-y-2">
              <Film size={28} className="mx-auto text-[#666]" />
              <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-xs">No episodes yet</p>
            </div>
          ) : (
            <div className="divide-y divide-[#222]">{localEps.map((ep: any, i: number) => renderEpRow(ep, i))}</div>
          )
        ) : (
          // ── Sectioned view ──────────────────────────────────────────
          <div>
            {localSections.map((sec: any, si: number) => {
              const eps = epsBySection.get(sec.id) ?? [];
              const collapsed = !expandedSections.has(sec.id);
              const isEpTarget = epDropSection === sec.id;
              return (
                <div key={sec.id} draggable
                  onDragStart={() => onSectionDragStart(si)}
                  onDragOver={e => onSectionDragOver(e, si)}
                  onDrop={e => onSectionDrop(e, si)}
                  onDragEnd={onSectionDragEnd}
                  className={`${sectionDragOver === si ? "border-t-2 border-purple-500" : ""} ${isEpTarget ? "ring-1 ring-inset ring-[#dc2626]/40" : ""}`}>
                  {/* Section header */}
                  <div className="flex items-center gap-2 px-3 py-2 bg-[#181818] border-b border-[#222] group/sec">
                    <GripVertical size={13} className="text-[#555] cursor-grab shrink-0" />
                    <button type="button" aria-expanded={!collapsed} onClick={() => toggleSection(sec.id)} className="flex items-center gap-1.5 flex-1 min-w-0 text-left">
                      <ChevronDown size={12} className={`text-[#888] transition-transform shrink-0 ${collapsed ? "-rotate-90" : ""}`} />
                      <span className="text-[11px] font-bold text-[#d0d0d0] font-rajdhani uppercase tracking-wider truncate">{sec.title}</span>
                      {sec.timerSeconds != null && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#dc2626]/10 text-[#dc2626] font-bold shrink-0">⏱ {Math.round(sec.timerSeconds / 60)}m</span>
                      )}
                      {sec.accessSet != null && sec.accessSet > 1 && (
                        <span title="Restrict Access: members with Restrict Access on get this chapter when an admin unlocks this set" className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/30 font-bold shrink-0">Set {sec.accessSet}</span>
                      )}
                      <span className="text-[10px] text-[#666] ml-1 shrink-0">({eps.length})</span>
                    </button>
                    <div className="flex items-center gap-1 opacity-0 group-hover/sec:opacity-100 transition-all shrink-0">
                      <button title="Rename section" onClick={() => { setEditingSection(sec); setSectionForm({ title: sec.title, description: sec.description ?? "", timerMinutes: sec.timerSeconds != null ? Math.round(sec.timerSeconds / 60) : "", accessSet: sec.accessSet != null ? sec.accessSet : "" }); setShowSectionForm(true); }}
                        className="p-1 text-[#777] hover:text-yellow-400 rounded"><Pencil size={11} /></button>
                      <button title="Delete section" onClick={() => setDeletingSection(sec.id)}
                        className="p-1 text-[#777] hover:text-red-400 rounded"><Trash2 size={11} /></button>
                    </div>
                    <button onClick={() => openCreate(sec.id)}
                      className="flex items-center gap-0.5 text-[9px] text-[#dc2626] hover:text-red-400 font-rajdhani font-bold uppercase tracking-widest px-1 shrink-0">
                      <Plus size={9} /> Add
                    </button>
                  </div>
                  {/* Section episodes */}
                  {!collapsed && (
                    <div className="divide-y divide-[#1e1e1e] bg-[#0f0f0f]/40">
                      {eps.length === 0 ? (
                        <div className={`mx-3 my-2 h-8 rounded border-2 border-dashed flex items-center justify-center transition-colors ${isEpTarget ? "border-[#dc2626]/60 bg-[#dc2626]/5" : "border-[#2a2a2a]"}`}>
                          <p className="text-[9px] font-rajdhani uppercase tracking-wider text-[#555]">{isEpTarget ? "Release to move here" : "No episodes — drag one here"}</p>
                        </div>
                      ) : (
                        eps.map((ep: any, k: number) => renderEpRow(ep, localEps.indexOf(ep), sec.id, k + 1))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {/* Unsectioned */}
            {(epsBySection.get(null)?.length ?? 0) > 0 && (
              <div
                onDragOver={e => { e.preventDefault(); if (dragType.current === 'episode') setEpDropSection(null); }}
                onDrop={e => {
                  e.preventDefault();
                  if (dragType.current === 'episode') {
                    const from = dragIdx.current;
                    if (from !== null) {
                      const fromEp = localEps[from];
                      if (fromEp && (fromEp.sectionId ?? null) !== null) void handleCrossSectionMove(fromEp.id, null);
                      dragIdx.current = null;
                    }
                    setEpDropSection(undefined); dragType.current = null;
                  }
                }}>
                <div className={`flex items-center gap-2 px-3 py-2 bg-[#181818] border-b border-[#222] ${epDropSection === null ? "ring-1 ring-inset ring-[#dc2626]/40" : ""}`}>
                  <button type="button" aria-expanded={expandedSections.has("none")} onClick={() => toggleSection("none")} className="flex items-center gap-1.5 flex-1 min-w-0 text-left">
                    <ChevronDown size={12} className={`text-[#888] transition-transform shrink-0 ${expandedSections.has("none") ? "" : "-rotate-90"}`} />
                    <span className="text-[10px] font-bold text-[#888] font-rajdhani uppercase tracking-wider">Unsectioned</span>
                    <span className="text-[10px] text-[#555]">({epsBySection.get(null)?.length})</span>
                  </button>
                </div>
                {expandedSections.has("none") && (
                <div className="divide-y divide-[#1e1e1e] bg-[#0f0f0f]/20">
                  {epsBySection.get(null)!.map((ep: any, k: number) => renderEpRow(ep, localEps.indexOf(ep), null, k + 1))}
                </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Episode form */}
      {showForm && (
        <div className="border-t border-[#2a2a2a] p-4 bg-[#141414] space-y-3 shrink-0 overflow-y-auto max-h-[60vh]">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">{editingEp ? "Edit Episode" : "New Episode"}</p>
            <button onClick={() => setShowForm(false)} className="text-[#777] hover:text-white"><X size={14} /></button>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Title *</label>
            <input value={epForm.title} onChange={e => { setEpField("title", e.target.value); if (epErrors.title) setEpErrors(prev => ({ ...prev, title: undefined })); }}
              className={`w-full bg-[#1a1a1a] border rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs ${epErrors.title ? "border-red-500" : "border-[#2a2a2a]"}`} />
            {epErrors.title && <p className="text-[10px] text-red-500 mt-1">{epErrors.title}</p>}
          </div>
          {editingEp && (
            <div>
              <label htmlFor="ep-position" className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Episode Order</label>
              <input id="ep-position" type="number" min={1} step={1} inputMode="numeric"
                value={epForm.position ?? ""}
                onChange={e => { setEpField("position", e.target.value); if ((epErrors as any).position) setEpErrors(prev => ({ ...prev, position: undefined } as any)); }}
                className={`w-28 bg-[#1a1a1a] border rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs ${(epErrors as any).position ? "border-red-500" : "border-[#2a2a2a]"}`} />
              <p className="text-[10px] text-[#666] mt-1">Position inside its section — 1 is first. Other episodes in the section shift to make room.</p>
              {(epErrors as any).position && <p className="text-[10px] text-red-500 mt-1">{(epErrors as any).position}</p>}
            </div>
          )}
          {/* Lesson Type */}
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Lesson Type</label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setEpField("lessonType", "video")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all border ${epForm.lessonType !== "text" ? "bg-[#dc2626] border-[#dc2626] text-white" : "bg-[#1a1a1a] border-[#2a2a2a] text-[#888] hover:border-[#dc2626]/50"}`}>
                <Video size={10} /> Video
              </button>
              <button type="button" onClick={() => setEpField("lessonType", "text")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all border ${epForm.lessonType === "text" ? "bg-[#dc2626] border-[#dc2626] text-white" : "bg-[#1a1a1a] border-[#2a2a2a] text-[#888] hover:border-[#dc2626]/50"}`}>
                <Type size={10} /> Text
              </button>
            </div>
          </div>
          {/* Video — only for video lessons */}
          {epForm.lessonType !== "text" && (
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Video *</label>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => videoInputRef.current?.click()} disabled={epUploading === "video"}
                className={`flex items-center gap-1.5 bg-[#1a1a1a] border text-[#a0a0a0] px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-widest font-rajdhani hover:border-[#dc2626] disabled:opacity-50 ${epErrors.video ? "border-red-500" : "border-[#2a2a2a]"}`}>
                {epUploading === "video" ? <Loader2 size={10} className="animate-spin" /> : <Upload size={10} />}
                {epUploading === "video" ? (uploadProgress > 0 ? `${uploadProgress}%` : "Preparing...") : "Upload to Bunny"}
              </button>
              {epForm.videoUrl && (
                <span className={`text-[10px] font-mono truncate max-w-[160px] ${epForm.videoUrl.includes("iframe.mediadelivery.net") ? "text-green-500" : "text-[#888]"}`}>
                  {epForm.videoUrl.includes("iframe.mediadelivery.net") ? "Bunny Stream" : epForm.videoUrl.split("/").pop()}
                </span>
              )}
            </div>
            {epErrors.video && <p className="text-[10px] text-red-500 mt-1">{epErrors.video}</p>}
            <input ref={videoInputRef} type="file" accept="video/mp4,video/webm,video/quicktime,.mov" className="hidden"
              onChange={e => { const f = e.target.files?.[0]; if (f) handleVideoUpload(f); e.target.value = ""; }} />
          </div>
          )}
          {/* Text Lesson Content — only for text lessons */}
          {epForm.lessonType === "text" && (
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Lesson Content *</label>
            <textarea
              value={epForm.sideContent?.text ?? ""}
              onChange={e => setEpField("sideContent", { ...(epForm.sideContent ?? {}), enabled: true, text: e.target.value })}
              placeholder="Write the reading material, instructions, or notes for this lesson..."
              rows={8}
              className="w-full bg-[#141414] border border-[#2a2a2a] rounded text-white text-[13px] px-3 py-2 outline-none focus:border-[#dc2626] resize-none"
            />
            <p className="text-[10px] text-[#555] mt-1">This text will be displayed in the lesson player. Supports plain text with line breaks.</p>
            <div className="mt-3">
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Member Response Type</label>
              <div className="flex gap-2">
                {([
                  { value: "", label: "None (Read Only)" },
                  { value: "yes_no", label: "Yes / No" },
                  { value: "agree_disagree", label: "Agree / Disagree" },
                ] as const).map(opt => (
                  <button key={opt.value} type="button"
                    onClick={() => setEpField("sideContent", { ...(epForm.sideContent ?? {}), enabled: true, interactionType: opt.value })}
                    className={`flex-1 px-3 py-1.5 rounded text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all border ${(epForm.sideContent?.interactionType ?? "") === opt.value ? "bg-[#dc2626] border-[#dc2626] text-white" : "bg-[#1a1a1a] border-[#2a2a2a] text-[#888] hover:border-[#dc2626]/50"}`}>
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-[#555] mt-1">Choose how the member responds to complete this lesson.</p>
            </div>
          </div>
          )}
          {/* Assessment Check By — only for new episodes */}
          {!editingEp && (
          <div className="border-t border-[#2a2a2a] pt-3">
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Assessment Check By *</label>
            <div className="flex gap-2">
              {(["self", "admin"] as const).map(t => (
                <button key={t} type="button" onClick={() => setEpField("assessmentType", t)}
                  className={`flex-1 px-3 py-1.5 rounded text-[11px] font-bold uppercase tracking-widest font-rajdhani transition-all border ${epForm.assessmentType === t ? "bg-[#dc2626] border-[#dc2626] text-white" : "bg-[#1a1a1a] border-[#2a2a2a] text-[#888] hover:border-[#dc2626]/50"}`}>
                  {t === "self" ? "Self Assessment" : "Admin Assessment"}
                </button>
              ))}
            </div>
            {(epErrors as any).assessment && <p className="text-[10px] text-red-500 mt-1">{(epErrors as any).assessment}</p>}
            <p className="text-[10px] text-[#555] mt-1">{epForm.assessmentType === "self" ? "Member marks lesson done themselves." : epForm.assessmentType === "admin" ? "Admin reviews and approves completion." : "Choose who confirms lesson completion."}</p>
          </div>
          )}
          {/* ── Inline Tasks ─────────────────────────────────────── */}
          <div className="border-t border-[#2a2a2a] pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-[10px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">
                <ListTodo size={11} className="text-amber-400" />
                Tasks
                {inlineTasks.length > 0 && (
                  <span className="text-[9px] font-bold font-rajdhani uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">{inlineTasks.length}</span>
                )}
                {epTasksLoading && editingEp && <span className="text-[#555] normal-case font-normal tracking-normal ml-1">(loading…)</span>}
                {!editingEp && inlineTasks.length === 0 && <span className="text-[#555] normal-case font-normal tracking-normal ml-1">— optional, added with episode</span>}
              </label>
              <div className="flex items-center gap-2">
                {inlineTaskDirty && editingEp && (
                  <button onClick={handleInlineTaskReorder} disabled={reorderInlineTasks.isPending}
                    className="flex items-center gap-1 text-[9px] bg-amber-600/20 hover:bg-amber-600/40 text-amber-400 font-rajdhani font-bold uppercase tracking-widest px-2 py-1 rounded border border-amber-500/30 disabled:opacity-60">
                    {reorderInlineTasks.isPending ? <Loader2 size={9} className="animate-spin" /> : <Save size={9} />} Save Order
                  </button>
                )}
                {!inlineShowTaskForm && (
                  <button onClick={() => { setInlineTaskForm({ ...EMPTY_TASK_FORM }); setInlineEditingTask(null); setInlineShowTaskForm(true); }}
                    className="flex items-center gap-1 text-[9px] bg-amber-600 hover:bg-amber-700 text-white font-rajdhani font-bold uppercase tracking-widest px-2.5 py-1 rounded transition-all">
                    <Plus size={9} /> Add Task
                  </button>
                )}
              </div>
            </div>

            {/* Task list */}
            {inlineTasks.length > 0 && (
              <div className="space-y-1.5">
                {inlineTasks.map((t: any, i: number) => (
                  <div key={t.id ?? t._localId}
                    draggable={!!editingEp && !!t.id}
                    onDragStart={() => onInlineTaskDragStart(i)}
                    onDragOver={e => onInlineTaskDragOver(e, i)}
                    onDrop={e => onInlineTaskDrop(e, i)}
                    onDragEnd={onInlineTaskDragEnd}
                    className={`rounded-lg border transition-all ${inlineTaskDragOver === i ? "border-amber-500/50 bg-amber-500/5" : "bg-[#1a1a1a] border-[#2a2a2a]"} ${!(t.isActive ?? true) ? "opacity-50" : ""}`}>
                    <div className="flex items-start gap-2 px-3 py-2">
                      {editingEp && t.id && <GripVertical size={12} className="text-[#444] shrink-0 mt-0.5 cursor-move" />}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1 mb-0.5">
                          <p className="text-[11px] font-medium text-[#f0f0f0] truncate">{t.title}</p>
                          {t.isMilestone && <Star size={9} className="text-amber-400 shrink-0" />}
                          {!(t.isActive ?? true) && <EyeOff size={9} className="text-[#555] shrink-0" />}
                          {!t.id && <span className="text-[8px] font-bold font-rajdhani uppercase px-1 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30">Draft</span>}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[9px] font-bold font-rajdhani uppercase px-1 py-0.5 rounded border ${PROOF_BADGE[t.proofType] ?? "bg-[#333] text-[#888] border-[#444]"}`}>{t.proofType ?? "text"}</span>
                          <span className="text-[9px] text-[#666] font-rajdhani">{t.basePoints ?? 100} pts</span>
                          {(t.bonusPoints ?? 0) > 0 && <span className="text-[9px] text-amber-400 font-rajdhani">+{t.bonusPoints} bonus</span>}
                          <span className={`text-[9px] font-bold font-rajdhani uppercase px-1 py-0.5 rounded border ${COMPLETION_MODE_BADGE[t.completionMode] ?? COMPLETION_MODE_BADGE.ADMIN_CHECK}`}>
                            {COMPLETION_MODE_LABEL[t.completionMode] ?? "Admin Check"}
                          </span>
                          {t.timerSeconds != null && t.timerSeconds !== "" && <span className="flex items-center gap-0.5 text-[9px] text-orange-400 font-rajdhani"><Clock size={8} />{t.timerSeconds}s</span>}
                          {!(t.isRequired ?? true) && <span className="text-[9px] text-blue-400 font-rajdhani">Optional</span>}
                        </div>
                        {t.description && <p className="text-[9px] text-[#555] mt-0.5 truncate">{t.description}</p>}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {inlineDeletingTask === (t.id ?? t._localId) ? (
                          <>
                            <button onClick={() => handleInlineTaskDelete(t)} className="text-[9px] text-red-400 font-rajdhani font-bold uppercase hover:text-red-300 px-1.5 py-1">✓ Delete</button>
                            <button onClick={() => setInlineDeletingTask(null)} className="text-[9px] text-[#666] font-rajdhani font-bold uppercase hover:text-white px-1">✕</button>
                          </>
                        ) : (
                          <>
                            <button onClick={() => openInlineEditTask(t)} title="Edit" className="p-1 text-[#666] hover:text-green-400 rounded transition-colors"><Pencil size={10} /></button>
                            <button onClick={() => setInlineDeletingTask(t.id ?? t._localId)} title="Delete" className="p-1 text-[#666] hover:text-red-400 rounded transition-colors"><Trash2 size={10} /></button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Inline task form */}
            {inlineShowTaskForm && (
              <div className="bg-[#181818] border border-[#333] rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-[9px] font-bold text-amber-400 uppercase tracking-widest font-rajdhani">{inlineEditingTask ? "Edit Task" : "New Task"}</p>
                  <button onClick={() => { setInlineShowTaskForm(false); setInlineEditingTask(null); }} className="text-[#555] hover:text-white transition-colors"><X size={12} /></button>
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Title *</label>
                  <input value={inlineTaskForm.title} onChange={e => setInlineTaskForm((f: any) => ({ ...f, title: e.target.value }))}
                    placeholder="Task title"
                    className="w-full bg-[#141414] border border-[#333] rounded px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626]" />
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Description</label>
                  <textarea value={inlineTaskForm.description} onChange={e => setInlineTaskForm((f: any) => ({ ...f, description: e.target.value }))} rows={2}
                    placeholder="What should the member do?"
                    className="w-full bg-[#141414] border border-[#333] rounded px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626] resize-none" />
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Deliverables</label>
                  <textarea value={inlineTaskForm.deliverables} onChange={e => setInlineTaskForm((f: any) => ({ ...f, deliverables: e.target.value }))} rows={2}
                    placeholder="Expected output / what to submit"
                    className="w-full bg-[#141414] border border-[#333] rounded px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626] resize-none" />
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Content URL</label>
                  <input value={inlineTaskForm.contentUrl} onChange={e => setInlineTaskForm((f: any) => ({ ...f, contentUrl: e.target.value }))}
                    placeholder="https://... (optional reference)"
                    className="w-full bg-[#141414] border border-[#333] rounded px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626]" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Proof Type</label>
                    <select value={inlineTaskForm.proofType} onChange={e => setInlineTaskForm((f: any) => ({ ...f, proofType: e.target.value }))}
                      className="w-full bg-[#141414] border border-[#333] rounded px-2 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626]">
                      {PROOF_TYPES.map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Est. Minutes</label>
                    <input type="number" min={1} value={inlineTaskForm.estimatedMinutes} onChange={e => setInlineTaskForm((f: any) => ({ ...f, estimatedMinutes: e.target.value }))}
                      className="w-full bg-[#141414] border border-[#333] rounded px-2 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626]" />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Base Points</label>
                    <input type="number" min={0} value={inlineTaskForm.basePoints} onChange={e => setInlineTaskForm((f: any) => ({ ...f, basePoints: e.target.value }))}
                      className="w-full bg-[#141414] border border-[#333] rounded px-2 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626]" />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Bonus Points</label>
                    <input type="number" min={0} value={inlineTaskForm.bonusPoints} onChange={e => setInlineTaskForm((f: any) => ({ ...f, bonusPoints: e.target.value }))}
                      className="w-full bg-[#141414] border border-[#333] rounded px-2 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626]" />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Focus Timer (seconds — blank = global default)</label>
                    <input type="number" min={0} value={inlineTaskForm.timerSeconds} onChange={e => setInlineTaskForm((f: any) => ({ ...f, timerSeconds: e.target.value }))} placeholder="e.g. 300"
                      className="w-full bg-[#141414] border border-[#333] rounded px-2 py-1.5 text-[11px] text-white outline-none focus:border-[#dc2626]" />
                  </div>
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Completion Mode</label>
                  <div className="flex gap-2">
                    {(["SELF_ASSESSMENT", "ADMIN_CHECK"] as const).map(mode => (
                      <label key={mode} className="flex items-center gap-2 cursor-pointer flex-1 bg-[#141414] border border-[#333] rounded px-2.5 py-1.5 has-[:checked]:border-[#dc2626]">
                        <input type="radio" name="inlineCompletionMode" checked={inlineTaskForm.completionMode === mode}
                          onChange={() => setInlineTaskForm((f: any) => ({ ...f, completionMode: mode }))} className="accent-red-600" />
                        <span className="text-[10px] text-[#a0a0a0] font-rajdhani">{COMPLETION_MODE_LABEL[mode]}</span>
                      </label>
                    ))}
                  </div>
                  <p className="text-[9px] text-[#555] mt-1 font-rajdhani">
                    {inlineTaskForm.completionMode === "SELF_ASSESSMENT" ? "Member's submission is instantly marked complete." : "Member's submission is held Pending until an admin approves it."}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={inlineTaskForm.isActive} onChange={e => setInlineTaskForm((f: any) => ({ ...f, isActive: e.target.checked }))} className="accent-red-600" />
                    <span className="text-[10px] text-[#a0a0a0] font-rajdhani">Active (visible)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={inlineTaskForm.isRequired} onChange={e => setInlineTaskForm((f: any) => ({ ...f, isRequired: e.target.checked }))} className="accent-red-600" />
                    <span className="text-[10px] text-[#a0a0a0] font-rajdhani">Required</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer col-span-2">
                    <input type="checkbox" checked={inlineTaskForm.isMilestone} onChange={e => setInlineTaskForm((f: any) => ({ ...f, isMilestone: e.target.checked }))} className="accent-amber-500" />
                    <span className="text-[10px] text-[#a0a0a0] font-rajdhani">Mark as Milestone</span>
                  </label>
                </div>
                {inlineTaskForm.isMilestone && (
                  <div>
                    <label className="block text-[9px] font-bold text-amber-500/80 uppercase tracking-widest mb-1 font-rajdhani">Milestone Label</label>
                    <input value={inlineTaskForm.milestoneLabel} onChange={e => setInlineTaskForm((f: any) => ({ ...f, milestoneLabel: e.target.value }))} placeholder="e.g. First Submission!"
                      className="w-full bg-[#141414] border border-amber-500/30 rounded px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-amber-500" />
                  </div>
                )}
                <div className="flex gap-2 pt-0.5">
                  <button onClick={handleInlineTaskSave} disabled={createInlineTask.isPending || updateInlineTask.isPending}
                    className="flex items-center gap-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[9px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-all disabled:opacity-60">
                    {(createInlineTask.isPending || updateInlineTask.isPending) ? <Loader2 size={9} className="animate-spin" /> : <Save size={9} />}
                    {inlineEditingTask ? "Update Task" : "Add Task"}
                  </button>
                  <button onClick={() => { setInlineShowTaskForm(false); setInlineEditingTask(null); }} className="text-[9px] text-[#666] font-rajdhani font-bold uppercase tracking-widest hover:text-white transition-colors px-2">Cancel</button>
                </div>
              </div>
            )}
          </div>
          {/* Thumbnail */}
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Thumbnail <span className="text-[#777] normal-case tracking-normal">(optional)</span></label>
            <div className="flex items-center gap-2">
              {epForm.thumbnailUrl && <img src={epForm.thumbnailUrl} alt="" className="w-10 h-7 object-cover rounded border border-[#333]" />}
              <button type="button" onClick={() => thumbInputRef.current?.click()} disabled={epUploading === "thumb"}
                className="flex items-center gap-1.5 bg-[#1a1a1a] border border-[#2a2a2a] text-[#a0a0a0] px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-widest font-rajdhani hover:border-[#dc2626] disabled:opacity-50">
                {epUploading === "thumb" ? <Loader2 size={10} className="animate-spin" /> : <ImageIcon size={10} />}
                {epUploading === "thumb" ? "Uploading..." : epForm.thumbnailUrl ? "Replace" : "Upload"}
              </button>
            </div>
            <input ref={thumbInputRef} type="file" accept="image/*" className="hidden"
              onChange={e => { const f = e.target.files?.[0]; if (f) handleThumbUpload(f); e.target.value = ""; }} />
          </div>
          {/* Duration */}
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Duration (seconds)</label>
            <input type="number" min="0" value={epForm.durationSeconds} onChange={e => setEpField("durationSeconds", e.target.value)}
              className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
          </div>
          {/* Streak Points */}
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Streak Points</label>
            <input type="number" min="0" value={epForm.streakPoints} onChange={e => setEpField("streakPoints", e.target.value)}
              className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
          </div>
          {/* Episode focus timer */}
          {(() => {
            const epSection = localSections.find((s: any) => s.id === epForm.sectionId);
            const fallbackLabel = epSection?.timerSeconds != null
              ? `blank = section default (${Math.round(epSection.timerSeconds / 60)}m)`
              : 'blank = site default';
            return (
              <div>
                <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">
                  Episode Timer (min) <span className="normal-case tracking-normal font-normal text-[#555]">— {fallbackLabel}</span>
                </label>
                <input
                  type="number" min={1} placeholder="e.g. 5"
                  value={epForm.timerSeconds !== "" ? epForm.timerSeconds : ""}
                  onChange={e => {
                    const v = e.target.value;
                    setEpField("timerSeconds", v === "" ? "" : Math.max(1, parseInt(v) || 1));
                  }}
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs"
                />
              </div>
            );
          })()}
          {/* Lifeline config */}
          <div className="col-span-2">
            <div className="flex items-center gap-3 mb-2">
              <button type="button" onClick={() => setEpField("lifelineEnabled", !epForm.lifelineEnabled)}
                className={`w-8 h-4 rounded-full relative transition-all ${epForm.lifelineEnabled ? "bg-[#dc2626]" : "bg-[#333]"}`}>
                <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${epForm.lifelineEnabled ? "right-0.5" : "left-0.5"}`} />
              </button>
              <span className="text-[11px] text-[#a0a0a0] font-rajdhani flex items-center gap-1">⚡ Lifelines Enabled</span>
            </div>
            {epForm.lifelineEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Free Lifelines</label>
                  <input type="number" min={0} max={5} value={epForm.lifelineCount} onChange={e => setEpField("lifelineCount", Math.min(5, Math.max(0, parseInt(e.target.value) || 0)))}
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Coin Cost / Lifeline</label>
                  <input type="number" min={0} value={epForm.lifelineCoinCost} onChange={e => setEpField("lifelineCoinCost", Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Max Paid Lifelines</label>
                  <input type="number" min={0} max={99} value={epForm.maxPurchasedLifelines} onChange={e => setEpField("maxPurchasedLifelines", Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
                </div>
              </div>
            )}
          </div>
          {/* Quiz unlock % */}
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Quiz Unlock at % watched</label>
            <input type="number" min="0" max="100" value={epForm.quizUnlockPercent} onChange={e => setEpField("quizUnlockPercent", e.target.value)}
              className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
          </div>
          {/* DRM */}
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setEpField("drmEnabled", !epForm.drmEnabled)}
              className={`w-8 h-4 rounded-full relative transition-all ${epForm.drmEnabled ? "bg-[#dc2626]" : "bg-[#333]"}`}>
              <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${epForm.drmEnabled ? "right-0.5" : "left-0.5"}`} />
            </button>
            <span className="text-[11px] text-[#a0a0a0] font-rajdhani flex items-center gap-1"><Lock size={10} /> DRM Protected</span>
          </div>
          {epForm.drmEnabled && (
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Bunny DRM Token</label>
              <input value={epForm.bunnyDrmToken} onChange={e => setEpField("bunnyDrmToken", e.target.value)} placeholder="token..."
                className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs font-mono" />
            </div>
          )}
          {/* ── Quiz Editor ──────────────────────────────────────────── */}
          <div className="border-t border-[#2a2a2a] pt-3 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">Quiz</p>
              {!epForm.quizData && (
                <button type="button"
                  onClick={() => setEpField("quizData", { questions: [EMPTY_QUESTION()], cues: [] })}
                  className="text-[10px] text-[#dc2626] hover:text-red-400 font-rajdhani font-bold uppercase tracking-widest">
                  + Enable Quiz
                </button>
              )}
              {epForm.quizData && (
                <button type="button" onClick={() => setEpField("quizData", null)}
                  className="text-[10px] text-[#888] hover:text-red-400 font-rajdhani">Remove All</button>
              )}
            </div>

            {epForm.quizData && (() => {
              const qd = epForm.quizData;
              const setQd = (fn: (prev: any) => any) => setEpField("quizData", fn(qd));

              // ── End-of-lesson questions ──
              const renderQuestions = (questions: any[], onChange: (qs: any[]) => void, label: string) => (
                <div className="space-y-2">
                  <p className="text-[9px] font-bold text-[#666] uppercase tracking-widest font-rajdhani">{label}</p>
                  {questions.map((q: any, qi: number) => (
                    <div key={q.id} className="bg-[#1a1a1a] border border-[#333] rounded-lg p-2.5 space-y-2">
                      <div className="flex items-start gap-1.5">
                        <input value={q.question}
                          onChange={e => onChange(questions.map((x: any, i: number) => i === qi ? { ...x, question: e.target.value } : x))}
                          placeholder={`Q${qi + 1}: Enter question…`}
                          className="flex-1 bg-[#141414] border border-[#2a2a2a] rounded h-7 px-2 text-white outline-none focus:border-[#dc2626] text-[11px]" />
                        <button type="button" onClick={() => onChange(questions.filter((_: any, i: number) => i !== qi))}
                          className="text-[#666] hover:text-red-400 p-0.5 shrink-0"><X size={11} /></button>
                      </div>
                      {q.options.map((opt: any, oi: number) => (
                        <div key={opt.id} className="flex items-center gap-1.5 pl-2">
                          <button type="button"
                            onClick={() => onChange(questions.map((x: any, i: number) => i === qi ? {
                              ...x, options: x.options.map((o: any, j: number) => ({ ...o, correct: j === oi }))
                            } : x))}
                            className={`w-3.5 h-3.5 rounded-full border shrink-0 transition-colors ${opt.correct ? "bg-green-500 border-green-500" : "border-[#555] hover:border-green-400"}`} />
                          <input value={opt.text}
                            onChange={e => onChange(questions.map((x: any, i: number) => i === qi ? {
                              ...x, options: x.options.map((o: any, j: number) => j === oi ? { ...o, text: e.target.value } : o)
                            } : x))}
                            placeholder={`Option ${oi + 1}`}
                            className="flex-1 bg-[#141414] border border-[#2a2a2a] rounded h-6 px-2 text-white outline-none focus:border-[#dc2626] text-[11px]" />
                          {q.options.length > 2 && (
                            <button type="button" onClick={() => onChange(questions.map((x: any, i: number) => i === qi ? {
                              ...x, options: x.options.filter((_: any, j: number) => j !== oi)
                            } : x))} className="text-[#666] hover:text-red-400"><X size={9} /></button>
                          )}
                        </div>
                      ))}
                      <div className="flex gap-2 pl-2">
                        <button type="button"
                          onClick={() => onChange(questions.map((x: any, i: number) => i === qi ? { ...x, options: [...x.options, EMPTY_OPTION()] } : x))}
                          className="text-[9px] text-[#dc2626] hover:text-red-400 font-rajdhani font-bold uppercase tracking-widest">+ Option</button>
                      </div>
                    </div>
                  ))}
                  <button type="button" onClick={() => onChange([...questions, EMPTY_QUESTION()])}
                    className="text-[10px] text-[#dc2626] hover:text-red-400 font-rajdhani font-bold uppercase tracking-widest">+ Question</button>
                </div>
              );

              return (
                <div className="space-y-4">
                  {renderQuestions(
                    qd.questions ?? [],
                    qs => setQd((prev: any) => ({ ...prev, questions: qs })),
                    "End-of-Lesson Quiz"
                  )}

                  {/* ── Mid-video cues ── */}
                  <div className="space-y-3">
                    <p className="text-[9px] font-bold text-[#666] uppercase tracking-widest font-rajdhani">Mid-Video Quizzes</p>
                    {(qd.cues ?? []).map((cue: any, ci: number) => (
                      <div key={cue.id} className="bg-[#111] border border-[#333] rounded-lg p-2.5 space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[9px] text-[#888] font-rajdhani uppercase">At</span>
                          <input value={cue.atTime ?? secsToTime(cue.atSeconds ?? 0)}
                            onChange={e => setQd((prev: any) => ({ ...prev, cues: prev.cues.map((c: any, i: number) => i === ci ? { ...c, atTime: e.target.value } : c) }))}
                            placeholder="M:SS"
                            className="w-16 bg-[#141414] border border-[#2a2a2a] rounded h-6 px-2 text-white outline-none focus:border-[#dc2626] text-[11px] font-mono" />
                          <span className="text-[9px] text-[#555] font-rajdhani">mm:ss into video</span>
                          <button type="button"
                            onClick={() => setQd((prev: any) => ({ ...prev, cues: prev.cues.filter((_: any, i: number) => i !== ci) }))}
                            className="ml-auto text-[#666] hover:text-red-400"><X size={11} /></button>
                        </div>
                        {renderQuestions(
                          cue.questions ?? [],
                          qs => setQd((prev: any) => ({ ...prev, cues: prev.cues.map((c: any, i: number) => i === ci ? { ...c, questions: qs } : c) })),
                          `Cue ${ci + 1} Questions`
                        )}
                      </div>
                    ))}
                    <button type="button"
                      onClick={() => setQd((prev: any) => ({ ...prev, cues: [...(prev.cues ?? []), EMPTY_CUE()] }))}
                      className="text-[10px] text-[#dc2626] hover:text-red-400 font-rajdhani font-bold uppercase tracking-widest">+ Mid-Video Quiz</button>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Section assignment */}
          {localSections.length > 0 && (
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani flex items-center gap-1"><Layers size={9} /> Section</label>
              <select value={epForm.sectionId ?? ""} onChange={e => setEpField("sectionId", e.target.value || null)}
                className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs appearance-none">
                <option value="">— No section (Unsectioned) —</option>
                {localSections.map((s: any) => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>
            </div>
          )}
          {/* Module assignment */}
          {serverModules.length > 0 && (() => {
            const allSelected = serverModules.length > 0 && serverModules.every((m: any) => (epForm.moduleIds ?? []).includes(m.id));
            return (
              <div>
                <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani flex items-center gap-1"><Layers size={9} /> Modules</label>
                {/* All Modules toggle */}
                <label className="flex items-center gap-2 cursor-pointer px-2 py-1.5 rounded bg-[#1a1a1a] border border-[#333] mb-1 hover:border-[#dc2626]/50 transition-colors">
                  <input type="checkbox" checked={allSelected}
                    onChange={() => setEpField("moduleIds", allSelected ? [] : serverModules.map((m: any) => m.id))}
                    className="accent-[#dc2626] w-3.5 h-3.5 rounded" />
                  <span className="text-xs text-[#f0f0f0] font-bold">All Modules</span>
                  <span className="text-[10px] text-[#666] ml-auto">show in every module</span>
                </label>
                {/* Individual module checkboxes */}
                <div className={`space-y-0.5 pl-1 transition-opacity ${allSelected ? "opacity-40 pointer-events-none" : "opacity-100"}`}>
                  {serverModules.map((m: any) => {
                    const checked = (epForm.moduleIds ?? []).includes(m.id);
                    return (
                      <label key={m.id} className="flex items-center gap-2 cursor-pointer px-2 py-1.5 rounded hover:bg-[#2a2a2a] transition-colors">
                        <input type="checkbox" checked={checked}
                          onChange={() => setEpField("moduleIds", checked
                            ? (epForm.moduleIds ?? []).filter((id: string) => id !== m.id)
                            : [...(epForm.moduleIds ?? []), m.id]
                          )}
                          className="accent-[#dc2626] w-3.5 h-3.5 rounded" />
                        <span className="text-xs text-[#a0a0a0]">{m.title}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })()}
          {/* ── Side Content ────────────────────────────────── */}
          <div className="border border-[#2a2a2a] rounded-lg p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">Side Content</span>
              <button type="button" onClick={() => setEpField("sideContent", { ...epForm.sideContent, enabled: !epForm.sideContent?.enabled })}
                className={`w-8 h-4 rounded-full relative transition-all ${epForm.sideContent?.enabled ? "bg-[#dc2626]" : "bg-[#333]"}`}>
                <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${epForm.sideContent?.enabled ? "right-0.5" : "left-0.5"}`} />
              </button>
            </div>
            {epForm.sideContent?.enabled && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Text Content</label>
                  <textarea
                    value={epForm.sideContent?.text ?? ""}
                    onChange={e => setEpField("sideContent", { ...epForm.sideContent, text: e.target.value })}
                    placeholder="Add optional text content shown alongside the video..."
                    rows={3}
                    className="w-full bg-[#141414] border border-[#2a2a2a] rounded text-white text-[13px] px-3 py-2 outline-none focus:border-[#dc2626] resize-none"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">Buttons</label>
                    <button type="button"
                      onClick={() => setEpField("sideContent", { ...epForm.sideContent, buttons: [...(epForm.sideContent?.buttons ?? []), { id: crypto.randomUUID(), label: "", type: "external", destination: "", variant: "primary" }] })}
                      className="text-[10px] font-bold uppercase tracking-widest text-[#dc2626] hover:text-red-400 font-rajdhani">+ Add Button</button>
                  </div>
                  {(epForm.sideContent?.buttons ?? []).map((btn: any, bi: number) => (
                    <div key={btn.id} className="flex gap-2 items-start mb-2 p-2 bg-[#141414] rounded border border-[#2a2a2a]">
                      <div className="flex-1 grid grid-cols-2 gap-2">
                        <input value={btn.label} onChange={e => { const b=[...epForm.sideContent.buttons]; b[bi]={...b[bi],label:e.target.value}; setEpField("sideContent",{...epForm.sideContent,buttons:b}); }}
                          placeholder="Button label" className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-white text-[12px] outline-none col-span-2" />
                        <input value={btn.destination} onChange={e => { const b=[...epForm.sideContent.buttons]; b[bi]={...b[bi],destination:e.target.value}; setEpField("sideContent",{...epForm.sideContent,buttons:b}); }}
                          placeholder="URL or /path" className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-white text-[12px] outline-none" />
                        <select value={btn.type} onChange={e => { const b=[...epForm.sideContent.buttons]; b[bi]={...b[bi],type:e.target.value}; setEpField("sideContent",{...epForm.sideContent,buttons:b}); }}
                          className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none">
                          <option value="external">External link</option>
                          <option value="internal">Internal page</option>
                        </select>
                        <select value={btn.variant ?? "primary"} onChange={e => { const b=[...epForm.sideContent.buttons]; b[bi]={...b[bi],variant:e.target.value}; setEpField("sideContent",{...epForm.sideContent,buttons:b}); }}
                          className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none">
                          <option value="primary">Primary</option>
                          <option value="secondary">Secondary</option>
                          <option value="outline">Outline</option>
                        </select>
                      </div>
                      <button type="button" onClick={() => { const b=[...epForm.sideContent.buttons]; b.splice(bi,1); setEpField("sideContent",{...epForm.sideContent,buttons:b}); }}
                        className="text-[#666] hover:text-red-400 mt-1">✕</button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* ── Form Builder ───────────────────────────────── */}
          <div className="border border-[#2a2a2a] rounded-lg p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">Custom Form</span>
              <button type="button" onClick={() => setEpField("formConfig", { ...epForm.formConfig, enabled: !epForm.formConfig?.enabled })}
                className={`w-8 h-4 rounded-full relative transition-all ${epForm.formConfig?.enabled ? "bg-[#dc2626]" : "bg-[#333]"}`}>
                <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${epForm.formConfig?.enabled ? "right-0.5" : "left-0.5"}`} />
              </button>
            </div>
            {epForm.formConfig?.enabled && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Form Title</label>
                    <input value={epForm.formConfig?.title ?? ""} onChange={e => setEpField("formConfig",{...epForm.formConfig,title:e.target.value})}
                      placeholder="e.g. Lesson Feedback" className="w-full bg-[#141414] border border-[#2a2a2a] rounded text-white text-[13px] px-3 py-1.5 outline-none focus:border-[#dc2626]" />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Description</label>
                    <input value={epForm.formConfig?.description ?? ""} onChange={e => setEpField("formConfig",{...epForm.formConfig,description:e.target.value})}
                      placeholder="Optional description" className="w-full bg-[#141414] border border-[#2a2a2a] rounded text-white text-[13px] px-3 py-1.5 outline-none focus:border-[#dc2626]" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Submit Button Label</label>
                    <input value={epForm.formConfig?.submitLabel ?? "Submit"} onChange={e => setEpField("formConfig",{...epForm.formConfig,submitLabel:e.target.value})}
                      placeholder="Submit" className="w-full bg-[#141414] border border-[#2a2a2a] rounded text-white text-[13px] px-3 py-1.5 outline-none focus:border-[#dc2626]" />
                  </div>
                  <div className="flex items-center gap-2 pt-4">
                    <button type="button" onClick={() => setEpField("formConfig",{...epForm.formConfig,allowMultiple:!epForm.formConfig?.allowMultiple})}
                      className={`w-8 h-4 rounded-full relative transition-all flex-shrink-0 ${epForm.formConfig?.allowMultiple ? "bg-[#dc2626]" : "bg-[#333]"}`}>
                      <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${epForm.formConfig?.allowMultiple ? "right-0.5" : "left-0.5"}`} />
                    </button>
                    <span className="text-[11px] text-[#888]">Allow multiple submissions</span>
                  </div>
                </div>
                {/* Fields */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">Fields ({(epForm.formConfig?.fields ?? []).length})</span>
                    <button type="button"
                      onClick={() => setEpField("formConfig",{...epForm.formConfig,fields:[...(epForm.formConfig?.fields ?? []),EMPTY_FORM_FIELD()]})}
                      className="text-[10px] font-bold uppercase tracking-widest text-[#dc2626] hover:text-red-400 font-rajdhani">+ Add Field</button>
                  </div>
                  {(epForm.formConfig?.fields ?? []).map((field: any, fi: number) => {
                    const hasOptions = ["dropdown","radio","checkbox"].includes(field.type);
                    const setField = (patch: any) => { const f=[...epForm.formConfig.fields]; f[fi]={...f[fi],...patch}; setEpField("formConfig",{...epForm.formConfig,fields:f}); };
                    const moveField = (dir: -1|1) => { const f=[...epForm.formConfig.fields]; const to=fi+dir; if(to<0||to>=f.length)return; [f[fi],f[to]]=[f[to],f[fi]]; setEpField("formConfig",{...epForm.formConfig,fields:f}); };
                    return (
                      <div key={field.id} className="bg-[#141414] border border-[#2a2a2a] rounded-lg p-3 mb-2 space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="flex flex-col gap-0.5">
                            <button type="button" onClick={() => moveField(-1)} className="text-[#555] hover:text-[#aaa] leading-none text-[10px]">▲</button>
                            <button type="button" onClick={() => moveField(1)} className="text-[#555] hover:text-[#aaa] leading-none text-[10px]">▼</button>
                          </div>
                          <select value={field.type} onChange={e => setField({type:e.target.value})}
                            className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none">
                            {FORM_FIELD_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                          </select>
                          <input value={field.label} onChange={e => setField({label:e.target.value})}
                            placeholder="Field label *" className="flex-1 bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-white text-[12px] outline-none" />
                          <button type="button" onClick={() => { const f=[...epForm.formConfig.fields]; f.splice(fi,1); setEpField("formConfig",{...epForm.formConfig,fields:f}); }}
                            className="text-[#666] hover:text-red-400 text-[12px]">✕</button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input value={field.placeholder ?? ""} onChange={e => setField({placeholder:e.target.value})}
                            placeholder="Placeholder" className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none" />
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={field.required ?? false} onChange={e => setField({required:e.target.checked})} className="accent-[#dc2626]" />
                            <span className="text-[12px] text-[#888]">Required</span>
                          </label>
                        </div>
                        {hasOptions && (
                          <div>
                            <label className="text-[11px] text-[#606060] font-rajdhani uppercase tracking-wide">Options (one per line)</label>
                            <textarea value={(field.options ?? []).join("\n")} onChange={e => setField({options:e.target.value.split("\n").map((s:string)=>s.trim()).filter(Boolean)})}
                              rows={3} placeholder={"Option 1\nOption 2\nOption 3"}
                              className="w-full mt-1 bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none resize-none" />
                          </div>
                        )}
                        <details className="text-[11px]">
                          <summary className="cursor-pointer text-[#555] hover:text-[#888] font-rajdhani uppercase tracking-wide">Validation</summary>
                          <div className="grid grid-cols-2 gap-2 mt-2">
                            {(field.type==="text"||field.type==="textarea") && <>
                              <input type="number" value={field.validation?.minLength??""} onChange={e=>setField({validation:{...field.validation,minLength:e.target.value?Number(e.target.value):undefined}})}
                                placeholder="Min length" className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none" />
                              <input type="number" value={field.validation?.maxLength??""} onChange={e=>setField({validation:{...field.validation,maxLength:e.target.value?Number(e.target.value):undefined}})}
                                placeholder="Max length" className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none" />
                            </>}
                            {field.type==="number" && <>
                              <input type="number" value={field.validation?.min??""} onChange={e=>setField({validation:{...field.validation,min:e.target.value?Number(e.target.value):undefined}})}
                                placeholder="Min value" className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none" />
                              <input type="number" value={field.validation?.max??""} onChange={e=>setField({validation:{...field.validation,max:e.target.value?Number(e.target.value):undefined}})}
                                placeholder="Max value" className="bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none" />
                            </>}
                            <input value={field.validation?.errorMessage??""} onChange={e=>setField({validation:{...field.validation,errorMessage:e.target.value||undefined}})}
                              placeholder="Custom error message" className="col-span-2 bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-[#ccc] text-[12px] outline-none" />
                          </div>
                        </details>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Visible */}
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setEpField("isVisible", !epForm.isVisible)}
              className={`w-8 h-4 rounded-full relative transition-all ${epForm.isVisible ? "bg-[#dc2626]" : "bg-[#333]"}`}>
              <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${epForm.isVisible ? "right-0.5" : "left-0.5"}`} />
            </button>
            <span className="text-[11px] text-[#a0a0a0] font-rajdhani flex items-center gap-1">
              {epForm.isVisible ? <Eye size={11} /> : <EyeOff size={11} />} {epForm.isVisible ? "Visible" : "Hidden"}
            </span>
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={() => setShowForm(false)} className="flex-1 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[11px] uppercase tracking-widest border border-[#2a2a2a] rounded">Cancel</button>
            <button onClick={handleSaveEp} disabled={createEp.isPending || updateEp.isPending || !!epUploading}
              className="flex-1 py-2 bg-[#dc2626] hover:bg-red-700 text-white font-rajdhani font-bold text-[11px] uppercase tracking-widest rounded flex items-center justify-center gap-1 disabled:opacity-60">
              {(createEp.isPending || updateEp.isPending) && <Loader2 size={11} className="animate-spin" />} Save
            </button>
          </div>
        </div>
      )}

      {/* Section form modal */}
      {showSectionForm && (
        <div className="fixed inset-0 bg-black/80 z-[300] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-sm rounded-xl p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">{editingSection ? "Rename Section" : "New Section"}</p>
              <button onClick={() => setShowSectionForm(false)} className="text-[#777] hover:text-white"><X size={14} /></button>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Title *</label>
              <input value={sectionForm.title} onChange={e => setSectionForm(f => ({ ...f, title: e.target.value }))}
                autoFocus
                className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Description <span className="text-[#555] normal-case tracking-normal font-normal">(optional)</span></label>
              <input value={sectionForm.description} onChange={e => setSectionForm(f => ({ ...f, description: e.target.value }))}
                className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Episode Default Timer <span className="text-[#555] normal-case tracking-normal font-normal">(minutes, optional — applies to all episodes in this section that have no own timer)</span></label>
              <input
                type="number" min={1} placeholder="e.g. 30"
                value={sectionForm.timerMinutes !== "" ? sectionForm.timerMinutes : ""}
                onChange={e => setSectionForm(f => ({ ...f, timerMinutes: e.target.value === "" ? "" : Math.max(1, parseInt(e.target.value) || 1) }))}
                className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Restrict Access Video Set <span className="text-[#555] normal-case tracking-normal font-normal">(blank = Set 1 — members with Restrict Access on get Set 1 first, then each later set when an admin unlocks it, about a month apart)</span></label>
              <input
                type="number" min={1} max={24} placeholder="1"
                value={sectionForm.accessSet !== "" ? sectionForm.accessSet : ""}
                onChange={e => setSectionForm(f => ({ ...f, accessSet: e.target.value === "" ? "" : Math.min(24, Math.max(1, parseInt(e.target.value) || 1)) }))}
                className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setShowSectionForm(false)} className="flex-1 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[11px] uppercase tracking-widest border border-[#2a2a2a] rounded">Cancel</button>
              <button onClick={handleSaveSection} disabled={createSection.isPending || updateSection.isPending}
                className="flex-1 py-2 bg-[#dc2626] hover:bg-red-700 text-white font-rajdhani font-bold text-[11px] uppercase tracking-widest rounded flex items-center justify-center gap-1 disabled:opacity-60">
                {(createSection.isPending || updateSection.isPending) && <Loader2 size={11} className="animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Section delete confirm */}
      {deletingSection && (
        <div className="fixed inset-0 bg-black/80 z-[300] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-xs rounded-xl p-6 text-center shadow-2xl">
            <AlertCircle className="text-red-500 mx-auto mb-3" size={28} />
            <p className="font-rajdhani font-bold uppercase text-[#f0f0f0] mb-1">Delete this section?</p>
            <p className="text-[11px] text-[#888] mb-4">Episodes in this section will become unsectioned.</p>
            <div className="flex gap-2">
              <button onClick={() => setDeletingSection(null)} className="flex-1 py-2 bg-[#1a1a1a] border border-[#333] rounded text-[#a0a0a0] font-rajdhani font-bold text-[11px] uppercase">Cancel</button>
              <button onClick={() => handleDeleteSection(deletingSection)} disabled={deleteSection.isPending}
                className="flex-1 py-2 bg-[#dc2626] rounded text-white font-rajdhani font-bold text-[11px] uppercase flex items-center justify-center gap-1 disabled:opacity-60">
                {deleteSection.isPending && <Loader2 size={11} className="animate-spin" />} Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete ep confirm */}
      {deletingEp && (
        <div className="fixed inset-0 bg-black/80 z-[300] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-xs rounded-xl p-6 text-center shadow-2xl">
            <AlertCircle className="text-red-500 mx-auto mb-3" size={28} />
            <p className="font-rajdhani font-bold uppercase text-[#f0f0f0] mb-4">Delete this episode?</p>
            <div className="flex gap-2">
              <button onClick={() => setDeletingEp(null)} className="flex-1 py-2 bg-[#1a1a1a] border border-[#333] rounded text-[#a0a0a0] font-rajdhani font-bold text-[11px] uppercase">Cancel</button>
              <button onClick={() => handleDeleteEp(deletingEp)} disabled={deleteEp.isPending}
                className="flex-1 py-2 bg-[#dc2626] rounded text-white font-rajdhani font-bold text-[11px] uppercase flex items-center justify-center gap-1 disabled:opacity-60">
                {deleteEp.isPending && <Loader2 size={11} className="animate-spin" />} Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Episode resources modal */}
      {resourcesEp && <EpisodeResourcesModal episode={resourcesEp} onClose={() => setResourcesEp(null)} />}

      {/* Episode tasks modal */}
      {tasksEp && <EpisodeTasksModal episode={tasksEp} onClose={() => setTasksEp(null)} />}

      {/* Episode feedback modal */}
      {feedbackEp && <EpisodeFeedbackModal episode={feedbackEp} onClose={() => setFeedbackEp(null)} />}
    </div>
  );
}

// ── Modules tab ────────────────────────────────────────────────────────
const fmtDuration = (secs: number) => {
  if (!secs) return null;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

function ModulesTab({ course }: { course: any }) {
  const { data, isLoading } = useListCourseModules(course.id);
  const createModule = useCreateCourseModule(course.id);
  const updateModule = useUpdateCourseModule(course.id);
  const deleteModule = useDeleteCourseModule(course.id);
  const reorderModules = useReorderCourseModules(course.id);
  const uploadImage = useUploadImage();
  const { data: episodesData } = useListCourseEpisodes(course.id);
  const allEpisodes: any[] = (episodesData as any)?.data || [];

  const serverModules: any[] = (data as any) ?? [];
  const [localModules, setLocalModules] = useState<any[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState({ title: "", description: "", thumbnailUrl: "" });
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const dragIdx = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const thumbInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { setLocalModules(serverModules); setIsDirty(false); }, [data]);

  const openCreate = () => { setForm({ title: "", description: "", thumbnailUrl: "" }); setEditing(null); setShowForm(true); };
  const openEdit = (m: any) => { setForm({ title: m.title, description: m.description ?? "", thumbnailUrl: m.thumbnailUrl ?? "" }); setEditing(m); setShowForm(true); };

  const handleThumbUpload = async (file: File) => {
    setUploading(true);
    try {
      const { publicUrl } = await uploadImage.mutateAsync({ file, pathPrefix: "module-thumbs" });
      setForm(f => ({ ...f, thumbnailUrl: publicUrl }));
    } catch { toast.error("Thumbnail upload failed"); }
    finally { setUploading(false); }
  };

  const handleSave = async () => {
    if (!form.title.trim()) { toast.error("Title required"); return; }
    try {
      if (editing) {
        await updateModule.mutateAsync({ moduleId: editing.id, title: form.title, description: form.description || undefined, thumbnailUrl: form.thumbnailUrl || null });
        toast.success("Module updated");
      } else {
        await createModule.mutateAsync({ title: form.title, description: form.description || undefined, thumbnailUrl: form.thumbnailUrl || null });
        toast.success("Module created");
      }
      setShowForm(false);
    } catch { toast.error("Save failed"); }
  };

  const handleSaveOrder = async () => {
    try {
      await reorderModules.mutateAsync(localModules.map(m => m.id));
      toast.success("Order saved"); setIsDirty(false);
    } catch { toast.error("Reorder failed"); }
  };

  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const next = [...localModules];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalModules(next); setIsDirty(true);
    dragIdx.current = null; setDragOver(null);
  };

  return (
    <div className="p-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani">
          {serverModules.length} module{serverModules.length !== 1 ? "s" : ""}
        </p>
        <div className="flex gap-2">
          {isDirty && (
            <button onClick={handleSaveOrder} disabled={reorderModules.isPending}
              className="flex items-center gap-1 px-3 py-1.5 bg-green-700 hover:bg-green-600 text-white text-[10px] font-bold uppercase tracking-widest rounded font-rajdhani">
              <Save size={10} /> Save Order
            </button>
          )}
          <button onClick={openCreate}
            className="flex items-center gap-1 px-3 py-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[10px] font-bold uppercase tracking-widest rounded font-rajdhani">
            <Plus size={10} /> Add Module
          </button>
        </div>
      </div>

      {/* Module form */}
      {showForm && (
        <div className="bg-[#141414] border border-[#333] rounded-lg p-4 space-y-3">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#dc2626] font-rajdhani">{editing ? "Edit Module" : "New Module"}</p>
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Title *</label>
            <input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
              placeholder="E-commerce, Service, Coaching…"
              className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white text-xs outline-none focus:border-[#dc2626]" />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Description (optional)</label>
            <input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              placeholder="Short description of this module"
              className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded h-9 px-3 text-white text-xs outline-none focus:border-[#dc2626]" />
          </div>
          {/* Thumbnail upload */}
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Thumbnail (optional)</label>
            <input ref={thumbInputRef} type="file" accept="image/*" className="hidden"
              onChange={e => { const f = e.target.files?.[0]; if (f) handleThumbUpload(f); e.target.value = ""; }} />
            {form.thumbnailUrl ? (
              <div className="flex items-center gap-3">
                <img src={form.thumbnailUrl} alt="thumbnail" className="w-16 h-10 object-cover rounded border border-[#333]" />
                <div className="flex gap-2">
                  <button type="button" onClick={() => thumbInputRef.current?.click()}
                    disabled={uploading}
                    className="px-3 py-1.5 bg-[#1a1a1a] hover:bg-[#2a2a2a] border border-[#333] text-[#a0a0a0] hover:text-white text-[10px] font-bold uppercase tracking-widest rounded font-rajdhani flex items-center gap-1 disabled:opacity-60">
                    {uploading ? <Loader2 size={10} className="animate-spin" /> : <ImageIcon size={10} />} Change
                  </button>
                  <button type="button" onClick={() => setForm(f => ({ ...f, thumbnailUrl: "" }))}
                    className="px-3 py-1.5 bg-[#1a1a1a] hover:bg-red-900/30 border border-[#333] text-[#a0a0a0] hover:text-red-400 text-[10px] font-bold uppercase tracking-widest rounded font-rajdhani">
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => thumbInputRef.current?.click()}
                disabled={uploading}
                className="flex items-center gap-2 px-3 py-2 bg-[#1a1a1a] hover:bg-[#2a2a2a] border border-dashed border-[#333] hover:border-[#555] text-[#888] hover:text-[#a0a0a0] text-[10px] font-bold uppercase tracking-widest rounded font-rajdhani transition-colors disabled:opacity-60">
                {uploading ? <Loader2 size={11} className="animate-spin" /> : <ImageIcon size={11} />}
                {uploading ? "Uploading…" : "Upload Thumbnail"}
              </button>
            )}
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={() => setShowForm(false)} className="flex-1 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[11px] uppercase tracking-widest border border-[#2a2a2a] rounded">Cancel</button>
            <button onClick={handleSave} disabled={createModule.isPending || updateModule.isPending || uploading}
              className="flex-1 py-2 bg-[#dc2626] hover:bg-red-700 text-white font-rajdhani font-bold text-[11px] uppercase tracking-widest rounded flex items-center justify-center gap-1 disabled:opacity-60">
              {(createModule.isPending || updateModule.isPending) && <Loader2 size={11} className="animate-spin" />} Save
            </button>
          </div>
        </div>
      )}

      {/* Delete confirm */}
      {deleting && (
        <div className="bg-[#141414] border border-red-900 rounded-lg p-4 space-y-3">
          <p className="text-sm text-[#f0f0f0]">Delete this module? Episodes will remain; only the module grouping is removed.</p>
          <div className="flex gap-2">
            <button onClick={() => setDeleting(null)} className="flex-1 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[11px] uppercase tracking-widest border border-[#2a2a2a] rounded">Cancel</button>
            <button onClick={async () => { try { await deleteModule.mutateAsync(deleting); toast.success("Module deleted"); setDeleting(null); } catch { toast.error("Delete failed"); } }}
              disabled={deleteModule.isPending}
              className="flex-1 py-2 bg-red-800 hover:bg-red-700 text-white font-rajdhani font-bold text-[11px] uppercase tracking-widest rounded disabled:opacity-60">
              Delete
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-8"><Loader2 size={20} className="animate-spin text-[#dc2626]" /></div>
      ) : localModules.length === 0 ? (
        <div className="text-center py-10 text-[#606060] text-sm">No modules yet. Add one above.</div>
      ) : (
        <div className="space-y-2">
          {localModules.map((m: any, idx: number) => (
            <div key={m.id}
              draggable
              onDragStart={() => { dragIdx.current = idx; }}
              onDragOver={e => { e.preventDefault(); setDragOver(idx); }}
              onDragLeave={() => setDragOver(null)}
              onDrop={e => onDrop(e, idx)}
              className={`flex items-center gap-3 px-3 py-3 rounded-lg border transition-all ${dragOver === idx ? "border-[#dc2626] bg-[#dc2626]/5" : "border-[#2a2a2a] bg-[#141414]"}`}>
              <GripVertical size={14} className="text-[#444] cursor-grab shrink-0" />
              {m.thumbnailUrl && (
                <img src={m.thumbnailUrl} alt={m.title} className="w-12 h-8 object-cover rounded border border-[#333] shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-[#f0f0f0] truncate">{m.title}</p>
                {m.description && <p className="text-[11px] text-[#888] truncate mt-0.5">{m.description}</p>}
                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                  <span className="text-[10px] text-[#606060]">{(m.episodeIds ?? []).length} episode{(m.episodeIds ?? []).length !== 1 ? "s" : ""}</span>
                  {(() => {
                    const mEps = allEpisodes.filter((e: any) => (m.episodeIds ?? []).includes(e.id));
                    const vidSecs = mEps.reduce((s: number, e: any) => s + (Number(e.durationSeconds) || 0), 0);
                    const taskSecs = mEps.reduce((s: number, e: any) => s + (e.timerSeconds != null ? Number(e.timerSeconds) : 0), 0);
                    const vidStr = fmtDuration(vidSecs);
                    const taskStr = fmtDuration(taskSecs);
                    return (
                      <>
                        {vidStr && <span className="text-[10px] text-[#606060]">· {vidStr} video</span>}
                        {taskStr && <span className="text-[10px] text-[#606060]">· {taskStr} tasks</span>}
                      </>
                    );
                  })()}
                </div>
              </div>
              <div className="flex gap-1 shrink-0">
                <button onClick={() => openEdit(m)} className="p-1.5 rounded text-[#888] hover:text-white hover:bg-[#2a2a2a] transition-colors"><Pencil size={12} /></button>
                <button onClick={() => setDeleting(m.id)} className="p-1.5 rounded text-[#888] hover:text-red-400 hover:bg-red-900/20 transition-colors"><Trash2 size={12} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Access tab ─────────────────────────────────────────────────────────
function AccessTab({ course }: { course: any }) {
  const { data, isLoading } = useListCourseAccess(course.id);
  const grantAccess = useGrantCourseAccess(course.id);
  const revokeAccess = useRevokeCourseAccess(course.id);
  const approvePayment = useApproveCoursePayment(course.id);
  const { data: pendingPaymentsData } = useListCoursePayments({ courseId: course.id, status: "pending", limit: 50 });
  const { data: membersData } = useListMembers({ limit: 200, status: "active" });

  const accesses: any[] = (data as any)?.data || [];
  const pendingPayments: any[] = (pendingPaymentsData as any)?.data || [];
  const members: any[] = (membersData as any)?.data || [];

  const EMPTY_GRANT = { memberId: "", accessType: "lifetime", expiresAt: "", amount: "", method: "manual", reference: "", notes: "" };
  const [grantForm, setGrantForm] = useState<any>(EMPTY_GRANT);
  const [showGrant, setShowGrant] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");

  const setField = (k: string, v: any) => setGrantForm((f: any) => ({ ...f, [k]: v }));

  const filteredMembers = memberSearch
    ? members.filter((m: any) => `${m.firstName} ${m.lastName} ${m.email}`.toLowerCase().includes(memberSearch.toLowerCase()))
    : [];

  const handleGrant = async () => {
    if (!grantForm.memberId) return toast.error("Select a member");
    const payload: any = { ...grantForm };
    if (!payload.amount) delete payload.amount;
    if (!payload.expiresAt) delete payload.expiresAt;
    try {
      await grantAccess.mutateAsync(payload);
      toast.success("Access granted");
      setGrantForm(EMPTY_GRANT); setShowGrant(false); setMemberSearch("");
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleRevoke = async (accessId: string) => {
    try { await revokeAccess.mutateAsync(accessId); toast.success("Access revoked"); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleApprove = async (paymentId: string) => {
    try { await approvePayment.mutateAsync(paymentId); toast.success("Access approved & granted"); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const fmt = (d: string) => d ? new Date(d).toLocaleDateString() : "—";

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">Access Grants</p>
        <button onClick={() => setShowGrant(!showGrant)}
          className="flex items-center gap-1 bg-[#dc2626] text-white px-3 py-1.5 rounded font-rajdhani font-bold text-[11px] tracking-widest uppercase hover:bg-red-700">
          <Plus size={11} /> Grant
        </button>
      </div>

      {showGrant && (
        <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 space-y-3">
          <p className="text-[10px] font-bold text-[#dc2626] uppercase tracking-widest font-rajdhani">Grant Access</p>
          {/* Member search */}
          <div className="relative">
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Member *</label>
            <input value={memberSearch} onChange={e => { setMemberSearch(e.target.value); setField("memberId", ""); }}
              placeholder="Search by name or email..."
              className="w-full bg-[#141414] border border-[#333] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
            {filteredMembers.length > 0 && !grantForm.memberId && (
              <div className="absolute top-full left-0 right-0 z-50 bg-[#1a1a1a] border border-[#333] rounded-b-lg shadow-xl max-h-40 overflow-y-auto">
                {filteredMembers.slice(0, 8).map((m: any) => (
                  <button key={m.id} type="button"
                    onClick={() => { setField("memberId", m.id); setMemberSearch(`${m.firstName} ${m.lastName} (${m.email})`); }}
                    className="w-full text-left px-3 py-2 text-xs text-[#f0f0f0] hover:bg-[#dc2626]/10 transition-colors">
                    <span className="font-medium">{m.firstName} {m.lastName}</span> <span className="text-[#888]">{m.email}</span>
                  </button>
                ))}
              </div>
            )}
            {grantForm.memberId && <p className="text-[9px] text-green-400 mt-1 font-rajdhani">✓ Member selected</p>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Access Type</label>
              <select value={grantForm.accessType} onChange={e => setField("accessType", e.target.value)}
                className="w-full bg-[#141414] border border-[#333] rounded h-9 px-2 text-white outline-none focus:border-[#dc2626] text-xs appearance-none">
                <option value="lifetime">Lifetime</option>
                <option value="duration">Duration</option>
              </select>
            </div>
            {grantForm.accessType === "duration" && (
              <div>
                <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Expires</label>
                <input type="date" value={grantForm.expiresAt} onChange={e => setField("expiresAt", e.target.value)}
                  className="w-full bg-[#141414] border border-[#333] rounded h-9 px-2 text-white outline-none focus:border-[#dc2626] text-xs" />
              </div>
            )}
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Amount (₹)</label>
              <input type="number" min="0" value={grantForm.amount} onChange={e => setField("amount", e.target.value)} placeholder="0"
                className="w-full bg-[#141414] border border-[#333] rounded h-9 px-2 text-white outline-none focus:border-[#dc2626] text-xs" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Method</label>
              <select value={grantForm.method} onChange={e => setField("method", e.target.value)}
                className="w-full bg-[#141414] border border-[#333] rounded h-9 px-2 text-white outline-none focus:border-[#dc2626] text-xs appearance-none">
                <option value="manual">Manual</option>
                <option value="razorpay">Razorpay</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="upi">UPI</option>
                <option value="free">Free</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Reference / Notes</label>
            <input value={grantForm.notes} onChange={e => setField("notes", e.target.value)} placeholder="Transaction ID, notes..."
              className="w-full bg-[#141414] border border-[#333] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
          </div>
          <div className="flex gap-2">
            <button onClick={() => { setShowGrant(false); setMemberSearch(""); }} className="flex-1 py-1.5 text-[#888] hover:text-white font-rajdhani font-bold text-[10px] uppercase tracking-widest border border-[#333] rounded">Cancel</button>
            <button onClick={handleGrant} disabled={grantAccess.isPending}
              className="flex-1 py-1.5 bg-[#dc2626] hover:bg-red-700 text-white font-rajdhani font-bold text-[10px] uppercase tracking-widest rounded flex items-center justify-center gap-1 disabled:opacity-60">
              {grantAccess.isPending && <Loader2 size={10} className="animate-spin" />} Grant Access
            </button>
          </div>
        </div>
      )}

      {/* Pending payment requests — require admin approval */}
      {pendingPayments.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold text-amber-400 uppercase tracking-widest font-rajdhani">Pending Payments ({pendingPayments.length})</p>
          {pendingPayments.map((p: any) => (
            <div key={p.id} className="bg-amber-500/5 border border-amber-500/20 rounded-lg px-3 py-2.5 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-[#f0f0f0] truncate">{p.member?.firstName} {p.member?.lastName}</p>
                <p className="text-[10px] text-[#888] truncate">{p.member?.email}</p>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-[9px] px-1.5 py-0.5 rounded font-bold uppercase bg-amber-400/20 text-amber-400">Pending</span>
                  <span className="text-[9px] text-[#777]">₹{Number(p.amount).toLocaleString()}</span>
                  <span className="text-[9px] text-[#555]">{fmt(p.createdAt)}</span>
                </div>
              </div>
              <button onClick={() => handleApprove(p.id)} disabled={approvePayment.isPending}
                className="shrink-0 bg-green-600 hover:bg-green-700 text-white text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded disabled:opacity-60 flex items-center gap-1">
                {approvePayment.isPending ? <Loader2 size={10} className="animate-spin" /> : null}
                Approve
              </button>
            </div>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-[#dc2626]" /></div>
      ) : accesses.length === 0 ? (
        <div className="text-center py-10">
          <Users size={24} className="mx-auto text-[#666] mb-2" />
          <p className="text-[#888] font-rajdhani text-xs uppercase font-bold tracking-widest">No access grants yet</p>
        </div>
      ) : (
        <div className="space-y-2">
          {accesses.map((a: any) => (
            <div key={a.id} className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2.5 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-[#f0f0f0] truncate">{a.member?.firstName} {a.member?.lastName}</p>
                <p className="text-[10px] text-[#888] truncate">{a.member?.email}</p>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase ${a.isActive ? "bg-green-500/20 text-green-400" : "bg-red-500/20 text-red-400"}`}>
                    {a.isActive ? "Active" : "Revoked"}
                  </span>
                  <span className="text-[9px] text-[#777]">{a.accessType}</span>
                  {a.expiresAt && <span className="text-[9px] text-[#888]">exp {fmt(a.expiresAt)}</span>}
                </div>
              </div>
              {a.isActive && (
                <button onClick={() => handleRevoke(a.id)} disabled={revokeAccess.isPending}
                  className="text-[10px] text-[#888] hover:text-red-400 font-rajdhani font-bold uppercase tracking-widest shrink-0 transition-colors">
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Badges tab ─────────────────────────────────────────────────────────
function BadgesTab({ course }: { course: any }) {
  const { data, isLoading } = useListCourseBadges(course.id);
  const createBadge = useCreateCourseBadge(course.id);
  const updateBadge = useUpdateCourseBadge(course.id);
  const deleteBadge = useDeleteCourseBadge(course.id);
  const awardBadge = useAwardCourseBadge(course.id);
  const { data: membersData } = useListMembers({ limit: 200, status: "active" });

  const badges: any[] = (data as any)?.data || [];
  const members: any[] = (membersData as any)?.data || [];

  const EMPTY_BADGE = { label: "", slug: "", iconUrl: "", criteria: "{}" };
  const [showForm, setShowForm] = useState(false);
  const [editingBadge, setEditingBadge] = useState<any>(null);
  const [badgeForm, setBadgeForm] = useState<any>(EMPTY_BADGE);
  const [awardModal, setAwardModal] = useState<string | null>(null);
  const [awardMemberId, setAwardMemberId] = useState("");
  const [memberSearch, setMemberSearch] = useState("");

  const setField = (k: string, v: any) => setBadgeForm((f: any) => ({ ...f, [k]: v }));

  const filteredMembers = memberSearch
    ? members.filter((m: any) => `${m.firstName} ${m.lastName} ${m.email}`.toLowerCase().includes(memberSearch.toLowerCase()))
    : [];

  const handleSaveBadge = async () => {
    if (!badgeForm.label.trim()) return toast.error("Label required");
    let criteria = {};
    try { criteria = JSON.parse(badgeForm.criteria); } catch { /* use empty */ }
    const payload = { ...badgeForm, criteria };
    try {
      if (editingBadge) { await updateBadge.mutateAsync({ badgeId: editingBadge.id, data: payload }); toast.success("Badge updated"); }
      else { await createBadge.mutateAsync(payload); toast.success("Badge created"); }
      setShowForm(false); setEditingBadge(null); setBadgeForm(EMPTY_BADGE);
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleDeleteBadge = async (badgeId: string) => {
    try { await deleteBadge.mutateAsync(badgeId); toast.success("Badge deleted"); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleAward = async () => {
    if (!awardModal || !awardMemberId) return toast.error("Select a member");
    try {
      await awardBadge.mutateAsync({ badgeId: awardModal, memberId: awardMemberId });
      toast.success("Badge awarded");
      setAwardModal(null); setAwardMemberId(""); setMemberSearch("");
    } catch (e: any) { toast.error(e.message || "Already awarded or failed"); }
  };

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">Course Badges</p>
        <button onClick={() => { setBadgeForm(EMPTY_BADGE); setEditingBadge(null); setShowForm(true); }}
          className="flex items-center gap-1 bg-[#dc2626] text-white px-3 py-1.5 rounded font-rajdhani font-bold text-[11px] tracking-widest uppercase hover:bg-red-700">
          <Plus size={11} /> New Badge
        </button>
      </div>

      {showForm && (
        <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 space-y-3">
          <p className="text-[10px] font-bold text-[#dc2626] uppercase tracking-widest font-rajdhani">{editingBadge ? "Edit Badge" : "Create Badge"}</p>
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Label *</label>
            <input value={badgeForm.label}
              onChange={e => { setField("label", e.target.value); if (!editingBadge) setField("slug", e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')); }}
              className="w-full bg-[#141414] border border-[#333] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Slug</label>
            <input value={badgeForm.slug} onChange={e => setField("slug", e.target.value)}
              className="w-full bg-[#141414] border border-[#333] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs font-mono" />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Icon URL</label>
            <input value={badgeForm.iconUrl} onChange={e => setField("iconUrl", e.target.value)} placeholder="https://..."
              className="w-full bg-[#141414] border border-[#333] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Criteria (JSON)</label>
            <textarea value={badgeForm.criteria} onChange={e => setField("criteria", e.target.value)} rows={3}
              className="w-full bg-[#141414] border border-[#333] rounded px-3 py-2 text-white outline-none focus:border-[#dc2626] text-xs font-mono resize-none" />
          </div>
          <div className="flex gap-2">
            <button onClick={() => { setShowForm(false); setEditingBadge(null); }}
              className="flex-1 py-1.5 text-[#888] hover:text-white font-rajdhani font-bold text-[10px] uppercase tracking-widest border border-[#333] rounded">Cancel</button>
            <button onClick={handleSaveBadge} disabled={createBadge.isPending || updateBadge.isPending}
              className="flex-1 py-1.5 bg-[#dc2626] hover:bg-red-700 text-white font-rajdhani font-bold text-[10px] uppercase tracking-widest rounded flex items-center justify-center gap-1 disabled:opacity-60">
              {(createBadge.isPending || updateBadge.isPending) && <Loader2 size={10} className="animate-spin" />} Save
            </button>
          </div>
        </div>
      )}

      {awardModal && (
        <div className="fixed inset-0 bg-black/80 z-[300] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-xs rounded-xl p-6 space-y-4 shadow-2xl">
            <p className="font-rajdhani font-bold uppercase tracking-widest text-[#f0f0f0] text-sm">Award Badge</p>
            <div className="relative">
              <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Member *</label>
              <input value={memberSearch} onChange={e => { setMemberSearch(e.target.value); setAwardMemberId(""); }}
                placeholder="Search member..." className="w-full bg-[#1a1a1a] border border-[#333] rounded h-9 px-3 text-white outline-none focus:border-[#dc2626] text-xs" />
              {filteredMembers.length > 0 && !awardMemberId && (
                <div className="absolute top-full left-0 right-0 z-50 bg-[#1a1a1a] border border-[#333] rounded-b shadow-xl max-h-32 overflow-y-auto">
                  {filteredMembers.slice(0, 5).map((m: any) => (
                    <button key={m.id} type="button" onClick={() => { setAwardMemberId(m.id); setMemberSearch(`${m.firstName} ${m.lastName}`); }}
                      className="w-full text-left px-3 py-1.5 text-xs text-[#f0f0f0] hover:bg-[#dc2626]/10 transition-colors">
                      {m.firstName} {m.lastName} <span className="text-[#888]">{m.email}</span>
                    </button>
                  ))}
                </div>
              )}
              {awardMemberId && <p className="text-[9px] text-green-400 mt-1">✓ Member selected</p>}
            </div>
            <div className="flex gap-2">
              <button onClick={() => { setAwardModal(null); setAwardMemberId(""); setMemberSearch(""); }}
                className="flex-1 py-2 text-[#888] hover:text-white font-rajdhani font-bold text-[10px] uppercase tracking-widest border border-[#333] rounded">Cancel</button>
              <button onClick={handleAward} disabled={awardBadge.isPending || !awardMemberId}
                className="flex-1 py-2 bg-[#dc2626] hover:bg-red-700 text-white font-rajdhani font-bold text-[10px] uppercase tracking-widest rounded flex items-center justify-center gap-1 disabled:opacity-60">
                {awardBadge.isPending && <Loader2 size={10} className="animate-spin" />} Award
              </button>
            </div>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-[#dc2626]" /></div>
      ) : badges.length === 0 ? (
        <div className="text-center py-10">
          <Trophy size={24} className="mx-auto text-[#666] mb-2" />
          <p className="text-[#888] font-rajdhani text-xs uppercase font-bold tracking-widest">No badges yet</p>
        </div>
      ) : (
        <div className="space-y-2">
          {badges.map((b: any) => (
            <div key={b.id} className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2.5 flex items-center gap-3">
              {b.iconUrl ? (
                <img src={b.iconUrl} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#dc2626]/20 flex items-center justify-center shrink-0">
                  <Trophy size={14} className="text-[#dc2626]" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-[#f0f0f0] truncate">{b.label}</p>
                <p className="text-[10px] text-[#888] font-mono">{b.slug}</p>
                {b._count && <p className="text-[9px] text-[#777]">{b._count.members} awarded</p>}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button onClick={() => setAwardModal(b.id)}
                  className="px-2 py-1 text-[9px] font-bold uppercase font-rajdhani bg-blue-500/20 text-blue-400 rounded hover:bg-blue-500/30 transition-all">Award</button>
                <button aria-label={`Edit badge ${b.label}`} title="Edit badge" onClick={() => { setBadgeForm({ label: b.label, slug: b.slug, iconUrl: b.iconUrl || "", criteria: JSON.stringify(b.criteria ?? {}, null, 2) }); setEditingBadge(b); setShowForm(true); }}
                  className="p-1 text-[#777] hover:text-green-400 hover:bg-green-400/10 rounded transition-all"><Pencil size={12} /></button>
                <button aria-label={`Delete badge ${b.label}`} title="Delete badge" onClick={() => handleDeleteBadge(b.id)}
                  className="p-1 text-[#777] hover:text-red-400 hover:bg-red-400/10 rounded transition-all"><Trash2 size={12} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Payments dashboard (global view) ──────────────────────────────────
function PaymentsDashboard({ courses }: { courses: any[] }) {
  const [statusFilter, setStatusFilter] = useState("");
  const [courseIdFilter, setCourseIdFilter] = useState("");
  const [methodFilter, setMethodFilter] = useState("");
  const [page, setPage] = useState(1);
  const qc = useQueryClient();

  const approvePayment = useMutation({
    mutationFn: async ({ courseId, paymentId }: { courseId: string; paymentId: string }) => {
      await apiClient.post(`/api/courses/${courseId}/payments/${paymentId}/approve`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["course-payments"] });
      qc.invalidateQueries({ queryKey: ["course-access"] });
    },
  });

  const refundPayment = useRefundCoursePayment();

  const handleRefund = async (payment: any) => {
    if (!window.confirm(`Refund ₹${Number(payment.amount).toLocaleString("en-IN")} to ${payment.member?.firstName} ${payment.member?.lastName}? This cannot be undone.`)) return;
    try {
      await refundPayment.mutateAsync({ courseId: payment.course?.id, paymentId: payment.id });
      toast.success("Refund initiated — course access revoked");
    } catch (e: any) {
      toast.error(e.message || "Refund failed");
    }
  };

  const { data, isLoading } = useListCoursePayments({
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(courseIdFilter ? { courseId: courseIdFilter } : {}),
    ...(methodFilter ? { method: methodFilter } : {}),
    page,
    limit: 20,
  });

  const payments: any[] = (data as any)?.data || [];
  const total = (data as any)?.meta?.total || 0;
  const totalPages = Math.ceil(total / 20);
  // Revenue from backend aggregate (all pages, not just current page)
  const totalRevenue = (data as any)?.meta?.totalRevenue ?? 0;

  const handleApprove = async (payment: any) => {
    try {
      await approvePayment.mutateAsync({ courseId: payment.course?.id, paymentId: payment.id });
      toast.success("Payment approved & access granted");
    } catch (e: any) {
      toast.error(e.message || "Failed");
    }
  };

  const handleExportCsv = () => {
    if (!payments.length) return;
    const headers = ["Member", "Email", "Course", "Amount (INR)", "Method", "Status", "Date"];
    const rows = payments.map((p: any) => [
      `${p.member?.firstName ?? ""} ${p.member?.lastName ?? ""}`.trim(),
      p.member?.email ?? "",
      p.course?.title ?? "",
      p.amount ?? 0,
      p.method ?? "",
      p.status ?? "",
      p.createdAt ? new Date(p.createdAt).toLocaleDateString("en-IN") : "",
    ]);
    const csv = [headers, ...rows].map(r => r.map((v: any) => `"${v}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `course-payments-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const fmtDate = (d: string) => d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";

  const statusBadgeClass = (status: string) => {
    if (status === "completed") return "bg-green-500/20 text-green-400";
    if (status === "pending") return "bg-amber-500/20 text-amber-400";
    if (status === "refunded") return "bg-blue-500/20 text-blue-400";
    if (status === "failed") return "bg-red-500/20 text-red-400";
    if (status === "expired") return "bg-[#333] text-[#666]";
    return "bg-[#333] text-[#888]";
  };

  return (
    <div className="space-y-4">
      {/* Revenue stat + export */}
      <div className="bg-[#181818] border border-[#2a2a2a] p-4 rounded-xl flex items-center gap-4">
        <div className="p-2.5 rounded-lg bg-[#1a1a1a] border border-[#333] text-green-400"><CreditCard size={20} /></div>
        <div>
          <p className="text-[10px] text-[#888] uppercase font-bold tracking-wider font-rajdhani">Revenue (this page)</p>
          <p className="text-2xl font-bold text-[#f0f0f0] font-rajdhani">₹{totalRevenue.toLocaleString("en-IN")}</p>
        </div>
        <div className="ml-auto">
          <button onClick={handleExportCsv} disabled={!payments.length}
            className="flex items-center gap-2 bg-[#1a1a1a] border border-[#2a2a2a] text-[#a0a0a0] px-4 py-2 rounded-lg text-[11px] font-bold uppercase tracking-widest font-rajdhani hover:border-[#dc2626] hover:text-[#f0f0f0] transition-all disabled:opacity-50">
            <Download size={12} /> Export CSV
          </button>
        </div>
      </div>

      {/* Table card */}
      <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
        {/* Filter row */}
        <div className="p-4 border-b border-[#2a2a2a] bg-[#1a1a1a]/50 flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Filter size={13} className="text-[#888]" />
            <span className="text-[11px] font-bold uppercase tracking-widest text-[#888] font-rajdhani">Filters</span>
          </div>
          <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
            className="bg-[#141414] border border-[#333] rounded-md h-8 px-3 text-[12px] text-[#f0f0f0] outline-none focus:border-[#dc2626] appearance-none transition-all">
            <option value="">All Status</option>
            <option value="completed">Completed</option>
            <option value="pending">Pending</option>
            <option value="refunded">Refunded</option>
            <option value="failed">Failed</option>
            <option value="expired">Expired</option>
          </select>
          <select value={methodFilter} onChange={e => { setMethodFilter(e.target.value); setPage(1); }}
            className="bg-[#141414] border border-[#333] rounded-md h-8 px-3 text-[12px] text-[#f0f0f0] outline-none focus:border-[#dc2626] appearance-none transition-all">
            <option value="">All Methods</option>
            <option value="razorpay">Razorpay</option>
            <option value="manual">Manual</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="upi">UPI</option>
            <option value="free">Free</option>
          </select>
          <select value={courseIdFilter} onChange={e => { setCourseIdFilter(e.target.value); setPage(1); }}
            className="bg-[#141414] border border-[#333] rounded-md h-8 px-3 text-[12px] text-[#f0f0f0] outline-none focus:border-[#dc2626] appearance-none transition-all max-w-[220px]">
            <option value="">All Courses</option>
            {courses.map((c: any) => (
              <option key={c.id} value={c.id}>{c.title}</option>
            ))}
          </select>
          <span className="ml-auto text-[11px] text-[#777] font-rajdhani">{total} total</span>
        </div>

        {/* Table */}
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={28} className="animate-spin text-[#dc2626]" /></div>
        ) : payments.length === 0 ? (
          <div className="text-center py-16 space-y-2">
            <CreditCard size={32} className="mx-auto text-[#666]" />
            <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-sm">No payments found</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-[#2a2a2a]">
                    {["Member", "Course", "Amount", "Method", "Razorpay Order", "Razorpay Payment", "Status", "Date", ""].map(h => (
                      <th key={h} className="px-4 py-2.5 text-left text-[10px] font-bold uppercase tracking-widest text-[#666] font-rajdhani whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e1e1e]">
                  {payments.map((p: any) => (
                    <tr key={p.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="px-4 py-3">
                        <p className="text-[13px] font-medium text-[#f0f0f0] whitespace-nowrap">{p.member?.firstName} {p.member?.lastName}</p>
                        <p className="text-[10px] text-[#888]">{p.member?.email}</p>
                      </td>
                      <td className="px-4 py-3 max-w-[200px]">
                        <p className="text-[12px] text-[#a0a0a0] truncate">{p.course?.title}</p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="text-[13px] font-bold text-[#f0f0f0]">₹{Number(p.amount || 0).toLocaleString("en-IN")}</p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="text-[11px] text-[#888] uppercase font-rajdhani">{p.method || "—"}</p>
                      </td>
                      <td className="px-4 py-3 max-w-[160px]">
                        {p.razorpayOrderId
                          ? <p className="text-[10px] text-[#606060] font-mono truncate" title={p.razorpayOrderId}>{p.razorpayOrderId}</p>
                          : <span className="text-[11px] text-[#555]">—</span>}
                      </td>
                      <td className="px-4 py-3 max-w-[160px]">
                        {p.razorpayPaymentId
                          ? <p className="text-[10px] text-[#606060] font-mono truncate" title={p.razorpayPaymentId}>{p.razorpayPaymentId}</p>
                          : <span className="text-[11px] text-[#555]">—</span>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase font-rajdhani ${statusBadgeClass(p.status)}`}>{p.status}</span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="text-[11px] text-[#888]">{fmtDate(p.createdAt)}</p>
                      </td>
                      <td className="px-4 py-3">
                        {p.status === "pending" && p.method !== "razorpay" && (
                          <button onClick={() => handleApprove(p)} disabled={approvePayment.isPending}
                            className="bg-green-600 hover:bg-green-700 text-white text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded disabled:opacity-60 flex items-center gap-1 transition-all whitespace-nowrap">
                            {approvePayment.isPending ? <Loader2 size={10} className="animate-spin" /> : <CheckCircle2 size={10} />} Approve
                          </button>
                        )}
                        {p.status === "pending" && p.method === "razorpay" && (
                          <span className="text-[10px] text-amber-400 font-rajdhani font-bold uppercase tracking-widest">Auto-pending</span>
                        )}
                        {p.status === "completed" && (
                          <button onClick={() => handleRefund(p)} disabled={refundPayment.isPending}
                            className="bg-[#1a1a1a] border border-[#333] hover:border-red-600 text-[#a0a0a0] hover:text-red-400 text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded disabled:opacity-60 flex items-center gap-1 transition-all whitespace-nowrap">
                            {refundPayment.isPending ? <Loader2 size={10} className="animate-spin" /> : null} Refund
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-[#2a2a2a]">
                <p className="text-[11px] text-[#777] font-rajdhani">Page {page} of {totalPages}</p>
                <div className="flex gap-1">
                  <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
                    className="p-1.5 text-[#888] hover:text-white disabled:opacity-40 transition-colors"><ChevronLeft size={14} /></button>
                  <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}
                    className="p-1.5 text-[#888] hover:text-white disabled:opacity-40 transition-colors"><ChevronRight size={14} /></button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── Analytics tab ──────────────────────────────────────────────────────
function AnalyticsTab({ course }: { course: any }) {
  const { data, isLoading } = useCourseAnalyticsAdmin(course.id);
  const { data: accessData } = useListCourseAccess(course.id);
  const { data: atRiskData } = useAtRiskMembers({ limit: 200 });

  const analytics: any = (data as any)?.data;
  const accessGrants: any[] = (accessData as any)?.data || [];
  const atRiskMembers: any[] = (atRiskData as any)?.data || [];

  const enrolledMemberIds = new Set(accessGrants.map((a: any) => a.memberId));
  const atRiskEnrolled = atRiskMembers.filter((m: any) => enrolledMemberIds.has(m.id));

  const fmtAgo = (d: string | null) => {
    if (!d) return "Never";
    const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
    if (days === 0) return "Today";
    if (days === 1) return "1 day ago";
    return `${days} days ago`;
  };

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 size={24} className="animate-spin text-[#dc2626]" /></div>;
  if (!analytics) return null;

  return (
    <div className="p-4 space-y-4">
      {/* Stats grid */}
      <div className="grid grid-cols-2 gap-3">
        {[
          { label: "Enrollments", value: analytics.totalEnrollments },
          { label: "Completed", value: analytics.completedEnrollments },
          { label: "Completion %", value: `${analytics.completionRate}%` },
          { label: "Revenue", value: analytics.totalRevenue > 0 ? `₹${analytics.totalRevenue.toLocaleString()}` : "—" },
          { label: "XP Awarded", value: analytics.totalXpAwarded?.toLocaleString() ?? 0 },
        ].map(stat => (
          <div key={stat.label} className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-3">
            <p className="text-[10px] text-[#888] uppercase font-bold tracking-wider font-rajdhani">{stat.label}</p>
            <p className="text-lg font-bold text-[#f0f0f0] font-rajdhani">{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Episode quiz attempts */}
      {analytics.episodes?.length > 0 && (
        <div>
          <p className="text-[10px] font-bold text-[#888] uppercase tracking-widest font-rajdhani mb-2">Episode Quiz Attempts</p>
          <div className="space-y-1.5">
            {analytics.episodes.map((ep: any) => (
              <div key={ep.id} className="flex items-center justify-between bg-[#1a1a1a] border border-[#222] rounded px-3 py-2">
                <p className="text-[11px] text-[#f0f0f0] truncate flex-1">{ep.order + 1}. {ep.title}</p>
                <div className="flex items-center gap-1 shrink-0 ml-2">
                  <Trophy size={10} className="text-yellow-400" />
                  <span className="text-[10px] text-[#888]">{ep.quizAttempts}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 9.4 At-risk enrolled members */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <AlertCircle size={12} className="text-amber-400" />
          <p className="text-[10px] font-bold text-amber-400 uppercase tracking-widest font-rajdhani">
            At-Risk Enrolled ({atRiskEnrolled.length})
          </p>
        </div>
        {atRiskEnrolled.length === 0 ? (
          <p className="text-[11px] text-[#555] font-rajdhani text-center py-3">No at-risk members enrolled in this course.</p>
        ) : (
          <div className="space-y-1.5">
            {atRiskEnrolled.map((m: any) => (
              <div key={m.id} className="bg-amber-500/5 border border-amber-500/15 rounded px-3 py-2 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] font-medium text-[#f0f0f0] truncate">{m.firstName} {m.lastName}</p>
                  <p className="text-[10px] text-[#888] truncate">{m.email}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-right">
                  <div>
                    <p className="text-[9px] text-[#666] uppercase font-rajdhani">Health</p>
                    <p className={`text-[11px] font-bold font-rajdhani ${(m.healthScore ?? 0) < 30 ? "text-red-400" : "text-amber-400"}`}>{m.healthScore ?? 0}</p>
                  </div>
                  <div>
                    <p className="text-[9px] text-[#666] uppercase font-rajdhani">Last seen</p>
                    <p className="text-[10px] text-[#888]">{fmtAgo(m.lastActiveAt)}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Episode Resources Modal ────────────────────────────────────────────
const FILE_TYPES = ["link", "pdf", "doc", "xlsx", "ppt", "video", "audio", "image", "archive", "other"];
const EMPTY_RESOURCE = { title: "", fileUrl: "", previewUrl: "", fileType: "pdf", description: "", isVisible: true };

function EpisodeResourcesModal({ episode, onClose }: { episode: any; onClose: () => void }) {
  const { data, isLoading } = useListEpisodeResources(episode.id);
  const createRes = useCreateEpisodeResource(episode.id);
  const updateRes = useUpdateEpisodeResource(episode.id);
  const deleteRes = useDeleteEpisodeResource(episode.id);
  const reorderRes = useReorderEpisodeResources(episode.id);
  const getPresignedUrl = useGetPresignedUrl();

  const serverItems: any[] = (data as any)?.data || [];
  const [localItems, setLocalItems] = useState<any[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>(EMPTY_RESOURCE);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const dragIdx = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setLocalItems(serverItems); setIsDirty(false); }, [data]);

  const onDragStart = (i: number) => { dragIdx.current = i; };
  const onDragOver = (e: React.DragEvent, i: number) => { e.preventDefault(); setDragOver(i); };
  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const next = [...localItems];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalItems(next); setIsDirty(true); dragIdx.current = null; setDragOver(null);
  };
  const onDragEnd = () => { dragIdx.current = null; setDragOver(null); };

  const handleSaveOrder = async () => {
    try { await reorderRes.mutateAsync(localItems.map((r: any) => r.id)); setIsDirty(false); toast.success("Order saved"); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleUploadFile = async (file: File, field: "fileUrl" | "previewUrl") => {
    try {
      setUploading(field);
      const { uploadUrl, publicUrl } = await getPresignedUrl.mutateAsync({
        filename: file.name, contentType: file.type,
        bucket: "resources", pathPrefix: "episode-resources",
      });
      const put = await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
      if (!put.ok) throw new Error(`Upload failed (HTTP ${put.status}) — the file was not stored; please try again`);
      // Auto-pick the type for media uploads so the course page renders them inline
      const mediaType = ["image", "video", "audio"].find(t => file.type.startsWith(`${t}/`));
      setForm((f: any) => ({ ...f, [field]: publicUrl, ...(field === "fileUrl" && mediaType ? { fileType: mediaType } : {}) }));
      toast.success("Uploaded");
    } catch (e: any) { toast.error(e.message || "Upload failed"); }
    finally { setUploading(null); }
  };

  const isLink = form.fileType === "link";
  // Crossing between a link and a file clears the address.
  const handleTypeChange = (fileType: string) => setForm((f: any) =>
    (fileType === "link") === (f.fileType === "link") ? { ...f, fileType } : { ...f, fileType, fileUrl: "", previewUrl: "" });

  const openCreate = () => { setForm(EMPTY_RESOURCE); setEditing(null); setShowForm(true); };
  const openEdit = (r: any) => { setForm({ title: r.title, fileUrl: r.fileUrl || "", previewUrl: r.previewUrl || "", fileType: r.fileType || "pdf", description: r.description || "", isVisible: r.isVisible ?? true }); setEditing(r); setShowForm(true); };

  const handleSave = async () => {
    if (!form.title.trim()) { toast.error("Title required"); return; }
    if (!form.fileUrl.trim()) { toast.error(isLink ? "Link URL required" : "File URL required"); return; }
    const payload = isLink ? { ...form, fileUrl: normalizeLink(form.fileUrl), previewUrl: "" } : form;
    if (isLink && !isWebLink(payload.fileUrl)) { toast.error("Enter a valid link, e.g. https://example.com"); return; }
    // A pasted local path (file:///C:/...) only opens on this computer — members get a dead link.
    const isWebUrl = (v: string) => { try { return ["http:", "https:"].includes(new URL(v.trim()).protocol); } catch { return false; } };
    if (!isWebUrl(payload.fileUrl)) { toast.error("File URL must be an https:// link. Use the upload button to upload the file; a local file path can't be opened by members."); return; }
    if (payload.previewUrl?.trim() && !isWebUrl(payload.previewUrl)) { toast.error("Preview Image URL must be an https:// link, or left empty."); return; }
    try {
      if (editing) { await updateRes.mutateAsync({ id: editing.id, data: payload }); toast.success("Resource updated"); }
      else { await createRes.mutateAsync(payload); toast.success("Resource created"); }
      setShowForm(false);
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleDelete = async (id: string) => {
    try { await deleteRes.mutateAsync(id); toast.success("Deleted"); setDeleting(null); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  return (
    <div className="fixed inset-0 bg-black/80 z-[400] flex items-center justify-center p-4" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="relative bg-[#141414] border border-[#2a2a2a] w-full max-w-lg rounded-xl shadow-2xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a] shrink-0">
          <div className="flex items-center gap-2">
            <FileText size={14} className="text-blue-400" />
            <p className="text-[12px] font-bold text-[#f0f0f0] font-rajdhani uppercase tracking-widest">Resources — {episode.title}</p>
          </div>
          <button onClick={onClose} className="text-[#666] hover:text-white transition-colors"><X size={16} /></button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {/* Toolbar */}
          <div className="flex items-center justify-between">
            {isDirty ? (
              <button onClick={handleSaveOrder} disabled={reorderRes.isPending}
                className="flex items-center gap-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-all disabled:opacity-60">
                {reorderRes.isPending ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />} Save Order
              </button>
            ) : <div />}
            <button onClick={openCreate}
              className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-all">
              <Plus size={10} /> Add Resource
            </button>
          </div>

          {/* List */}
          {isLoading ? (
            <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-[#dc2626]" /></div>
          ) : localItems.length === 0 && !showForm ? (
            <div className="text-center py-8 space-y-1">
              <FileText size={24} className="mx-auto text-[#444]" />
              <p className="text-[11px] text-[#555] font-rajdhani uppercase font-bold">No resources yet</p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {localItems.map((r: any, i: number) => (
                <div key={r.id}
                  draggable onDragStart={() => onDragStart(i)} onDragOver={e => onDragOver(e, i)} onDrop={e => onDrop(e, i)} onDragEnd={onDragEnd}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-all cursor-move ${dragOver === i ? "border-blue-500/50 bg-blue-500/5" : "bg-[#1a1a1a] border-[#2a2a2a]"}`}>
                  <GripVertical size={12} className="text-[#444] shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[12px] font-medium text-[#f0f0f0] truncate">{r.title}</p>
                    <p className="text-[10px] text-[#666] uppercase font-rajdhani">{r.fileType}</p>
                    {r.fileType === "link" && (
                      <a href={r.fileUrl} target="_blank" rel="noopener noreferrer" className="block text-[10px] text-sky-400 truncate hover:underline">{r.fileUrl}</a>
                    )}
                  </div>
                  {!r.isVisible && <EyeOff size={11} className="text-[#555] shrink-0" />}
                  {deleting === r.id ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button onClick={() => handleDelete(r.id)} className="text-[10px] text-red-400 font-rajdhani font-bold uppercase hover:text-red-300">Confirm</button>
                      <button onClick={() => setDeleting(null)} className="text-[10px] text-[#666] font-rajdhani font-bold uppercase hover:text-white">Cancel</button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 shrink-0">
                      <button onClick={() => openEdit(r)} className="p-1 text-[#777] hover:text-green-400 rounded"><Pencil size={11} /></button>
                      <button onClick={() => setDeleting(r.id)} className="p-1 text-[#777] hover:text-red-400 rounded"><Trash2 size={11} /></button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Form */}
          {showForm && (
            <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-3 space-y-2.5">
              <p className="text-[10px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">{editing ? "Edit Resource" : "New Resource"}</p>
              <div>
                <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Title *</label>
                <input value={form.title} onChange={e => setForm((f: any) => ({ ...f, title: e.target.value }))} placeholder="Resource title"
                  className="w-full bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Type</label>
                <select value={form.fileType} onChange={e => handleTypeChange(e.target.value)}
                  className="w-full bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]">
                  {FILE_TYPES.map(t => <option key={t} value={t}>{t.toUpperCase()}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">{isLink ? "Link URL *" : "File URL *"}</label>
                <div className="flex gap-2">
                  <input value={form.fileUrl} onChange={e => setForm((f: any) => ({ ...f, fileUrl: e.target.value }))} placeholder={isLink ? "https://example.com" : "https://... or upload"}
                    className="flex-1 bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
                  {!isLink && <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploading === "fileUrl"}
                    className="flex items-center gap-1 bg-[#2a2a2a] hover:bg-[#333] border border-[#333] text-[#a0a0a0] px-2 py-1.5 rounded text-[10px] font-rajdhani font-bold uppercase transition-all disabled:opacity-50">
                    {uploading === "fileUrl" ? <Loader2 size={10} className="animate-spin" /> : <Upload size={10} />}
                  </button>}
                  <input ref={fileInputRef} type="file" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; if (f) handleUploadFile(f, "fileUrl"); e.target.value = ""; }} />
                </div>
              </div>
              {!isLink && <div>
                <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Preview Image URL</label>
                <div className="flex gap-2">
                  <input value={form.previewUrl} onChange={e => setForm((f: any) => ({ ...f, previewUrl: e.target.value }))} placeholder="https://... (optional)"
                    className="flex-1 bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
                  <button type="button" onClick={() => previewInputRef.current?.click()} disabled={uploading === "previewUrl"}
                    className="flex items-center gap-1 bg-[#2a2a2a] hover:bg-[#333] border border-[#333] text-[#a0a0a0] px-2 py-1.5 rounded text-[10px] font-rajdhani font-bold uppercase transition-all disabled:opacity-50">
                    {uploading === "previewUrl" ? <Loader2 size={10} className="animate-spin" /> : <ImageIcon size={10} />}
                  </button>
                  <input ref={previewInputRef} type="file" accept="image/*" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; if (f) handleUploadFile(f, "previewUrl"); e.target.value = ""; }} />
                </div>
              </div>}
              <div>
                <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Description</label>
                <textarea value={form.description} onChange={e => setForm((f: any) => ({ ...f, description: e.target.value }))} rows={2} placeholder="Optional description"
                  className="w-full bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626] resize-none" />
              </div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="res-visible" checked={form.isVisible} onChange={e => setForm((f: any) => ({ ...f, isVisible: e.target.checked }))} className="accent-red-600" />
                <label htmlFor="res-visible" className="text-[11px] text-[#a0a0a0] font-rajdhani">Visible to members</label>
              </div>
              <div className="flex gap-2 pt-1">
                <button onClick={handleSave} disabled={createRes.isPending || updateRes.isPending}
                  className="flex items-center gap-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-all disabled:opacity-60">
                  {(createRes.isPending || updateRes.isPending) ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />}
                  {editing ? "Update" : "Create"}
                </button>
                <button onClick={() => { setShowForm(false); setEditing(null); }} className="text-[10px] text-[#666] font-rajdhani font-bold uppercase tracking-widest hover:text-white transition-colors px-2">Cancel</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Episode Tasks Modal ────────────────────────────────────────────────

function TaskSubmissionsPanel({ episodeId, taskId }: { episodeId: string; taskId: string }) {
  const { data, isLoading, refetch } = useListEpisodeTaskSubmissions(episodeId, taskId);
  const review = useReviewEpisodeTaskSubmission(episodeId, taskId);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");

  const submissions: any[] = (data as any)?.data ?? [];

  const handleApprove = async (id: string) => {
    try { await review.mutateAsync({ id, status: "approved" }); toast.success("Approved"); refetch(); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleReject = async (id: string) => {
    try {
      await review.mutateAsync({ id, status: "rejected", feedback: feedback.trim() || undefined });
      toast.success("Rejected"); setRejectingId(null); setFeedback(""); refetch();
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const statusBadge = (s: string) => ({
    approved: <span className="text-[9px] font-bold uppercase font-rajdhani px-1.5 py-0.5 rounded-full bg-green-500/20 text-green-400 border border-green-500/30">Approved</span>,
    rejected: <span className="text-[9px] font-bold uppercase font-rajdhani px-1.5 py-0.5 rounded-full bg-red-500/20 text-red-400 border border-red-500/30">Rejected</span>,
    pending: <span className="text-[9px] font-bold uppercase font-rajdhani px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30">Pending</span>,
  } as any)[s] ?? null;

  if (isLoading) return <div className="flex justify-center py-4"><Loader2 size={14} className="animate-spin text-[#dc2626]" /></div>;
  if (!submissions.length) return <p className="py-3 text-center text-[11px] text-[#555] font-rajdhani uppercase font-bold">No submissions yet</p>;

  return (
    <div className="space-y-2">
      {submissions.map((sub: any) => (
        <div key={sub.id} className="bg-[#1e1e1e] border border-[#2a2a2a] rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-full bg-[#333] flex items-center justify-center text-[9px] font-bold text-[#a0a0a0] shrink-0">
                {(sub.member?.firstName?.[0] ?? "?").toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-[#f0f0f0] truncate">{sub.member ? `${sub.member.firstName} ${sub.member.lastName ?? ""}`.trim() : "Unknown"}</p>
                <p className="text-[9px] text-[#555]">{new Date(sub.createdAt).toLocaleDateString()}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {statusBadge(sub.status)}
              {sub.proofType && (
                <span className={`text-[9px] font-bold font-rajdhani uppercase px-1.5 py-0.5 rounded border ${PROOF_BADGE[sub.proofType] ?? "bg-[#333] text-[#888] border-[#444]"}`}>{sub.proofType}</span>
              )}
            </div>
          </div>
          {sub.responseValue && <p className="text-[11px] text-[#a0a0a0] bg-[#141414] rounded p-2 italic">"{sub.responseValue}"</p>}
          <TaskProofItems items={proofItemsOf(sub)} compact />
          {sub.feedback && <p className="text-[10px] text-[#777] italic">Note: "{sub.feedback}"</p>}
          {sub.status === "pending" && (
            rejectingId === sub.id ? (
              <div className="space-y-1.5 pt-1.5 border-t border-[#2a2a2a]">
                <textarea value={feedback} onChange={e => setFeedback(e.target.value)} rows={2} placeholder="Rejection reason (optional)"
                  className="w-full bg-[#141414] border border-[#333] rounded px-2 py-1.5 text-[11px] text-white outline-none focus:border-red-500 resize-none" />
                <div className="flex gap-2">
                  <button onClick={() => handleReject(sub.id)} disabled={review.isPending}
                    className="text-[10px] bg-red-600 hover:bg-red-700 text-white font-rajdhani font-bold uppercase tracking-widest px-2.5 py-1 rounded disabled:opacity-60">
                    Confirm Reject
                  </button>
                  <button onClick={() => { setRejectingId(null); setFeedback(""); }} className="text-[10px] text-[#666] font-rajdhani font-bold uppercase hover:text-white transition-colors">Cancel</button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2 pt-1.5 border-t border-[#2a2a2a]">
                <button onClick={() => handleApprove(sub.id)} disabled={review.isPending}
                  className="flex items-center gap-1 text-[10px] bg-green-700/30 hover:bg-green-700/50 text-green-400 font-rajdhani font-bold uppercase tracking-widest px-2.5 py-1 rounded border border-green-700/30 disabled:opacity-60">
                  <CheckCircle2 size={10} /> Approve
                </button>
                <button onClick={() => setRejectingId(sub.id)}
                  className="flex items-center gap-1 text-[10px] bg-red-700/20 hover:bg-red-700/40 text-red-400 font-rajdhani font-bold uppercase tracking-widest px-2.5 py-1 rounded border border-red-700/30">
                  <X size={10} /> Reject
                </button>
              </div>
            )
          )}
        </div>
      ))}
    </div>
  );
}

function EpisodeTasksModal({ episode, onClose }: { episode: any; onClose: () => void }) {
  const { data, isLoading } = useListEpisodeTasks(episode.id);
  const createTask = useCreateEpisodeTask(episode.id);
  const updateTask = useUpdateEpisodeTask(episode.id);
  const deleteTask = useDeleteEpisodeTask(episode.id);
  const reorderTask = useReorderEpisodeTasks(episode.id);

  const serverItems: any[] = (data as any)?.data || [];
  const [localItems, setLocalItems] = useState<any[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [activeTab, setActiveTab] = useState<"tasks" | "submissions">("tasks");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>(EMPTY_TASK_FORM);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [selectedSubmissionTaskId, setSelectedSubmissionTaskId] = useState<string>("");
  const dragIdx = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  useEffect(() => { setLocalItems(serverItems); setIsDirty(false); }, [data]);

  const onDragStart = (i: number) => { dragIdx.current = i; };
  const onDragOver = (e: React.DragEvent, i: number) => { e.preventDefault(); setDragOver(i); };
  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const next = [...localItems];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved); setLocalItems(next); setIsDirty(true); dragIdx.current = null; setDragOver(null);
  };
  const onDragEnd = () => { dragIdx.current = null; setDragOver(null); };

  const handleSaveOrder = async () => {
    try { await reorderTask.mutateAsync(localItems.map((t: any) => t.id)); setIsDirty(false); toast.success("Order saved"); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const fillForm = (t: any) => ({
    title: t.title, description: t.description || "", deliverables: t.deliverables || "",
    contentUrl: t.contentUrl || "", basePoints: t.basePoints ?? 100, bonusPoints: t.bonusPoints ?? 0,
    proofType: t.proofType || "text", estimatedMinutes: t.estimatedMinutes ?? 15,
    timerSeconds: t.timerSeconds != null ? String(t.timerSeconds) : "",
    isActive: t.isActive ?? true, isRequired: t.isRequired ?? true,
    isMilestone: t.isMilestone ?? false, milestoneLabel: t.milestoneLabel || "",
    completionMode: t.completionMode === "SELF_ASSESSMENT" ? "SELF_ASSESSMENT" : "ADMIN_CHECK",
  });

  const openCreate = () => { setForm(EMPTY_TASK_FORM); setEditing(null); setShowForm(true); };
  const openEdit = (t: any) => { setForm(fillForm(t)); setEditing(t); setShowForm(true); };
  const openDuplicate = (t: any) => { setForm({ ...fillForm(t), title: `${t.title} (copy)` }); setEditing(null); setShowForm(true); };

  const handleSave = async () => {
    if (!form.title.trim()) { toast.error("Title required"); return; }
    try {
      const payload = {
        ...form,
        basePoints: Number(form.basePoints),
        bonusPoints: Number(form.bonusPoints || 0),
        estimatedMinutes: Number(form.estimatedMinutes),
        timerSeconds: form.timerSeconds !== "" ? Number(form.timerSeconds) : null,
      };
      if (editing) { await updateTask.mutateAsync({ id: editing.id, data: payload }); toast.success("Task updated"); }
      else { await createTask.mutateAsync(payload); toast.success("Task created"); }
      setShowForm(false); setEditing(null);
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleDelete = async (id: string) => {
    try { await deleteTask.mutateAsync(id); toast.success("Deleted"); setDeleting(null); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  return (
    <div className="fixed inset-0 bg-black/80 z-[400] flex items-center justify-center p-4" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="relative bg-[#141414] border border-[#2a2a2a] w-full max-w-2xl rounded-xl shadow-2xl flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#2a2a2a] shrink-0">
          <div className="flex items-center gap-2">
            <ListTodo size={14} className="text-amber-400" />
            <p className="text-[12px] font-bold text-[#f0f0f0] font-rajdhani uppercase tracking-widest">Tasks — {episode.title}</p>
            {localItems.length > 0 && (
              <span className="text-[9px] font-bold font-rajdhani uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">{localItems.length}</span>
            )}
          </div>
          <button onClick={onClose} className="text-[#666] hover:text-white transition-colors"><X size={16} /></button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-5 pt-3 pb-0 shrink-0 border-b border-[#1f1f1f]">
          {(["tasks", "submissions"] as const).map(tab => (
            <button key={tab} onClick={() => { setActiveTab(tab); setShowForm(false); }}
              className={`text-[10px] font-bold font-rajdhani uppercase tracking-widest px-3 py-1.5 transition-colors border-b-2 ${activeTab === tab ? "text-amber-400 border-amber-400" : "text-[#555] border-transparent hover:text-[#888]"}`}>
              {tab}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">

          {/* ── TASKS TAB ─────────────────────────────────────────── */}
          {activeTab === "tasks" && (
            <>
              <div className="flex items-center justify-between">
                <div>
                  {isDirty && (
                    <button onClick={handleSaveOrder} disabled={reorderTask.isPending}
                      className="flex items-center gap-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-all disabled:opacity-60">
                      {reorderTask.isPending ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />} Save Order
                    </button>
                  )}
                </div>
                <button onClick={openCreate}
                  className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-all">
                  <Plus size={10} /> Add Task
                </button>
              </div>

              {isLoading ? (
                <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-[#dc2626]" /></div>
              ) : localItems.length === 0 && !showForm ? (
                <div className="text-center py-8 space-y-1">
                  <ListTodo size={24} className="mx-auto text-[#444]" />
                  <p className="text-[11px] text-[#555] font-rajdhani uppercase font-bold">No tasks yet</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {localItems.map((t: any, i: number) => (
                    <div key={t.id}>
                      <div
                        draggable onDragStart={() => onDragStart(i)} onDragOver={e => onDragOver(e, i)} onDrop={e => onDrop(e, i)} onDragEnd={onDragEnd}
                        className={`rounded-lg border transition-all ${dragOver === i ? "border-amber-500/50 bg-amber-500/5" : "bg-[#1a1a1a] border-[#2a2a2a]"} ${!(t.isActive ?? true) ? "opacity-50" : ""}`}>
                        {/* Main row */}
                        <div className="flex items-start gap-2 px-3 py-2.5">
                          <GripVertical size={14} className="text-[#444] shrink-0 mt-0.5 cursor-move" />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 mb-1">
                              <p className="text-[12px] font-medium text-[#f0f0f0] truncate">{t.title}</p>
                              {t.isMilestone && <Star size={10} className="text-amber-400 shrink-0" />}
                              {!(t.isActive ?? true) && <EyeOff size={10} className="text-[#555] shrink-0" />}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`text-[9px] font-bold font-rajdhani uppercase px-1.5 py-0.5 rounded border ${PROOF_BADGE[t.proofType] ?? "bg-[#333] text-[#888] border-[#444]"}`}>{t.proofType}</span>
                              <span className="text-[9px] text-[#666] font-rajdhani">{t.basePoints} pts</span>
                              {(t.bonusPoints ?? 0) > 0 && <span className="text-[9px] text-amber-400 font-rajdhani">+{t.bonusPoints} bonus</span>}
                              <span className="text-[9px] text-[#555] font-rajdhani">{t.estimatedMinutes} min</span>
                              {t.timerSeconds && <span className="flex items-center gap-0.5 text-[9px] text-orange-400 font-rajdhani"><Clock size={8} />{t.timerSeconds}s</span>}
                              <span className={`text-[9px] font-rajdhani ${(t.isRequired ?? true) ? "text-[#555]" : "text-blue-400"}`}>{(t.isRequired ?? true) ? "Required" : "Optional"}</span>
                              <span className={`text-[9px] font-bold font-rajdhani uppercase px-1.5 py-0.5 rounded border ${COMPLETION_MODE_BADGE[t.completionMode] ?? COMPLETION_MODE_BADGE.ADMIN_CHECK}`}>
                                {COMPLETION_MODE_LABEL[t.completionMode] ?? COMPLETION_MODE_LABEL.ADMIN_CHECK}
                              </span>
                              {t.isMilestone && t.milestoneLabel && <span className="text-[9px] text-amber-400 font-rajdhani">🏆 {t.milestoneLabel}</span>}
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {deleting === t.id ? (
                              <>
                                <button onClick={() => handleDelete(t.id)} className="text-[9px] text-red-400 font-rajdhani font-bold uppercase hover:text-red-300 px-1.5 py-1">✓ Confirm</button>
                                <button onClick={() => setDeleting(null)} className="text-[9px] text-[#666] font-rajdhani font-bold uppercase hover:text-white px-1">Cancel</button>
                              </>
                            ) : (
                              <>
                                <button onClick={() => openEdit(t)} title="Edit" className="p-1.5 text-[#666] hover:text-green-400 rounded transition-colors"><Pencil size={11} /></button>
                                <button onClick={() => openDuplicate(t)} title="Duplicate" className="p-1.5 text-[#666] hover:text-blue-400 rounded transition-colors"><Copy size={11} /></button>
                                <button onClick={() => setDeleting(t.id)} title="Delete" className="p-1.5 text-[#666] hover:text-red-400 rounded transition-colors"><Trash2 size={11} /></button>
                              </>
                            )}
                          </div>
                        </div>
                        {/* Submissions toggle */}
                        <button onClick={() => setExpandedTaskId(prev => prev === t.id ? null : t.id)}
                          className="w-full flex items-center gap-1.5 px-3 py-1.5 border-t border-[#222] text-[10px] text-[#555] hover:text-[#888] font-rajdhani font-bold uppercase tracking-widest transition-colors">
                          <MessageSquare size={9} /> Submissions
                          <ChevronDown size={9} className={`ml-auto transition-transform ${expandedTaskId === t.id ? "rotate-180" : ""}`} />
                        </button>
                      </div>
                      {expandedTaskId === t.id && (
                        <div className="ml-4 mt-1 pl-3 border-l border-[#2a2a2a]">
                          <TaskSubmissionsPanel episodeId={episode.id} taskId={t.id} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Form */}
              {showForm && (
                <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">{editing ? "Edit Task" : "New Task"}</p>
                    <button onClick={() => { setShowForm(false); setEditing(null); }} className="text-[#555] hover:text-white"><X size={13} /></button>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Title *</label>
                    <input value={form.title} onChange={e => setForm((f: any) => ({ ...f, title: e.target.value }))} placeholder="Task title"
                      className="w-full bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Description</label>
                    <textarea value={form.description} onChange={e => setForm((f: any) => ({ ...f, description: e.target.value }))} rows={2} placeholder="What should the member do?"
                      className="w-full bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626] resize-none" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Deliverables</label>
                    <textarea value={form.deliverables} onChange={e => setForm((f: any) => ({ ...f, deliverables: e.target.value }))} rows={2} placeholder="What should they submit? (Expected output)"
                      className="w-full bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626] resize-none" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Content URL</label>
                    <input value={form.contentUrl} onChange={e => setForm((f: any) => ({ ...f, contentUrl: e.target.value }))} placeholder="https://... (optional reference)"
                      className="w-full bg-[#141414] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Proof Type</label>
                      <select value={form.proofType} onChange={e => setForm((f: any) => ({ ...f, proofType: e.target.value }))}
                        className="w-full bg-[#141414] border border-[#333] rounded px-2 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]">
                        {PROOF_TYPES.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Est. Minutes</label>
                      <input type="number" min={1} value={form.estimatedMinutes} onChange={e => setForm((f: any) => ({ ...f, estimatedMinutes: e.target.value }))}
                        className="w-full bg-[#141414] border border-[#333] rounded px-2 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Base Points</label>
                      <input type="number" min={0} value={form.basePoints} onChange={e => setForm((f: any) => ({ ...f, basePoints: e.target.value }))}
                        className="w-full bg-[#141414] border border-[#333] rounded px-2 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Bonus Points</label>
                      <input type="number" min={0} value={form.bonusPoints} onChange={e => setForm((f: any) => ({ ...f, bonusPoints: e.target.value }))}
                        className="w-full bg-[#141414] border border-[#333] rounded px-2 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1 font-rajdhani">Focus Timer (seconds — blank = global default)</label>
                      <input type="number" min={0} value={form.timerSeconds} onChange={e => setForm((f: any) => ({ ...f, timerSeconds: e.target.value }))} placeholder="e.g. 300"
                        className="w-full bg-[#141414] border border-[#333] rounded px-2 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Task Completion Mode</label>
                    <div className="flex gap-3">
                      {(["SELF_ASSESSMENT", "ADMIN_CHECK"] as const).map(mode => (
                        <label key={mode} className="flex items-center gap-2 cursor-pointer flex-1 bg-[#141414] border border-[#333] rounded px-3 py-2 has-[:checked]:border-[#dc2626]">
                          <input type="radio" name="completionMode" checked={form.completionMode === mode}
                            onChange={() => setForm((f: any) => ({ ...f, completionMode: mode }))} className="accent-red-600" />
                          <span className="text-[11px] text-[#a0a0a0] font-rajdhani">{COMPLETION_MODE_LABEL[mode]}</span>
                        </label>
                      ))}
                    </div>
                    <p className="text-[9px] text-[#555] mt-1 font-rajdhani">
                      {form.completionMode === "SELF_ASSESSMENT"
                        ? "Member's submission is instantly marked complete — no admin review needed."
                        : "Member's submission is held as Pending until an admin approves it."}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={form.isActive} onChange={e => setForm((f: any) => ({ ...f, isActive: e.target.checked }))} className="accent-red-600" />
                      <span className="text-[11px] text-[#a0a0a0] font-rajdhani">Active (visible)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={form.isRequired} onChange={e => setForm((f: any) => ({ ...f, isRequired: e.target.checked }))} className="accent-red-600" />
                      <span className="text-[11px] text-[#a0a0a0] font-rajdhani">Required</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer col-span-2">
                      <input type="checkbox" checked={form.isMilestone} onChange={e => setForm((f: any) => ({ ...f, isMilestone: e.target.checked }))} className="accent-amber-500" />
                      <span className="text-[11px] text-[#a0a0a0] font-rajdhani">Mark as Milestone</span>
                    </label>
                  </div>
                  {form.isMilestone && (
                    <div>
                      <label className="block text-[10px] font-bold text-amber-500/80 uppercase tracking-widest mb-1 font-rajdhani">Milestone Label</label>
                      <input value={form.milestoneLabel} onChange={e => setForm((f: any) => ({ ...f, milestoneLabel: e.target.value }))} placeholder="e.g. First Submission!"
                        className="w-full bg-[#141414] border border-amber-500/30 rounded px-3 py-2 text-[12px] text-white outline-none focus:border-amber-500" />
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button onClick={handleSave} disabled={createTask.isPending || updateTask.isPending}
                      className="flex items-center gap-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[10px] font-rajdhani font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-all disabled:opacity-60">
                      {(createTask.isPending || updateTask.isPending) ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />}
                      {editing ? "Update" : "Create"}
                    </button>
                    <button onClick={() => { setShowForm(false); setEditing(null); }} className="text-[10px] text-[#666] font-rajdhani font-bold uppercase tracking-widest hover:text-white transition-colors px-2">Cancel</button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* ── SUBMISSIONS TAB ────────────────────────────────────── */}
          {activeTab === "submissions" && (
            <>
              {localItems.length === 0 ? (
                <div className="text-center py-8 text-[11px] text-[#555] font-rajdhani uppercase font-bold">No tasks yet — add tasks first</div>
              ) : (
                <>
                  <div>
                    <label className="block text-[10px] font-bold text-[#888] uppercase tracking-widest mb-1.5 font-rajdhani">Select Task to Review</label>
                    <select value={selectedSubmissionTaskId} onChange={e => setSelectedSubmissionTaskId(e.target.value)}
                      className="w-full bg-[#1a1a1a] border border-[#333] rounded px-3 py-2 text-[12px] text-white outline-none focus:border-[#dc2626]">
                      <option value="">— choose a task —</option>
                      {localItems.map((t: any) => <option key={t.id} value={t.id}>{t.title}</option>)}
                    </select>
                  </div>
                  {selectedSubmissionTaskId && (
                    <TaskSubmissionsPanel episodeId={episode.id} taskId={selectedSubmissionTaskId} />
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Leaderboard tab (9.3) ──────────────────────────────────────────────
function LeaderboardTab({ course }: { course: any }) {
  const { data, isLoading } = useCourseLeaderboardAdmin(course.id, 20);
  const rows: any[] = (data as any)?.data || [];

  const medalColor = (rank: number) => {
    if (rank === 1) return "text-yellow-400";
    if (rank === 2) return "text-slate-300";
    if (rank === 3) return "text-amber-600";
    return "text-[#555]";
  };

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 size={24} className="animate-spin text-[#dc2626]" /></div>;

  return (
    <div className="p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold text-[#888] uppercase tracking-widest font-rajdhani">Top XP Earners</p>
        <span className="text-[10px] text-[#555] font-rajdhani">Top {rows.length}</span>
      </div>

      {rows.length === 0 ? (
        <div className="text-center py-12 space-y-2">
          <Trophy size={28} className="mx-auto text-[#666]" />
          <p className="text-[#888] font-rajdhani font-bold uppercase tracking-widest text-xs">No XP data yet</p>
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row: any) => (
            <div key={row.memberId}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border transition-colors
                ${row.rank <= 3 ? "bg-yellow-500/5 border-yellow-500/15" : "bg-[#1a1a1a] border-[#222]"}`}>
              <span className={`text-[13px] font-bold font-rajdhani w-5 text-center shrink-0 ${medalColor(row.rank)}`}>
                {row.rank <= 3 ? ["🥇", "🥈", "🥉"][row.rank - 1] : `#${row.rank}`}
              </span>
              {row.member?.profilePhotoUrl ? (
                <img src={row.member.profilePhotoUrl} alt="" className="w-7 h-7 rounded-full object-cover border border-[#333] shrink-0" />
              ) : (
                <div className="w-7 h-7 rounded-full bg-[#2a2a2a] flex items-center justify-center shrink-0">
                  <Users size={12} className="text-[#666]" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-[12px] font-medium text-[#f0f0f0] truncate">
                  {row.member?.firstName} {row.member?.lastName}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[10px] text-[#666] uppercase font-rajdhani">XP</p>
                <p className="text-[13px] font-bold text-[#dc2626] font-rajdhani">{(row.totalXp ?? 0).toLocaleString()}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Episode Feedback Modal ─────────────────────────────────────────────
function EpisodeFeedbackModal({ episode, onClose }: { episode: any; onClose: () => void }) {
  const { data, isLoading } = useVideoFeedbackQuestions(episode.id, 'course');
  const { data: responsesData } = useVideoFeedbackResponses(episode.id, 'course');
  const create = useCreateVideoFeedbackQuestion(episode.id, 'course');
  const update = useUpdateVideoFeedbackQuestion(episode.id, 'course');
  const remove = useDeleteVideoFeedbackQuestion(episode.id, 'course');
  const reorder = useReorderVideoFeedbackQuestions(episode.id, 'course');
  const feedbackDragIdx = useRef<number | null>(null);
  const [feedbackDragOver, setFeedbackDragOver] = useState<number | null>(null);
  const [localItems, setLocalItems] = useState<any[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ questionText: '', questionType: 'rating' });
  const [editId, setEditId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'feedback' | 'questions' | 'analytics'>('feedback');

  // User-submitted free-text feedback for this exact episode (CourseEpisodeFeedback,
  // filtered by episodeId — never falls back to course-level). Distinct from the
  // "Questions"/"Analytics" tabs above, which manage/aggregate the separate
  // admin-authored rating-survey (video_feedback_questions/_responses).
  const { data: userFeedbackData, isLoading: userFeedbackLoading, isError: userFeedbackError } =
    useListCourseEpisodeFeedback({ episodeId: episode.id, limit: 100 });
  const userFeedback: any[] = (userFeedbackData as any)?.data ?? [];
  const updateFeedbackStatus = useUpdateCourseEpisodeFeedbackStatus();

  const serverItems: any[] = (data as any)?.data || [];
  const responses: any[] = (responsesData as any)?.data || [];

  useEffect(() => { setLocalItems(serverItems); setIsDirty(false); }, [data]);

  const openCreate = () => { setForm({ questionText: '', questionType: 'rating' }); setEditId(null); setShowForm(true); };
  const openEdit = (q: any) => { setForm({ questionText: q.questionText, questionType: q.questionType }); setEditId(q.id); setShowForm(true); };

  const handleSave = async () => {
    if (!form.questionText.trim()) return;
    if (editId) {
      await update.mutateAsync({ questionId: editId, questionText: form.questionText, questionType: form.questionType });
    } else {
      await create.mutateAsync({ questionText: form.questionText, questionType: form.questionType, sortOrder: localItems.length });
    }
    setShowForm(false);
  };

  const handleDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = feedbackDragIdx.current;
    if (from === null || from === dropIdx) { setFeedbackDragOver(null); return; }
    const next = [...localItems];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalItems(next);
    setIsDirty(true);
    feedbackDragIdx.current = null;
    setFeedbackDragOver(null);
  };

  const handleSaveOrder = async () => {
    await reorder.mutateAsync(localItems.map((i: any) => i.id));
    setIsDirty(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div className="bg-[#141414] border border-[#2a2a2a] rounded-xl w-full max-w-xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a2a2a]">
          <div>
            <h3 className="text-[13px] font-bold text-[#f0f0f0] font-rajdhani uppercase tracking-wider flex items-center gap-2">
              <MessageSquare size={14} className="text-purple-400" />
              Episode Feedback
            </h3>
            <p className="text-[11px] text-[#666] mt-0.5 truncate max-w-xs">{episode.title}</p>
          </div>
          <div className="flex items-center gap-2">
            {isDirty && (
              <button onClick={handleSaveOrder} disabled={reorder.isPending} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[11px] font-bold rounded-lg font-rajdhani uppercase tracking-wide transition-colors">
                <Save size={11} />{reorder.isPending ? 'Saving…' : 'Save Order'}
              </button>
            )}
            <button onClick={onClose} className="p-1.5 text-[#666] hover:text-white rounded transition-colors"><X size={16} /></button>
          </div>
        </div>

        <div className="flex gap-1 px-5 pt-3">
          {(['feedback', 'questions', 'analytics'] as const).map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)} className={`px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide font-rajdhani rounded-lg transition-colors ${activeTab === tab ? 'bg-[#dc2626] text-white' : 'text-[#666] hover:text-[#f0f0f0]'}`}>
              {tab === 'feedback' ? 'User Feedback' : tab === 'questions' ? 'Questions' : 'Analytics'}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2">
          {activeTab === 'feedback' && (
            <>
              {userFeedbackLoading ? (
                <div className="flex justify-center py-6"><Loader2 size={18} className="animate-spin text-[#dc2626]" /></div>
              ) : userFeedbackError ? (
                <p className="text-[12px] text-[#dc2626] text-center py-6">Unable to load episode feedback. Please try again.</p>
              ) : userFeedback.length === 0 ? (
                <p className="text-[12px] text-[#555] text-center py-6">No feedback received for this episode yet.</p>
              ) : (
                userFeedback.map((f: any) => (
                  <div key={f.id} className="p-3 border border-[#2a2a2a] bg-[#1a1a1a] rounded-lg space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[12px] font-bold text-[#f0f0f0]">
                        {f.member?.firstName} {f.member?.lastName ?? ''}
                      </p>
                      {f.status === 'new' ? (
                        <button
                          onClick={() => updateFeedbackStatus.mutate({ id: f.id, status: 'reviewed' })}
                          disabled={updateFeedbackStatus.isPending}
                          className="text-[10px] font-bold uppercase tracking-wide text-[#dc2626] hover:text-red-400 disabled:opacity-40 transition-colors shrink-0"
                        >
                          Mark Reviewed
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-green-400 shrink-0">
                          <CheckCircle2 size={10} /> Reviewed
                        </span>
                      )}
                    </div>
                    {/* Structured rating + liked badges */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {f.rating != null && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-yellow-400 bg-yellow-400/10 px-2 py-0.5 rounded-full">
                          <Star size={10} fill="currentColor" />{f.rating}/10
                        </span>
                      )}
                      {f.liked === true && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-green-400 bg-green-400/10 px-2 py-0.5 rounded-full">
                          <ThumbsUp size={10} /> Liked
                        </span>
                      )}
                      {f.liked === false && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-400 bg-red-400/10 px-2 py-0.5 rounded-full">
                          <ThumbsUp size={10} className="rotate-180" /> Disliked
                        </span>
                      )}
                    </div>
                    {f.feedback?.trim() && (
                      <p className="text-[12px] text-[#a0a0a0] whitespace-pre-wrap leading-relaxed">{f.feedback}</p>
                    )}
                    <p className="text-[10px] text-[#555]">{format(new Date(f.submittedAt), 'dd MMM yyyy, HH:mm')}</p>
                  </div>
                ))
              )}
            </>
          )}

          {activeTab === 'questions' && (
            <>
              {isLoading ? (
                <div className="flex justify-center py-6"><Loader2 size={18} className="animate-spin text-[#dc2626]" /></div>
              ) : (
                localItems.map((q: any, idx: number) => (
                  <div
                    key={q.id}
                    draggable
                    onDragStart={() => { feedbackDragIdx.current = idx; }}
                    onDragOver={e => { e.preventDefault(); setFeedbackDragOver(idx); }}
                    onDrop={e => handleDrop(e, idx)}
                    onDragLeave={() => setFeedbackDragOver(null)}
                    className={`flex items-start gap-2 p-3 rounded-lg border transition-colors ${feedbackDragOver === idx ? 'border-[#dc2626] bg-[#1a0000]' : 'border-[#2a2a2a] bg-[#1a1a1a]'}`}
                  >
                    <GripVertical size={13} className="text-[#444] shrink-0 mt-0.5 cursor-grab" />
                    <div className="flex-1 min-w-0">
                      <p className="text-[12px] text-[#f0f0f0]">{q.questionText}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${q.questionType === 'rating' ? 'bg-amber-500/15 text-amber-400' : 'bg-green-500/15 text-green-400'}`}>
                          {q.questionType === 'rating' ? <Star size={9} /> : <ThumbsUp size={9} />}
                          {q.questionType === 'rating' ? 'Rating 1–10' : 'Yes / No'}
                        </span>
                        {!q.isActive && <span className="text-[10px] text-[#666] italic">inactive</span>}
                        <span className="text-[10px] text-[#555]">{q.responseCount ?? 0} responses</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button onClick={() => update.mutateAsync({ questionId: q.id, isActive: !q.isActive })} title={q.isActive ? 'Deactivate' : 'Activate'} className="p-1 text-[#666] hover:text-amber-400 rounded transition-colors">
                        {q.isActive ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <button onClick={() => openEdit(q)} className="p-1 text-[#666] hover:text-green-400 rounded transition-colors"><Pencil size={12} /></button>
                      <button onClick={() => remove.mutateAsync(q.id)} className="p-1 text-[#666] hover:text-red-400 rounded transition-colors"><Trash2 size={12} /></button>
                    </div>
                  </div>
                ))
              )}

              {showForm ? (
                <div className="p-3 border border-[#333] bg-[#1a1a1a] rounded-lg space-y-3">
                  <textarea
                    value={form.questionText}
                    onChange={e => setForm(f => ({ ...f, questionText: e.target.value }))}
                    placeholder="Question text…"
                    rows={2}
                    className="w-full bg-[#111] border border-[#2a2a2a] rounded-lg px-3 py-2 text-[12px] text-white resize-none outline-none focus:border-[#dc2626]"
                  />
                  <div className="flex gap-2">
                    <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer text-[11px] font-bold transition-colors ${form.questionType === 'rating' ? 'border-amber-500 bg-amber-500/10 text-amber-400' : 'border-[#333] text-[#666] hover:border-[#555]'}`}>
                      <input type="radio" className="sr-only" checked={form.questionType === 'rating'} onChange={() => setForm(f => ({ ...f, questionType: 'rating' }))} />
                      <Star size={11} /> Rating (1–10)
                    </label>
                    <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer text-[11px] font-bold transition-colors ${form.questionType === 'yes_no' ? 'border-green-500 bg-green-500/10 text-green-400' : 'border-[#333] text-[#666] hover:border-[#555]'}`}>
                      <input type="radio" className="sr-only" checked={form.questionType === 'yes_no'} onChange={() => setForm(f => ({ ...f, questionType: 'yes_no' }))} />
                      <ThumbsUp size={11} /> Yes / No
                    </label>
                  </div>
                  <div className="flex gap-2 justify-end">
                    <button onClick={() => setShowForm(false)} className="px-3 py-1.5 text-[11px] text-[#666] hover:text-white rounded-lg transition-colors">Cancel</button>
                    <button onClick={handleSave} disabled={create.isPending || update.isPending || !form.questionText.trim()} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[11px] font-bold rounded-lg font-rajdhani uppercase tracking-wide transition-colors disabled:opacity-50">
                      {(create.isPending || update.isPending) ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
                      {editId ? 'Update' : 'Add'}
                    </button>
                  </div>
                </div>
              ) : (
                <button onClick={openCreate} className="flex items-center gap-1.5 w-full px-3 py-2 border border-dashed border-[#333] hover:border-[#dc2626] text-[#666] hover:text-[#dc2626] rounded-lg text-[11px] transition-colors">
                  <Plus size={12} /> Add question
                </button>
              )}
            </>
          )}

          {activeTab === 'analytics' && (
            <div className="space-y-3">
              {responses.length === 0 ? (
                <p className="text-[12px] text-[#555] text-center py-6">No responses yet.</p>
              ) : responses.map((r: any) => (
                <div key={r.questionId} className="p-3 border border-[#2a2a2a] bg-[#1a1a1a] rounded-lg">
                  <p className="text-[11px] text-[#a0a0a0] mb-2">{r.questionText}</p>
                  <div className="flex items-center gap-4">
                    {r.questionType === 'rating' ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <Star size={13} className="text-amber-400" />
                          <span className="text-[13px] font-bold text-[#f0f0f0]">{r.avgRating ? Number(r.avgRating).toFixed(1) : '—'}</span>
                          <span className="text-[10px] text-[#555]">avg</span>
                        </div>
                        <span className="text-[11px] text-[#555]">{r.responseCount} responses</span>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center gap-1.5">
                          <ThumbsUp size={12} className="text-green-400" />
                          <span className="text-[12px] font-bold text-[#f0f0f0]">{r.yesCount}</span>
                          <span className="text-[10px] text-[#555]">Yes</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <ThumbsUp size={12} className="text-red-400 rotate-180" />
                          <span className="text-[12px] font-bold text-[#f0f0f0]">{r.noCount}</span>
                          <span className="text-[10px] text-[#555]">No</span>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Course Page FAQ Manager ───────────────────────────────────────────────────

const EMPTY_FAQ = { question: "", answerType: "text" as "text" | "video", answerText: "", answerVideoUrl: "", isActive: true };

function CourseFaqManager() {
  const { data, isLoading } = useListCourseFaqsAdmin();
  const create = useCreateCourseFaq();
  const update = useUpdateCourseFaq();
  const remove = useDeleteCourseFaq();
  const reorder = useReorderCourseFaqs();

  const [localItems, setLocalItems] = useState<any[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FAQ });
  const dragIdx = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  const faqs: any[] = (data as any)?.data ?? [];
  useEffect(() => { setLocalItems(faqs); setIsDirty(false); }, [data]);

  function openCreate() { setForm({ ...EMPTY_FAQ }); setEditId(null); setShowForm(true); }
  function openEdit(faq: any) {
    setForm({ question: faq.question, answerType: faq.answerType, answerText: faq.answerText ?? "", answerVideoUrl: faq.answerVideoUrl ?? "", isActive: faq.isActive });
    setEditId(faq.id); setShowForm(true);
  }

  async function handleSave() {
    if (!form.question.trim()) return;
    try {
      if (editId) {
        await update.mutateAsync({ id: editId, question: form.question.trim(), answerType: form.answerType, answerText: form.answerType === 'text' ? form.answerText : undefined, answerVideoUrl: form.answerType === 'video' ? form.answerVideoUrl : undefined, isActive: form.isActive });
        toast.success("FAQ updated");
      } else {
        await create.mutateAsync({ question: form.question.trim(), answerType: form.answerType, answerText: form.answerType === 'text' ? form.answerText : undefined, answerVideoUrl: form.answerType === 'video' ? form.answerVideoUrl : undefined, isActive: form.isActive });
        toast.success("FAQ created");
      }
      setShowForm(false); setEditId(null); setForm({ ...EMPTY_FAQ });
    } catch { toast.error("Failed to save FAQ"); }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this FAQ?")) return;
    await remove.mutateAsync(id).catch(() => toast.error("Delete failed"));
    toast.success("Deleted");
  }

  const onDragStart = (i: number) => { dragIdx.current = i; };
  const onDragOver = (e: React.DragEvent, i: number) => { e.preventDefault(); setDragOver(i); };
  const onDrop = (e: React.DragEvent, dropIdx: number) => {
    e.preventDefault();
    const from = dragIdx.current;
    if (from === null || from === dropIdx) { setDragOver(null); return; }
    const next = [...localItems];
    const [moved] = next.splice(from, 1);
    next.splice(dropIdx, 0, moved);
    setLocalItems(next); setIsDirty(true); dragIdx.current = null; setDragOver(null);
  };

  async function handleSaveOrder() {
    await reorder.mutateAsync(localItems.map(f => f.id));
    setIsDirty(false); toast.success("Order saved");
  }

  return (
    <div className="bg-[#181818] border border-[#2a2a2a] rounded-2xl overflow-hidden">
      <div className="flex items-center justify-between px-6 py-4 border-b border-[#2a2a2a]">
        <div className="flex items-center gap-2">
          <HelpCircle size={16} className="text-[#dc2626]" />
          <span className="font-rajdhani text-[11px] font-bold uppercase tracking-widest text-[#606060]">Course Page FAQ</span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#2a2a2a] text-[#a0a0a0]">{faqs.length}</span>
        </div>
        <div className="flex items-center gap-2">
          {isDirty && (
            <button onClick={handleSaveOrder} disabled={reorder.isPending} className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white text-[11px] font-bold rounded-lg font-rajdhani uppercase tracking-wide transition-colors disabled:opacity-50">
              {reorder.isPending ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />} Save Order
            </button>
          )}
          {!showForm && (
            <button onClick={openCreate} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[11px] font-bold rounded-lg font-rajdhani uppercase tracking-wide transition-colors">
              <Plus size={11} /> Add FAQ
            </button>
          )}
        </div>
      </div>

      <div className="p-4 space-y-2">
        {showForm && (
          <div className="border border-[#333] bg-[#141414] rounded-xl p-4 space-y-3 mb-2">
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani">{editId ? "Edit FAQ" : "New FAQ"}</p>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani block mb-1">Question</label>
              <input value={form.question} onChange={e => setForm(f => ({ ...f, question: e.target.value }))} placeholder="e.g. What courses are included in this program?" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-3 text-white text-sm outline-none focus:border-[#dc2626]" />
            </div>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani block mb-1">Answer Type</label>
              <div className="flex gap-2">
                <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer text-[11px] font-bold transition-colors ${form.answerType === 'text' ? 'border-[#dc2626] bg-red-500/10 text-[#dc2626]' : 'border-[#333] text-[#666] hover:border-[#555]'}`}>
                  <input type="radio" className="sr-only" checked={form.answerType === 'text'} onChange={() => setForm(f => ({ ...f, answerType: 'text' }))} />
                  <Type size={11} /> Text
                </label>
                <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer text-[11px] font-bold transition-colors ${form.answerType === 'video' ? 'border-[#dc2626] bg-red-500/10 text-[#dc2626]' : 'border-[#333] text-[#666] hover:border-[#555]'}`}>
                  <input type="radio" className="sr-only" checked={form.answerType === 'video'} onChange={() => setForm(f => ({ ...f, answerType: 'video' }))} />
                  <Video size={11} /> Video
                </label>
              </div>
            </div>
            {form.answerType === 'text' ? (
              <div>
                <label className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani block mb-1">Answer Text</label>
                <textarea value={form.answerText} onChange={e => setForm(f => ({ ...f, answerText: e.target.value }))} placeholder="Write the answer..." rows={4} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2 text-white text-sm outline-none focus:border-[#dc2626] resize-none" />
              </div>
            ) : (
              <div>
                <label className="text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani block mb-1">Video URL (Bunny iframe embed URL)</label>
                <input value={form.answerVideoUrl} onChange={e => setForm(f => ({ ...f, answerVideoUrl: e.target.value }))} placeholder="https://iframe.mediadelivery.net/embed/..." className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-3 text-white text-sm outline-none focus:border-[#dc2626]" />
              </div>
            )}
            <div className="flex items-center gap-2">
              <input type="checkbox" id="faq-active" checked={form.isActive} onChange={e => setForm(f => ({ ...f, isActive: e.target.checked }))} className="accent-[#dc2626]" />
              <label htmlFor="faq-active" className="text-[11px] text-[#a0a0a0]">Active (visible to members)</label>
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => { setShowForm(false); setEditId(null); }} className="px-3 py-1.5 text-[11px] text-[#666] hover:text-white rounded-lg transition-colors">Cancel</button>
              <button onClick={handleSave} disabled={create.isPending || update.isPending || !form.question.trim()} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#dc2626] hover:bg-red-700 text-white text-[11px] font-bold rounded-lg font-rajdhani uppercase tracking-wide transition-colors disabled:opacity-50">
                {(create.isPending || update.isPending) ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
                {editId ? "Update" : "Add"}
              </button>
            </div>
          </div>
        )}

        {isLoading && <p className="text-[12px] text-[#555] text-center py-6">Loading...</p>}
        {!isLoading && localItems.length === 0 && !showForm && (
          <p className="text-[12px] text-[#555] text-center py-6">No FAQs yet. Click "Add FAQ" to create the first one.</p>
        )}

        {localItems.map((faq, i) => (
          <div key={faq.id} draggable onDragStart={() => onDragStart(i)} onDragOver={e => onDragOver(e, i)} onDrop={e => onDrop(e, i)} onDragLeave={() => setDragOver(null)}
            className={`flex items-start gap-3 p-3 rounded-xl border transition-colors ${dragOver === i ? 'border-[#dc2626] bg-red-500/5' : 'border-[#2a2a2a] bg-[#141414]'}`}>
            <GripVertical size={14} className="text-[#444] mt-0.5 shrink-0 cursor-grab" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-[#f0f0f0] leading-snug">{faq.question}</p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-bold ${faq.answerType === 'video' ? 'bg-blue-500/15 text-blue-400' : 'bg-[#2a2a2a] text-[#666]'}`}>
                  {faq.answerType === 'video' ? <Video size={8} /> : <Type size={8} />}
                  {faq.answerType}
                </span>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${faq.isActive ? 'bg-green-500/15 text-green-400' : 'bg-[#2a2a2a] text-[#555]'}`}>
                  {faq.isActive ? 'active' : 'hidden'}
                </span>
                {faq.answerType === 'text' && faq.answerText && (
                  <span className="text-[10px] text-[#555] truncate max-w-[260px]">{faq.answerText}</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button onClick={() => update.mutate({ id: faq.id, isActive: !faq.isActive })} title={faq.isActive ? "Hide" : "Show"} className="p-1.5 rounded hover:bg-[#2a2a2a] text-[#555] hover:text-[#a0a0a0] transition-colors">
                {faq.isActive ? <Eye size={12} /> : <EyeOff size={12} />}
              </button>
              <button onClick={() => openEdit(faq)} className="p-1.5 rounded hover:bg-[#2a2a2a] text-[#555] hover:text-[#a0a0a0] transition-colors">
                <Pencil size={12} />
              </button>
              <button onClick={() => handleDelete(faq.id)} className="p-1.5 rounded hover:bg-red-500/10 text-[#555] hover:text-red-400 transition-colors">
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
