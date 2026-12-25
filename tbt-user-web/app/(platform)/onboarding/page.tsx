"use client";

import { documentFileError, documentFileName } from "@/lib/onboarding/documentUpload";
import { fieldLabel, normalizeGst, profileStepErrors, skillsStepErrors } from "@/lib/onboarding/profileValidation";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  Video, Calendar, Camera, MessageCircle,
  Upload, Trash2, Building2, MapPin,
  TrendingUp, Instagram, Users, Shield, Megaphone,
  CheckCircle2, Clock, XCircle, Layers,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import {
  useOnboardingState,
  useOnboardingContent,
  useOnboardingButtons,
  useSaveOnboardingProgress,
  useUploadOnboardingDocument,
  useDeleteOnboardingDocument,
  useSubmitOnboarding,
  useSetOnboardingPassword,
  useUploadProfilePhoto,
} from "@/lib/hooks/useOnboarding";
import { useMyOnboardingMeetings } from "@/lib/hooks/useOnboardingMeetings";
import { useMentorshipModules, useUpdateMentorshipModules } from "@/lib/hooks/useMentorship";
import { MentorshipModuleOptions } from "@/components/features/mentorship/MentorshipModulePicker";
import { usePsychometricQuestions, useMyPsychometricResult, useSubmitPsychometric } from "@/lib/hooks/useUser";
import { Brain } from "lucide-react";
import type { OnboardingContentStep } from "@/lib/api/services/onboarding.service";
import { useLocationOptions } from "@/lib/hooks/useLocationOptions";
import { useCountryOptions } from "@/components/auth/PhoneInput";

// ─── Types ──────────────────────────────────────────────────────────────────

type FixedStep = "welcome" | "mentorship" | "profile" | "skills" | "documents" | "psychometric" | "password" | "review";
type DynamicStep = `education:${string}`;
type Step = FixedStep | DynamicStep;

// Learning hours are hours PER DAY (1–24), stored in members.weekly_learning_hours
// (the column predates the switch from per-week). Untouched → 1; a legacy
// per-week value above 24 shows, and saves, as 24.
const LEARNING_HOURS_MIN = 1;
const LEARNING_HOURS_MAX = 24;
const learningHoursPerDay = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.min(LEARNING_HOURS_MAX, Math.max(LEARNING_HOURS_MIN, Math.round(v)))
    : LEARNING_HOURS_MIN;


/** Profile photo is mandatory. Same limits as the backend (onboardingLogic.ts). */
const PHOTO_REQUIRED_MSG = "Profile photo is required.";
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const photoFileError = (f: File): string | null =>
  !f || f.size === 0 ? "That file is empty. Please choose a photo."
  : !PHOTO_TYPES.includes(f.type) ? "Please choose a JPG, PNG, WebP or GIF photo."
  : f.size > PHOTO_MAX_BYTES ? "Photo must be 10 MB or smaller."
  : null;

const DOCUMENT_TYPES = [
  { value: "business_proof", label: "Business Proof" },
  { value: "gst_certificate", label: "GST Certificate" },
  { value: "id_proof", label: "ID Proof" },
  { value: "other", label: "Other" },
];

const MARKETING_CHANNELS = ["SEO", "Paid Ads", "Social Media", "Email", "Referral", "Offline", "None"];

const ANNUAL_TURNOVER_OPTIONS = [
  "No Revenue", "Under 1 Lakh", "Under 5 Lakhs",
  "Under 10L", "10L - 25L", "25L - 50L", "50L - 1Cr", "1Cr - 5Cr", "5Cr+",
];

function buildStepOrder(contentSteps: OnboardingContentStep[], includeMentorship: boolean, includePassword = false): Step[] {
  const educationSteps: DynamicStep[] = contentSteps.map((c) => `education:${c.stepKey}` as DynamicStep);
  return [
    "welcome", ...(includeMentorship ? ["mentorship" as const] : []), ...educationSteps,
    "profile", "skills", "documents", "psychometric",
    // Only for a member with no password yet: it is the one Mentorship asks for after a /home sign-in.
    ...(includePassword ? ["password" as const] : []),
    "review",
  ];
}

const SKILL_FIELDS = [
  { key: "skillBusinessFoundation", label: "Business Foundation" },
  { key: "skillContent", label: "Content Creation" },
  { key: "skillFunnels", label: "Sales Funnels" },
  { key: "skillAds", label: "Paid Ads" },
  { key: "skillSales", label: "Sales & Closing" },
  { key: "skillOverallMarketing", label: "Overall Marketing" },
] as const;

// ─── Design tokens ───────────────────────────────────────────────────────────

const INPUT_CLS = "w-full h-12 px-4 rounded-xl text-sm text-foreground outline-none transition-colors";
const CARD_BG   = "var(--color-bg-surface, #111)";
const OVERLAY   = "var(--color-surface-overlay, rgba(255,255,255,0.05))";
const BORDER    = "var(--color-border-subtle, rgba(255,255,255,0.08))";

// ─── Micro-components ────────────────────────────────────────────────────────

/** Stored "don't have it" answers — not listed on the review step. */
const ANSWER_FLAGS = ["hasLastName", "hasBusiness", "hasGst", "hasInstagram", "hasFacebook"];

/** Tick for a required field the member doesn't have. */
function ExemptBox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="mt-2 inline-flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: "var(--color-text-subtle)" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: "var(--color-accent)" }} />
      {label}
    </label>
  );
}

function FieldError({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <p className="text-xs mt-1.5 font-medium" style={{ color: "var(--color-alert, #ef4444)" }}>
      {error}
    </p>
  );
}

function SectionHeader({ icon: Icon, title }: { icon: React.ElementType; title: string }) {
  return (
    <div className="flex items-center gap-3 pt-6 pb-1">
      <div
        className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
        style={{ background: "color-mix(in srgb, var(--color-accent) 14%, transparent)" }}
      >
        <Icon size={13} style={{ color: "var(--color-accent)" }} />
      </div>
      <span
        className="text-[10px] font-bold uppercase tracking-[0.14em] whitespace-nowrap"
        style={{ color: "var(--color-text-subtle, #666)" }}
      >
        {title}
      </span>
      <div className="flex-1 h-px" style={{ background: BORDER }} />
    </div>
  );
}

function SegmentedSkillSlider({
  label, value, onChange,
}: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <div className="flex items-baseline gap-0.5">
          <span className="text-lg font-bold tabular-nums leading-none" style={{ color: "var(--color-accent)" }}>
            {value}
          </span>
          <span className="text-xs text-muted-foreground">/10</span>
        </div>
      </div>
      <div className="flex gap-1">
        {Array.from({ length: 10 }, (_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onChange(i + 1)}
            className="flex-1 h-2.5 rounded-full transition-all duration-150 hover:opacity-80"
            style={{
              background: i < value ? "var(--color-accent)" : OVERLAY,
              opacity: i < value ? 0.45 + (i + 1) * 0.055 : undefined,
            }}
          />
        ))}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>Beginner</span>
        <span>Expert</span>
      </div>
    </div>
  );
}

// ─── Progress ────────────────────────────────────────────────────────────────

function StepProgress({ step, stepOrder }: { step: Step; stepOrder: Step[] }) {
  const index = stepOrder.indexOf(step);
  const stepLabel =
    step === "welcome" ? "Welcome"
    : step === "mentorship" ? "Mentorship"
    : step.startsWith("education:") ? "Learn"
    : step === "profile" ? "Profile"
    : step === "skills" ? "Skills"
    : step === "documents" ? "Documents"
    : step === "psychometric" ? "Assessment"
    : step === "password" ? "Password"
    : "Review";

  return (
    <div className="px-6 pt-6 pb-5 border-b" style={{ borderColor: BORDER }}>
      <div className="flex items-center justify-between mb-3">
        <span
          className="text-[11px] font-bold uppercase tracking-[0.14em]"
          style={{ color: "var(--color-accent)" }}
        >
          {stepLabel}
        </span>
        <span className="text-xs tabular-nums" style={{ color: "var(--color-text-subtle, #666)" }}>
          {index + 1} / {stepOrder.length}
        </span>
      </div>
      <div className="flex gap-1">
        {stepOrder.map((_, i) => (
          <div
            key={i}
            className="flex-1 h-1 rounded-full transition-all duration-500"
            style={{ background: i <= index ? "var(--color-accent)" : OVERLAY }}
          />
        ))}
      </div>
    </div>
  );
}

// ─── Content blocks (education steps) ────────────────────────────────────────

/** Origin of Bunny Stream's embed player (iframe.mediadelivery.net). */
const BUNNY_PLAYER_ORIGIN = "https://iframe.mediadelivery.net";

function ContentBlock({
  content,
  onCtaClick,
  onWatched,
  alreadyWatched,
}: {
  content: OnboardingContentStep;
  onCtaClick?: () => void;
  onWatched?: () => void;
  alreadyWatched?: boolean;
}) {
  const isHls = content.videoUrl?.endsWith(".m3u8");
  const hasVideo = !!content.videoUrl;
  const watchedRef = useRef(alreadyWatched ?? false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  // Always call the latest onWatched (the message listener outlives renders).
  const onWatchedRef = useRef(onWatched);
  onWatchedRef.current = onWatched;

  // Keep watchedRef in sync if parent marks it done from another source
  useEffect(() => {
    if (alreadyWatched) watchedRef.current = true;
  }, [alreadyWatched]);

  // Bunny Stream iframe (player.js protocol, same as the course player): the
  // player sends nothing until the page subscribes with "addEventListener",
  // and its events arrive as JSON strings from iframe.mediadelivery.net.
  const subscribeToPlayer = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    for (const event of ["timeupdate", "ended"]) {
      win.postMessage(JSON.stringify({ context: "player.js", method: "addEventListener", value: event }), BUNNY_PLAYER_ORIGIN);
    }
  };

  useEffect(() => {
    if (!hasVideo || isHls || watchedRef.current) return;
    const markWatched = () => {
      watchedRef.current = true;
      onWatchedRef.current?.();
    };
    const handler = (e: MessageEvent) => {
      if (watchedRef.current) return;
      if (e.origin && !e.origin.includes("mediadelivery.net")) return;
      let msg: any = e.data;
      if (typeof msg === "string") {
        try { msg = JSON.parse(msg); } catch { return; }
      }
      const type: string = msg?.event ?? msg?.type ?? "";
      if (type === "ready") {
        subscribeToPlayer();
        return;
      }
      if (type === "ended") {
        markWatched();
        return;
      }
      if (type === "timeupdate") {
        const { seconds, duration } = msg?.value ?? {};
        if (typeof seconds === "number" && typeof duration === "number" && duration > 0 && seconds / duration >= 0.8) {
          markWatched();
        }
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasVideo, isHls]);

  const handleHlsTimeUpdate = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (watchedRef.current) return;
    const v = e.currentTarget;
    if (v.duration > 0 && v.currentTime / v.duration >= 0.8) {
      watchedRef.current = true;
      onWatched?.();
    }
  };

  const handleHlsEnded = () => {
    if (watchedRef.current) return;
    watchedRef.current = true;
    onWatched?.();
  };

  const videoUnlocked = !hasVideo || alreadyWatched;

  return (
    <div className="space-y-5">
      {content.textBody && (
        <p className="text-sm leading-relaxed whitespace-pre-wrap" style={{ color: "var(--color-text-secondary)" }}>
          {content.textBody}
        </p>
      )}
      {content.videoUrl && (
        <div className="space-y-2">
          <div className="rounded-2xl overflow-hidden bg-black aspect-video">
            {isHls ? (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <video
                src={content.videoUrl}
                controls
                className="w-full h-full"
                onTimeUpdate={handleHlsTimeUpdate}
                onEnded={handleHlsEnded}
              />
            ) : (
              <iframe
                ref={iframeRef}
                src={content.videoUrl}
                className="w-full h-full"
                allow="autoplay; fullscreen"
                onLoad={subscribeToPlayer}
              />
            )}
          </div>
          {!videoUnlocked && (
            <p className="text-xs text-center font-medium" style={{ color: "var(--color-text-subtle)" }}>
              Watch the video to continue
            </p>
          )}
        </div>
      )}
      {content.audioUrl && (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <audio src={content.audioUrl} controls className="w-full" />
      )}
      {content.ctaLabel && onCtaClick && videoUnlocked && (
        <button
          type="button"
          onClick={onCtaClick}
          className="w-full py-3 rounded-xl text-sm font-semibold text-white transition-all hover:opacity-90"
          style={{
            background: "var(--color-accent)",
            boxShadow: "0 4px 18px color-mix(in srgb, var(--color-accent) 35%, transparent)",
          }}
        >
          {content.ctaLabel}
        </button>
      )}
    </div>
  );
}

function ContentStepSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-4 rounded-lg w-3/4" style={{ background: OVERLAY }} />
      <div className="h-4 rounded-lg w-full" style={{ background: OVERLAY }} />
      <div className="h-4 rounded-lg w-5/6" style={{ background: OVERLAY }} />
      <div className="rounded-2xl aspect-video" style={{ background: OVERLAY }} />
    </div>
  );
}

// ─── Step shell ───────────────────────────────────────────────────────────────

function StepShell({
  title, subtitle, children, onBack, onNext, nextLabel, nextDisabled, saving, hideNext,
}: {
  title: string; subtitle?: string; children: React.ReactNode;
  onBack?: () => void; onNext: () => void;
  nextLabel?: string; nextDisabled?: boolean; saving?: boolean; hideNext?: boolean;
}) {
  return (
    <div className="p-6 md:p-8">
      <div className="max-w-2xl mx-auto">
        <h2 className="text-2xl font-bold text-foreground leading-tight">{title}</h2>
        {subtitle && (
          <p className="mt-2 mb-7 text-sm leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
            {subtitle}
          </p>
        )}
        {!subtitle && <div className="mb-6" />}
        <div className="mb-10">{children}</div>
        {!hideNext && (
          <div className="flex justify-between items-center pt-5 border-t" style={{ borderColor: BORDER }}>
            {onBack ? (
              <button
                onClick={onBack}
                className="px-5 py-2.5 rounded-xl text-sm font-medium transition-colors"
                style={{ color: "var(--color-text-secondary)" }}
              >
                Back
              </button>
            ) : <span />}
            <button
              onClick={onNext}
              disabled={nextDisabled || saving}
              className="flex items-center gap-2 px-7 py-2.5 rounded-xl text-sm font-semibold text-white transition-all hover:opacity-90 disabled:opacity-40"
              style={{
                background: "var(--color-accent)",
                boxShadow: "0 4px 18px color-mix(in srgb, var(--color-accent) 35%, transparent)",
              }}
            >
              {saving && (
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              )}
              {saving ? "Saving…" : (nextLabel ?? "Continue")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Status screens ───────────────────────────────────────────────────────────

function VerificationMeetingCard() {
  const router = useRouter();
  const { data: meetings } = useMyOnboardingMeetings();
  const meeting = meetings?.find((m) => m.status === "scheduled" || m.status === "live");
  if (!meeting) return null;

  return (
    <div
      className="mt-6 p-5 rounded-2xl text-left"
      style={{
        background: "color-mix(in srgb, var(--color-accent) 7%, transparent)",
        border: "1px solid color-mix(in srgb, var(--color-accent) 22%, transparent)",
      }}
    >
      <div className="flex items-start gap-3">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
          style={{ background: "color-mix(in srgb, var(--color-accent) 15%, transparent)" }}
        >
          <Video size={18} style={{ color: "var(--color-accent)" }} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-foreground">{meeting.title}</p>
          <p className="text-xs flex items-center gap-1.5 mt-1" style={{ color: "var(--color-text-subtle)" }}>
            <Calendar size={11} />
            {new Date(meeting.scheduledAt).toLocaleString()}
          </p>
          {meeting.status === "live" && (
            <span
              className="inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold"
              style={{ background: "color-mix(in srgb, var(--color-success, #22c55e) 15%, transparent)", color: "var(--color-success, #22c55e)" }}
            >
              Live now
            </span>
          )}
        </div>
        <button
          onClick={() => router.push(`/onboarding/meeting/${meeting.id}`)}
          className="px-4 h-9 text-xs font-semibold rounded-xl text-white shrink-0 transition-opacity hover:opacity-90"
          style={{ background: "var(--color-accent)" }}
        >
          {meeting.status === "live" ? "Join Now" : "View"}
        </button>
      </div>
    </div>
  );
}

function relativeDate(iso: string | null): string | null {
  if (!iso) return null;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

function PendingReviewView({ submittedAt }: { submittedAt: string | null }) {
  const when = relativeDate(submittedAt);
  return (
    <div className="max-w-md mx-auto py-16 px-4 text-center">
      <div
        className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6"
        style={{ background: "color-mix(in srgb, var(--color-accent) 12%, transparent)" }}
      >
        <Clock size={28} style={{ color: "var(--color-accent)" }} />
      </div>
      <h1 className="text-xl font-bold text-foreground mb-2">Application Under Review</h1>
      {when && (
        <p className="text-xs mb-3" style={{ color: "var(--color-text-subtle)" }}>Submitted {when}</p>
      )}
      <p className="text-sm leading-relaxed mb-8" style={{ color: "var(--color-text-secondary)" }}>
        Your onboarding has been submitted and is waiting for admin approval.
        We&apos;ll notify you as soon as it&apos;s reviewed.
      </p>
      <VerificationMeetingCard />
    </div>
  );
}

function RejectedView({ note }: { note: string | null }) {
  const whatsappUrl = "https://wa.me/918778766710?text=Hi%2C%20my%20TBT%20application%20was%20not%20approved.%20Can%20you%20help%3F";
  return (
    <div className="max-w-md mx-auto py-16 px-4 text-center">
      <div
        className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6"
        style={{ background: "color-mix(in srgb, var(--color-alert, #ef4444) 10%, transparent)" }}
      >
        <XCircle size={28} style={{ color: "var(--color-alert, #ef4444)" }} />
      </div>
      <h1 className="text-xl font-bold text-foreground mb-3">Application Not Approved</h1>
      <p className="text-sm leading-relaxed mb-8" style={{ color: "var(--color-text-secondary)" }}>
        {note || "Your application was not approved. Please contact support for details."}
      </p>
      <a
        href={whatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90"
        style={{ background: "#25D366", boxShadow: "0 4px 14px rgba(37,211,102,0.3)" }}
      >
        <MessageCircle size={16} />
        Contact Support on WhatsApp
      </a>
    </div>
  );
}

// ─── Wizard ──────────────────────────────────────────────────────────────────

function OnboardingWizard({ initialProfile, initialDocuments, changesNote, needsPassword = false }: {
  /** No password yet: the wizard adds the "Create your password" step. */
  needsPassword?: boolean;
  initialProfile: Record<string, any>;
  initialDocuments: { id: string; documentType: string; documentUrl: string; status: string }[];
  changesNote: string | null;
}) {
  const { data: contentSteps, isLoading: contentLoading } = useOnboardingContent();
  const { data: ctaButtons } = useOnboardingButtons();
  const saveProgress = useSaveOnboardingProgress();
  const uploadDoc = useUploadOnboardingDocument();
  const deleteDoc = useDeleteOnboardingDocument();
  const uploadPhoto = useUploadProfilePhoto();
  const submit = useSubmitOnboarding();

  const { data: psycQuestions, isLoading: psycQuestionsLoading } = usePsychometricQuestions();
  const { data: existingPsycResult, isLoading: psycResultLoading } = useMyPsychometricResult();
  const submitPsychometric = useSubmitPsychometric();
  const [psychoAnswers, setPsychoAnswers] = useState<Record<string, string>>({});

  // Mentorship module selection — persisted server-side (members.mentorship_modules),
  // never only in component state. The step is skipped only when the server
  // reports no modules on offer; while loading or on error it stays so the
  // member cannot skip past it.
  const mentorshipQuery = useMentorshipModules();
  const updateMentorship = useUpdateMentorshipModules();
  const mentorshipData = mentorshipQuery.data;
  const includeMentorship = !mentorshipData || mentorshipData.options.length > 0;
  const [mentorshipValue, setMentorshipValue] = useState<string[]>([]);
  const mentorshipSavingRef = useRef(false);
  useEffect(() => {
    if (!mentorshipData) return;
    const available = new Set(mentorshipData.options.map((o) => o.moduleName));
    setMentorshipValue((mentorshipData.selection ?? []).filter((m) => available.has(m)));
  }, [mentorshipData]);
  const mentorshipMissing = includeMentorship && !(mentorshipData && mentorshipData.selection !== null && !mentorshipData.selectionRequired);

  const [passwordDone, setPasswordDone] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordAgain, setNewPasswordAgain] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const setOnboardingPassword = useSetOnboardingPassword();
  // Kept in the order once shown, so saving the password does not shift the steps.
  const stepOrder = useMemo(
    () => buildStepOrder(contentSteps ?? [], includeMentorship, needsPassword),
    [contentSteps, includeMentorship, needsPassword],
  );
  const [step, setStep] = useState<Step>("welcome");

  const [watchedSteps, setWatchedSteps] = useState<Set<string>>(
    () => new Set(Array.isArray(initialProfile.watchedVideoSteps) ? (initialProfile.watchedVideoSteps as string[]) : []),
  );

  const markVideoWatched = async (stepKey: string) => {
    if (watchedSteps.has(stepKey)) return;
    const updated = new Set(watchedSteps);
    updated.add(stepKey);
    setWatchedSteps(updated);
    try {
      await saveProgress.mutateAsync({ watchedVideoSteps: [...updated] } as any);
    } catch {
      // non-blocking — backend also enforces at submit time
    }
  };

  const [profile, setProfileState] = useState<Record<string, any>>(() => {
    const p = { ...initialProfile };
    delete p.watchedVideoSteps; // managed separately in watchedSteps state
    if (Array.isArray(p.currentChallenges)) {
      p.challenge1 = p.currentChallenges[0] ?? "";
      p.challenge2 = p.currentChallenges[1] ?? "";
      p.challenge3 = p.currentChallenges[2] ?? "";
      delete p.currentChallenges;
    }
    if (!Array.isArray(p.marketingChannels)) p.marketingChannels = [];
    return p;
  });

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [documentType, setDocumentType] = useState(DOCUMENT_TYPES[0].value);
  // Documents upload one after another; null = nothing uploading.
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const uploading = uploadProgress !== null;
  const [photoUploading, setPhotoUploading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | undefined>(undefined);
  const [isDark, setIsDark] = useState(true);
  useEffect(() => {
    setIsDark(document.documentElement.classList.contains("dark"));
  }, []);

  // Location dropdowns
  const country = (profile.country as string) || "IN";
  const { states, cities, stateIsText, cityIsText } = useLocationOptions(country, (profile.state as string) ?? "");
  const countries = useCountryOptions();
  // Exemptions (see lib/onboarding/profileValidation.ts). Each is stored as its own
  // "has…" answer (hasWebsite, hasGst, hasLastName…). A profile saved before hasGst
  // existed, with no GST number, means the member had ticked "No GST" — the start
  // date shows this step was saved (sign-up alone fills the brand name, not that).
  const [noGst, setNoGst] = useState(() =>
    initialProfile.hasGst === false || (initialProfile.hasGst == null && !!initialProfile.businessStartedFrom && !initialProfile.gstNumber));
  const [noLastName, setNoLastName] = useState(() => initialProfile.hasLastName === false && !initialProfile.lastName);
  const [noBusiness, setNoBusiness] = useState(() => initialProfile.hasBusiness === false && !initialProfile.businessName);
  const [noInstagram, setNoInstagram] = useState(() => initialProfile.hasInstagram === false);
  const [noFacebook, setNoFacebook] = useState(() => initialProfile.hasFacebook === false);
  const [noWebsite, setNoWebsite] = useState(() => initialProfile.hasWebsite === false);

  const setField = (key: string, value: unknown) => {
    setProfileState((p) => ({ ...p, [key]: value }));
    if (errors[key]) setErrors((prev) => { const n = { ...prev }; delete n[key]; return n; });
  };

  const inputStyle = (key: string): React.CSSProperties => ({
    background: OVERLAY,
    border: `1.5px solid ${errors[key] ? "var(--color-alert, #ef4444)" : BORDER}`,
    colorScheme: isDark ? "dark" : "light",
  });

  const exemptions = { noGst, noWebsite, noLastName, noBusiness, noInstagram, noFacebook };
  const clearErrors = (...keys: string[]) =>
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !keys.includes(k))));
  /** A "don't have it" tick: clears the fields it replaces and their errors. */
  const exempt = (set: (v: boolean) => void, checked: boolean, keys: string[]) => {
    set(checked);
    if (checked) setProfileState((p) => ({ ...p, ...Object.fromEntries(keys.map((k) => [k, ""])) }));
    clearErrors(...keys);
  };

  const validateProfileStep = (): boolean => {
    const errs = profileStepErrors(profile, exemptions);
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };
  const validateSkillsStep = (): boolean => {
    const errs = skillsStepErrors(profile);
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  // Submit is blocked until every required field (both steps) is filled.
  const missingFields = Object.keys({ ...profileStepErrors(profile, exemptions), ...skillsStepErrors(profile) });
  const unwatchedVideoSteps = (contentSteps ?? []).filter((c) => c.videoUrl && !watchedSteps.has(c.stepKey));
  const passwordMissing = needsPassword && !passwordDone;
  const readyToSubmit = missingFields.length === 0 && initialDocuments.length > 0 && unwatchedVideoSteps.length === 0 && !mentorshipMissing && !passwordMissing;
  const currentIndex = stepOrder.indexOf(step);
  const prevStep = currentIndex > 0 ? stepOrder[currentIndex - 1] : undefined;
  const nextStep = currentIndex < stepOrder.length - 1 ? stepOrder[currentIndex + 1] : undefined;

  const toggleMarketingChannel = (channel: string) => {
    setProfileState((p) => {
      const current = (p.marketingChannels as string[]) || [];
      return {
        ...p,
        marketingChannels: current.includes(channel)
          ? current.filter((c: string) => c !== channel)
          : [...current, channel],
      };
    });
  };

  const saveAndAdvance = async (next: Step) => {
    if ((step === "profile" && !validateProfileStep()) || (step === "skills" && !validateSkillsStep())) {
      setTimeout(() => {
        const el = document.querySelector("[data-field-error]");
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 50);
      return;
    }
    try {
      const { phone: _p, email: _e, challenge1, challenge2, challenge3, ...editable } = profile as any;
      const currentChallenges = [challenge1, challenge2, challenge3].filter(Boolean);
      // An untouched skill slider shows 1/10; save that value so what the
      // member saw is what gets stored (null was dropped below and never saved).
      if (step === "skills") {
        for (const { key } of SKILL_FIELDS) if (typeof editable[key] !== "number") editable[key] = 1;
        // Same for the learning-hours slider: store the hours per day it shows.
        editable.weeklyLearningHours = learningHoursPerDay(editable.weeklyLearningHours);
      }
      const body: Record<string, any> = Object.fromEntries(
        Object.entries({ ...editable, currentChallenges })
          .filter(([, v]) => v !== null && v !== undefined && v !== "")
      );
      if (step === "profile") {
        // Every "don't have it" answer is saved, and what it replaces is cleared.
        Object.assign(body, {
          country, hasLastName: !noLastName, hasBusiness: !noBusiness, hasGst: !noGst && !noBusiness,
          hasInstagram: !noInstagram, hasFacebook: !noFacebook,
        });
        if (noLastName) body.lastName = "";
        if (noBusiness) Object.assign(body, { businessName: "", businessStartedFrom: "", teamSize: "", businessAddress: "", annualTurnover: "" });
        if (noInstagram) Object.assign(body, { instagramLink: "", instagramStats: "" });
        if (noFacebook) body.facebookStats = "";
        if (noGst || noBusiness) body.gstNumber = "";
        else if (body.gstNumber) body.gstNumber = normalizeGst(body.gstNumber);
        if (noWebsite) Object.assign(body, { websiteUrl: "", domainHostingDetails: "", hasWebsite: false });
      }
      await saveProgress.mutateAsync(body);
      // Keep the shown/saved per-day hours in state so the review step matches what was stored.
      if (step === "skills") setProfileState((p) => ({ ...p, weeklyLearningHours: editable.weeklyLearningHours }));
      setStep(next);
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || "Couldn't save your progress. Please try again.";
      // eslint-disable-next-line no-console
      console.error("[onboarding] saveAndAdvance error:", err);
      toast.error(msg);
    }
  };

  const handleDocUpload = async (files: File[]) => {
    if (uploading || files.length === 0) return;
    // One bad file never stops the others: each failure is named at the end.
    const failed: string[] = [];
    let uploaded = 0;
    for (const [i, file] of files.entries()) {
      setUploadProgress({ current: i + 1, total: files.length });
      const invalid = documentFileError(file);
      if (invalid) { failed.push(`${file.name} (${invalid})`); continue; }
      try {
        await uploadDoc.mutateAsync({ file, documentType });
        uploaded++;
      } catch {
        failed.push(file.name);
      }
    }
    setUploadProgress(null);
    if (uploaded > 0) toast.success(uploaded === 1 ? "Document uploaded" : `${uploaded} documents uploaded`);
    if (failed.length > 0) toast.error(`Upload failed: ${failed.join(", ")}. Please try again.`, { duration: 8000 });
  };

  const handlePhotoUpload = async (file: File) => {
    // Check the file before uploading; an invalid one never replaces a good photo.
    const invalid = photoFileError(file);
    if (invalid) {
      setErrors((prev) => ({ ...prev, profilePhotoUrl: invalid }));
      toast.error(invalid);
      return;
    }
    setPhotoUploading(true);
    try {
      const { data } = await uploadPhoto.mutateAsync(file);
      if (!data?.publicUrl) throw new Error("Photo upload failed. Please try again.");
      setField("profilePhotoUrl", data.publicUrl);
      toast.success("Photo uploaded");
    } catch (err: any) {
      const msg = err?.message || "Photo upload failed. Please try again.";
      if (!profile.profilePhotoUrl) setErrors((prev) => ({ ...prev, profilePhotoUrl: msg }));
      toast.error(msg);
    } finally {
      setPhotoUploading(false);
    }
  };

  const saveMentorshipAndAdvance = async () => {
    // A second click before the disabled state renders must not send a second save.
    if (mentorshipSavingRef.current) return;
    const saved = mentorshipData?.selection ?? null;
    const unchanged = saved !== null && !mentorshipData?.selectionRequired
      && saved.length === mentorshipValue.length && saved.every((m) => mentorshipValue.includes(m));
    mentorshipSavingRef.current = true;
    try {
      if (!unchanged) await updateMentorship.mutateAsync(mentorshipValue);
      setStep(nextStep ?? "review");
    } catch (err: any) {
      // Stay on this step with the selection kept, so the member can retry.
      toast.error(err?.message || "Could not save your mentorship selection.", { id: "mentorship-save" });
    } finally {
      mentorshipSavingRef.current = false;
    }
  };

  const handleSubmit = async () => {
    try {
      const res = await submit.mutateAsync();
      // A verified member editing their details is not sent back for review.
      toast.success(res?.data?.verificationStatus === "verified" ? "Your details have been saved." : "Onboarding submitted!");
    } catch (err: any) {
      toast.error(err?.response?.data?.error || "Please complete all required fields first.");
    }
  };

  // Shared toggle button style
  const toggleStyle = (active: boolean, hasError?: boolean) =>
    active
      ? {
          background: "color-mix(in srgb, var(--color-accent) 12%, transparent)",
          borderColor: "var(--color-accent)",
          color: "var(--color-accent)",
          boxShadow: "0 0 16px color-mix(in srgb, var(--color-accent) 22%, transparent)",
        }
      : {
          background: "transparent",
          borderColor: hasError ? "var(--color-alert, #ef4444)" : BORDER,
          color: "var(--color-text-secondary)",
        };

  return (
    <div className="py-6 px-4 md:px-6">
      {/* Admin change request banner */}
      {changesNote && (
        <div
          className="max-w-3xl mx-auto mb-5 px-5 py-4 rounded-2xl text-sm"
          style={{
            background: "color-mix(in srgb, var(--color-alert, #ef4444) 8%, transparent)",
            border: "1px solid color-mix(in srgb, var(--color-alert, #ef4444) 25%, transparent)",
          }}
        >
          <p className="font-semibold text-foreground mb-0.5">Changes requested by admin</p>
          <p style={{ color: "var(--color-text-secondary)" }}>{changesNote}</p>
        </div>
      )}

      {/* Main card */}
      <div
        className="max-w-3xl mx-auto rounded-2xl overflow-hidden"
        style={{ background: CARD_BG, border: `1px solid ${BORDER}` }}
      >
        <StepProgress step={step} stepOrder={stepOrder} />

        {/* ── Welcome ── */}
        {step === "welcome" && (
          <StepShell
            title="Welcome to TBT"
            subtitle="Complete your profile in a few steps to unlock full platform access. This takes about 5–10 minutes — your progress is saved automatically."
            onNext={() => setStep(stepOrder[1] ?? "profile")}
            hideNext={!!(ctaButtons && ctaButtons.length > 0)}
          >
            <div className="space-y-3">
              {[
                { icon: Layers, label: "Choose your mentorship modules" },
                { icon: Users, label: "Personal & business details" },
                { icon: TrendingUp, label: "Skills & learning goals" },
                { icon: Upload, label: "Upload a KYC document" },
                { icon: Brain, label: "Complete a short business assessment" },
                { icon: CheckCircle2, label: "Submit for admin review" },
              ].map(({ icon: Icon, label }, i) => (
                <div
                  key={i}
                  className="flex items-center gap-4 px-5 py-3.5 rounded-xl"
                  style={{ background: OVERLAY, border: `1px solid ${BORDER}` }}
                >
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                    style={{ background: "color-mix(in srgb, var(--color-accent) 12%, transparent)" }}
                  >
                    <Icon size={15} style={{ color: "var(--color-accent)" }} />
                  </div>
                  <div className="flex flex-col">
                    <span
                      className="text-[10px] font-bold uppercase tracking-[0.12em] mb-0.5"
                      style={{ color: "var(--color-accent)" }}
                    >
                      Step {i + 1}
                    </span>
                    <span className="text-sm font-medium text-foreground">{label}</span>
                  </div>
                </div>
              ))}
            </div>

            {ctaButtons && ctaButtons.length > 0 && (
              <div className="flex flex-wrap gap-3 mt-6">
                {ctaButtons.map((btn) => (
                  <button
                    key={btn.id}
                    onClick={() => setStep(stepOrder[1] ?? "profile")}
                    className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white transition-all hover:opacity-90"
                    style={{
                      background: "var(--color-accent)",
                      boxShadow: "0 4px 18px color-mix(in srgb, var(--color-accent) 35%, transparent)",
                    }}
                  >
                    Now start onboarding
                  </button>
                ))}
              </div>
            )}
          </StepShell>
        )}

        {/* ── Mentorship module selection ── */}
        {step === "mentorship" && (
          <StepShell
            title="Choose your mentorship"
            subtitle="Select the mentorship modules you want to join. Your Mentorship page will show only these modules — you can change this later."
            onBack={prevStep ? () => setStep(prevStep) : undefined}
            onNext={saveMentorshipAndAdvance}
            nextDisabled={!mentorshipData || mentorshipValue.length === 0}
            saving={updateMentorship.isPending}
          >
            {mentorshipQuery.isLoading ? (
              <ContentStepSkeleton />
            ) : mentorshipQuery.isError || !mentorshipData ? (
              <div className="flex items-center gap-3 text-sm" style={{ color: "var(--color-text-secondary)" }}>
                <span>We couldn&apos;t load the mentorship modules.</span>
                <button type="button" onClick={() => mentorshipQuery.refetch()} className="font-semibold" style={{ color: "var(--color-accent)" }}>
                  Retry
                </button>
              </div>
            ) : (
              <MentorshipModuleOptions
                // Step 2 does not offer the Introduction module (shown elsewhere unchanged).
                options={mentorshipData.options.filter((o) => o.moduleName !== "Introduction")}
                value={mentorshipValue}
                onChange={setMentorshipValue}
                disabled={updateMentorship.isPending}
              />
            )}
          </StepShell>
        )}

        {/* ── Education steps ── */}
        {step.startsWith("education:") && (() => {
          const key = step.slice("education:".length);
          const content = contentSteps?.find((c) => c.stepKey === key);
          const hasVideo = !!content?.videoUrl;
          const videoWatched = !hasVideo || watchedSteps.has(key);
          return (
            <StepShell
              title={content?.title || "Before you continue"}
              onBack={prevStep ? () => setStep(prevStep) : undefined}
              onNext={() => setStep(nextStep ?? "review")}
              nextDisabled={!videoWatched}
            >
              {contentLoading ? <ContentStepSkeleton /> : content ? (
                <ContentBlock
                  // One instance per step: the watched state of one video must
                  // never carry over to the next step's video.
                  key={key}
                  content={content}
                  onCtaClick={videoWatched ? () => setStep(nextStep ?? "review") : undefined}
                  onWatched={() => markVideoWatched(key)}
                  alreadyWatched={watchedSteps.has(key)}
                />
              ) : (
                <p className="text-sm leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
                  We&apos;ll ask you for a few business details and a document to verify your account.
                </p>
              )}
            </StepShell>
          );
        })()}

        {/* ── Profile ── */}
        {step === "profile" && (
          <StepShell
            title="Tell us about your business"
            subtitle="Fill in your details so our team can get to know you and your goals."
            onBack={prevStep ? () => setStep(prevStep) : undefined}
            onNext={() => saveAndAdvance(nextStep ?? "review")}
            saving={saveProgress.isPending}
          >
            <div className="space-y-4">

              {/* ── Personal ── */}
              <SectionHeader icon={Users} title="Personal Info" />

              {/* Profile photo (required) */}
              <div className="flex flex-col items-center gap-3 py-2" data-field-error={errors.profilePhotoUrl ? true : undefined}>
                <label htmlFor="onboarding-profile-photo" className="text-xs font-medium" style={{ color: "var(--color-text-subtle)" }}>
                  Profile Photo <span aria-hidden="true" style={{ color: "var(--color-alert, #ef4444)" }}>*</span>
                  <span className="sr-only"> (required)</span>
                </label>
                <div
                  role="button" tabIndex={0} aria-label={profile.profilePhotoUrl ? "Change profile photo" : "Upload profile photo"}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); photoInputRef.current?.click(); } }}
                  className="relative w-28 h-28 rounded-full overflow-hidden cursor-pointer group"
                  style={{
                    background: OVERLAY,
                    border: `2px solid ${profile.profilePhotoUrl ? "var(--color-accent)" : errors.profilePhotoUrl ? "var(--color-alert, #ef4444)" : BORDER}`,
                    boxShadow: profile.profilePhotoUrl ? "0 0 20px color-mix(in srgb, var(--color-accent) 20%, transparent)" : undefined,
                  }}
                  onClick={() => photoInputRef.current?.click()}
                >
                  {profile.profilePhotoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={profile.profilePhotoUrl as string} alt="Profile" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Camera size={30} className="text-muted-foreground" />
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity rounded-full">
                    {photoUploading ? (
                      <div className="w-6 h-6 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                    ) : (
                      <Camera size={22} className="text-white" />
                    )}
                  </div>
                </div>
                <button
                  type="button" disabled={photoUploading}
                  onClick={() => photoInputRef.current?.click()}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg transition-opacity disabled:opacity-50"
                  style={{ color: "var(--color-accent)", border: `1px solid ${BORDER}` }}
                >
                  {photoUploading ? "Uploading…" : profile.profilePhotoUrl ? "Change photo" : "Upload photo"}
                </button>
                <p className="text-[11px]" style={{ color: "var(--color-text-subtle)" }}>JPG, PNG, WebP or GIF · up to 10 MB</p>
                <FieldError error={errors.profilePhotoUrl} />
                <input
                  id="onboarding-profile-photo"
                  ref={photoInputRef as React.RefObject<HTMLInputElement>}
                  type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" disabled={photoUploading}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePhotoUpload(f); e.target.value = ""; }}
                />
              </div>

              {/* Read-only contact */}
              <div className="grid grid-cols-2 gap-3">
                {[{ key: "phone", label: "Phone" }, { key: "email", label: "Email" }].map(({ key, label }) => (
                  <div key={key}>
                    <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>{label}</label>
                    <input
                      readOnly value={profile[key] ?? ""}
                      className={cn(INPUT_CLS, "opacity-50 cursor-default")}
                      style={{ background: OVERLAY, border: `1.5px solid ${BORDER}` }}
                    />
                  </div>
                ))}
              </div>

              {/* Name */}
              <div className="grid grid-cols-2 gap-3">
                <div data-field-error={errors.firstName ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>First Name *</label>
                  <input value={profile.firstName ?? ""} onChange={(e) => setField("firstName", e.target.value)} className={INPUT_CLS} style={inputStyle("firstName")} />
                  <FieldError error={errors.firstName} />
                </div>
                <div data-field-error={errors.lastName ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Last Name{noLastName ? "" : " *"}</label>
                  <input value={profile.lastName ?? ""} onChange={(e) => setField("lastName", e.target.value)} disabled={noLastName} className={`${INPUT_CLS} disabled:opacity-50 disabled:cursor-not-allowed`} style={inputStyle("lastName")} />
                  <ExemptBox label="No last name" checked={noLastName} onChange={(v) => exempt(setNoLastName, v, ["lastName"])} />
                  <FieldError error={errors.lastName} />
                </div>
              </div>

              {/* DOB + Gender */}
              <div className="grid grid-cols-2 gap-3">
                <div data-field-error={errors.dob ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Date of Birth *</label>
                  <input
                    type="date"
                    max={new Date().toISOString().slice(0, 10)}
                    value={profile.dob ? (typeof profile.dob === "string" ? profile.dob.slice(0, 10) : new Date(profile.dob).toISOString().slice(0, 10)) : ""}
                    onChange={(e) => setField("dob", e.target.value)}
                    className={INPUT_CLS} style={inputStyle("dob")}
                  />
                  <FieldError error={errors.dob} />
                </div>
                <div data-field-error={errors.gender ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Gender *</label>
                  <select value={profile.gender ?? ""} onChange={(e) => setField("gender", e.target.value || null)} className={INPUT_CLS} style={inputStyle("gender")}>
                    <option value="" disabled>Select…</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                    <option value="prefer_not_to_say">Prefer not to say</option>
                  </select>
                  <FieldError error={errors.gender} />
                </div>
              </div>

              {/* ── Location ── */}
              <SectionHeader icon={MapPin} title="Location" />

              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Country *</label>
                <select
                  aria-label="Country"
                  value={country}
                  onChange={(e) => {
                    setProfileState((p) => ({ ...p, country: e.target.value, state: "", city: "", pincode: "" }));
                    clearErrors("state", "city", "pincode");
                  }}
                  className={INPUT_CLS} style={inputStyle("country")}
                >
                  {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div data-field-error={errors.state ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>State *</label>
                  {stateIsText ? (
                    <input aria-label="State" value={profile.state ?? ""} onChange={(e) => setField("state", e.target.value)} className={INPUT_CLS} style={inputStyle("state")} />
                  ) : (
                    <select
                      aria-label="State"
                      value={profile.state ?? ""}
                      onChange={(e) => { setField("state", e.target.value); setField("city", ""); }}
                      className={INPUT_CLS} style={inputStyle("state")}
                    >
                      <option value="">Select state…</option>
                      {/* A saved value that isn't in the list (typed in the app) stays visible. */}
                      {profile.state && !states.some((s) => s.name === profile.state) && <option value={profile.state}>{profile.state}</option>}
                      {states.map((s) => <option key={s.isoCode} value={s.name}>{s.name}</option>)}
                    </select>
                  )}
                  <FieldError error={errors.state} />
                </div>
                <div data-field-error={errors.city ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>City *</label>
                  {cityIsText || (profile.state && !states.some((s) => s.name === profile.state)) ? (
                    <input aria-label="City" value={profile.city ?? ""} onChange={(e) => setField("city", e.target.value)} className={INPUT_CLS} style={inputStyle("city")} />
                  ) : (
                    <select
                      aria-label="City"
                      value={profile.city ?? ""}
                      onChange={(e) => setField("city", e.target.value)}
                      className={INPUT_CLS} style={inputStyle("city")}
                      disabled={!profile.state}
                    >
                      <option value="">{profile.state ? "Select city…" : "Select state first"}</option>
                      {profile.city && !cities.includes(profile.city) && <option value={profile.city}>{profile.city}</option>}
                      {cities.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  )}
                  <FieldError error={errors.city} />
                </div>
                <div data-field-error={errors.pincode ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>{country === "IN" ? "Pincode" : "Postal Code"} *</label>
                  <input value={profile.pincode ?? ""} onChange={(e) => setField("pincode", country === "IN" ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value.slice(0, 12))} inputMode={country === "IN" ? "numeric" : "text"} placeholder={country === "IN" ? "600001" : ""} className={INPUT_CLS} style={inputStyle("pincode")} />
                  <FieldError error={errors.pincode} />
                </div>
              </div>

              {/* ── Business ── */}
              <SectionHeader icon={Building2} title="Business Details" />

              <div className="grid grid-cols-2 gap-3">
                <div data-field-error={errors.businessName ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Brand Name{noBusiness ? "" : " *"}</label>
                  <input value={profile.businessName ?? ""} onChange={(e) => setField("businessName", e.target.value)} disabled={noBusiness} className={`${INPUT_CLS} disabled:opacity-50 disabled:cursor-not-allowed`} style={inputStyle("businessName")} />
                  <ExemptBox label="No business yet" checked={noBusiness} onChange={(v) => exempt(setNoBusiness, v, ["businessName", "businessStartedFrom", "teamSize", "businessAddress", "annualTurnover", "gstNumber"])} />
                  <FieldError error={errors.businessName} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div data-field-error={errors.productServiceType ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Business Type *</label>
                  <select value={profile.productServiceType ?? ""} onChange={(e) => setField("productServiceType", e.target.value || null)} className={INPUT_CLS} style={inputStyle("productServiceType")}>
                    <option value="" disabled>Select…</option>
                    <option value="Product-based">Product-based</option>
                    <option value="Service-based">Service-based</option>
                    <option value="Coaching">Coaching</option>
                  </select>
                  <FieldError error={errors.productServiceType} />
                </div>
                <div data-field-error={errors.businessStartedFrom ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Business Started From{noBusiness ? "" : " *"}</label>
                  {/* Stored as text: a picked date is saved as YYYY-MM-DD. Older free-text values
                      (e.g. "2019") are kept as they are until a date is picked. */}
                  <input
                    type="date"
                    value={/^\d{4}-\d{2}-\d{2}/.test(profile.businessStartedFrom ?? "") ? String(profile.businessStartedFrom).slice(0, 10) : ""}
                    onChange={(e) => setField("businessStartedFrom", e.target.value)}
                    disabled={noBusiness}
                    className={INPUT_CLS} style={inputStyle("businessStartedFrom")}
                  />
                  {profile.businessStartedFrom && !/^\d{4}-\d{2}-\d{2}/.test(profile.businessStartedFrom) && (
                    <p className="text-xs mt-1" style={{ color: "var(--color-text-subtle)" }}>Saved: {profile.businessStartedFrom}</p>
                  )}
                  <FieldError error={errors.businessStartedFrom} />
                </div>
              </div>


              <div className="grid grid-cols-2 gap-3">
                <div data-field-error={errors.teamSize ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Team Size{noBusiness ? "" : " *"}</label>
                  <input value={profile.teamSize ?? ""} onChange={(e) => setField("teamSize", e.target.value)} placeholder="e.g. 5" disabled={noBusiness} className={INPUT_CLS} style={inputStyle("teamSize")} />
                  <FieldError error={errors.teamSize} />
                </div>
                <div data-field-error={errors.websiteUrl ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Website URL{noWebsite ? "" : " *"}</label>
                  <input value={profile.websiteUrl ?? ""} onChange={(e) => setField("websiteUrl", e.target.value)} placeholder="https://yourbrand.com" disabled={noWebsite} className={`${INPUT_CLS} disabled:opacity-50 disabled:cursor-not-allowed`} style={inputStyle("websiteUrl")} />
                  <label className="mt-2 inline-flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: "var(--color-text-subtle)" }}>
                    <input
                      type="checkbox"
                      checked={noWebsite}
                      onChange={(e) => {
                        setNoWebsite(e.target.checked);
                        setErrors((prev) => { const n = { ...prev }; delete n.websiteUrl; delete n.domainHostingDetails; return n; });
                        if (e.target.checked) { setField("websiteUrl", ""); setField("domainHostingDetails", ""); setField("hasWebsite", false); }
                      }}
                      style={{ accentColor: "var(--color-accent)" }}
                    />
                    No website
                  </label>
                  <FieldError error={errors.websiteUrl} />
                </div>
              </div>

              <div data-field-error={errors.businessAddress ? true : undefined}>
                <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Business Address{noBusiness ? "" : " *"}</label>
                <textarea
                  value={profile.businessAddress ?? ""}
                  onChange={(e) => setField("businessAddress", e.target.value)}
                  disabled={noBusiness}
                  rows={2}
                  className="w-full px-4 py-3 rounded-xl text-sm text-foreground outline-none resize-none transition-colors"
                  style={inputStyle("businessAddress")}
                />
                <FieldError error={errors.businessAddress} />
              </div>

              {/* ── Revenue & Goals ── */}
              <SectionHeader icon={TrendingUp} title="Revenue & Goals" />

              <div className="grid grid-cols-2 gap-3">
                <div data-field-error={errors.annualTurnover ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Revenue Until Now{noBusiness ? "" : " *"}</label>
                  <select value={profile.annualTurnover ?? ""} onChange={(e) => setField("annualTurnover", e.target.value || null)} disabled={noBusiness} className={INPUT_CLS} style={inputStyle("annualTurnover")}>
                    <option value="" disabled>Select…</option>
                    {ANNUAL_TURNOVER_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                  <FieldError error={errors.annualTurnover} />
                </div>
                <div data-field-error={errors.revenueGoalAfterTbt ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Revenue Goal After TBT *</label>
                  <input value={profile.revenueGoalAfterTbt ?? ""} onChange={(e) => setField("revenueGoalAfterTbt", e.target.value)} placeholder="e.g. 1Cr in 12 months" className={INPUT_CLS} style={inputStyle("revenueGoalAfterTbt")} />
                  <FieldError error={errors.revenueGoalAfterTbt} />
                </div>
              </div>

              <div data-field-error={errors.goalAfter90Days ? true : undefined}>
                <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Learning Goals *</label>
                <input value={profile.goalAfter90Days ?? ""} onChange={(e) => setField("goalAfter90Days", e.target.value)} placeholder="What do you want to achieve in 90 days?" className={INPUT_CLS} style={inputStyle("goalAfter90Days")} />
                <FieldError error={errors.goalAfter90Days} />
              </div>

              {/* Preferred session mode */}
              <div data-field-error={errors.preferredSessionMode ? true : undefined}>
                <label className="block text-xs font-medium mb-2.5" style={{ color: "var(--color-text-subtle)" }}>Preferred Session Mode *</label>
                <div className="grid grid-cols-3 gap-2">
                  {(["offline", "online", "hybrid"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setField("preferredSessionMode", mode)}
                      className="py-3 rounded-xl text-sm font-semibold border-2 transition-all capitalize"
                      style={toggleStyle(profile.preferredSessionMode === mode, !!errors.preferredSessionMode)}
                    >
                      {mode === "hybrid" ? "Both" : mode.charAt(0).toUpperCase() + mode.slice(1)}
                    </button>
                  ))}
                </div>
                <FieldError error={errors.preferredSessionMode} />
              </div>

              {/* ── Social Media ── */}
              <SectionHeader icon={Instagram} title="Social Media" />

              <div data-field-error={errors.instagramLink ? true : undefined}>
                <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Instagram Link{noInstagram ? "" : " *"}</label>
                <input value={profile.instagramLink ?? ""} onChange={(e) => setField("instagramLink", e.target.value)} placeholder="@username or profile URL" disabled={noInstagram} className={`${INPUT_CLS} disabled:opacity-50 disabled:cursor-not-allowed`} style={inputStyle("instagramLink")} />
                <ExemptBox label="No Instagram" checked={noInstagram} onChange={(v) => exempt(setNoInstagram, v, ["instagramLink", "instagramStats"])} />
                <FieldError error={errors.instagramLink} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div data-field-error={errors.instagramStats ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Instagram Posts & Followers{noInstagram ? "" : " *"}</label>
                  <input value={profile.instagramStats ?? ""} onChange={(e) => setField("instagramStats", e.target.value)} placeholder="e.g. 120 posts, 4.2K followers" disabled={noInstagram} className={INPUT_CLS} style={inputStyle("instagramStats")} />
                  <FieldError error={errors.instagramStats} />
                </div>
                <div data-field-error={errors.facebookStats ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Facebook Posts & Followers{noFacebook ? "" : " *"}</label>
                  <input value={profile.facebookStats ?? ""} onChange={(e) => setField("facebookStats", e.target.value)} placeholder="e.g. 80 posts, 2K followers" disabled={noFacebook} className={`${INPUT_CLS} disabled:opacity-50 disabled:cursor-not-allowed`} style={inputStyle("facebookStats")} />
                  <ExemptBox label="No Facebook" checked={noFacebook} onChange={(v) => exempt(setNoFacebook, v, ["facebookStats"])} />
                  <FieldError error={errors.facebookStats} />
                </div>
              </div>

              {/* ── Marketing & Operations ── */}
              <SectionHeader icon={Megaphone} title="Marketing & Operations" />

              <div data-field-error={errors.marketingChannels ? true : undefined}>
                <label className="block text-xs font-medium mb-2" style={{ color: "var(--color-text-subtle)" }}>Existing Marketing Channels *</label>
                <div className="flex flex-wrap gap-2">
                  {MARKETING_CHANNELS.map((channel) => {
                    const active = ((profile.marketingChannels as string[]) || []).includes(channel);
                    return (
                      <button
                        key={channel}
                        type="button"
                        onClick={() => toggleMarketingChannel(channel)}
                        className="px-4 py-2 rounded-full text-sm font-medium border-2 transition-all"
                        style={toggleStyle(active, !!errors.marketingChannels)}
                      >
                        {channel}
                      </button>
                    );
                  })}
                </div>
                <FieldError error={errors.marketingChannels} />
              </div>

              <div data-field-error={errors.marketingChannelName ? true : undefined}>
                <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Marketing Channel Name{(((profile.marketingChannels as string[]) || []).length > 0 && ((profile.marketingChannels as string[]) || []).every((c) => c === "None")) ? "" : " *"}</label>
                <input value={profile.marketingChannelName ?? ""} onChange={(e) => setField("marketingChannelName", e.target.value)} placeholder="e.g. Facebook Ads account name" className={INPUT_CLS} style={inputStyle("marketingChannelName")} />
                <FieldError error={errors.marketingChannelName} />
              </div>

              {!noWebsite && (
                <div data-field-error={errors.domainHostingDetails ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Domain & Hosting Details *</label>
                  <input value={profile.domainHostingDetails ?? ""} onChange={(e) => setField("domainHostingDetails", e.target.value)} placeholder="Provider, expiry dates, etc." className={INPUT_CLS} style={inputStyle("domainHostingDetails")} />
                  <FieldError error={errors.domainHostingDetails} />
                </div>
              )}

              {/* Social media handling */}
              <div data-field-error={errors.hasMarketingTeam ? true : undefined}>
                <label className="block text-xs font-medium mb-2.5" style={{ color: "var(--color-text-subtle)" }}>Social Media Handling *</label>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  {([{ label: "In-house", val: true }, { label: "Outsourced / None", val: false }] as const).map(({ label, val }) => (
                    <button key={label} type="button" onClick={() => setField("hasMarketingTeam", val)}
                      className="py-3 rounded-xl text-sm font-semibold border-2 transition-all"
                      style={toggleStyle(profile.hasMarketingTeam === val, !!errors.hasMarketingTeam)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <FieldError error={errors.hasMarketingTeam} />
                {profile.hasMarketingTeam && (
                  <div data-field-error={errors.marketingTeamDetails ? true : undefined}>
                    <input value={profile.marketingTeamDetails ?? ""} onChange={(e) => setField("marketingTeamDetails", e.target.value)} placeholder="Describe your social media team or agency *" className={INPUT_CLS} style={inputStyle("marketingTeamDetails")} />
                    <FieldError error={errors.marketingTeamDetails} />
                  </div>
                )}
              </div>

              {/* Video editing */}
              <div data-field-error={errors.hasVideoEditing ? true : undefined}>
                <label className="block text-xs font-medium mb-2.5" style={{ color: "var(--color-text-subtle)" }}>Video Editing Capability *</label>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  {([{ label: "Yes", val: true }, { label: "No", val: false }] as const).map(({ label, val }) => (
                    <button key={label} type="button" onClick={() => setField("hasVideoEditing", val)}
                      className="py-3 rounded-xl text-sm font-semibold border-2 transition-all"
                      style={toggleStyle(profile.hasVideoEditing === val, !!errors.hasVideoEditing)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <FieldError error={errors.hasVideoEditing} />
                {profile.hasVideoEditing && (
                  <div data-field-error={errors.videoEditingDetails ? true : undefined}>
                    <input value={profile.videoEditingDetails ?? ""} onChange={(e) => setField("videoEditingDetails", e.target.value)} placeholder="In-house, outsourced, or tools used *" className={INPUT_CLS} style={inputStyle("videoEditingDetails")} />
                    <FieldError error={errors.videoEditingDetails} />
                  </div>
                )}
              </div>

              {/* ── Compliance ── */}
              <SectionHeader icon={Shield} title="Compliance & Challenges" />

              <div data-field-error={errors.gstNumber ? true : undefined}>
                <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>GST Number{noGst || noBusiness ? "" : " *"}</label>
                <input value={profile.gstNumber ?? ""} onChange={(e) => setField("gstNumber", e.target.value.toUpperCase())} maxLength={15} placeholder="22AAAAA0000A1Z5" disabled={noGst || noBusiness} className={`${INPUT_CLS} disabled:opacity-50 disabled:cursor-not-allowed`} style={inputStyle("gstNumber")} />
                <label className="mt-2 inline-flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: "var(--color-text-subtle)" }}>
                  <input
                    type="checkbox"
                    checked={noGst || noBusiness}
                    disabled={noBusiness}
                    onChange={(e) => {
                      setNoGst(e.target.checked);
                      setErrors((prev) => { const n = { ...prev }; delete n.gstNumber; return n; });
                      if (e.target.checked) setField("gstNumber", "");
                    }}
                    style={{ accentColor: "var(--color-accent)" }}
                  />
                  No GST
                </label>
                <FieldError error={errors.gstNumber} />
              </div>

              <div data-field-error={errors.challenge1 || errors.challenge2 || errors.challenge3 ? true : undefined}>
                <label className="block text-xs font-medium mb-2" style={{ color: "var(--color-text-subtle)" }}>Key Challenges *</label>
                <div className="space-y-2.5">
                  {[
                    { key: "challenge1", placeholder: "Primary business obstacle" },
                    { key: "challenge2", placeholder: "Secondary concern" },
                    { key: "challenge3", placeholder: "Other support needed" },
                  ].map(({ key, placeholder }, i) => (
                    <div key={key} className="flex items-center gap-3">
                      <div
                        className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold"
                        style={{ background: OVERLAY, color: "var(--color-text-subtle)" }}
                      >
                        {i + 1}
                      </div>
                      <input value={profile[key] ?? ""} onChange={(e) => setField(key, e.target.value)} placeholder={placeholder} className={cn(INPUT_CLS, "flex-1")} style={inputStyle(key)} />
                    </div>
                  ))}
                </div>
                <FieldError error={errors.challenge1 || errors.challenge2 || errors.challenge3} />
              </div>
            </div>
          </StepShell>
        )}

        {/* ── Skills ── */}
        {step === "skills" && (
          <StepShell
            title="Your skills & learning goals"
            subtitle="Rate your current skill levels honestly — this helps us personalize your journey."
            onBack={prevStep ? () => setStep(prevStep) : undefined}
            onNext={() => saveAndAdvance(nextStep ?? "review")}
            saving={saveProgress.isPending}
          >
            <div className="space-y-8">
              {/* Website */}
              <div data-field-error={errors.hasWebsite ? true : undefined}>
                <p className="text-sm font-semibold text-foreground mb-3">Do you have a website? *</p>
                <div className="flex gap-3">
                  {([{ label: "Yes", val: true }, { label: "No", val: false }] as const).map(({ label, val }) => (
                    // Keeps the profile step's "No website" tick in step, so the website
                    // fields are asked for whenever the answer is Yes (the server checks them too).
                    <button key={label} type="button" onClick={() => { setField("hasWebsite", val); setNoWebsite(!val); }}
                      className="px-8 py-2.5 rounded-xl text-sm font-semibold border-2 transition-all"
                      style={toggleStyle(profile.hasWebsite === val, !!errors.hasWebsite)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <FieldError error={errors.hasWebsite} />
              </div>

              {profile.hasWebsite === true && (
                <div data-field-error={errors.weeklyWebsiteOrders ? true : undefined}>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Weekly orders from your website *</label>
                  <input
                    type="number" min={0}
                    value={profile.weeklyWebsiteOrders ?? ""}
                    onChange={(e) => setField("weeklyWebsiteOrders", e.target.value === "" ? undefined : Number(e.target.value))}
                    placeholder="e.g. 50"
                    className={INPUT_CLS}
                    style={inputStyle("weeklyWebsiteOrders")}
                  />
                  <FieldError error={errors.weeklyWebsiteOrders} />
                </div>
              )}

              {/* Skill sliders */}
              <div
                className="p-5 rounded-2xl space-y-6"
                style={{ background: OVERLAY, border: `1px solid ${BORDER}` }}
              >
                <div>
                  <p className="text-sm font-semibold text-foreground">Rate your skills</p>
                  <p className="text-xs mt-0.5" style={{ color: "var(--color-text-subtle)" }}>Tap a segment to set your level · 1 = Beginner · 10 = Expert</p>
                </div>
                {SKILL_FIELDS.map(({ key, label }) => (
                  <SegmentedSkillSlider
                    key={key}
                    label={label}
                    value={typeof profile[key] === "number" ? profile[key] : 1}
                    onChange={(v) => setField(key, v)}
                  />
                ))}
              </div>

              {/* Learning hours */}
              <div>
                <div className="flex justify-between items-center mb-3">
                  <span className="text-sm font-semibold text-foreground">Hours per day for learning</span>
                  <div className="flex items-baseline gap-0.5">
                    <span className="text-2xl font-bold tabular-nums leading-none" style={{ color: "var(--color-accent)" }}>
                      {learningHoursPerDay(profile.weeklyLearningHours)}
                    </span>
                    <span className="text-xs" style={{ color: "var(--color-text-subtle)" }}>{learningHoursPerDay(profile.weeklyLearningHours) === 1 ? "hr" : "hrs"}</span>
                  </div>
                </div>
                <input
                  type="range" min={LEARNING_HOURS_MIN} max={LEARNING_HOURS_MAX} step={1}
                  value={learningHoursPerDay(profile.weeklyLearningHours)}
                  onChange={(e) => setField("weeklyLearningHours", Number(e.target.value))}
                  className="w-full h-2 rounded-full appearance-none cursor-pointer"
                  style={{ accentColor: "var(--color-accent)" }}
                />
                <div className="flex justify-between text-xs mt-1.5" style={{ color: "var(--color-text-subtle)" }}>
                  <span>1 hr</span><span>12 hrs</span><span>24 hrs</span>
                </div>
              </div>
            </div>
          </StepShell>
        )}

        {/* ── Documents ── */}
        {step === "documents" && (
          <StepShell
            title="Upload your documents"
            subtitle="We need at least one document to verify your identity or business. You can upload as many as you need."
            onBack={prevStep ? () => setStep(prevStep) : undefined}
            onNext={() => setStep(nextStep ?? "review")}
            nextDisabled={uploading}
          >
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Document Type</label>
                <select
                  value={documentType}
                  onChange={(e) => setDocumentType(e.target.value)}
                  className={INPUT_CLS}
                  style={{ background: OVERLAY, border: `1.5px solid ${BORDER}`, colorScheme: isDark ? "dark" : "light" }}
                >
                  {DOCUMENT_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>

              {/* Upload zone */}
              <label
                className={cn(
                  "flex flex-col items-center justify-center w-full rounded-2xl border-2 border-dashed cursor-pointer transition-all py-10 gap-3",
                  uploading ? "opacity-60 pointer-events-none" : "hover:border-[var(--color-accent)]"
                )}
                style={{ borderColor: BORDER, background: OVERLAY }}
              >
                {uploading ? (
                  <div className="w-8 h-8 border-2 border-muted-foreground/30 border-t-[var(--color-accent)] rounded-full animate-spin" />
                ) : (
                  <div
                    className="w-12 h-12 rounded-xl flex items-center justify-center"
                    style={{ background: "color-mix(in srgb, var(--color-accent) 10%, transparent)" }}
                  >
                    <Upload size={22} style={{ color: "var(--color-accent)" }} />
                  </div>
                )}
                <div className="text-center">
                  <p className="text-sm font-semibold text-foreground">
                    {!uploadProgress ? "Click to upload" : uploadProgress.total > 1 ? `Uploading ${uploadProgress.current} of ${uploadProgress.total}…` : "Uploading…"}
                  </p>
                  <p className="text-xs mt-0.5" style={{ color: "var(--color-text-subtle)" }}>
                    Select one or more files · PDF, JPG or PNG · Max 30 MB each
                  </p>
                </div>
                <input
                  type="file" multiple aria-label="Upload documents" accept="image/*,application/pdf" className="hidden" disabled={uploading}
                  onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; handleDocUpload(files); }}
                />
              </label>

              {/* Uploaded docs */}
              {initialDocuments.length > 0 && (
                <ul className="space-y-2">
                  {initialDocuments.map((doc) => (
                    <li
                      key={doc.id}
                      className="flex items-center gap-3 px-4 py-3 rounded-xl"
                      style={{ background: OVERLAY, border: `1px solid ${BORDER}` }}
                    >
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ background: "color-mix(in srgb, var(--color-success, #22c55e) 12%, transparent)" }}
                      >
                        <CheckCircle2 size={15} style={{ color: "var(--color-success, #22c55e)" }} />
                      </div>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium text-foreground capitalize">{doc.documentType.replace(/_/g, " ")}</span>
                        <span className="block text-xs truncate" style={{ color: "var(--color-text-subtle)" }}>{documentFileName(doc.documentUrl)}</span>
                      </span>
                      <button
                        type="button" aria-label={`Remove ${documentFileName(doc.documentUrl)}`}
                        onClick={() => deleteDoc.mutate(doc.id)}
                        className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors hover:opacity-80"
                        style={{ background: "color-mix(in srgb, var(--color-alert, #ef4444) 10%, transparent)" }}
                      >
                        <Trash2 size={13} style={{ color: "var(--color-alert, #ef4444)" }} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </StepShell>
        )}

        {/* ── Psychometric Assessment ── */}
        {step === "psychometric" && (() => {
          const allAnswered = (psycQuestions?.length ?? 0) > 0
            && Object.keys(psychoAnswers).length >= (psycQuestions?.length ?? 0);
          const handlePsychoNext = async () => {
            if (existingPsycResult) { setStep(nextStep ?? "review"); return; }
            if (!allAnswered) { toast.error("Please answer all questions to continue."); return; }
            try {
              await submitPsychometric.mutateAsync(psychoAnswers);
              setStep(nextStep ?? "review");
            } catch { toast.error("Failed to save assessment. Please try again."); }
          };
          const PSYC_COLORS: Record<string, string> = {
            Vision: "#3b82f6", Execution: "#f59e0b", Leadership: "#8b5cf6",
            Innovation: "#10b981", Resilience: "#ef4444",
          };
          return (
            <StepShell
              title="Business Mindset Assessment"
              subtitle="Answer honestly — this helps us understand your entrepreneurial strengths and areas to focus on."
              onBack={prevStep ? () => setStep(prevStep) : undefined}
              onNext={handlePsychoNext}
              nextLabel={existingPsycResult ? "Continue" : "Submit & Continue"}
              nextDisabled={!existingPsycResult && !allAnswered}
              saving={submitPsychometric.isPending}
            >
              {psycQuestionsLoading || psycResultLoading ? (
                <div className="flex items-center justify-center py-12">
                  <div className="w-7 h-7 border-2 border-muted-foreground/20 border-t-[var(--color-accent)] rounded-full animate-spin" />
                </div>
              ) : existingPsycResult ? (
                <div className="space-y-4">
                  <div
                    className="p-4 rounded-xl flex items-center gap-3"
                    style={{
                      background: "color-mix(in srgb, var(--color-success, #22c55e) 8%, transparent)",
                      border: "1px solid color-mix(in srgb, var(--color-success, #22c55e) 20%, transparent)",
                    }}
                  >
                    <CheckCircle2 size={18} style={{ color: "var(--color-success, #22c55e)" }} />
                    <p className="text-sm font-semibold text-foreground">
                      Assessment completed — you can continue to the review step.
                    </p>
                  </div>
                  {existingPsycResult.results.categories.map((cat) => {
                    const color = PSYC_COLORS[cat.name] ?? "var(--color-accent)";
                    return (
                      <div key={cat.name} className="space-y-1.5">
                        <div className="flex justify-between text-xs font-medium">
                          <span className="text-foreground">{cat.name}</span>
                          <span style={{ color }}>{cat.label} ({cat.percentage}%)</span>
                        </div>
                        <div className="h-2 rounded-full overflow-hidden" style={{ background: OVERLAY }}>
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${cat.percentage}%`, background: color }}
                          />
                        </div>
                      </div>
                    );
                  })}
                  {existingPsycResult.results.recommendation && (
                    <p className="text-sm mt-2 leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
                      {existingPsycResult.results.recommendation}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-6">
                  {(psycQuestions ?? []).map((q, qi) => (
                    <div key={q.id} className="rounded-xl overflow-hidden" style={{ border: `1px solid ${BORDER}` }}>
                      <div className="px-5 py-3.5" style={{ background: OVERLAY }}>
                        <p className="text-xs font-bold uppercase tracking-widest mb-1" style={{ color: "var(--color-accent)" }}>
                          {q.category}
                        </p>
                        <p className="text-sm font-medium text-foreground">{qi + 1}. {q.questionText}</p>
                      </div>
                      <div className="divide-y" style={{ borderColor: BORDER }}>
                        {q.options.map((opt) => {
                          const selected = psychoAnswers[q.id] === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setPsychoAnswers((prev) => ({ ...prev, [q.id]: opt.id }))}
                              className="w-full flex items-center gap-3 px-5 py-3.5 text-left transition-all"
                              style={{
                                background: selected
                                  ? "color-mix(in srgb, var(--color-accent) 8%, transparent)"
                                  : "transparent",
                                borderLeft: selected
                                  ? "3px solid var(--color-accent)"
                                  : "3px solid transparent",
                              }}
                            >
                              <div
                                className="w-4 h-4 rounded-full shrink-0 border-2 flex items-center justify-center"
                                style={{
                                  borderColor: selected ? "var(--color-accent)" : "var(--color-text-subtle, #666)",
                                  background: selected ? "var(--color-accent)" : "transparent",
                                }}
                              >
                                {selected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                              </div>
                              <span className="text-sm text-foreground">{opt.text}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {(psycQuestions?.length ?? 0) > 0 && (
                    <p className="text-xs text-center" style={{ color: "var(--color-text-subtle)" }}>
                      {Object.keys(psychoAnswers).length} of {psycQuestions!.length} answered
                    </p>
                  )}
                </div>
              )}
            </StepShell>
          );
        })()}

        {/* ── Create your password ── */}
        {step === "password" && (
          <StepShell
            title="Create your password"
            subtitle="You sign in with a WhatsApp code. Mentorship also asks for this password once each time you sign in."
            onBack={prevStep ? () => setStep(prevStep) : undefined}
            onNext={async () => {
              if (passwordDone) { setStep(nextStep ?? "review"); return; }
              setPasswordError("");
              if (newPassword.length < 6) { setPasswordError("Password must be at least 6 characters."); return; }
              if (newPassword !== newPasswordAgain) { setPasswordError("The two passwords do not match."); return; }
              try {
                await setOnboardingPassword.mutateAsync(newPassword);
                setPasswordDone(true);
                setNewPassword("");
                setNewPasswordAgain("");
                setStep(nextStep ?? "review");
              } catch (err) {
                setPasswordError((err as Error).message);
              }
            }}
            nextLabel={passwordDone ? "Continue" : "Save password"}
            saving={setOnboardingPassword.isPending}
          >
            {passwordDone ? (
              <p className="text-sm" style={{ color: "var(--color-success, #22c55e)" }}>Your password is saved.</p>
            ) : (
              <div className="space-y-4 max-w-sm">
                <div>
                  <label htmlFor="ob-password" className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Password</label>
                  <input
                    id="ob-password"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full h-11 rounded-xl px-4 text-sm outline-none border bg-transparent text-foreground"
                    style={{ borderColor: BORDER }}
                  />
                </div>
                <div>
                  <label htmlFor="ob-password-again" className="block text-xs font-medium mb-1.5" style={{ color: "var(--color-text-subtle)" }}>Type the password again</label>
                  <input
                    id="ob-password-again"
                    type="password"
                    autoComplete="new-password"
                    value={newPasswordAgain}
                    onChange={(e) => setNewPasswordAgain(e.target.value)}
                    className="w-full h-11 rounded-xl px-4 text-sm outline-none border bg-transparent text-foreground"
                    style={{ borderColor: BORDER }}
                  />
                </div>
                <p className="text-xs" style={{ color: "var(--color-text-subtle)" }}>At least 6 characters.</p>
                {passwordError && <p role="alert" className="text-xs" style={{ color: "var(--color-alert, #ef4444)" }}>{passwordError}</p>}
              </div>
            )}
          </StepShell>
        )}

        {/* ── Review & Submit ── */}
        {step === "review" && (
          <div className="p-6 md:p-8">
            <div className="max-w-2xl mx-auto">
              <h2 className="text-2xl font-bold text-foreground mb-2">Review & Submit</h2>
              <p className="text-sm mb-7" style={{ color: "var(--color-text-secondary)" }}>
                Double-check your details before submitting for admin review.
              </p>

              {/* Profile summary card */}
              {(profile.firstName || profile.profilePhotoUrl) && (
                <div
                  className="flex items-center gap-4 p-4 rounded-2xl mb-5"
                  style={{ background: "color-mix(in srgb, var(--color-accent) 6%, transparent)", border: `1px solid color-mix(in srgb, var(--color-accent) 18%, transparent)` }}
                >
                  <div
                    className="w-14 h-14 rounded-full overflow-hidden shrink-0 flex items-center justify-center"
                    style={{ background: OVERLAY }}
                  >
                    {profile.profilePhotoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={profile.profilePhotoUrl as string} alt="Profile" className="w-full h-full object-cover" />
                    ) : (
                      <Users size={22} className="text-muted-foreground" />
                    )}
                  </div>
                  <div>
                    <p className="font-semibold text-foreground">{[profile.firstName, profile.lastName].filter(Boolean).join(" ")}</p>
                    <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>{profile.businessName}</p>
                    {(profile.city || profile.state) && (
                      <p className="text-xs mt-0.5" style={{ color: "var(--color-text-subtle)" }}>{[profile.city, profile.state].filter(Boolean).join(", ")}</p>
                    )}
                  </div>
                </div>
              )}

              {/* Field list */}
              <div
                className="rounded-2xl overflow-hidden mb-5"
                style={{ border: `1px solid ${BORDER}` }}
              >
                {Object.entries(profile)
                  .filter(([k, v]) => v && !ANSWER_FLAGS.includes(k) && k !== "profilePhotoUrl" && !k.startsWith("challenge") && k !== "marketingChannels")
                  .map(([key, value], i, arr) => (
                    <div
                      key={key}
                      className="flex justify-between gap-4 px-4 py-3 text-sm"
                      style={{ borderBottom: i < arr.length - 1 ? `1px solid ${BORDER}` : undefined }}
                    >
                      <span className="text-xs capitalize shrink-0 pt-0.5" style={{ color: "var(--color-text-subtle)" }}>
                        {key === "weeklyLearningHours" ? "learning Hours Per Day" : key.replace(/([A-Z])/g, " $1")}
                      </span>
                      <span className="text-foreground text-right break-all">
                        {key === "weeklyLearningHours" ? `${value} ${value === 1 ? "hr" : "hrs"}` : String(value)}
                      </span>
                    </div>
                  ))}
                {((profile.marketingChannels as string[]) || []).length > 0 && (
                  <div className="flex justify-between gap-4 px-4 py-3 text-sm" style={{ borderTop: `1px solid ${BORDER}` }}>
                    <span className="text-xs pt-0.5" style={{ color: "var(--color-text-subtle)" }}>Marketing Channels</span>
                    <span className="text-foreground text-right">{(profile.marketingChannels as string[]).join(", ")}</span>
                  </div>
                )}
                {([profile.challenge1, profile.challenge2, profile.challenge3].filter(Boolean) as string[]).length > 0 && (
                  <div className="px-4 py-3" style={{ borderTop: `1px solid ${BORDER}` }}>
                    <p className="text-xs mb-2" style={{ color: "var(--color-text-subtle)" }}>Key Challenges</p>
                    {([profile.challenge1, profile.challenge2, profile.challenge3].filter(Boolean) as string[]).map((c, i) => (
                      <p key={i} className="text-sm text-foreground">{i + 1}. {c}</p>
                    ))}
                  </div>
                )}
              </div>

              {/* Document count */}
              <div
                className="flex items-center gap-3 px-4 py-3 rounded-xl mb-5"
                style={{
                  background: initialDocuments.length > 0
                    ? "color-mix(in srgb, var(--color-success, #22c55e) 8%, transparent)"
                    : "color-mix(in srgb, var(--color-alert, #ef4444) 8%, transparent)",
                  border: `1px solid ${initialDocuments.length > 0
                    ? "color-mix(in srgb, var(--color-success, #22c55e) 20%, transparent)"
                    : "color-mix(in srgb, var(--color-alert, #ef4444) 20%, transparent)"}`,
                }}
              >
                {initialDocuments.length > 0 ? (
                  <CheckCircle2 size={16} style={{ color: "var(--color-success, #22c55e)" }} />
                ) : (
                  <XCircle size={16} style={{ color: "var(--color-alert, #ef4444)" }} />
                )}
                <span className="text-sm font-medium text-foreground">
                  {initialDocuments.length > 0
                    ? `${initialDocuments.length} document${initialDocuments.length > 1 ? "s" : ""} uploaded`
                    : "No document uploaded — please go back and upload one"}
                </span>
              </div>

              {!readyToSubmit && missingFields.length > 0 && (
                <p className="text-sm mb-5 px-4 py-3 rounded-xl" style={{ background: "color-mix(in srgb, var(--color-alert, #ef4444) 8%, transparent)", border: "1px solid color-mix(in srgb, var(--color-alert, #ef4444) 20%, transparent)", color: "var(--color-alert, #ef4444)" }}>
                  Please fill in: {missingFields.map(fieldLabel).join(", ")}
                </p>
              )}
              {passwordMissing && (
                <p className="text-sm mb-5 px-4 py-3 rounded-xl" style={{ background: "color-mix(in srgb, var(--color-alert, #ef4444) 8%, transparent)", border: "1px solid color-mix(in srgb, var(--color-alert, #ef4444) 20%, transparent)", color: "var(--color-alert, #ef4444)" }}>
                  Please create your password before submitting
                </p>
              )}
              {mentorshipMissing && (
                <p className="text-sm mb-5 px-4 py-3 rounded-xl" style={{ background: "color-mix(in srgb, var(--color-alert, #ef4444) 8%, transparent)", border: "1px solid color-mix(in srgb, var(--color-alert, #ef4444) 20%, transparent)", color: "var(--color-alert, #ef4444)" }}>
                  Please choose your mentorship modules before submitting
                </p>
              )}
              {unwatchedVideoSteps.length > 0 && (
                <p className="text-sm mb-5 px-4 py-3 rounded-xl" style={{ background: "color-mix(in srgb, var(--color-alert, #ef4444) 8%, transparent)", border: "1px solid color-mix(in srgb, var(--color-alert, #ef4444) 20%, transparent)", color: "var(--color-alert, #ef4444)" }}>
                  Please watch the required video{unwatchedVideoSteps.length > 1 ? "s" : ""} before submitting
                </p>
              )}

              <div className="flex justify-between items-center pt-5 border-t" style={{ borderColor: BORDER }}>
                <button
                  onClick={() => setStep(prevStep ?? "documents")}
                  className="px-5 py-2.5 rounded-xl text-sm font-medium transition-colors"
                  style={{ color: "var(--color-text-secondary)" }}
                >
                  Back
                </button>
                <button
                  onClick={handleSubmit}
                  disabled={!readyToSubmit || uploading || submit.isPending}
                  className="flex items-center gap-2 px-7 py-2.5 rounded-xl text-sm font-semibold text-white transition-all hover:opacity-90 disabled:opacity-40"
                  style={{
                    background: "var(--color-accent)",
                    boxShadow: "0 4px 18px color-mix(in srgb, var(--color-accent) 35%, transparent)",
                  }}
                >
                  {submit.isPending && (
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  )}
                  Submit for Approval
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function OnboardingPage() {
  const { data: state, isLoading } = useOnboardingState();

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-muted-foreground/20 border-t-[var(--color-accent)] rounded-full animate-spin" />
      </div>
    );
  }

  if (!state) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>Something went wrong. Please refresh.</p>
      </div>
    );
  }

  if (state.verificationStatus === "under_review") return <PendingReviewView submittedAt={state.onboardingSubmittedAt} />;
  if (state.verificationStatus === "rejected") return <RejectedView note={state.onboardingReviewNote} />;

  return (
    <OnboardingWizard
      needsPassword={state.hasPassword === false}
      initialProfile={state.profile as Record<string, any>}
      initialDocuments={state.documents}
      changesNote={state.verificationStatus === "changes_requested" ? state.onboardingReviewNote : null}
    />
  );
}
