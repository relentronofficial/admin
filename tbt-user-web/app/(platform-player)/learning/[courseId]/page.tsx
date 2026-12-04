"use client";

import { apiBase } from "@/lib/api/base";
import React, { use, useState, useRef, useEffect, useCallback, useMemo } from "react";
import { MAX_LIFELINES_HELD, heldLifelines } from '@/lib/lifelines';
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronLeft, ChevronRight, CheckCircle2, Play, Loader2, X, Zap, Award,
  Lock, Trophy, ChevronDown, ChevronUp, Share2, Check,
  AlertTriangle, ExternalLink, Clock, TrendingUp, RotateCcw, SkipForward,
  Brain, RefreshCw, PenLine, Timer, Coins, Download, ClipboardList, FileText,
  Heart, Bookmark, BookmarkCheck,
} from "lucide-react";
import { VideoPlayer } from "@/components/features/video/VideoPlayer";
import dynamic from "next/dynamic";
import type { PlyrPlayerHandle } from "@/components/features/video/PlyrPlayer";
const PlyrPlayer = dynamic(() => import("@/components/features/video/PlyrPlayer").then(m => ({ default: m.PlyrPlayer })), { ssr: false });
import { PageLoader } from "@/components/common/LoadingSpinner";
import { EpisodeResourcesSection } from "@/components/features/course/EpisodeResourcesSection";
import { EpisodeSideContent } from "@/components/features/course/EpisodeSideContent";
import { EpisodeCustomForm } from "@/components/features/course/EpisodeCustomForm";
import { useRegisterMedia, useSuppressAds } from "@/lib/ads/useRegisterMedia";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCourse, useLessonProgress, useMarkLessonComplete,
  useSubmitCourseQuiz, useCourseXp, useCertificateEligibility,
  useCourseLeaderboard, useRequestCourseAccess,
  useSaveReflection, useReflections,
  useEpisodeResources, useAllCourseEpisodeResources, useEpisodeTasks, useSubmitEpisodeTask, useUploadEpisodeTaskProof,
  useEpisodeTimerSession, useStartEpisodeTimer, useHeartbeatEpisodeTimer,
  useEpisodeLifelines, useUseEpisodeLifeline,
  useCourseLifelines, usePurchaseCourseLifelines,
  useCreateRazorpayOrder, useVerifyRazorpayPayment,
  useCreateCoinOrder, useVerifyCoinPayment,
  type EpisodeResource, type EpisodeTask, type CourseLifelineState,
} from "@/lib/hooks/useCourses";
import { AUTO_COMPLETE_FRACTION, AUTO_COMPLETE_RETRY_MS, genuineWatchedSeconds, shouldAutoComplete } from "@/lib/utils/lessonAutoComplete";
import { invalidateCoinBalance, useCoinBalance } from "@/lib/hooks/useCoins";
import { coursesService } from "@/lib/api/services/courses.service";
import { useSpendCoins, useUseProgramLifeline, useMyBatchProgram } from "@/lib/hooks/useBatchProgram";
import { useSavedVideos, useSaveVideo, useUnsaveVideo } from "@/lib/hooks/useDashboard";
import { useMe } from "@/lib/hooks/useUser";
import { getSocket } from "@/lib/socket/client";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import { WeeklyReportModal } from "@/components/features/reports/WeeklyReportModal";
import { normalizeBunnyUrl, withResumeTime } from "@/lib/utils/format";
import { toast } from "react-hot-toast";
import { cn } from "@/lib/utils/cn";
import { buildSectionGroups, completedLessonIds } from "@/lib/utils/sectionProgress";
import { buildRoadmapLevels } from "@/lib/utils/roadmapLevels";
import LearningRoadmap from "@/components/features/courses/LearningRoadmap";
import { VideoWatermark } from "@/components/features/video/VideoWatermark";
import { FeedbackModal } from "@/components/features/video/FeedbackModal";
import { useVideoFeedbackQuestions } from "@/lib/hooks/useVideoFeedback";
import type { Lesson } from "@/types";
import { useZrmCourse } from "@/lib/hooks/useZrmCourse";

/** The end-of-lesson quiz opens only after this fraction of the video has played. */
const END_QUIZ_FRACTION = 0.99;

type WatchState = "not_started" | "watching" | "paused" | "completed";

function isBunnyEmbed(url: string) {
  return url.includes("mediadelivery.net");
}

// Unified "lesson already done" check used in every place resumeAtSeconds is decided.
// Three signals, any one is sufficient:
//   1. completedIds (from progress query) — authoritative DB state
//   2. lesson.isCompleted (from course query) — may be stale but usually correct
//   3. durationSeconds threshold — 90% of stored duration (same as automatic completion)
// NOTE: there is intentionally NO position proximity heuristic — it was removed because
// |resumeAtSeconds - actualWatchedSecs| < 5 caused false positives for partially-watched lessons.
function lessonAlreadyDone(
  lessonId: string,
  completedIds: Set<string>,
  isCompleted: boolean | null | undefined,
  durationSeconds: number | null | undefined,
  actualWatchedSecs: number | null | undefined,
  resumeAtSeconds: number | null | undefined,
): boolean {
  if (completedIds.has(lessonId) || !!isCompleted) return true;
  const dur = durationSeconds ?? 0;
  const watched = actualWatchedSecs ?? 0;
  const resume = resumeAtSeconds ?? 0;
  if (dur > 0 && watched >= dur * AUTO_COMPLETE_FRACTION) return true;
  return false;
}

/**
 * The lock warning for a lesson. The server reports which lesson actually holds it back
 * (`lockedBy` — the first incomplete lesson earlier in the course); that is not always the
 * one listed just above it, e.g. when the sidebar shows a single module or section.
 */
function lessonLockedMessage(lesson: any): string {
  const by = lesson?.lockedBy as { id: string; title: string } | null | undefined;
  return by?.title
    ? `Complete “${by.title}” first to unlock this one.`
    : "Complete the previous lesson first to unlock this one.";
}

function fmtTime(secs: number): string {
  return `${Math.floor(secs / 60)}:${(secs % 60).toString().padStart(2, "0")}`;
}

function fmtDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m === 0) return `${s}s`;
  if (s === 0) return `${m}m`;
  return `${m}m ${s}s`;
}

function ordinal(n: number): string {
  if (n === 1) return "1st";
  if (n === 2) return "2nd";
  if (n === 3) return "3rd";
  return `${n}th`;
}

interface SelectedLesson {
  id: string;
  title: string;
  description?: string | null;
  videoUrl: string;
  hlsUrl?: string | null;
  durationSeconds: number;
  resumeAtSeconds?: number;
  actualWatchedSecs?: number;
  isCompleted?: boolean;
  sectionId?: string | null;
  sideContent?: any | null;
}

// ── Practice Arena Modal (Retrieval Practice + Interleaving) ─────────────────
// Science: Testing yourself on mixed material from all lessons is more effective
// than re-watching. Each retrieval attempt strengthens the memory trace.
// (Roediger & Karpicke, 2006; Kornell & Bjork, 2008)
// Only pulls questions from lessons the member has already completed — showing
// questions from unseen lessons spoils content and confuses learners.
function PracticeArenaModal({ course, completedIds, onClose }: { course: any; completedIds: Set<string>; onClose: () => void }) {
  const questions = useMemo<Array<{ q: any; lessonTitle: string }>>(() => {
    const qs: Array<{ q: any; lessonTitle: string }> = [];
    for (const lesson of course?.lessons ?? []) {
      if (!completedIds.has(lesson.id)) continue;
      const qd = (lesson as any).quizData;
      if (!qd?.questions?.length) continue;
      for (const q of qd.questions) {
        qs.push({ q, lessonTitle: lesson.title });
      }
    }
    const arr = [...qs];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }, [course, completedIds]);

  const [idx, setIdx] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);

  if (questions.length === 0) {
    return (
      <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
        <div
          className="w-full max-w-md rounded-2xl p-8 text-center space-y-4 shadow-2xl"
          style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-medium)" }}
        >
          <Brain size={40} className="mx-auto" style={{ color: "var(--color-text-disabled)" }} />
          <p className="text-foreground font-semibold">No quiz questions yet</p>
          <p className="text-sm" style={{ color: "var(--color-text-subtle)" }}>
            Complete lessons that have quizzes to unlock the Practice Arena. The more lessons you finish, the richer the practice session.
          </p>
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-lg text-sm font-semibold text-white"
            style={{ background: "var(--color-accent)" }}
          >
            Got it
          </button>
        </div>
      </div>
    );
  }

  const current = questions[idx];
  const correctOption = current.q.options?.find((o: any) => o.correct);

  const handleSelect = (optId: string) => { if (!revealed) setSelected(optId); };

  const handleReveal = () => {
    if (!selected) return;
    setRevealed(true);
    if (selected === correctOption?.id) setScore((s) => s + 1);
  };

  const handleNext = () => {
    if (idx + 1 >= questions.length) { setDone(true); }
    else { setIdx((i) => i + 1); setSelected(null); setRevealed(false); }
  };

  const pct = Math.round((score / questions.length) * 100);

  if (done) {
    return (
      <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
        <div
          className="w-full max-w-md rounded-2xl overflow-hidden shadow-2xl"
          style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-medium)" }}
        >
          <div className="px-6 py-5 border-b" style={{ borderColor: "var(--color-border-subtle)" }}>
            <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-accent)" }}>Practice Complete</p>
          </div>
          <div className="p-6 text-center space-y-4">
            <div className="text-5xl font-bold" style={{ color: pct >= (course?.passingScorePercent ?? 70) ? "var(--color-success)" : "var(--color-accent)" }}>
              {pct}%
            </div>
            <p className="font-semibold text-foreground">{score} / {questions.length} correct</p>
            <div
              className="flex items-start gap-2 px-3 py-3 rounded-lg text-xs text-left"
              style={{ background: "var(--color-surface-overlay)", color: "var(--color-text-subtle)" }}
            >
              <Brain size={13} className="shrink-0 mt-0.5" />
              <span>Each retrieval attempt strengthens the memory trace — even getting an answer wrong helps. Come back tomorrow for another round. <em>(Roediger & Karpicke, 2006)</em></span>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => { setIdx(0); setScore(0); setSelected(null); setRevealed(false); setDone(false); }}
                className="flex-1 py-2.5 rounded-lg text-sm font-semibold border transition-opacity hover:opacity-80"
                style={{ borderColor: "var(--color-border-strong)", color: "var(--color-text-normal)" }}
              >
                Practice Again
              </button>
              <button
                onClick={onClose}
                className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-white"
                style={{ background: "var(--color-accent)" }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        className="w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl"
        style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-medium)" }}
      >
        <div className="px-6 py-4 border-b flex items-center justify-between" style={{ borderColor: "var(--color-border-subtle)" }}>
          <div>
            <div className="flex items-center gap-2">
              <Brain size={13} style={{ color: "var(--color-accent)" }} />
              <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-accent)" }}>
                Practice Arena
              </p>
              <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold" style={{ background: "var(--color-surface-overlay-md)", color: "var(--color-text-subtle)" }}>
                Retrieval Practice
              </span>
            </div>
            <p className="text-[11px] mt-0.5 truncate max-w-xs" style={{ color: "var(--color-text-subtle)" }}>
              {current.lessonTitle}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-bold" style={{ color: "var(--color-text-subtle)" }}>{idx + 1}/{questions.length}</span>
            <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors"><X size={18} /></button>
          </div>
        </div>

        <div className="h-1" style={{ background: "var(--color-surface-overlay-md)" }}>
          <div
            className="h-full transition-all duration-300"
            style={{ width: `${((idx) / questions.length) * 100}%`, background: "var(--color-accent)" }}
          />
        </div>

        <div className="p-6 space-y-4">
          <p className="text-sm font-semibold text-foreground leading-snug">{current.q.question}</p>
          <div className="space-y-2">
            {current.q.options?.map((opt: any) => {
              let bg = "transparent";
              let borderColor = "var(--color-border-medium)";
              let color = "var(--color-text-normal)";
              if (revealed) {
                if (opt.correct) { bg = "color-mix(in srgb, var(--color-success) 18%, transparent)"; borderColor = "var(--color-success)"; color = "var(--color-text-strong)"; }
                else if (opt.id === selected) { bg = "color-mix(in srgb, var(--color-accent) 15%, transparent)"; borderColor = "var(--color-accent)"; color = "var(--color-text-normal)"; }
              } else if (selected === opt.id) {
                borderColor = "var(--color-accent)"; bg = "color-mix(in srgb, var(--color-accent) 15%, transparent)"; color = "var(--color-text-strong)";
              }
              return (
                <button
                  key={opt.id}
                  onClick={() => handleSelect(opt.id)}
                  className="w-full text-left px-4 py-2.5 rounded-lg text-sm transition-all border"
                  style={{ background: bg, borderColor, color }}
                >
                  {opt.text}
                </button>
              );
            })}
          </div>
          {!revealed ? (
            <button
              onClick={handleReveal}
              disabled={!selected}
              className="w-full py-3 rounded-lg text-sm font-semibold text-white disabled:opacity-40 transition-opacity"
              style={{ background: "var(--color-accent)" }}
            >
              Check Answer
            </button>
          ) : (
            <button
              onClick={handleNext}
              className="w-full py-3 rounded-lg text-sm font-semibold text-white transition-opacity hover:opacity-90"
              style={{ background: "var(--color-accent)" }}
            >
              {idx + 1 >= questions.length ? "See Results" : "Next →"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Reflection Modal (Elaborative Interrogation) ──────────────────────────────
// Science: Generating explanations in your own words improves comprehension and
// long-term retention by ~40% vs. passive review.
// (Pressley, McDaniel, Turnure, Wood & Ahmad, 1987)
function ReflectionModal({ lessonId, lessonTitle, courseId, onClose }: {
  lessonId: string; lessonTitle: string; courseId: string; onClose: (saved?: boolean) => void;
}) {
  const { uiStrings } = useSiteConfig();
  const [text, setText] = useState("");
  const [saved, setSaved] = useState(false);
  const saveReflection = useSaveReflection(courseId);

  const title        = uiStrings?.reflectTitle        ?? "Reflect & Retain";
  const prefix       = uiStrings?.reflectPromptPrefix ?? "What's one thing from";
  const suffix       = uiStrings?.reflectPromptSuffix ?? "you'll actually apply?";
  const placeholder  = uiStrings?.reflectPlaceholder  ?? "Write in your own words — 2-3 sentences is enough…";
  const skipLabel    = uiStrings?.reflectSkipLabel    ?? "Skip";
  const saveLabel    = uiStrings?.reflectSaveLabel    ?? "Save Reflection";
  const savedLabel   = uiStrings?.reflectSavedLabel   ?? "✓ Saved!";

  const handleSave = () => {
    try {
      const all = JSON.parse(localStorage.getItem("tbt_reflections") || "{}");
      all[`${courseId}:${lessonId}`] = { text, savedAt: Date.now(), lessonTitle };
      localStorage.setItem("tbt_reflections", JSON.stringify(all));
    } catch {}
    saveReflection.mutate({ lessonId, text });
    setSaved(true);
    setTimeout(() => onClose(true), 900);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        className="w-full max-w-md rounded-2xl overflow-hidden shadow-2xl"
        style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-medium)" }}
      >
        <div className="px-6 py-5 border-b" style={{ borderColor: "var(--color-border-subtle)" }}>
          <div className="flex items-center gap-2 mb-1">
            <PenLine size={13} style={{ color: "var(--color-accent)" }} />
            <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-accent)" }}>{title}</p>
          </div>
          <p className="text-sm font-semibold text-foreground leading-snug">
            {prefix} <span className="italic" style={{ color: "var(--color-text-normal)" }}>"{lessonTitle}"</span> {suffix}
          </p>
        </div>
        <div className="p-5 space-y-4">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholder}
            autoFocus
            rows={4}
            className="w-full rounded-xl p-3.5 text-sm text-foreground resize-none outline-none placeholder:opacity-40"
            style={{
              background: "var(--color-surface-overlay)",
              border: "1px solid var(--color-border-medium)",
            }}
          />
          <div
            className="flex items-start gap-2 px-3 py-2.5 rounded-lg text-xs"
            style={{ background: "var(--color-surface-overlay)", color: "var(--color-text-subtle)" }}
          >
            <Brain size={13} className="shrink-0 mt-0.5" />
            <span>
              Explaining concepts in your own words (Elaborative Interrogation) boosts retention by ~40% compared to re-watching.{" "}
              <em>Pressley et al., 1992</em>
            </span>
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => onClose(false)}
              className="flex-1 py-2.5 rounded-lg text-sm font-semibold border transition-opacity hover:opacity-80"
              style={{ borderColor: "var(--color-border-medium)", color: "var(--color-text-subtle)" }}
            >
              {skipLabel}
            </button>
            <button
              onClick={handleSave}
              disabled={!text.trim() || saved}
              className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-white transition-opacity disabled:opacity-40"
              style={{ background: saved ? "var(--color-success)" : "var(--color-accent)" }}
            >
              {saved ? savedLabel : saveLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Reflections Viewer Modal ──────────────────────────────────────────────────
function ReflectionsViewerModal({ reflections, lessons, onClose }: {
  reflections: Array<{ lessonId: string; text: string; savedAt: string }>;
  lessons: any[];
  onClose: () => void;
}) {
  const lessonMap = new Map(lessons.map((l: any) => [l.id, l.title]));
  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        className="w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl flex flex-col"
        style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-medium)", maxHeight: "80vh" }}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b shrink-0" style={{ borderColor: "var(--color-border-subtle)" }}>
          <div className="flex items-center gap-2">
            <PenLine size={14} style={{ color: "var(--color-accent)" }} />
            <p className="text-sm font-bold text-foreground">My Reflections</p>
            <span className="text-xs px-1.5 py-0.5 rounded-full font-semibold" style={{ background: "color-mix(in srgb, var(--color-accent) 15%, transparent)", color: "var(--color-accent)" }}>
              {reflections.length}
            </span>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:opacity-70 transition-opacity">
            <X size={16} style={{ color: "var(--color-text-subtle)" }} />
          </button>
        </div>
        <div className="overflow-y-auto flex-1 divide-y" style={{ borderColor: "var(--color-border-subtle)" }}>
          {reflections.map((r) => (
            <div key={r.lessonId} className="px-6 py-4">
              <p className="text-[11px] font-bold uppercase tracking-widest mb-1" style={{ color: "var(--color-accent)" }}>
                {lessonMap.get(r.lessonId) ?? "Lesson"}
              </p>
              <p className="text-sm text-foreground leading-relaxed">{r.text}</p>
              <p className="text-xs mt-1.5" style={{ color: "var(--color-text-disabled)" }}>
                {new Date(r.savedAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Mid-Video Cue Quiz Modal ──────────────────────────────────────────────────
// Science: Interleaved testing during learning improves retention more than
// end-of-lesson testing alone. (Kornell & Bjork, 2008; Roediger et al., 2011)
function CueQuizModal({ questions, onClose }: { questions: any[]; onClose: () => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState(false);

  const allAnswered = questions.length > 0 && questions.every((q: any) => answers[q.id]);
  const correctCount = revealed
    ? questions.filter((q: any) => answers[q.id] === q.options?.find((o: any) => o.correct)?.id).length
    : 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/88 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        className="w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl"
        style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-medium)" }}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b flex items-center gap-3" style={{ borderColor: "var(--color-border-subtle)" }}>
          <div
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold"
            style={{ background: "color-mix(in srgb, var(--color-alert) 15%, transparent)", color: "var(--color-alert)" }}
          >
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
            Video paused
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-accent)" }}>Quick Check</p>
            <p className="text-[10px] mt-0.5" style={{ color: "var(--color-text-subtle)" }}>Answer to continue watching</p>
          </div>
        </div>

        {/* Questions */}
        <div className="p-5 space-y-5 max-h-[55vh] overflow-y-auto">
          {questions.map((q: any, qi: number) => (
            <div key={q.id}>
              <p className="text-sm font-semibold text-foreground leading-snug mb-3">{qi + 1}. {q.question}</p>
              <div className="space-y-2">
                {q.options?.map((opt: any) => {
                  let bg = "transparent";
                  let borderColor = "var(--color-border-medium)";
                  let color = "var(--color-text-normal)";
                  if (revealed) {
                    if (opt.correct) { bg = "color-mix(in srgb, var(--color-success) 15%, transparent)"; borderColor = "var(--color-success)"; color = "var(--color-text-strong)"; }
                    else if (opt.id === answers[q.id]) { bg = "color-mix(in srgb, var(--color-accent) 12%, transparent)"; borderColor = "var(--color-accent)"; }
                  } else if (answers[q.id] === opt.id) {
                    bg = "color-mix(in srgb, var(--color-accent) 15%, transparent)"; borderColor = "var(--color-accent)"; color = "var(--color-text-strong)";
                  }
                  return (
                    <button
                      key={opt.id}
                      onClick={() => !revealed && setAnswers(prev => ({ ...prev, [q.id]: opt.id }))}
                      className="w-full text-left px-4 py-2.5 rounded-lg text-sm border transition-all"
                      style={{ background: bg, borderColor, color }}
                    >
                      {opt.text}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="px-5 pb-5 pt-2">
          {!revealed ? (
            <button
              onClick={() => setRevealed(true)}
              disabled={!allAnswered}
              className="w-full py-3 rounded-xl text-sm font-semibold text-white disabled:opacity-40 transition-opacity"
              style={{ background: "var(--color-accent)" }}
            >
              Check Answers
            </button>
          ) : (
            <div className="space-y-3">
              <div className="text-center py-1">
                <p className="text-2xl font-bold" style={{ color: correctCount === questions.length ? "var(--color-success)" : "var(--color-accent)" }}>
                  {correctCount}/{questions.length}
                </p>
                <p className="text-xs mt-0.5" style={{ color: "var(--color-text-subtle)" }}>correct</p>
              </div>
              <button
                onClick={onClose}
                className="w-full py-3 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90"
                style={{ background: "var(--color-accent)" }}
              >
                Continue Watching →
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Instructor Card ───────────────────────────────────────────────────────────
function InstructorCard({ instructor }: { instructor: { fullName: string; designation?: string | null; profilePhotoUrl?: string | null } }) {
  return (
    <div
      className="flex items-center gap-3 px-4 py-3 rounded-xl"
      style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}
    >
      {instructor.profilePhotoUrl ? (
        <img src={instructor.profilePhotoUrl} alt={instructor.fullName} className="w-10 h-10 rounded-full object-cover shrink-0" />
      ) : (
        <div
          className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sm font-bold text-foreground"
          style={{ background: "color-mix(in srgb, var(--color-accent) 25%, var(--color-surface-overlay-md))" }}
        >
          {instructor.fullName[0]}
        </div>
      )}
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-text-subtle)" }}>Instructor</p>
        <p className="text-sm font-semibold text-foreground truncate">{instructor.fullName}</p>
        {instructor.designation && (
          <p className="text-xs truncate" style={{ color: "var(--color-text-subtle)" }}>{instructor.designation}</p>
        )}
      </div>
    </div>
  );
}

// ── Access Expiry Warning ─────────────────────────────────────────────────────
function ExpiryWarning({ expiresAt }: { expiresAt: string }) {
  const daysLeft = Math.ceil((new Date(expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (daysLeft > 7) return null;
  return (
    <div
      className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm"
      style={{
        background: "color-mix(in srgb, var(--color-alert) 12%, transparent)",
        border: "1px solid color-mix(in srgb, var(--color-alert) 30%, transparent)",
      }}
    >
      <AlertTriangle size={16} style={{ color: "var(--color-alert)", flexShrink: 0 }} />
      <p className="text-foreground">
        Your access expires in{" "}
        <strong>{daysLeft <= 0 ? "less than a day" : `${daysLeft} day${daysLeft === 1 ? "" : "s"}`}</strong>. Complete it before it expires!
      </p>
    </div>
  );
}

// ── XP + Streak Widget ────────────────────────────────────────────────────────
function XpStreakWidget({ courseId }: { courseId: string }) {
  const { data: xp, isLoading } = useCourseXp(courseId);
  const hasActivity = xp && (xp.totalXp > 0 || xp.currentStreak > 0);
  return (
    <div
      className="rounded-xl overflow-hidden"
      style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}
    >
      <div className="px-4 py-3 border-b flex items-center gap-2" style={{ borderColor: "var(--color-border-subtle)" }}>
        <Zap size={13} style={{ color: "var(--color-accent)" }} />
        <span className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-text-subtle)" }}>Your Stats</span>
      </div>
      <div className="p-3 grid grid-cols-3 gap-3">
        {[
          { label: "Total XP", value: isLoading ? "—" : (xp?.totalXp ?? 0), icon: <Zap size={16} />, accent: true },
          { label: "Streak", value: isLoading ? "—" : `${xp?.currentStreak ?? 0}d`, icon: <TrendingUp size={16} />, accent: false },
          { label: "Best", value: isLoading ? "—" : `${xp?.longestStreak ?? 0}d`, icon: <Trophy size={16} />, accent: false },
        ].map(({ label, value, icon, accent }) => (
          <div
            key={label}
            className="rounded-xl p-3 text-center"
            style={{ background: "var(--color-surface-overlay)" }}
          >
            <div className="flex justify-center mb-1" style={{ color: accent ? "var(--color-accent)" : "var(--color-text-subtle)" }}>
              {icon}
            </div>
            <p className="text-base font-bold text-foreground">{value}</p>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-subtle)" }}>{label}</p>
          </div>
        ))}
      </div>
      {!hasActivity && !isLoading && (
        <p className="text-xs text-center pb-3 px-4" style={{ color: "var(--color-text-disabled)" }}>
          Complete lessons to start earning XP and building your streak!
        </p>
      )}
    </div>
  );
}

// ── Leaderboard Widget ────────────────────────────────────────────────────────
function LeaderboardWidget({ courseId }: { courseId: string }) {
  const { data: lb } = useCourseLeaderboard(courseId);
  const [open, setOpen] = useState(true);
  const top5 = lb?.leaderboard?.slice(0, 5) ?? [];
  return (
    <div
      className="rounded-xl overflow-hidden"
      style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}
    >
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold text-foreground hover:opacity-80 transition-opacity"
      >
        <div className="flex items-center gap-2">
          <Trophy size={15} style={{ color: "var(--color-accent)" }} />
          Leaderboard
          {lb?.myRank && (
            <span
              className="text-xs px-2 py-0.5 rounded-full font-bold"
              style={{
                background: "color-mix(in srgb, var(--color-accent) 15%, transparent)",
                color: "var(--color-accent)",
              }}
            >
              #{lb.myRank}
            </span>
          )}
        </div>
        {open
          ? <ChevronUp size={14} style={{ color: "var(--color-text-subtle)" }} />
          : <ChevronDown size={14} style={{ color: "var(--color-text-subtle)" }} />}
      </button>
      {open && (
        <div className="border-t" style={{ borderColor: "var(--color-border-subtle)" }}>
          {top5.length === 0 ? (
            <div className="py-6 text-center space-y-1">
              <Trophy size={22} className="mx-auto text-muted-foreground opacity-20" />
              <p className="text-xs mt-2" style={{ color: "var(--color-text-subtle)" }}>
                No one has earned XP yet — be the first!
              </p>
            </div>
          ) : (
            top5.map((entry: any, i: number) => {
              const isMe = !!entry.isMe;
              const name = entry.member
                ? [entry.member.firstName, entry.member.lastName].filter(Boolean).join(" ") || "Member"
                : "Member";
              return (
                <div
                  key={entry.memberId ?? i}
                  className="flex items-center gap-3 px-4 py-2.5 text-sm border-b last:border-b-0"
                  style={{
                    borderColor: "var(--color-border-subtle)",
                    background: isMe ? "color-mix(in srgb, var(--color-accent) 10%, transparent)" : "transparent",
                  }}
                >
                  <span
                    className="w-5 text-xs font-bold text-center shrink-0"
                    style={{ color: i < 3 ? "var(--color-accent)" : "var(--color-text-subtle)" }}
                  >
                    {i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `#${i + 1}`}
                  </span>
                  <span className="flex-1 truncate" style={{ color: isMe ? "var(--color-accent)" : "var(--color-text-normal)" }}>
                    {name}
                    {isMe && <span className="ml-1 text-[10px]" style={{ color: "var(--color-accent)" }}> (you)</span>}
                  </span>
                  <span className="text-xs font-bold flex items-center gap-1" style={{ color: "var(--color-accent)" }}>
                    <Zap size={11} />{entry.totalXp ?? 0}
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

// ── Related Courses ───────────────────────────────────────────────────────────
function RelatedCourses({ courses, title }: { courses: any[]; title: string }) {
  if (!courses?.length) return null;
  return (
    <div>
      <p className="text-sm font-semibold text-foreground mb-3">{title}</p>
      <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1">
        {courses.map((c: any) => (
          <a
            key={c.id}
            href={`/learning/${c.id}`}
            className="shrink-0 w-48 rounded-xl overflow-hidden group"
            style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}
          >
            <div className="aspect-video relative overflow-hidden">
              {c.thumbnailUrl ? (
                <img
                  src={c.thumbnailUrl}
                  alt={c.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center" style={{ background: "var(--color-surface-overlay)" }}>
                  <Play size={20} style={{ color: "var(--color-accent)" }} />
                </div>
              )}
            </div>
            <div className="p-2.5">
              <p className="text-xs font-medium text-foreground line-clamp-2 leading-snug">{c.title}</p>
              {c.price != null && Number(c.price) > 0 && (
                <p className="text-xs mt-1 font-semibold" style={{ color: "var(--color-accent)" }}>
                  ₹{Number(c.price).toLocaleString("en-IN")}
                </p>
              )}
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}

// Razorpay is usable when the backend says so (course.razorpayEnabled — it holds
// the keys and hands Checkout the keyId per order). NEXT_PUBLIC_RAZORPAY_KEY_ID is
// only a fallback for older API responses: the Cloud Run `--source` build never
// received it, which hid every Razorpay button in production.
function isRazorpayEnabled(course: any): boolean {
  if (typeof course?.razorpayEnabled === "boolean") return course.razorpayEnabled;
  return Boolean(process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID);
}

// ── Paywall View ──────────────────────────────────────────────────────────────
function PaywallView({ course: courseRaw, courseId }: { course: any; courseId: string }) {
  const course = courseRaw as any;
  const requestAccess = useRequestCourseAccess();
  const createOrder = useCreateRazorpayOrder();
  const verifyPayment = useVerifyRazorpayPayment();
  const { data: meData } = useMe();
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const lessons = course.lessons ?? [];

  const hasPrice = course.price != null && Number(course.price) > 0;
  const razorpayOn = isRazorpayEnabled(course);
  const hasPriceForRazorpay = hasPrice && !course.pendingPayment;
  const showRazorpay = hasPriceForRazorpay && razorpayOn;
  // A pending non-Razorpay request (an earlier "Get Access" / payment-link request
  // waiting on an admin) must not block paying online — offer Razorpay there too.
  const canPayPendingWithRazorpay =
    !!course.pendingPayment && course.pendingPayment.method !== "razorpay" && hasPrice && razorpayOn;

  // Load Razorpay Checkout.js as soon as we know the course has a price
  useEffect(() => {
    if (Number(course.price) <= 0) return;
    if (document.getElementById("rzp-checkout-js")) return;
    const s = document.createElement("script");
    s.id = "rzp-checkout-js";
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    document.body.appendChild(s);
  }, [course.price]);

  const handleRazorpayPay = async () => {
    // Fix #6: guard against script not yet loaded
    if (!(window as any).Razorpay) {
      toast.error("Payment system loading, please try again in a moment.");
      return;
    }
    try {
      const order = await createOrder.mutateAsync(courseId);
      const { orderId, amount, currency, keyId, paymentRecordId } = order.data as any;

      const options: any = {
        key: keyId,
        amount,
        currency,
        order_id: orderId,
        name: "Tamil Business Tribe",
        description: course.title,
        image: course.thumbnailUrl ?? undefined,
        handler: async (response: any) => {
          setCheckoutOpen(false);
          try {
            await verifyPayment.mutateAsync({
              courseId,
              razorpayOrderId: orderId,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
              paymentRecordId,
            });
            // Receipt copy (#8): show amount + payment ID so member has a reference
            const paidAmount = `₹${(amount / 100).toLocaleString("en-IN")}`;
            toast.success(
              `Payment of ${paidAmount} successful! Check your WhatsApp for confirmation. Ref: ${response.razorpay_payment_id}`,
              { duration: 8000 }
            );
          } catch {
            toast.error(
              `Payment received but verification failed. Keep your payment ID ${response.razorpay_payment_id} and contact support.`,
              { duration: 10000 }
            );
          }
        },
        prefill: {
          name: (meData as any)?.name ?? "",
          contact: (meData as any)?.phone ?? "",
        },
        theme: { color: "#dc2626" },
        modal: {
          ondismiss: () => { setCheckoutOpen(false); },
        },
      };

      const rzp = new (window as any).Razorpay(options);

      rzp.on("payment.failed", (resp: any) => {
        setCheckoutOpen(false);
        const reason =
          resp?.error?.description ??
          resp?.error?.reason ??
          "Payment failed. Please try a different card or contact your bank.";
        toast.error(reason, { duration: 6000 });
      });

      setCheckoutOpen(true);
      rzp.open();
    } catch (e: any) {
      toast.error(e.message || "Could not initiate payment. Please try again.");
    }
  };

  const handleGetAccess = async () => {
    try {
      await requestAccess.mutateAsync(courseId);
      toast.success("Access request sent! We'll notify you shortly.");
    } catch (e: any) {
      toast.error(e.message || "Failed to request access.");
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Banner */}
      <div
        className="relative w-full aspect-video rounded-xl overflow-hidden"
        style={{ background: "var(--color-bg-surface)" }}
      >
        {course.thumbnailUrl ? (
          <img src={course.thumbnailUrl} alt={course.title} className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Lock size={48} style={{ color: "var(--color-text-disabled)" }} />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent flex flex-col justify-end p-6">
          <h1 className="text-2xl font-bold leading-tight overlay-text">{course.title}</h1>
          {course.description && (
            <p className="text-sm mt-1 line-clamp-2 overlay-meta">
              {course.description}
            </p>
          )}
          <div className="flex items-center gap-3 mt-3">
            {course.level && (
              <span
                className="text-xs capitalize px-2.5 py-1 rounded-full font-medium overlay-meta"
                style={{ background: "rgba(255,255,255,0.15)", backdropFilter: "blur(4px)" }}
              >
                {course.level}
              </span>
            )}
            {lessons.length > 0 && (
              <span className="text-xs overlay-meta">
                {lessons.length} lesson{lessons.length !== 1 ? "s" : ""}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Instructor */}
      {course.instructor && <InstructorCard instructor={course.instructor} />}

      {/* Purchase CTA */}
      <div
        className="rounded-xl p-5 space-y-4"
        style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-medium)" }}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-text-subtle)" }}>
              Get Access
            </p>
            {course.price != null && Number(course.price) > 0 ? (
              <p className="text-3xl font-bold text-foreground mt-1">
                ₹{Number(course.price).toLocaleString("en-IN")}
              </p>
            ) : (
              <p className="text-lg font-semibold text-foreground mt-1">Contact us for pricing</p>
            )}
            {course.accessType === "lifetime" ? (
              <p className="text-xs mt-1" style={{ color: "var(--color-text-subtle)" }}>Lifetime access</p>
            ) : course.accessDurationDays ? (
              <p className="text-xs mt-1" style={{ color: "var(--color-text-subtle)" }}>
                {course.accessDurationDays}-day access
              </p>
            ) : null}
          </div>
          <Lock size={32} style={{ color: "var(--color-text-disabled)", flexShrink: 0 }} />
        </div>

        {course.pendingPayment ? (
          <div className="space-y-3">
            <div
              className="flex items-center gap-2 px-4 py-3 rounded-lg text-sm"
              style={{
                background: "color-mix(in srgb, var(--color-alert) 12%, transparent)",
                border: "1px solid color-mix(in srgb, var(--color-alert) 25%, transparent)",
              }}
            >
              <Loader2 size={14} style={{ color: "var(--color-alert)" }} className="animate-spin" />
              <span style={{ color: "var(--color-text-normal)" }}>Payment pending — awaiting confirmation</span>
            </div>
            {(course.pendingPayment.method === "razorpay" && course.pendingPayment.razorpayOrderId) || canPayPendingWithRazorpay ? (
              <button
                onClick={handleRazorpayPay}
                disabled={createOrder.isPending || verifyPayment.isPending || checkoutOpen}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ background: "var(--color-accent)" }}
              >
                {createOrder.isPending || verifyPayment.isPending ? (
                  <><Loader2 size={14} className="animate-spin" /> Processing...</>
                ) : (
                  <>Pay ₹{Number(course.price).toLocaleString("en-IN")} now</>
                )}
              </button>
            ) : course.pendingPayment.paymentUrl ? (
              <button
                onClick={() => window.open(course.pendingPayment.paymentUrl, "_blank")}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold transition-opacity hover:opacity-80"
                style={{ border: "1px solid color-mix(in srgb, var(--color-accent) 40%, transparent)", color: "var(--color-accent)" }}
              >
                <ExternalLink size={14} /> Complete Payment
              </button>
            ) : null}
          </div>
        ) : showRazorpay ? (
          <button
            onClick={handleRazorpayPay}
            disabled={createOrder.isPending || verifyPayment.isPending || checkoutOpen}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ background: "var(--color-accent)" }}
          >
            {createOrder.isPending || verifyPayment.isPending ? (
              <><Loader2 size={14} className="animate-spin" /> Processing...</>
            ) : (
              <>Pay ₹{Number(course.price).toLocaleString("en-IN")} now</>
            )}
          </button>
        ) : (
          <button
            onClick={handleGetAccess}
            disabled={requestAccess.isPending}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ background: "var(--color-accent)" }}
          >
            {requestAccess.isPending ? (
              <><Loader2 size={14} className="animate-spin" /> Sending request...</>
            ) : (
              <><Lock size={14} /> Get Access</>
            )}
          </button>
        )}
      </div>

      {/* Locked lesson preview */}
      {lessons.length > 0 && (
        <div className="rounded-xl overflow-hidden border" style={{ borderColor: "var(--color-border-subtle)" }}>
          <div
            className="px-4 py-3 border-b text-sm font-semibold"
            style={{ borderColor: "var(--color-border-subtle)", background: "var(--color-bg-surface)", color: "var(--color-text-normal)" }}
          >
            {lessons.length} {lessons.length === 1 ? "Lesson" : "Lessons"} — Preview
          </div>
          <div>
            {(() => {
              const previewSections: any[] = course.sections ?? [];
              // Same grouping as the member sidebar (section sortOrder, then General);
              // no progress here — the member has no access yet.
              const rows = buildSectionGroups(lessons as any[], previewSections, []).flatMap((group) =>
                group.lessons.map((lesson: any, i: number) => ({ lesson, group, first: i === 0 })),
              );
              return rows.map(({ lesson, group, first }, idx: number) => {
                const showHeader = previewSections.length > 0 && first;
                return (
                  <React.Fragment key={lesson.id}>
                    {showHeader && (
                      <div className="flex items-center gap-3 px-4 py-2 border-b text-[10px] font-bold uppercase tracking-wide" style={{ color: "var(--color-text-subtle)", background: "var(--color-bg-surface)", borderColor: "var(--color-border-subtle)" }}>
                        <span className="flex-1 truncate">{group.section?.title ?? "General"}</span>
                        <span className="shrink-0 tabular-nums">{group.total}</span>
                      </div>
                    )}
                    <div
                      className="flex items-center gap-4 px-4 py-4 border-b last:border-b-0"
                      style={{ borderColor: "var(--color-border-subtle)", background: "var(--color-bg-surface)" }}
                    >
                      <span
                        className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold"
                        style={{ background: "var(--color-surface-overlay-md)", color: "var(--color-text-disabled)" }}
                      >
                        {idx + 1}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate" style={{ color: "var(--color-text-normal)" }}>
                          {lesson.title}
                        </p>
                        {lesson.durationSeconds > 0 && (
                          <p className="text-xs mt-0.5 flex items-center gap-1" style={{ color: "var(--color-text-disabled)" }}>
                            <Clock size={10} /> {fmtDuration(lesson.durationSeconds)}
                          </p>
                        )}
                      </div>
                      <Lock size={13} style={{ color: "var(--color-text-disabled)", flexShrink: 0 }} />
                    </div>
                  </React.Fragment>
                );
              });
            })()}
          </div>
        </div>
      )}

      {/* Upsell */}
      {course.upsellCourses?.length > 0 && (
        <RelatedCourses courses={course.upsellCourses} title="You might also like" />
      )}
    </div>
  );
}

// Admin-entered task link → a safe absolute http(s) URL, or null. Adds https://
// when the admin typed a bare domain; anything else (javascript:, mailto:…) is dropped.
function safeTaskLink(raw?: string | null): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

// ── Weekly report lock ───────────────────────────────────────────────────────
// From Saturday 6:00 PM IST until the member submits this week's report, the server sends
// no playable URL (course.weeklyReportLocked) and this card replaces the player.
function WeeklyReportLockedCard() {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="w-full aspect-video rounded-xl flex items-center justify-center p-6 text-center"
      style={{ background: "var(--color-bg-surface)", border: "1px solid color-mix(in srgb, var(--color-alert) 30%, transparent)" }}
    >
      <div className="max-w-sm space-y-3">
        <div className="mx-auto w-12 h-12 rounded-full flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--color-alert) 15%, transparent)" }}>
          <Lock size={20} style={{ color: "var(--color-alert)" }} />
        </div>
        <p className="text-base font-bold" style={{ color: "var(--color-text-normal)" }}>Submit your weekly report to continue</p>
        <p className="text-xs leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
          Weekly reports are due every Saturday by 6:00 PM. Course videos stay locked until this week&apos;s report is submitted.
        </p>
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-lg text-white transition-opacity hover:opacity-90"
          style={{ background: "var(--color-accent)" }}
        >
          <FileText size={14} /> Submit weekly report
        </button>
      </div>
      {open && <WeeklyReportModal onClose={() => setOpen(false)} />}
    </div>
  );
}

// ── Episode Task Item (submit + review-status) ──────────────────────────────
function EpisodeTaskItem({
  episodeId, task, index, onPauseVideo, onResumeVideo,
}: {
  episodeId: string;
  task: EpisodeTask;
  index: number;
  onPauseVideo?: () => void;
  onResumeVideo?: () => void;
}) {
  const submitTask = useSubmitEpisodeTask(episodeId);
  const uploadProof = useUploadEpisodeTaskProof(episodeId);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [textValue, setTextValue] = useState(task.submission?.responseValue ?? "");
  const [urlValue, setUrlValue] = useState(task.submission?.proofUrl ?? "");
  const [uploading, setUploading] = useState(false);
  // Tracks whether this task item has paused the video — ensures we only resume
  // if we were the one to pause, and avoids calling pause more than once.
  const didPauseRef = useRef(false);

  const { uiStrings } = useSiteConfig();
  const resourceHref = safeTaskLink(task.contentUrl);
  const proofType = task.proofType || "watch";
  const status = task.submission?.status ?? null;
  const needsChanges = status === "rejected" || status === "resubmission_required";
  // The form is open when nothing is submitted yet or the admin asked for changes.
  // Otherwise the member sees their submission and opens the form with "Edit submission".
  const [editing, setEditing] = useState(status === null || needsChanges);
  useEffect(() => { if (needsChanges) setEditing(true); }, [needsChanges]);
  const isEditable = editing;
  const hasSubmission = !!task.submission;
  const submittedHref = safeTaskLink(task.submission?.proofUrl);

  const finishSubmit = () => {
    setEditing(false);
    if (didPauseRef.current) {
      didPauseRef.current = false;
      onResumeVideo?.();
    }
  };

  const cancelEdit = () => {
    setTextValue(task.submission?.responseValue ?? "");
    setUrlValue(task.submission?.proofUrl ?? "");
    finishSubmit();
  };

  const pauseOnce = () => {
    if (!didPauseRef.current) {
      didPauseRef.current = true;
      onPauseVideo?.();
    }
  };

  const handleFileSelect = async (file: File) => {
    setUploading(true);
    try {
      const publicUrl = await uploadProof(file, task.id);
      await submitTask.mutateAsync({ taskId: task.id, proofUrl: publicUrl, proofType });
      toast.success(hasSubmission ? "File replaced and resubmitted" : "Task submitted");
      finishSubmit();
    } catch {
      toast.error("Upload failed — please try again");
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async () => {
    if (proofType === "text" && !textValue.trim()) { toast.error("Please describe what you did"); return; }
    if ((proofType === "link" || proofType === "video") && !urlValue.trim()) { toast.error("Please paste a URL"); return; }
    try {
      await submitTask.mutateAsync({
        taskId: task.id,
        responseValue: proofType === "text" ? textValue.trim() : undefined,
        proofUrl: (proofType === "link" || proofType === "video") ? urlValue.trim() : undefined,
        proofType,
      });
      toast.success(hasSubmission
        ? (task.completionMode === "SELF_ASSESSMENT" ? "Submission updated" : "Resubmitted for review")
        : (task.completionMode === "SELF_ASSESSMENT" ? "Task completed" : "Submitted for review"));
      finishSubmit();
    } catch {
      toast.error("Couldn't submit — please try again");
    }
  };

  return (
    <div className="px-4 py-3">
      <input
        type="file"
        accept={proofType === "image" ? "image/*" : "image/*,application/pdf,.zip,.doc,.docx"}
        className="hidden"
        ref={fileInputRef}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFileSelect(f); e.target.value = ""; }}
      />
      <div className="flex items-start gap-3">
        <span
          className="shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white mt-0.5"
          style={{ background: "var(--color-accent)" }}
        >
          {index + 1}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-semibold" style={{ color: "var(--color-text-normal)" }}>{task.title}</p>
            {status === "approved" && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "color-mix(in srgb, var(--color-success) 20%, transparent)", color: "var(--color-success)" }}>
                <Check size={10} /> Completed
              </span>
            )}
            {status === "pending" && task.completionMode === "ADMIN_CHECK" && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "color-mix(in srgb, #f59e0b 20%, transparent)", color: "#f59e0b" }}>
                <Clock size={10} /> Pending Review
              </span>
            )}
            {status === "pending" && task.completionMode === "SELF_ASSESSMENT" && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "color-mix(in srgb, var(--color-success) 20%, transparent)", color: "var(--color-success)" }}>
                <Check size={10} /> Uploaded
              </span>
            )}
            {(status === "rejected" || status === "resubmission_required") && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "color-mix(in srgb, var(--color-alert) 20%, transparent)", color: "var(--color-alert)" }}>
                <AlertTriangle size={10} /> Changes requested
              </span>
            )}
          </div>
          {task.description && (
            <p className="text-xs mt-1 leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>{task.description}</p>
          )}
          {task.deliverables && (
            <p className="text-xs mt-1 leading-relaxed" style={{ color: "var(--color-text-subtle)" }}>
              Deliverable: {task.deliverables}
            </p>
          )}
          {resourceHref && (
            <a
              href={resourceHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs mt-1.5 px-2.5 py-1 rounded-lg max-w-full transition-opacity hover:opacity-80"
              style={{ background: "color-mix(in srgb, var(--color-accent) 10%, transparent)", color: "var(--color-accent)" }}
            >
              <ExternalLink size={12} className="shrink-0" />
              <span className="truncate">{uiStrings?.batchLearningResourceLabel ?? "Learning Resource"}</span>
            </a>
          )}
          <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
            {task.estimatedMinutes && (
              <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full" style={{ background: "var(--color-surface-xs)", color: "var(--color-text-subtle)" }}>
                <Clock size={10} /> ~{task.estimatedMinutes} min
              </span>
            )}
            {!!task.basePoints && (
              <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full" style={{ background: "var(--color-surface-xs)", color: "var(--color-text-subtle)" }}>
                <Zap size={10} /> {task.basePoints} pts
              </span>
            )}
            {task.completionMode === "SELF_ASSESSMENT" ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "color-mix(in srgb, #6366f1 15%, transparent)", color: "#818cf8" }}>
                <ClipboardList size={9} /> Self Assessment
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "color-mix(in srgb, #f59e0b 15%, transparent)", color: "#f59e0b" }}>
                <FileText size={9} /> Admin Review
              </span>
            )}
          </div>

          {(status === "rejected" || status === "resubmission_required") && task.submission?.feedback && (
            <p className="text-xs mt-2 italic" style={{ color: "var(--color-alert)" }}>"{task.submission.feedback}"</p>
          )}

          {hasSubmission && !editing && proofType !== "watch" && (
            <div className="mt-2.5 rounded-lg px-3 py-2 space-y-1.5" style={{ background: "var(--color-surface-xs)", border: "1px solid var(--color-border-card)" }}>
              <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-text-subtle)" }}>Your submission</p>
              {task.submission?.responseValue && (
                <p className="text-xs whitespace-pre-wrap break-words line-clamp-4" style={{ color: "var(--color-text-normal)" }}>{task.submission.responseValue}</p>
              )}
              {submittedHref && (
                proofType === "image" ? (
                  <a href={submittedHref} target="_blank" rel="noopener noreferrer" className="block w-fit">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={submittedHref} alt="Your uploaded image" className="max-h-28 max-w-full rounded-md object-contain" />
                  </a>
                ) : (
                  <a href={submittedHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs max-w-full" style={{ color: "var(--color-accent)" }}>
                    <ExternalLink size={12} className="shrink-0" />
                    <span className="truncate">{proofType === "file" ? "View uploaded file" : submittedHref}</span>
                  </a>
                )
              )}
              <button
                onClick={() => { pauseOnce(); setEditing(true); }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg transition-opacity hover:opacity-80"
                style={{ background: "color-mix(in srgb, var(--color-accent) 12%, transparent)", color: "var(--color-accent)" }}
              >
                <PenLine size={12} /> Edit submission
              </button>
            </div>
          )}

          {isEditable && (
            <div className="mt-2.5 space-y-2">
              {hasSubmission && status === "approved" && task.completionMode !== "SELF_ASSESSMENT" && (
                <p className="text-[11px]" style={{ color: "var(--color-text-subtle)" }}>
                  Resubmitting sends this task back for review. Points you already earned are kept.
                </p>
              )}
              {hasSubmission && submittedHref && (proofType === "image" || proofType === "file") && (
                <a href={submittedHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs max-w-full" style={{ color: "var(--color-accent)" }}>
                  <ExternalLink size={12} className="shrink-0" />
                  <span className="truncate">Current file</span>
                </a>
              )}
              {proofType === "text" && (
                <textarea
                  value={textValue}
                  onChange={(e) => setTextValue(e.target.value)}
                  onFocus={pauseOnce}
                  rows={2}
                  placeholder="Describe what you did…"
                  className="w-full rounded-lg px-3 py-2 text-xs outline-none resize-none"
                  style={{ background: "var(--color-surface-xs)", color: "var(--color-text-normal)", border: "1px solid var(--color-border-card)" }}
                />
              )}
              {(proofType === "link" || proofType === "video") && (
                <input
                  type="url"
                  value={urlValue}
                  onChange={(e) => setUrlValue(e.target.value)}
                  onFocus={pauseOnce}
                  placeholder={proofType === "video" ? "Paste your video URL…" : "Paste your link URL…"}
                  className="w-full rounded-lg px-3 py-2 text-xs outline-none"
                  style={{ background: "var(--color-surface-xs)", color: "var(--color-text-normal)", border: "1px solid var(--color-border-card)" }}
                />
              )}
              <div className="flex items-center gap-2">
                {(proofType === "image" || proofType === "file") ? (
                  <button
                    onClick={() => { pauseOnce(); fileInputRef.current?.click(); }}
                    disabled={uploading}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-80 disabled:opacity-60"
                    style={{ background: "var(--color-accent)" }}
                  >
                    {uploading ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} className="rotate-180" />}
                    {uploading ? "Uploading…" : status
                      ? (task.completionMode === "SELF_ASSESSMENT" ? "Replace file" : "Replace file & Resubmit")
                      : (task.completionMode === "SELF_ASSESSMENT" ? "Upload & Complete" : "Upload & Submit")}
                  </button>
                ) : (
                  <button
                    onClick={() => { pauseOnce(); handleSubmit(); }}
                    disabled={submitTask.isPending}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-80 disabled:opacity-60"
                    style={{ background: "var(--color-accent)" }}
                  >
                    {submitTask.isPending ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    {status
                      ? (task.completionMode === "SELF_ASSESSMENT" ? "Update" : "Resubmit")
                      : (task.completionMode === "SELF_ASSESSMENT" ? "Mark Complete" : "Submit for Review")}
                  </button>
                )}
                {hasSubmission && (
                  <button
                    onClick={cancelEdit}
                    disabled={uploading || submitTask.isPending}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg transition-opacity hover:opacity-80 disabled:opacity-60"
                    style={{ background: "var(--color-surface-xs)", color: "var(--color-text-secondary)" }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Learning Challenge Timer Card ─────────────────────────────────────────────
// Appears below the video while the focus timer is active. Purely presentational
// — no hooks, no extra timers. Re-renders are driven by the parent's lessonTimers
// state (updated every ~500 ms), which is already happening.
function LearningChallengeCard({
  timerSecs, totalSeconds, lifelinesLeft, maxLifelines,
  coinBalance, lifelineCoinCost, onBuyWithCoins, isPurchasing, isDone,
}: {
  timerSecs: number;
  totalSeconds: number;
  lifelinesLeft: number;
  maxLifelines: number;
  coinBalance?: number;
  lifelineCoinCost: number;
  onBuyWithCoins: () => void;
  isPurchasing?: boolean;
  /** true when lesson is already completed — shows a static "Challenge Complete" badge */
  isDone?: boolean;
}) {
  const fraction = totalSeconds > 0 ? Math.max(0, Math.min(1, timerSecs / totalSeconds)) : 1;
  const pct = isDone ? 100 : Math.round(fraction * 100);
  const isExpired = !isDone && timerSecs === 0;
  const isCritical = !isDone && !isExpired && timerSecs <= 60;
  const isWarning = !isDone && !isExpired && !isCritical && pct <= 20;

  const accentColor = isDone ? "#22c55e"
    : isExpired ? "#6b7280"
    : isCritical ? "#ef4444"
    : isWarning ? "#f59e0b"
    : "var(--color-accent)";

  const cardBg = isDone
    ? "color-mix(in srgb, #22c55e 8%, var(--color-bg-surface))"
    : isExpired
    ? "color-mix(in srgb, #6b7280 8%, var(--color-bg-surface))"
    : isCritical ? "color-mix(in srgb, #ef4444 7%, var(--color-bg-surface))"
    : isWarning ? "color-mix(in srgb, #f59e0b 6%, var(--color-bg-surface))"
    : "color-mix(in srgb, var(--color-accent) 6%, var(--color-bg-surface))";

  const cardBorder = isDone
    ? "1px solid color-mix(in srgb, #22c55e 30%, transparent)"
    : isExpired
    ? "1px solid color-mix(in srgb, #6b7280 25%, transparent)"
    : isCritical ? "1px solid color-mix(in srgb, #ef4444 35%, transparent)"
    : isWarning ? "1px solid color-mix(in srgb, #f59e0b 30%, transparent)"
    : "1px solid color-mix(in srgb, var(--color-accent) 22%, transparent)";

  const headingText = isDone ? "Challenge Complete!"
    : isExpired ? "Time's Up!"
    : isCritical ? "Complete Now!"
    : isWarning ? "Time Running Low"
    : "Learning Challenge";

  const subText = isDone
    ? "You completed this lesson's challenge"
    : isExpired
    ? "Your learning time has ended"
    : isCritical
    ? "Under 1 minute — finish the lesson!"
    : isWarning
    ? "Less than 20% time left — keep going!"
    : "Complete the lesson before time runs out";

  return (
    <div
      className="rounded-xl overflow-hidden"
      style={{ background: cardBg, border: cardBorder }}
      role="timer"
    >
      <div className="p-4 space-y-3">
        {/* Header row */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-sm select-none" aria-hidden="true">
              {isDone ? "✅" : isExpired ? "⏰" : isCritical ? "🔥" : isWarning ? "⚠️" : "🎯"}
            </span>
            <span className="text-[11px] font-bold uppercase tracking-widest" style={{ color: accentColor }}>
              {headingText}
            </span>
          </div>
          {/* Lifeline hearts */}
          <div
            className="flex items-center gap-0.5 px-2 py-1 rounded-full"
            style={{ background: "var(--color-surface-overlay)", border: "1px solid var(--color-border-subtle)" }}
            title={`${lifelinesLeft} of ${maxLifelines} lifelines remaining`}
          >
            {Array.from({ length: maxLifelines }).map((_, i) => (
              <Heart key={i} size={12}
                fill={i < lifelinesLeft ? "#ef4444" : "transparent"}
                stroke={i < lifelinesLeft ? "#ef4444" : "rgba(128,128,128,0.35)"}
                style={{ transition: "fill 0.3s, stroke 0.3s" }}
              />
            ))}
            <span
              className="text-[10px] font-bold ml-1 tabular-nums"
              style={{ color: lifelinesLeft > 0 ? "#ef4444" : "var(--color-text-disabled)" }}
            >
              {lifelinesLeft}
            </span>
          </div>
        </div>

        {/* Large timer + sub-text */}
        <div className="flex items-end gap-3">
          <span
            className={cn(
              "font-mono font-bold tabular-nums leading-none",
              isCritical && "animate-pulse motion-reduce:animate-none",
            )}
            style={{ fontSize: "2.5rem", color: accentColor, transition: "color 0.4s ease" }}
            aria-live={isDone ? undefined : "polite"}
            aria-label={isDone ? "Challenge completed" : `${Math.floor(timerSecs / 60)} minutes ${timerSecs % 60} seconds remaining`}
          >
            {isDone ? "Done ✓" : fmtTime(timerSecs)}
          </span>
          <span className="text-xs leading-snug pb-1" style={{ color: "var(--color-text-subtle)" }}>
            {subText}
          </span>
        </div>

        {/* Progress bar */}
        <div>
          <div
            className="h-2 rounded-full overflow-hidden"
            style={{ background: "var(--color-progress-track)" }}
            role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${pct}%`,
                background: accentColor,
                transition: "width 0.5s linear, background 0.4s ease",
              }}
            />
          </div>
          <div className="flex items-center justify-between mt-1.5 text-[10px]" style={{ color: "var(--color-text-disabled)" }}>
            <span>{pct}% remaining</span>
            <span>{fmtTime(totalSeconds)} total</span>
          </div>
        </div>

        {/* Expired + no lifelines: coin purchase CTA (coinDialog is also open, this is a secondary CTA) */}
        {isExpired && lifelinesLeft === 0 && (
          <div className="pt-2 border-t" style={{ borderColor: "var(--color-border-subtle)" }}>
            <button
              onClick={onBuyWithCoins}
              disabled={isPurchasing || (coinBalance ?? 0) < lifelineCoinCost}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{ background: "#d97706" }}
            >
              {isPurchasing ? <Loader2 size={14} className="animate-spin" /> : <Coins size={14} />}
              Spend {lifelineCoinCost} Coins
              {coinBalance != null && (
                <span className="text-xs font-normal opacity-70 ml-1">({coinBalance} available)</span>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function CourseDetailPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const targetLessonId = searchParams.get("lesson");
  const targetSectionId = searchParams.get("section"); // null = full course view
  const targetModuleId = searchParams.get("module"); // pre-select a course topic module in sidebar
  const { uiStrings, config } = useSiteConfig();
  const qc = useQueryClient();
  const { data: course, isLoading, error: courseError, isFetching: courseFetching } = useCourse(courseId);
  // The ZRM workshop course has no lessons: its days live on its course page.
  const { data: zrmCourse } = useZrmCourse();
  useEffect(() => {
    if (zrmCourse?.courseId && zrmCourse.courseId === courseId) router.replace(`/courses/${courseId}`);
  }, [zrmCourse?.courseId, courseId, router]);
  // Completing a lesson invalidates the course query; until that refetch lands, every
  // later lesson in the cached copy still has locked: true and no video URL.
  const courseFetchingRef = useRef(false);
  courseFetchingRef.current = courseFetching;
  const { data: progressList } = useLessonProgress(courseId);
  const markComplete = useMarkLessonComplete(courseId);
  const { data: me } = useMe();

  // Real-time: when admin grants course access, invalidate so PaywallView disappears
  useEffect(() => {
    if (!courseId) return;
    let mounted = true;
    getSocket().then((socket) => {
      if (!mounted) return;
      const onAccessGranted = ({ courseId: grantedId }: { courseId: string }) => {
        if (grantedId !== courseId) return;
        void qc.invalidateQueries({ queryKey: ["courses", courseId] });
        void qc.invalidateQueries({ queryKey: ["user", "progress", courseId] });
      };
      socket.on("course:access_granted", onAccessGranted);
      return () => { socket.off("course:access_granted", onAccessGranted); };
    });
    return () => { mounted = false; };
  }, [courseId, qc]);

  const [selectedLesson, setSelectedLesson] = useState<SelectedLesson | null>(null);
  const [watchState, setWatchState] = useState<WatchState>("not_started");
  const [watchedSeconds, setWatchedSeconds] = useState(0);
  const [liveWatched, setLiveWatched] = useState<number>(0);
  const [liveRealDuration, setLiveRealDuration] = useState<number>(0);
  const [hlsFailed, setHlsFailed] = useState(false);
  const [upNextVisible, setUpNextVisible] = useState(false);
  // Automatic completion (90% watched or video ended): the lesson whose completion is being saved (shows
  // "Saving progress…" meanwhile), and the lesson to advance from once this
  // lesson's quiz / reflection / feedback prompts are closed.
  const [autoCompletingId, setAutoCompletingId] = useState<string | null>(null);
  const [textLessonCountdown, setTextLessonCountdown] = useState<number | null>(null);
  const [pendingAdvance, setPendingAdvance] = useState<{ from: string; notBefore: number } | null>(null);
  const [advanceTick, setAdvanceTick] = useState(0);
  const advanceToLessonRef = useRef<(lesson: any) => void>(() => {});
  const scopedLessonsRef = useRef<any[] | null>(null);
  const [videoKey, setVideoKey] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => {
    if (typeof window !== "undefined") {
      const saved = parseFloat(localStorage.getItem("tbt_speed") ?? "1");
      return [0.5, 0.75, 1, 1.25, 1.5, 2].includes(saved) ? saved : 1;
    }
    return 1;
  });
  const [quizHintShown, setQuizHintShown] = useState(false);
  const topRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<PlyrPlayerHandle | null>(null);
  const [certCopied, setCertCopied] = useState(false);
  const [certSharing, setCertSharing] = useState(false);

  // Quiz modal state
  const [quizModal, setQuizModal] = useState<{ episodeId: string; questions: any[] } | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [quizResult, setQuizResult] = useState<any>(null);
  const [xpFlash, setXpFlash] = useState<number | null>(null);
  const [bonusXpFlash, setBonusXpFlash] = useState<number | null>(null); // MG-04: early completion bonus
  const [missionComplete, setMissionComplete] = useState<{ title: string; xp: number } | null>(null);
  const [downloadingCert, setDownloadingCert] = useState(false);
  const submitQuiz = useSubmitCourseQuiz(courseId, quizModal?.episodeId ?? "");
  const { data: certData } = useCertificateEligibility(courseId);
  const { data: episodeResources = [] } = useEpisodeResources(selectedLesson?.id);
  const { data: allEpisodeResourcesMap = {} } = useAllCourseEpisodeResources(courseId);
  const { data: episodeTasks = [] } = useEpisodeTasks(selectedLesson?.id);
  const [rightTab, setRightTab] = useState<"lessons" | "tasks">("lessons");

  // Reset sidebar tab to "lessons" whenever the selected lesson changes
  useEffect(() => { setRightTab("lessons"); }, [selectedLesson?.id]);

  // ── Focus-mode gamification (per-lesson timer) ───────────────────────────────
  const MAX_FREE_LIFELINES = 5;
  const [focusLockedIds, setFocusLockedIds] = useState<Set<string>>(new Set());
  const [lifelinesLeft, setLifelinesLeft] = useState(MAX_FREE_LIFELINES);
  const [focusDialog, setFocusDialog] = useState<{ lesson: any; duration: number } | null>(null);
  const [coinDialog, setCoinDialog] = useState<{ lesson: any; duration: number } | null>(null);
  const [lifelineDialog, setLifelineDialog] = useState<{ lesson: any; duration: number } | null>(null);
  const lifelineInFlightRef = useRef(false);
  const [lifelineBusy, setLifelineBusy] = useState(false);
  const [lessonTimers, setLessonTimers] = useState<Record<string, number>>({});
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const timerLessonRef = useRef<string | null>(null);
  const timerEndTimeRef = useRef<number>(0);
  const timerDurationRef = useRef<number>(0);
  const timerStartedAtRef = useRef<number | undefined>(undefined);
  const lifelinesLeftRef = useRef(MAX_FREE_LIFELINES);
  // Tracks the last lessonId for which the focus dialog was shown via URL auto-select.
  const urlFocusDialogShownRef = useRef<string | null>(null);
  const spendCoins = useSpendCoins();
  const COIN_PACKAGE_COINS = 200;
  const COIN_PACKAGE_PRICE = 99; // INR
  const createCoinOrder = useCreateCoinOrder();
  const verifyCoinPayment = useVerifyCoinPayment();
  const [coinPurchaseOpen, setCoinPurchaseOpen] = useState(false);
  // Server-side timer session
  const startEpisodeTimerMutation = useStartEpisodeTimer();
  const heartbeatEpisodeTimerMutation = useHeartbeatEpisodeTimer();
  // Course-scoped unified lifeline pool (replaces per-episode + program-wide systems)
  const { data: courseLifelinesData, refetch: refetchCourseLifelines } = useCourseLifelines(courseId);
  const purchaseCourseLifelinesMutation = usePurchaseCourseLifelines(courseId);
  const LIFELINE_COIN_COST = Number(courseLifelinesData?.coinCost ?? 50);
  const { data: coinBalance } = useCoinBalance();
  const { data: savedVideosData } = useSavedVideos({ limit: 500 });
  const savedEpisodeIds = useMemo(() => {
    const list: any[] = (savedVideosData as any)?.data ?? [];
    return new Set<string>(list.map((v: any) => v.episodeId));
  }, [savedVideosData]);
  const saveVideo = useSaveVideo();
  const unsaveVideo = useUnsaveVideo();
  const { data: existingTimerSession } = useEpisodeTimerSession(selectedLesson?.id);
  const startEpisodeTimerRef = useRef(startEpisodeTimerMutation.mutate);
  useEffect(() => { startEpisodeTimerRef.current = startEpisodeTimerMutation.mutate; }, [startEpisodeTimerMutation.mutate]);
  const heartbeatMutateRef = useRef(heartbeatEpisodeTimerMutation.mutate);
  useEffect(() => { heartbeatMutateRef.current = heartbeatEpisodeTimerMutation.mutate; }, [heartbeatEpisodeTimerMutation.mutate]);
  const timerRestoredForRef = useRef<string | null>(null);
  useEffect(() => () => { clearInterval(timerIntervalRef.current); }, []);
  useEffect(() => { lifelinesLeftRef.current = lifelinesLeft; }, [lifelinesLeft]);
  // Sync lifeline count from server whenever courseLifelinesData loads/updates
  useEffect(() => {
    if (courseLifelinesData != null) {
      setLifelinesLeft(courseLifelinesData.remaining);
      lifelinesLeftRef.current = courseLifelinesData.remaining;
    }
  }, [courseLifelinesData]);
  // Keep batchData for backward compat (other parts of the page use it)
  const { data: batchData } = useMyBatchProgram();
  const batchId = (batchData as any)?.batch?.id as string | undefined;
  const isProgramLifeline = false; // unified — course lifelines replace program-wide
  // Lifelines are course-scoped — count persists across all episodes in the course.
  // Restore timer session from server on lesson load (survives page refresh + back navigation)
  useEffect(() => {
    if (!selectedLesson || !existingTimerSession) return;
    if (timerRestoredForRef.current === selectedLesson.id) return;

    // EXPIRED session: re-engage the timer lock without starting a new countdown.
    // This prevents returning users from accidentally getting a fresh timer — the
    // server already refused to reset it (startEpisodeTimerHandler guards on EXPIRED).
    if (existingTimerSession.status === 'EXPIRED') {
      timerRestoredForRef.current = selectedLesson.id;
      // Completed lessons ignore expired sessions — the timer was already irrelevant.
      if (completedIdsRef.current.has(selectedLesson.id) || !!selectedLesson.isCompleted) return;
      timerLockedRef.current = true;
      const duration = (existingTimerSession as any).durationSeconds ?? timerDurationRef.current ?? 300;
      timerDurationRef.current = duration;
      const lessonData = courseRef.current?.lessons?.find((l: any) => l.id === selectedLesson.id);
      timerExpiredLessonRef.current = lessonData ? { lesson: lessonData, duration } : null;
      setFocusLockedIds(prev => new Set([...prev, selectedLesson.id]));
      // Defer modal slightly to let course data settle before reading lifelinesLeft
      if (lessonData) {
        setTimeout(() => {
          if (selectedLessonRef.current?.id !== selectedLesson.id) return;
          if (lifelinesLeftRef.current > 0) {
            setLifelineDialog({ lesson: lessonData, duration });
          } else {
            setCoinDialog({ lesson: lessonData, duration });
          }
        }, 300);
      }
      return;
    }

    if (existingTimerSession.status !== 'ACTIVE') return;
    if (timerLessonRef.current === selectedLesson.id) return; // already running
    const remaining = existingTimerSession.remainingSeconds;
    if (remaining <= 0) return;
    timerRestoredForRef.current = selectedLesson.id;
    const fullDuration = (existingTimerSession as any).durationSeconds ?? remaining;
    // Start client-side timer from remaining seconds (no server call — session already active)
    startLessonTimer(selectedLesson.id, remaining, true);
    timerDurationRef.current = fullDuration; // restore full duration for lifeline resets
    // Restore original start time so MG-04 early-completion bonus uses real elapsed time,
    // not the refresh time. Without this, a refresh near the end would look like an early finish.
    if (existingTimerSession.startedAt) {
      timerStartedAtRef.current = new Date(existingTimerSession.startedAt).getTime();
    }
  }, [selectedLesson?.id, existingTimerSession]); // eslint-disable-line react-hooks/exhaustive-deps
  // Apply lifeline state from a heartbeat response (when timer just expired server-side)
  const applyLifelinesFromHeartbeatRef = useRef((lifelines: CourseLifelineState | null | undefined) => {
    if (!lifelines) return;
    qc.setQueryData(["course-lifelines", courseId], lifelines);
    setLifelinesLeft(lifelines.remaining);
    lifelinesLeftRef.current = lifelines.remaining;
  });

  // 30s heartbeat to keep server timer session alive while lesson is open
  useEffect(() => {
    const id = setInterval(() => {
      const lessonId = timerLessonRef.current;
      if (!lessonId) return;
      heartbeatMutateRef.current(
        { episodeId: lessonId },
        {
          onSuccess: (res: any) => {
            const lifelines = res?.data?.lifelines as CourseLifelineState | null | undefined;
            applyLifelinesFromHeartbeatRef.current(lifelines);
          },
        },
      );
    }, 30_000);
    return () => clearInterval(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Preload Razorpay Checkout.js for the coin purchase flow
  const razorpayOn = isRazorpayEnabled(course);
  useEffect(() => {
    if (!razorpayOn) return;
    if (document.getElementById("rzp-checkout-js")) return;
    const s = document.createElement("script");
    s.id = "rzp-checkout-js";
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    document.body.appendChild(s);
  }, [razorpayOn]);

  // Gamification: Practice Arena + Reflection + Spaced Repetition
  const { data: savedReflections } = useReflections(courseId);
  const localReflections = useMemo(() => {
    if (savedReflections && savedReflections.length > 0) return [];
    try {
      const all = JSON.parse(localStorage.getItem("tbt_reflections") || "{}");
      return Object.entries(all)
        .filter(([k]) => k.startsWith(`${courseId}:`))
        .map(([k, v]: [string, any]) => ({
          lessonId: k.split(":")[1],
          text: v.text as string,
          savedAt: typeof v.savedAt === "number"
            ? new Date(v.savedAt).toISOString()
            : (v.savedAt as string),
        }));
    } catch { return []; }
  }, [courseId, savedReflections]);
  const visibleReflections = (savedReflections && savedReflections.length > 0)
    ? savedReflections
    : localReflections;
  const [reflectionsOpen, setReflectionsOpen] = useState(false);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [pendingReflection, setPendingReflection] = useState<{ lessonId: string; title: string } | null>(null);
  const [feedbackEpisodeId, setFeedbackEpisodeId] = useState<string | null>(null);
  const feedbackShownRef = useRef<Set<string>>(new Set());
  const { data: feedbackQuestions = [], isFetching: feedbackFetching } = useVideoFeedbackQuestions(feedbackEpisodeId);
  const [completionTimes, setCompletionTimes] = useState<Record<string, number>>({});
  const [reflectionCount, setReflectionCount] = useState(0);
  const reflectedRef = useRef<Set<string>>(new Set());
  // Tracks whether completion happened during THIS session (vs. pre-existing when lesson loaded).
  // Reflection modal should only fire for fresh completions, not for already-done lessons.
  const justCompletedInSessionRef = useRef(false);
  // Prevents double XP flash when both lesson completion and quiz pass fire for the same lesson.
  const xpFlashedRef = useRef<string | null>(null);
  const missionFlashedRef = useRef<string | null>(null);

  // Exit warning: shown when user navigates away with an active focus timer
  const [exitWarning, setExitWarning] = useState<{ onLeave: () => void } | null>(null);
  const exitWarningActiveRef = useRef(false);
  const sentinelDepthRef = useRef(0);
  const bypassingExitRef = useRef(false);

  // Section accordion state — start all sections expanded; collapse all except the active lesson's section
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  // Modules — topic-area tabs that filter the lesson sidebar (must be before early returns — Rules of Hooks)
  const [selectedModule, setSelectedModule] = useState<string | null>(null);
  // Pre-select module from ?module= URL param once course data is loaded
  useEffect(() => {
    if (targetModuleId && course) {
      const modules: any[] = (course as any).modules ?? [];
      if (modules.some((m: any) => m.id === targetModuleId)) {
        setSelectedModule(targetModuleId);
      }
    }
  }, [targetModuleId, course]);

  // Mid-video cue quizzes
  const [cueQuizModal, setCueQuizModal] = useState<{ questions: any[] } | null>(null);
  const firedCuesRef = useRef<Set<string>>(new Set());
  const cueQuizActiveRef = useRef(false);
  // When true, any unexpected play event is intercepted and re-paused.
  // Set during cue quizzes; cleared on dismiss.
  const videoBlockedRef = useRef(false);
  // When true, the focus timer has expired and no play event may proceed until
  // a lifeline/coin unlock is confirmed by the backend. Separate from videoBlockedRef
  // so the two blocking conditions can be cleared independently.
  const timerLockedRef = useRef(false);
  // Snapshot of the lesson + duration at the moment the focus timer expired.
  // Used to reopen the enforcement modal when the user attempts playback after
  // dismissing the modal without redeeming. Cleared on lesson change and unlock.
  const timerExpiredLessonRef = useRef<{ lesson: any; duration: number } | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Pause/resume helpers — assigned each render so they always read fresh refs
  const hlsFailedRef = useRef(false);
  hlsFailedRef.current = hlsFailed;
  const pausePlayerRef = useRef<() => void>(() => {});
  const resumePlayerRef = useRef<() => void>(() => {});
  pausePlayerRef.current = () => {
    if (selectedLessonRef.current?.hlsUrl && !hlsFailedRef.current) {
      playerRef.current?.pause();
    } else {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ context: "player.js", method: "pause" }),
        "https://iframe.mediadelivery.net"
      );
    }
  };
  resumePlayerRef.current = () => {
    if (selectedLessonRef.current?.hlsUrl && !hlsFailedRef.current) {
      playerRef.current?.play();
    } else {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ context: "player.js", method: "play" }),
        "https://iframe.mediadelivery.net"
      );
    }
  };

  // Update browser tab title to course / lesson name (UX-02)
  useEffect(() => {
    const courseTitle = (course as any)?.title;
    if (!courseTitle) return;
    const siteTitle = config?.siteName ?? "TBT";
    document.title = selectedLesson?.title
      ? `${selectedLesson.title} | ${courseTitle} | ${siteTitle}`
      : `${courseTitle} | ${siteTitle}`;
    return () => { document.title = siteTitle; };
  }, [(course as any)?.title, selectedLesson?.title, config?.siteName]); // eslint-disable-line react-hooks/exhaustive-deps

  // Let the ad system interrupt and restore this lesson (TBT_ADS_SPECKIT.md §7).
  // Reuses the pause/resume refs already built above for cue quizzes — those
  // handle the HLS-vs-iframe split, so the ad path gets it for free.
  useRegisterMedia("course-lesson-player", "video", {
    isPlaying: () => isPlayingRef.current,
    getPosition: () => lastPlayheadRef.current,
    pause: () => pausePlayerRef.current(),
    resume: () => resumePlayerRef.current(),
    // Intentionally a no-op: both transports preserve the playhead across
    // pause/play, so restoring position needs no seek. The registry's seek is
    // a safety net for players that DO reset, and PlyrPlayerHandle exposes no
    // seek — adding one just for this would widen a shared player interface
    // for a case that cannot occur here.
    seek: () => {},
  });

  // An open cue quiz is already a modal interruption; stacking a fullscreen ad
  // on top of it is incoherent (speckit §7.4).
  useSuppressAds("course-cue-quiz", !!cueQuizModal);

  // Auto-select lesson from URL parameter once course data loads.
  // A direct/refreshed/new-tab link to a locked lesson never plays it — the
  // server already omits videoUrl/hlsUrl for locked episodes (see
  // user/controller.ts getCourseDetailHandler), so `target.videoUrl` here is
  // whatever the server actually allowed. This effect just surfaces that as
  // a toast instead of silently doing nothing.
  useEffect(() => {
    if (course?.lessons && targetLessonId && !selectedLesson && urlFocusDialogShownRef.current !== targetLessonId) {
      const target = course.lessons.find((l: any) => l.id === targetLessonId);
      if (target && (target as any).locked) {
        urlFocusDialogShownRef.current = targetLessonId;
        toast.error(lessonLockedMessage(target), { id: "lesson-locked" });
        return;
      }
      if (target && !(target as any).locked) {
        const alreadyDone = lessonAlreadyDone(
          target.id, completedIds, (target as any).isCompleted,
          target.durationSeconds, (target as any).actualWatchedSecs, (target as any).resumeAtSeconds,
        );
        if (alreadyDone) {
          // Completed lesson — auto-select immediately (no focus needed)
          setSelectedLesson({
            id: target.id,
            title: target.title,
            description: (target as any).description ?? null,
            videoUrl: target.videoUrl ?? "",
            hlsUrl: (target as any).hlsUrl ?? null,
            durationSeconds: target.durationSeconds ?? 0,
            resumeAtSeconds: 0,
            actualWatchedSecs: (target as any).actualWatchedSecs ?? 0,
            isCompleted: true,
            sectionId: (target as any).sectionId ?? null,
            sideContent: (target as any).sideContent ?? null,
          });
        } else {
          // Incomplete lesson — show focus dialog
          urlFocusDialogShownRef.current = targetLessonId;
          const dur = target.videoUrl ? ((target as any).timerSeconds ?? (target as any).sectionTimerSeconds ?? config?.taskTimerSeconds ?? 300) : 0;
          setFocusDialog({ lesson: target, duration: dur });
        }
      } else if (target && (target as any).locked) {
        // Direct/deep-linked navigation to a locked lesson
        urlFocusDialogShownRef.current = targetLessonId;
        toast.error(lessonLockedMessage(target), { id: "lesson-locked", duration: 3000 });
      }
    }
  }, [course, targetLessonId, selectedLesson]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lesson id whose video has been played to END_QUIZ_FRACTION (or ended) in this session.
  const [endReachedFor, setEndReachedFor] = useState<string | null>(null);
  const endReachedRef = useRef<string | null>(null);
  const markEndReached = (id: string) => {
    if (endReachedRef.current === id) return;
    endReachedRef.current = id;
    setEndReachedFor(id);
  };

  // Show the end-of-lesson quiz once the lesson is complete AND, for a video lesson,
  // playback has reached END_QUIZ_FRACTION of the video (or the video ended). Being
  // complete alone isn't enough: auto-complete fires at 90%, and a lesson completed
  // earlier is "completed" the moment it opens — both opened the quiz far too early.
  // Mid-video cue quizzes are separate (handleVideoProgress) and unaffected.
  const quizTriggeredForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedLesson || watchState !== "completed") return;
    if (selectedLesson.videoUrl && endReachedFor !== selectedLesson.id) return;
    // Wait for any open cue quiz to be dismissed before stacking the end-of-lesson quiz.
    // Without this guard, the iframe `ended` event (which arrives before the pause postMessage
    // is processed) can fire doMarkComplete() while the cue quiz is still showing, causing
    // both modals to render simultaneously (z-50 stack). When this effect re-runs after
    // cueQuizModal becomes null the end-of-lesson quiz opens correctly.
    if (cueQuizModal) return;
    if (quizTriggeredForRef.current === selectedLesson.id) return;
    const lesson = course?.lessons?.find((l: any) => l.id === selectedLesson.id);
    if (!lesson?.hasQuiz) return;
    quizTriggeredForRef.current = selectedLesson.id;
    // Ensure the video is paused before showing the quiz. The video has usually already ended
    // naturally (safe), but in the 85%-threshold-completion edge case it may still be playing.
    pausePlayerRef.current();
    setQuizModal({ episodeId: selectedLesson.id, questions: (lesson as any).quizData?.questions ?? [] });
    setQuizAnswers({});
    setQuizResult(null);
  }, [watchState, selectedLesson?.id, cueQuizModal, endReachedFor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset quiz trigger guard only when the lesson changes, not on every watchState transition.
  useEffect(() => {
    quizTriggeredForRef.current = null;
    endReachedRef.current = null;
    setEndReachedFor(null);
  }, [selectedLesson?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load completion timestamps from localStorage on mount
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(`tbt_cr_${courseId}`) || "{}");
      setCompletionTimes(stored);
    } catch {}
  }, [courseId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync reflection count: prefer backend total, fall back to localStorage count
  useEffect(() => {
    if (savedReflections && savedReflections.length > 0) {
      setReflectionCount(savedReflections.length);
      return;
    }
    try {
      const all = JSON.parse(localStorage.getItem("tbt_reflections") || "{}");
      const count = Object.keys(all).filter(k => k.startsWith(`${courseId}:`)).length;
      setReflectionCount(count);
    } catch {}
  }, [courseId, savedReflections]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save completion timestamp + trigger reflection for no-quiz lessons
  useEffect(() => {
    if (watchState !== "completed" || !selectedLesson) return;
    const lid = selectedLesson.id;
    const title = selectedLesson.title;
    setCompletionTimes(prev => {
      if (prev[lid]) return prev;
      const next = { ...prev, [lid]: Date.now() };
      try { localStorage.setItem(`tbt_cr_${courseId}`, JSON.stringify(next)); } catch {}
      return next;
    });
    const lesson = courseRef.current?.lessons?.find((l: any) => l.id === lid);
    // Only show reflection for completions that happened in this session, not pre-existing ones.
    if (!lesson?.hasQuiz && !reflectedRef.current.has(lid) && justCompletedInSessionRef.current) {
      reflectedRef.current.add(lid);
      setTimeout(() => setPendingReflection({ lessonId: lid, title }), 1200);
    }
    // Trigger feedback modal for fresh completions (after reflection if applicable)
    if (justCompletedInSessionRef.current && !feedbackShownRef.current.has(lid)) {
      feedbackShownRef.current.add(lid);
      const delay = (!lesson?.hasQuiz && !reflectedRef.current.has(lid)) ? 1200 : 400;
      setTimeout(() => setFeedbackEpisodeId(lid), delay);
    }
  }, [watchState, selectedLesson?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Popups pause the video ────────────────────────────────────────────────
  // True while any popup is on screen over the player. While it is: a playing video
  // is paused (and resumed when the last popup closes), a video may not start, the
  // text-lesson countdown holds, and the move to the next lesson waits.
  const popupOpen =
    !!quizModal || !!cueQuizModal || !!pendingReflection || (reflectionsOpen && reflectionCount > 0)
    || practiceOpen || (!!feedbackEpisodeId && feedbackQuestions.length > 0)
    || !!focusDialog || !!coinDialog || !!lifelineDialog || !!exitWarning || coinPurchaseOpen;
  const popupOpenRef = useRef(false);
  popupOpenRef.current = popupOpen;
  // The lesson whose video a popup paused (or held back), so closing it resumes that video.
  const resumeAfterPopupRef = useRef<string | null>(null);
  // True once the current lesson's video has played to its end (resuming would replay it).
  const videoEndedRef = useRef(false);
  useSuppressAds("course-player-popup", popupOpen);
  useEffect(() => {
    if (popupOpen) {
      if (isPlayingRef.current) {
        resumeAfterPopupRef.current = selectedLessonRef.current?.id ?? null;
        pausePlayerRef.current();
      }
      return;
    }
    const pausedLessonId = resumeAfterPopupRef.current;
    resumeAfterPopupRef.current = null;
    // Resume only the lesson that was paused — not after a switch to another lesson, a video
    // that already ended (would replay it), or one the focus timer has locked.
    if (!pausedLessonId || pausedLessonId !== selectedLessonRef.current?.id) return;
    if (videoEndedRef.current || timerLockedRef.current || videoBlockedRef.current) return;
    resumePlayerRef.current();
  }, [popupOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { videoEndedRef.current = false; }, [selectedLesson?.id]);

  // After a video-ended completion is saved, move to the next lesson with a video in
  // course order — but only once this lesson's quiz / reflection / feedback prompts
  // (scheduled within ~1.2 s of completion) and the completion celebration are done. Uses the normal
  // lesson selection, so lock / focus-timer / lifeline rules and the start dialog apply.
  useEffect(() => {
    if (!pendingAdvance) return;
    if (selectedLesson?.id !== pendingAdvance.from) { setPendingAdvance(null); return; } // member moved on
    // Any popup (or a feedback modal whose questions are still loading) holds the next
    // lesson — its video and focus timer start only once every popup is closed.
    const promptOpen = popupOpen || !!missionComplete || (!!feedbackEpisodeId && feedbackFetching);
    if (promptOpen) return;
    // Wait for the post-completion course refetch: the cached lesson list still marks the
    // next lesson locked (and strips its video URL) until the server's fresh lock states land.
    if (courseFetching) return;
    const wait = pendingAdvance.notBefore - Date.now();
    if (wait > 0) {
      const t = setTimeout(() => setAdvanceTick((n) => n + 1), wait);
      return () => clearTimeout(t);
    }
    setPendingAdvance(null);
    const lessons: any[] = scopedLessonsRef.current ?? courseRef.current?.lessons ?? [];
    const idx = lessons.findIndex((l: any) => l.id === pendingAdvance.from);
    const next = idx >= 0 ? lessons.slice(idx + 1).find((l: any) => !l.locked) : undefined;
    if (!next) return; // final lesson — stay on it (course-complete toast already shown)
    clearInterval(upNextTimerRef.current);
    setUpNextVisible(false);
    advanceToLessonRef.current(next);
  }, [pendingAdvance, advanceTick, selectedLesson?.id, popupOpen, missionComplete, feedbackEpisodeId, feedbackFetching, courseFetching]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Tracking refs ────────────────────────────────────────────────────────────
  const markCalledRef = useRef(false);
  const selectedLessonRef = useRef<SelectedLesson | null>(null);
  selectedLessonRef.current = selectedLesson;
  const courseRef = useRef<any>(null);
  courseRef.current = course;

  const realDurationRef = useRef<number>(0);
  const liveWatchedRef = useRef<number>(0);
  const lastHeartbeatWatchedRef = useRef<number>(0);
  const startRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const isHiddenRef = useRef<boolean>(false);
  const isSeekingRef = useRef<boolean>(false);
  const seekClearRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastPlayheadRef = useRef<number>(0);
  const speedRef = useRef<number>(1);
  const doMarkCompleteRef = useRef<boolean>(false);
  const upNextTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  // Stable up-next trigger via ref to avoid stale closures inside intervals.
  // Reveals the "up next" banner only — the next lesson never auto-plays or
  // auto-navigates. The member must explicitly click it (see
  // handleSelectLessonWithFocus), which then shows the start-confirmation
  // dialog before any playback begins.
  const triggerUpNextRef = useRef<() => void>(() => {});
  triggerUpNextRef.current = useCallback(() => {
    clearInterval(upNextTimerRef.current);
    const lessons = courseRef.current?.lessons ?? [];
    const currentIdx = lessons.findIndex((l: any) => l.id === selectedLessonRef.current?.id);
    if (currentIdx < 0 || currentIdx >= lessons.length - 1) return;
    const next = lessons[currentIdx + 1];
    if (!next) return;
    setUpNextVisible(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const completedIds = new Set(
    progressList?.filter((p) => p.completed).map((p) => p.lessonId) ?? []
  );
  const completedIdsRef = useRef<Set<string>>(new Set());
  completedIdsRef.current = completedIds;

  // Stop focus timer when active lesson completes
  useEffect(() => {
    const active = timerLessonRef.current;
    if (active && completedIdsRef.current.has(active)) {
      // Only clear the running timer when completion was user-triggered.
      // markCalledRef is set synchronously before the mutation in completeAtThreshold /
      // handleVideoEnded / doMarkComplete. The 30s progress heartbeat never sets it,
      // so a server-auto-completion via heartbeat won't kill a running timer 2 — tick()
      // will fire at expiry and show the lifeline/coin dialog as intended.
      if (!markCalledRef.current) return;
      clearInterval(timerIntervalRef.current);
      timerLessonRef.current = null;
      setLessonTimers(prev => { const n = { ...prev }; delete n[active]; return n; });
    }
  }, [completedIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // Spaced repetition: lessons completed 3+ days ago (Ebbinghaus forgetting curve)
  const reviewDueIds = useMemo(() => {
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    return Array.from(completedIds).filter(id => {
      const t = completionTimes[id];
      return t !== undefined && (now - t) >= threeDaysMs;
    });
  }, [progressList, completionTimes]); // eslint-disable-line react-hooks/exhaustive-deps

  // When server data arrives and contradicts a stale-cache "completed" state,
  // correct watchState so the user can actually re-watch the lesson.
  useEffect(() => {
    if (!selectedLesson || watchState === "watching" || watchState === "not_started") return;
    const done = lessonAlreadyDone(
      selectedLesson.id, completedIds, selectedLesson.isCompleted,
      selectedLesson.durationSeconds, selectedLesson.actualWatchedSecs, selectedLesson.resumeAtSeconds,
    );
    if (!done && watchState === "completed" && !doMarkCompleteRef.current) {
      setWatchState("not_started");
      markCalledRef.current = false;
    }
  }, [completedIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset all tracking state on lesson change
  useEffect(() => {
    startRef.current = Date.now();
    realDurationRef.current = 0;
    liveWatchedRef.current = 0;
    lastHeartbeatWatchedRef.current = 0;
    isPlayingRef.current = false;
    isSeekingRef.current = false;
    speedRef.current = typeof window !== "undefined"
      ? (parseFloat(localStorage.getItem("tbt_speed") ?? "1") || 1)
      : 1;
    doMarkCompleteRef.current = false;
    setQuizHintShown(false);
    clearTimeout(seekClearRef.current);
    clearInterval(upNextTimerRef.current);
    setLiveWatched(0);
    setLiveRealDuration(0);
    setHlsFailed(false);
    setUpNextVisible(false);
    firedCuesRef.current = new Set();
    cueQuizActiveRef.current = false;
    videoBlockedRef.current = false;
    timerLockedRef.current = false;
    timerExpiredLessonRef.current = null;
    timerRestoredForRef.current = null;
    setCueQuizModal(null);
    justCompletedInSessionRef.current = false;
    xpFlashedRef.current = null;
    missionFlashedRef.current = null;

    if (!selectedLesson) return;
    lastPlayheadRef.current = selectedLesson.resumeAtSeconds ?? 0;
    const alreadyDone = lessonAlreadyDone(
      selectedLesson.id, completedIdsRef.current, selectedLesson.isCompleted,
      selectedLesson.durationSeconds, selectedLesson.actualWatchedSecs, selectedLesson.resumeAtSeconds,
    );
    setWatchState(alreadyDone ? "completed" : "not_started");
    setWatchedSeconds(selectedLesson.resumeAtSeconds ?? 0);
    // Only suppress future API calls when the server has authoritatively confirmed completion.
    // Heuristic signals (threshold / position) show the right UI but still need a backend sync.
    const serverConfirmed = completedIdsRef.current.has(selectedLesson.id) || !!selectedLesson.isCompleted;
    markCalledRef.current = serverConfirmed;
  }, [selectedLesson?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // XP flash for non-quiz lessons on fresh completion (quiz lessons flash when quiz passes).
  useEffect(() => {
    if (watchState !== "completed" || !justCompletedInSessionRef.current) return;
    const lessonId = selectedLessonRef.current?.id;
    if (!lessonId || xpFlashedRef.current === lessonId) return;
    const lessonData = courseRef.current?.lessons?.find((l: any) => l.id === lessonId);
    if (lessonData?.hasQuiz) return;
    const xp = (courseRef.current as any)?.xpPerEpisode ?? 0;
    if (xp <= 0) return;
    xpFlashedRef.current = lessonId;
    setXpFlash(xp);
    const t = setTimeout(() => setXpFlash(null), 3000);
    return () => clearTimeout(t);
  }, [watchState]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mission Complete cinematic overlay on fresh lesson completion.
  useEffect(() => {
    if (watchState !== "completed" || !justCompletedInSessionRef.current) return;
    const lessonId = selectedLessonRef.current?.id;
    if (!lessonId || missionFlashedRef.current === lessonId) return;
    missionFlashedRef.current = lessonId;
    const title = selectedLessonRef.current?.title ?? "";
    const xp = (courseRef.current as any)?.xpPerEpisode ?? 0;
    setMissionComplete({ title, xp });
    const t = setTimeout(() => setMissionComplete(null), 2800);
    return () => clearTimeout(t);
  }, [watchState]); // eslint-disable-line react-hooks/exhaustive-deps

  // Automatic completion at 90% genuine watch progress (lib/utils/lessonAutoComplete.ts):
  // the server's watched seconds when the lesson was opened + this session's live watch
  // time (counted only while playing, visible and not seeking). Re-checked every second
  // as live watch time grows, and once the player reports the real duration. Saves once;
  // the green tick appears only after the server confirms. The video keeps playing — the
  // existing end-of-video flow then moves to the next lesson.
  const autoCompleteRetryRef = useRef(0);
  const completeAtThresholdRef = useRef<(genuineSecs: number) => void>(() => {});
  useEffect(() => { autoCompleteRetryRef.current = 0; }, [selectedLesson?.id]);
  useEffect(() => {
    if (!selectedLesson) return;
    const genuine = genuineWatchedSeconds(selectedLesson.actualWatchedSecs, liveWatchedRef.current);
    if (!shouldAutoComplete({
      genuineSecs: genuine,
      durationSecs: liveRealDuration,
      alreadyCompleted: !!selectedLesson.isCompleted || completedIds.has(selectedLesson.id),
      requestInFlight: markCalledRef.current,
      retryNotBefore: autoCompleteRetryRef.current,
      now: Date.now(),
    })) return;
    completeAtThresholdRef.current(genuine);
  }, [liveWatched, liveRealDuration]); // eslint-disable-line react-hooks/exhaustive-deps

  completeAtThresholdRef.current = (genuineSecs: number) => {
    const lesson = selectedLessonRef.current;
    if (!lesson || markCalledRef.current) return;
    markCalledRef.current = true;
    setAutoCompletingId(lesson.id);
    // Focus timer: capture it for the early-completion bonus, then close the session.
    const wasTimerLesson = timerLessonRef.current === lesson.id;
    const capturedTimerDuration = wasTimerLesson ? timerDurationRef.current : undefined;
    if (wasTimerLesson) {
      heartbeatMutateRef.current({ episodeId: lesson.id, completed: true });
      clearInterval(timerIntervalRef.current);
      timerLessonRef.current = null;
    }
    markComplete.mutate({
      lessonId: lesson.id,
      watchedSeconds: Math.floor(Math.max(lastPlayheadRef.current, genuineSecs)),
      isCompleted: true,
      videoDuration: realDurationRef.current > 0 ? realDurationRef.current : undefined,
      timerStartedAt: wasTimerLesson ? timerStartedAtRef.current : undefined,
      timerSeconds: capturedTimerDuration,
      optimistic: false,
    }, {
      onSuccess: (res: any) => {
        setAutoCompletingId(null);
        const data = res?.data ?? res;
        if (data?.completed !== true) {
          // Not counted by the server — stay incomplete and retry after more watching.
          markCalledRef.current = false;
          autoCompleteRetryRef.current = Date.now() + AUTO_COMPLETE_RETRY_MS;
          return;
        }
        if (selectedLessonRef.current?.id !== lesson.id) return; // member already moved on
        justCompletedInSessionRef.current = true;
        setWatchState("completed");
        if (data?.bonusXpAwarded > 0 && data?.completedEarly) {
          setBonusXpFlash(data.bonusXpAwarded);
          setTimeout(() => setBonusXpFlash(null), 3500);
        }
        const allLessons = courseRef.current?.lessons ?? [];
        const allDone = allLessons.length > 0 &&
          allLessons.every((l: any) => completedIdsRef.current.has(l.id) || l.id === lesson.id);
        if (allDone) setTimeout(() => toast.success("🎉 Course complete! Great work!", { duration: 5000 }), 600);
      },
      onError: (err: any) => {
        setAutoCompletingId(null);
        markCalledRef.current = false;
        autoCompleteRetryRef.current = Date.now() + AUTO_COMPLETE_RETRY_MS;
        toast.error(err?.message ? `Couldn't save your progress: ${err.message}` : "Couldn't save your progress. We'll try again shortly.", { id: "lesson-complete-failed" });
      },
    });
  };

  // ── Native VideoPlayer callbacks ─────────────────────────────────────────────
  const handleVideoReady = (duration: number) => {
    realDurationRef.current = duration;
    setLiveRealDuration(duration);
  };

  const handleVideoPlay = () => {
    // If a cue quiz or focus timer is blocking playback, re-pause immediately
    // instead of letting the video resume through HLS buffering or Plyr internal state.
    if (videoBlockedRef.current || timerLockedRef.current) {
      pausePlayerRef.current();
      // Re-raise the enforcement modal so the user understands why playback is
      // blocked (handles the case where the modal was dismissed without unlocking).
      if (timerLockedRef.current && timerExpiredLessonRef.current) {
        const { lesson, duration } = timerExpiredLessonRef.current;
        if (lifelinesLeftRef.current > 0) {
          setLifelineDialog({ lesson, duration });
        } else {
          setCoinDialog({ lesson, duration });
        }
      }
      return;
    }
    if (popupOpenRef.current) {
      // A popup is open: hold playback (autoplay included) until it is closed.
      resumeAfterPopupRef.current = selectedLessonRef.current?.id ?? null;
      pausePlayerRef.current();
      return;
    }
    videoEndedRef.current = false;
    isPlayingRef.current = true;
    setWatchState((prev) => (prev === "completed" ? "completed" : "watching"));
  };

  const handleVideoPause = () => {
    isPlayingRef.current = false;
    setWatchState((prev) => (prev === "completed" ? "completed" : "paused"));
  };

  const handleVideoSeeked = () => {
    isSeekingRef.current = true;
    clearTimeout(seekClearRef.current);
    seekClearRef.current = setTimeout(() => { isSeekingRef.current = false; }, 800);
  };

  const handleVideoProgress = (s: number) => {
    lastPlayheadRef.current = s;
    setWatchedSeconds(s);
    // Mark the lesson's video as played to the end (gates the end-of-lesson quiz).
    {
      const id = selectedLessonRef.current?.id;
      const dur = realDurationRef.current > 0 ? realDurationRef.current : (selectedLessonRef.current?.durationSeconds ?? 0);
      if (id && dur > 0 && s >= dur * END_QUIZ_FRACTION) markEndReached(id);
    }
    // Mid-video cue quiz check — fire earliest untriggered cue when playhead passes its timestamp
    if (!cueQuizActiveRef.current) {
      const lesson = courseRef.current?.lessons?.find((l: any) => l.id === selectedLessonRef.current?.id);
      const cues: any[] = [...(lesson?.quizData?.cues ?? [])].sort((a: any, b: any) => a.atSeconds - b.atSeconds);
      for (const cue of cues) {
        if (!firedCuesRef.current.has(cue.id) && s >= cue.atSeconds) {
          firedCuesRef.current.add(cue.id);
          cueQuizActiveRef.current = true;
          videoBlockedRef.current = true;
          pausePlayerRef.current();
          // Exit fullscreen first — modal is in the parent document and won't
          // appear over a native fullscreen iframe/video element otherwise.
          const qs = cue.questions ?? [];
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {}).finally(() => { setCueQuizModal({ questions: qs }); });
          } else {
            setCueQuizModal({ questions: qs });
          }
          break;
        }
      }
    }
  };

  const handleVideoSpeedChange = (s: number) => {
    speedRef.current = s;
    setPlaybackSpeed(s);
    try { localStorage.setItem("tbt_speed", String(s)); } catch {}
  };

  // The video actually ended (player "ended" event — never a seek, an open or a refresh).
  // Saves completion through the existing progress API once; the lesson shows as
  // completed and auto-advances only after the server confirms it. On failure: error
  // toast, no completion, no navigation (automatic completion retries after a back-off).
  const completeFromVideoEndRef = useRef<() => void>(() => {});
  completeFromVideoEndRef.current = () => {
    videoEndedRef.current = true;
    if (selectedLessonRef.current) markEndReached(selectedLessonRef.current.id);
    isPlayingRef.current = false;
    doMarkCompleteRef.current = false;
    const lesson = selectedLessonRef.current;
    if (!lesson) return;
    const alreadyDone = completedIdsRef.current.has(lesson.id) || !!lesson.isCompleted;
    if (alreadyDone) {
      // Rewatched a completed lesson to the end: nothing to save, just move on.
      setWatchState("completed");
      setPendingAdvance({ from: lesson.id, notBefore: Date.now() + 1500 });
      return;
    }
    if (markCalledRef.current) return; // completion already requested — no duplicate request / navigation
    markCalledRef.current = true;
    // Mark server timer session as completed
    if (timerLessonRef.current === lesson.id) {
      heartbeatMutateRef.current({ episodeId: lesson.id, completed: true });
      clearInterval(timerIntervalRef.current);
      timerLessonRef.current = null;
    }
    setAutoCompletingId(lesson.id);
    // At the ended event the playhead is the video's end; send it as the duration when the
    // player never reported one so the server's threshold check uses the real length.
    const endPlayhead = Math.floor(lastPlayheadRef.current);
    const duration = realDurationRef.current > 0 ? realDurationRef.current : (endPlayhead > 0 ? endPlayhead : undefined);
    markComplete.mutate({ lessonId: lesson.id, watchedSeconds: endPlayhead, isCompleted: true, videoDuration: duration }, {
      onSuccess: (res: any) => {
        setAutoCompletingId(null);
        const saved = (res?.data ?? res)?.completed === true;
        if (!saved) {
          markCalledRef.current = false;
          if (selectedLessonRef.current?.id === lesson.id) setWatchState("paused");
          toast.error("This lesson wasn't counted as complete — watch the whole video, then try again.", { id: "lesson-complete-failed" });
          return;
        }
        if (selectedLessonRef.current?.id !== lesson.id) return; // member already moved to another lesson
        justCompletedInSessionRef.current = true;
        setWatchState("completed");
        const allLessons = courseRef.current?.lessons ?? [];
        const allDone = allLessons.length > 0 &&
          allLessons.every((l: any) => completedIdsRef.current.has(l.id) || l.id === lesson.id);
        if (allDone) setTimeout(() => toast.success("🎉 Course complete! Great work!", { duration: 5000 }), 600);
        setPendingAdvance({ from: lesson.id, notBefore: Date.now() + 1500 });
      },
      onError: (err: any) => {
        setAutoCompletingId(null);
        markCalledRef.current = false;
        if (selectedLessonRef.current?.id === lesson.id) setWatchState("paused");
        toast.error(err?.message ? `Couldn't save your progress: ${err.message}` : "Couldn't save your progress. Please try again.", { id: "lesson-complete-failed" });
      },
    });
  };

  const handleVideoEnded = () => {
    completeFromVideoEndRef.current();
  };

  // ── Bunny iframe message handler — only runs when HLS is unavailable or failed ──
  useEffect(() => {
    if (!selectedLesson || !isBunnyEmbed(selectedLesson.videoUrl)) return;
    if (selectedLesson.hlsUrl && !hlsFailed) return;

    const BUNNY_ORIGIN = "https://iframe.mediadelivery.net";

    // Iframe "ended" — same video-ended completion flow as the HLS player.
    const doMarkComplete = () => completeFromVideoEndRef.current();

    const handler = (e: MessageEvent) => {
      if (e.origin && !e.origin.includes("mediadelivery.net")) return;

      let data = e.data;
      if (typeof data === "string") {
        try { data = JSON.parse(data); } catch { return; }
      }
      if (!data || typeof data !== "object") return;

      let evt = "";
      let payloadValue: any = undefined;

      if (data.context === "player.js") {
        evt = (data.event || "").toLowerCase();
        payloadValue = data.value;
      } else {
        const inner = data.data ?? data;
        evt = (inner.event || inner.type || inner.action || "").toLowerCase();
        payloadValue = inner.value ?? inner;
      }

      if (!evt) return;

      if (evt === "ready" && e.source) {
        const win = e.source as Window;
        ["play", "pause", "timeupdate", "ended", "seeked"].forEach((eventName) => {
          win.postMessage(
            JSON.stringify({ context: "player.js", method: "addEventListener", value: eventName }),
            BUNNY_ORIGIN
          );
        });
        // Request actual video duration and current time (to detect auto-play already in progress)
        win.postMessage(JSON.stringify({ context: "player.js", method: "getDuration" }), BUNNY_ORIGIN);
        win.postMessage(JSON.stringify({ context: "player.js", method: "getCurrentTime" }), BUNNY_ORIGIN);
        win.postMessage(JSON.stringify({ context: "player.js", method: "isPaused" }), BUNNY_ORIGIN);
        return;
      }

      const isPlay = evt === "play" || evt === "playing" || evt === "onplay" || evt === "start"
        || evt === "autoplay" || evt === "autoplaystart";
      const isEnd = evt === "ended" || evt === "end" || evt === "finish" || evt === "onfinish" || evt === "complete" || evt === "onended";
      const isPause = evt === "pause" || evt === "paused" || evt === "onpause";
      const isTimeUpdate = evt === "timeupdate";
      const isSeeked = evt === "seeked";

      // Handle getDuration response from Bunny Player.js API
      if (evt === "getduration" && payloadValue !== undefined) {
        const dur = typeof payloadValue === "number" ? payloadValue : Number(payloadValue);
        if (dur > 0 && realDurationRef.current === 0) {
          realDurationRef.current = dur;
          setLiveRealDuration(dur);
        }
      }

      // Detect if player was already playing when our handler registered (e.g. autoplay)
      if (evt === "getcurrenttime" && payloadValue !== undefined) {
        const ct = typeof payloadValue === "number" ? payloadValue : Number(payloadValue);
        if (ct > 0) {
          lastPlayheadRef.current = ct;
          isPlayingRef.current = true;
          setWatchState((s) => (s === "completed" ? "completed" : "watching"));
        }
      }
      if (evt === "ispaused" && payloadValue === false) {
        isPlayingRef.current = true;
        setWatchState((s) => (s === "completed" ? "completed" : "watching"));
      }

      if (isTimeUpdate && payloadValue !== undefined) {
        const currentTime = typeof payloadValue === "number" ? payloadValue : payloadValue.seconds;
        if (currentTime !== undefined) {
          lastPlayheadRef.current = currentTime;
          setWatchedSeconds(Math.floor(currentTime));
          // Mid-video cue quiz check — same logic as handleVideoProgress (HLS path).
          // Must run here too because iframe timeupdate bypasses handleVideoProgress.
          if (!cueQuizActiveRef.current) {
            const lesson = courseRef.current?.lessons?.find((l: any) => l.id === selectedLessonRef.current?.id);
            const cues: any[] = [...(lesson?.quizData?.cues ?? [])].sort((a: any, b: any) => a.atSeconds - b.atSeconds);
            for (const cue of cues) {
              if (!firedCuesRef.current.has(cue.id) && currentTime >= cue.atSeconds) {
                firedCuesRef.current.add(cue.id);
                cueQuizActiveRef.current = true;
                videoBlockedRef.current = true;
                pausePlayerRef.current();
                // Exit fullscreen first — modal is in the parent document and won't
                // appear over a native fullscreen iframe/video element otherwise.
                const qs = cue.questions ?? [];
                if (document.fullscreenElement) {
                  document.exitFullscreen().catch(() => {}).finally(() => { setCueQuizModal({ questions: qs }); });
                } else {
                  setCueQuizModal({ questions: qs });
                }
                break;
              }
            }
          }
        }
        // Fallback: some Bunny versions include duration in the timeupdate payload
        if (typeof payloadValue === "object" && payloadValue.duration > 0 && realDurationRef.current === 0) {
          realDurationRef.current = payloadValue.duration;
          setLiveRealDuration(payloadValue.duration);
        }
      }

      if (isSeeked) {
        isSeekingRef.current = true;
        clearTimeout(seekClearRef.current);
        seekClearRef.current = setTimeout(() => { isSeekingRef.current = false; }, 800);
      }

      if (isPlay && !isEnd) {
        if (videoBlockedRef.current || timerLockedRef.current) {
          pausePlayerRef.current();
          // Re-raise enforcement modal on blocked play (mirror of handleVideoPlay)
          if (timerLockedRef.current && timerExpiredLessonRef.current) {
            const { lesson, duration } = timerExpiredLessonRef.current;
            if (lifelinesLeftRef.current > 0) {
              setLifelineDialog({ lesson, duration });
            } else {
              setCoinDialog({ lesson, duration });
            }
          }
        } else if (popupOpenRef.current) {
          // A popup is open: hold playback (autoplay included) until it is closed.
          resumeAfterPopupRef.current = selectedLessonRef.current?.id ?? null;
          pausePlayerRef.current();
        } else {
          videoEndedRef.current = false;
          isPlayingRef.current = true;
          setWatchState((s) => (s === "completed" ? "completed" : "watching"));
        }
      } else if (isPause && !isEnd) {
        isPlayingRef.current = false;
        setWatchState((s) => (s === "completed" ? "completed" : "paused"));
      }

      if (isEnd) doMarkComplete();
    };

    window.addEventListener("message", handler);
    return () => {
      window.removeEventListener("message", handler);
      isPlayingRef.current = false;
    };
  }, [selectedLesson?.id, hlsFailed]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 1-second tick + tab visibility + beforeunload ────────────────────────────
  useEffect(() => {
    if (!selectedLesson) return;

    const handleVisibility = () => { isHiddenRef.current = document.hidden; };
    document.addEventListener("visibilitychange", handleVisibility);

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const lesson = selectedLessonRef.current;
      if (lesson && isPlayingRef.current) {
        const delta = Math.min(liveWatchedRef.current - lastHeartbeatWatchedRef.current, 30);
        if (delta > 0) {
                    fetch(`${apiBase()}/api/user/enrollments/${courseId}/progress/${lesson.id}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            keepalive: true,
            body: JSON.stringify({
              watchedSeconds: Math.floor(lastPlayheadRef.current),
              deltaSeconds: delta,
            }),
          });
        }
      }
      // Native exit warning when focus timer is running on an incomplete lesson
      if (timerLessonRef.current && !completedIdsRef.current.has(timerLessonRef.current)) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    const tick = setInterval(() => {
      if (!isPlayingRef.current || isHiddenRef.current || isSeekingRef.current) return;
      liveWatchedRef.current += speedRef.current;
      setLiveWatched(Math.floor(liveWatchedRef.current));
    }, 1000);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      clearInterval(tick);
    };
  }, [selectedLesson?.id, courseId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Back-button exit warning (popstate sentinel) ──────────────────────────────
  // Pushes a sentinel history entry on mount so we can intercept the first back-
  // press with a custom TBT modal. Uses the capture phase to fire before Next.js's
  // internal popstate handler. All reads come from refs so the effect only runs once
  // per course page (not per lesson change).
  useEffect(() => {
    window.history.pushState(null, "", window.location.href);
    sentinelDepthRef.current = 1;
    bypassingExitRef.current = false;

    const handlePopState = (e: PopStateEvent) => {
      if (bypassingExitRef.current) return;
      const lessonId = timerLessonRef.current;
      const timerActive = !!lessonId && !completedIdsRef.current.has(lessonId);
      if (!timerActive) return;
      // Re-push to stay on the page — this is synchronous, so it beats Next.js's handler
      e.stopImmediatePropagation();
      window.history.pushState(null, "", window.location.href);
      sentinelDepthRef.current++;
      if (exitWarningActiveRef.current) return; // modal already showing
      exitWarningActiveRef.current = true;
      setExitWarning({
        onLeave: () => {
          exitWarningActiveRef.current = false;
          setExitWarning(null);
          bypassingExitRef.current = true;
          // Go back past all the sentinel entries we've pushed
          window.history.go(-sentinelDepthRef.current);
          setTimeout(() => { bypassingExitRef.current = false; }, 200);
        },
      });
    };

    // Capture phase fires before bubble-phase handlers (including Next.js's)
    window.addEventListener("popstate", handlePopState, true);
    return () => {
      window.removeEventListener("popstate", handlePopState, true);
    };
  }, [courseId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 30-second heartbeat ──────────────────────────────────────────────────────
  // watchedSeconds uses the actual video playhead (lastPlayheadRef) — not
  // wall-clock elapsed — so pausing for several minutes doesn't inflate the
  // stored position and falsely trigger the 90% completion threshold.
  // deltaSeconds still uses elapsed time (capped at 30s) to measure activity
  // since the last heartbeat, which is correct regardless of player type.
  useEffect(() => {
    if (!selectedLesson) return;

    const hb = setInterval(() => {
      const lesson = selectedLessonRef.current;
      if (!lesson || markCalledRef.current || !isPlayingRef.current) return;
      const elapsed = Math.floor((Date.now() - startRef.current) / 1000);
      const delta = Math.min(30, elapsed - lastHeartbeatWatchedRef.current);
      if (delta <= 0) return;
      lastHeartbeatWatchedRef.current = elapsed;
      markComplete.mutate({
        lessonId: lesson.id,
        watchedSeconds: Math.floor(lastPlayheadRef.current),
        deltaSeconds: delta,
      });
    }, 30_000);

    return () => clearInterval(hb);
  }, [selectedLesson?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close cue quiz and resume video — must be before early returns (hook rule)
  const handleCloseCueQuiz = useCallback(() => {
    setCueQuizModal(null);
    cueQuizActiveRef.current = false;
    videoBlockedRef.current = false;
    // Skip resume if the video already ended while the cue quiz was showing (iframe race:
    // the `ended` postMessage can arrive before the pause postMessage is processed).
    // markCalledRef is set by handleVideoEnded / doMarkComplete on natural completion.
    // Calling resumePlayerRef on a completed video would replay from the beginning.
    // The quiz trigger effect re-fires when cueQuizModal becomes null and will open
    // the end-of-lesson quiz if watchState is still "completed".
    if (!markCalledRef.current) {
      resumePlayerRef.current();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Must be declared before any early returns — useCallback is a hook and must run
  // unconditionally every render regardless of access/loading state.
  const handleCloseQuiz = useCallback((fromResult: boolean) => {
    setQuizModal(null);
    setQuizResult(null);
    // Quiz always shows after lesson completion, so trigger up-next now that it's dismissed
    triggerUpNextRef.current();
    if (fromResult) {
      const lesson = selectedLessonRef.current;
      if (lesson && !reflectedRef.current.has(lesson.id)) {
        reflectedRef.current.add(lesson.id);
        setPendingReflection({ lessonId: lesson.id, title: lesson.title });
      }
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Collapse all sections except the one containing the active lesson.
  // Must be before early returns — hooks must be called unconditionally.
  useEffect(() => {
    const sections: any[] = (course as any)?.sections ?? [];
    if (sections.length === 0) return;
    const activeSectionId = selectedLesson?.sectionId ?? "__unsectioned__";
    setCollapsedSections(new Set<string>(
      [...sections.map((s: any) => s.id), "__unsectioned__"]
        .filter((id: string) => id !== activeSectionId)
    ));
  }, [(course as any)?.sections?.length, selectedLesson?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // When arriving from a section module card (?section=...) scope the sidebar
  // and next/prev navigation to only that section's lessons. These hooks live
  // above the early returns: placed after them, the first render (still loading)
  // ran fewer hooks than the next one and React crashed ("Something went wrong").
  const sectionFilteredLessons: Lesson[] = useMemo(() => {
    const all: Lesson[] = course?.lessons ?? [];
    if (!targetSectionId) return all;
    return all.filter((l: any) => l.sectionId === targetSectionId);
  }, [course?.lessons, targetSectionId]);
  scopedLessonsRef.current = sectionFilteredLessons;

  const courseSectionsEarly: any[] = (course as any)?.sections ?? [];
  const activeSectionMeta = useMemo(() =>
    targetSectionId ? (courseSectionsEarly.find((s: any) => s.id === targetSectionId) ?? null) : null,
    [targetSectionId, courseSectionsEarly],
  );

  // These hooks must live ABOVE the early returns — placing any hook after an early return
  // changes the hook count between renders (loading → loaded) and React throws.
  const handleTextDisagree = useCallback(() => {
    if (!selectedLesson) return;
    markComplete.mutate({ lessonId: selectedLesson.id, watchedSeconds: 0, isCompleted: false, interactionResponse: 'disagree' }, {
      onSuccess: () => {
        toast("Your response has been recorded. Please re-read and come back when ready!", { icon: "📖", id: "lesson-disagree" });
      },
      onError: () => {
        toast.error("Couldn't save your response. Please try again.", { id: "lesson-disagree-failed" });
      },
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLesson?.id]);

  // Agree handler for interaction-type text lessons. Does NOT guard on markCalledRef so it
  // works even when the lesson was previously completed (e.g. re-affirming agreement).
  const handleTextAgree = useCallback(() => {
    if (!selectedLesson) return;
    setAutoCompletingId(selectedLesson.id);
    markComplete.mutate({ lessonId: selectedLesson.id, watchedSeconds: 5, isCompleted: true, interactionResponse: 'agree' }, {
      onSuccess: (res: any) => {
        setAutoCompletingId(null);
        const saved = (res?.data ?? res)?.completed === true;
        if (!saved) {
          toast.error("Couldn't mark this lesson complete. Please try again.", { id: "lesson-complete-failed" });
          return;
        }
        if (selectedLessonRef.current?.id !== selectedLesson.id) return;
        markCalledRef.current = true;
        justCompletedInSessionRef.current = true;
        setWatchState("completed");
        const allLessons = courseRef.current?.lessons ?? [];
        const allDone = allLessons.length > 0 &&
          allLessons.every((l: any) => completedIdsRef.current.has(l.id) || l.id === selectedLesson.id);
        if (allDone) setTimeout(() => toast.success("🎉 Course complete! Great work!", { duration: 5000 }), 600);
        setPendingAdvance({ from: selectedLesson.id, notBefore: Date.now() + 1500 });
      },
      onError: (err: any) => {
        setAutoCompletingId(null);
        toast.error(err?.message ? `Couldn't save your progress: ${err.message}` : "Couldn't save your response. Please try again.", { id: "lesson-agree-failed" });
      },
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLesson?.id]);

  const handleTextComplete = useCallback(() => {
    if (markCalledRef.current) return;
    markCalledRef.current = true;
    setAutoCompletingId(selectedLesson!.id);
    markComplete.mutate({ lessonId: selectedLesson!.id, watchedSeconds: 5, isCompleted: true, interactionResponse: 'agree' }, {
      onSuccess: (res: any) => {
        setAutoCompletingId(null);
        const saved = (res?.data ?? res)?.completed === true;
        if (!saved) {
          markCalledRef.current = false;
          toast.error("Couldn't mark this lesson complete. Please try again.", { id: "lesson-complete-failed" });
          return;
        }
        if (selectedLessonRef.current?.id !== selectedLesson!.id) return;
        justCompletedInSessionRef.current = true;
        setWatchState("completed");
        const allLessons = courseRef.current?.lessons ?? [];
        const allDone = allLessons.length > 0 &&
          allLessons.every((l: any) => completedIdsRef.current.has(l.id) || l.id === selectedLesson!.id);
        if (allDone) setTimeout(() => toast.success("🎉 Course complete! Great work!", { duration: 5000 }), 600);
        setPendingAdvance({ from: selectedLesson!.id, notBefore: Date.now() + 1500 });
      },
      onError: (err: any) => {
        setAutoCompletingId(null);
        markCalledRef.current = false;
        toast.error(err?.message ? `Couldn't save your progress: ${err.message}` : "Couldn't save your progress. Please try again.", { id: "lesson-complete-failed" });
      },
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLesson?.id]);

  // Auto-complete plain text lessons (no video, no interactionType) after 5 s of dwell time
  const textAutoTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  useEffect(() => {
    clearInterval(textAutoTimerRef.current);
    setTextLessonCountdown(null);
    if (!selectedLesson || selectedLesson.videoUrl) return;
    const sc = (selectedLesson as any).sideContent;
    const interactionType: string = sc?.interactionType ?? "";
    if (interactionType === "yes_no" || interactionType === "agree_disagree") return;
    if (markCalledRef.current || completedIdsRef.current.has(selectedLesson.id) || !!selectedLesson.isCompleted) return;
    const DELAY = 5;
    setTextLessonCountdown(DELAY);
    let remaining = DELAY;
    textAutoTimerRef.current = setInterval(() => {
      if (popupOpenRef.current) return; // countdown holds while a popup is open
      remaining -= 1;
      if (remaining > 0) {
        setTextLessonCountdown(remaining);
      } else {
        clearInterval(textAutoTimerRef.current);
        setTextLessonCountdown(null);
        handleTextComplete();
      }
    }, 1000);
    return () => { clearInterval(textAutoTimerRef.current); setTextLessonCountdown(null); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLesson?.id]);

  if (isLoading) return <PageLoader />;
  if (!course) {
    // The server explains refusals (e.g. a course outside the member's selected
    // mentorship modules); the modules can be changed from /courses.
    return (
      <div className="text-center py-16 text-sm" style={{ color: "var(--color-text-subtle)" }}>
        <p>{(courseError as Error | null)?.message || (uiStrings?.errorGeneric ?? "Course not found.")}</p>
        {courseError && (
          <Link href="/mentorship" className="inline-block mt-4 font-semibold" style={{ color: "var(--color-accent)" }}>
            {uiStrings?.mentorshipModulesChange ?? "Back to Courses"}
          </Link>
        )}
      </div>
    );
  }

  // Paywall — course not purchased
  if (!course.hasAccess) {
    return <PaywallView course={course} courseId={courseId} />;
  }

  const courseCatalogHref = (course as any)?.courseType === 'mini_course' ? '/courses' : '/mentorship';
  const lessons: Lesson[] = course.lessons ?? [];
  // sectionFilteredLessons / activeSectionMeta are computed above the early returns.

  // Next lesson respects section scope when active
  const currentLessonIdx = sectionFilteredLessons.findIndex((l: any) => l.id === selectedLesson?.id);
  const nextLesson = currentLessonIdx >= 0 && currentLessonIdx < sectionFilteredLessons.length - 1
    ? sectionFilteredLessons[currentLessonIdx + 1]
    : null;

  const handleSelectLesson = (lesson: any) => {
    // Reset in-session completion flag synchronously so the completion effects
    // for the OLD lesson don't bleed into the newly selected lesson's render cycle.
    justCompletedInSessionRef.current = false;
    setVideoKey(0);
    clearInterval(upNextTimerRef.current);
    setUpNextVisible(false);
    const alreadyDone = lessonAlreadyDone(
      lesson.id, completedIds, lesson.isCompleted,
      lesson.durationSeconds, lesson.actualWatchedSecs, lesson.resumeAtSeconds,
    );
    setSelectedLesson({
      id: lesson.id,
      title: lesson.title,
      description: lesson.description ?? null,
      videoUrl: lesson.videoUrl ?? "",
      hlsUrl: lesson.hlsUrl ?? null,
      durationSeconds: lesson.durationSeconds ?? 0,
      resumeAtSeconds: alreadyDone ? 0 : (lesson.resumeAtSeconds ?? 0),
      actualWatchedSecs: lesson.actualWatchedSecs ?? 0,
      isCompleted: alreadyDone,
      sectionId: (lesson as any).sectionId ?? null,
      sideContent: (lesson as any).sideContent ?? null,
    });
    topRef.current?.scrollIntoView({ behavior: "smooth" });
    const sectionParam = targetSectionId ? `&section=${targetSectionId}` : "";
    router.replace(`/learning/${courseId}?lesson=${lesson.id}${sectionParam}`, { scroll: false });
  };

  // ── Focus timer helpers ───────────────────────────────────────────────────
  const getLessonTimerDuration = (lesson: any): number => {
    if (!lesson?.videoUrl) return 0; // text lessons never have a focus timer
    return lesson?.timerSeconds ?? (lesson?.sectionTimerSeconds ?? null) ?? config?.taskTimerSeconds ?? 300;
  };

  const startLessonTimer = (lessonId: string, duration: number, skipServerStart?: boolean) => {
    clearInterval(timerIntervalRef.current);
    timerLessonRef.current = lessonId;
    timerDurationRef.current = duration;
    timerEndTimeRef.current = Date.now() + duration * 1000;
    timerStartedAtRef.current = Date.now(); // MG-04: record focus start time
    setLessonTimers(prev => ({ ...prev, [lessonId]: duration }));
    // Persist session to server so timer survives page refresh
    if (!skipServerStart) {
      startEpisodeTimerRef.current({ episodeId: lessonId, durationSeconds: duration });
    }

    // Snapshot completion state at timer-start. If the lesson auto-completes via the
    // 30s progress heartbeat during this timer session, the live ref will turn true but
    // we still want tick() to pause the video and show the lifeline dialog.
    const wasAlreadyCompleted = completedIdsRef.current.has(lessonId);

    function tick() {
      const secsLeft = Math.max(0, Math.ceil((timerEndTimeRef.current - Date.now()) / 1000));
      setLessonTimers(prev => ({ ...prev, [lessonId]: secsLeft }));
      if (secsLeft > 0) return;

      clearInterval(timerIntervalRef.current);
      timerLessonRef.current = null;
      if (wasAlreadyCompleted) return; // lesson was already done before this timer started

      // 1. Engage the playback lock SYNCHRONOUSLY before any async work so that
      //    racing play events (HLS buffering resume, Plyr internal state, keyboard
      //    shortcuts) are caught by handleVideoPlay / the iframe isPlay handler
      //    before React has had a chance to re-render the enforcement modal.
      timerLockedRef.current = true;
      setFocusLockedIds(prev => new Set([...prev, lessonId]));

      const lessonData = courseRef.current?.lessons?.find((l: any) => l.id === lessonId);

      // 2. Persist lesson snapshot so the enforcement modal can be re-raised when
      //    the user dismisses it and then attempts playback again. The ref must be
      //    set before showEnforcementModal runs (regardless of the fullscreen path).
      timerExpiredLessonRef.current = lessonData
        ? { lesson: lessonData, duration: timerDurationRef.current }
        : null;

      const showEnforcementModal = () => {
        pausePlayerRef.current();
        if (!lessonData || selectedLessonRef.current?.id !== lessonId) return;
        if (lifelinesLeftRef.current > 0) {
          setLifelineDialog({ lesson: lessonData, duration: timerDurationRef.current });
        } else {
          setCoinDialog({ lesson: lessonData, duration: timerDurationRef.current });
        }
      };

      // 2. Exit fullscreen first so the enforcement modal renders over the video
      //    (same pattern as cue quizzes). Fullscreen failure must never allow
      //    playback to continue — the lock is already engaged above.
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {}).finally(showEnforcementModal);
      } else {
        showEnforcementModal();
      }
    }

    timerIntervalRef.current = setInterval(tick, 500);
  };

  const handleSelectLessonWithFocus = (lessonArg: any) => {
    // Always act on the freshest copy of the lesson: a caller may hold one from before the
    // last completion refetch (locked: true, videoUrl stripped).
    const lesson = (courseRef.current?.lessons ?? []).find((l: any) => l.id === lessonArg?.id) ?? lessonArg;
    if ((lesson as any).locked === true && justCompletedInSessionRef.current && courseFetchingRef.current && selectedLessonRef.current) {
      // The previous lesson was just completed and the server's unlock is still loading:
      // queue the move — the advance effect runs it once the refetch lands.
      toast("Unlocking the next lesson…", { id: "lesson-unlocking", duration: 2000 });
      setPendingAdvance({ from: selectedLessonRef.current.id, notBefore: Date.now() });
      return;
    }
    // Sequential lock: block locked lessons unless the current one was just completed
    // (justCompleted = true means completion is in-flight; the server will unlock this next lesson shortly)
    if ((lesson as any).locked === true && !justCompletedInSessionRef.current) {
      // Fixed toast id de-dupes repeated clicks on the same locked lesson instead of stacking.
      toast.error(lessonLockedMessage(lesson), { id: "lesson-locked", duration: 3000 });
      return;
    }
    const isFocusLocked = focusLockedIds.has(lesson.id) && !completedIds.has(lesson.id);
    if (isFocusLocked) {
      // Re-clicking a timed-out lesson costs a lifeline
      const duration = getLessonTimerDuration(lesson);
      if (duration) handleUseLifeline(lesson, duration);
      return;
    }
    const timerStarted = lessonTimers[lesson.id] !== undefined;
    if (timerStarted || completedIds.has(lesson.id) || lesson.isCompleted) {
      handleSelectLesson(lesson);
      return;
    }
    // Always confirm before starting a fresh lesson — video plays only after
    // the member explicitly clicks "Start Video" in the dialog below, never
    // automatically. `duration` is 0 when no focus timer applies anywhere
    // (per-lesson, per-section, or site default); the dialog renders a plain
    // confirmation in that case instead of the timer/lifeline copy.
    const duration = getLessonTimerDuration(lesson);
    setFocusDialog({ lesson, duration });
  };

  advanceToLessonRef.current = handleSelectLessonWithFocus;

  // Spends one free lifeline on the server. Local count/lock state change only after the
  // server confirms — returns "ok", "exhausted" (caller opens the coin dialog) or "failed"
  // (error toast already shown). Every lifeline toast shares one id so repeats replace
  // each other instead of stacking.
  const consumeFreeLifeline = async (_lesson: any): Promise<"ok" | "exhausted" | "failed"> => {
    try {
      const res = await coursesService.consumeCourseLifeline(courseId);
      const state = (res as any)?.data as CourseLifelineState | undefined;
      const remaining = state?.remaining ?? Math.max(0, lifelinesLeftRef.current - 1);
      setLifelinesLeft(remaining);
      lifelinesLeftRef.current = remaining;
      return "ok";
    } catch (err: any) {
      const code = err?.code ?? err?.response?.data?.error;
      if (code === 'exhausted' || code === 'No lifelines remaining') {
        setLifelinesLeft(0);
        lifelinesLeftRef.current = 0;
        return "exhausted";
      }
      console.error("[lifeline] consume failed", err);
      toast.error(
        err?.response?.status
          ? `Couldn't use lifeline (${code ?? `HTTP ${err.response.status}`}). Please try again.`
          : "Couldn't reach the server to use your lifeline. Check your connection and try again.",
        { id: "lifeline" },
      );
      return "failed";
    }
  };

  const unlockAfterLifeline = (lesson: any, duration: number) => {
    // Release the timer lock only after the backend has confirmed the lifeline/coin
    // redemption — this is always called from handleManualUseLifeline /
    // handleSpendCoinsForLesson / handleGetTbtCoins after a successful server response.
    timerLockedRef.current = false;
    timerExpiredLessonRef.current = null;
    setFocusLockedIds(prev => { const s = new Set(prev); s.delete(lesson.id); return s; });
    startLessonTimer(lesson.id, duration);
  };

  const handleUseLifeline = async (lesson: any, duration: number) => {
    if (lifelineInFlightRef.current) return;
    if (lifelinesLeftRef.current <= 0) {
      setCoinDialog({ lesson, duration });
      return;
    }
    lifelineInFlightRef.current = true;
    setLifelineBusy(true);
    try {
      const result = await consumeFreeLifeline(lesson);
      if (result === "exhausted") { setCoinDialog({ lesson, duration }); return; }
      if (result === "failed") return;
      unlockAfterLifeline(lesson, duration);
      handleSelectLesson(lesson);
      const remaining = lifelinesLeftRef.current;
      toast.success(`Lifeline used! ${remaining} lifeline${remaining !== 1 ? "s" : ""} remaining.`, { id: "lifeline" });
    } finally {
      lifelineInFlightRef.current = false;
      setLifelineBusy(false);
    }
  };

  const handleSpendCoinsForLesson = async (lesson: any, duration: number) => {
    if (lifelineInFlightRef.current) return;
    lifelineInFlightRef.current = true;
    setLifelineBusy(true);
    try {
      const res = await coursesService.purchaseCourseLifelines(courseId, {
        quantity: 1,
        expectedCoinCostEach: LIFELINE_COIN_COST,
      });
      void invalidateCoinBalance(qc);
      const state = (res as any)?.data?.lifelines as CourseLifelineState | undefined;
      if (state) {
        setLifelinesLeft(state.remaining);
        lifelinesLeftRef.current = state.remaining;
      }
      unlockAfterLifeline(lesson, duration);
      handleSelectLesson(lesson);
      setCoinDialog(null);
      const newBalance = (res as any)?.data?.newBalance;
      toast.success(`Lifeline purchased! ${LIFELINE_COIN_COST} TBT coins deducted.${newBalance != null ? ` Balance: ${newBalance}` : ""}`, { id: "lifeline" });
    } catch (err: any) {
      console.error("[lifeline] coin lifeline request failed", err);
      setCoinDialog(null);
      toast.error(
        err?.response?.data?.error ?? "Couldn't reach the server to buy a lifeline. Check your connection and try again.",
        { id: "lifeline" },
      );
    } finally {
      lifelineInFlightRef.current = false;
      setLifelineBusy(false);
    }
  };

  const handleGetTbtCoins = async () => {
    if (!(window as any).Razorpay) {
      toast.error("Payment system loading, please try again in a moment.");
      return;
    }
    if (coinPurchaseOpen) return;
    const lesson = coinDialog?.lesson;
    const duration = coinDialog?.duration ?? 0;
    try {
      const orderRes = await createCoinOrder.mutateAsync();
      const { orderId, amount, currency, keyId, coins } = (orderRes as any).data as any;
      const rzp = new (window as any).Razorpay({
        key: keyId,
        amount,
        currency,
        order_id: orderId,
        name: "Tamil Business Tribe",
        description: `${coins} TBT Coins`,
        handler: async (response: any) => {
          setCoinPurchaseOpen(false);
          try {
            const result = await verifyCoinPayment.mutateAsync({
              razorpayOrderId: orderId,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
            });
            const totalCoins = (result as any).data?.totalCoins ?? "?";
            toast.success(`${coins} TBT Coins added! Balance: ${totalCoins} coins.`, { duration: 5000 });
            // Now spend coins to purchase a lifeline and resume the lesson automatically
            if (lesson) {
              setCoinDialog(null);
              try {
                const purchaseRes = await coursesService.purchaseCourseLifelines(courseId, {
                  quantity: 1,
                  expectedCoinCostEach: LIFELINE_COIN_COST,
                });
                void invalidateCoinBalance(qc);
                const state = (purchaseRes as any)?.data?.lifelines as CourseLifelineState | undefined;
                if (state) { setLifelinesLeft(state.remaining); lifelinesLeftRef.current = state.remaining; }
                setFocusLockedIds(prev => { const s = new Set(prev); s.delete(lesson.id); return s; });
                startLessonTimer(lesson.id, duration);
                handleSelectLesson(lesson);
                toast.success(`Lifeline purchased! ${LIFELINE_COIN_COST} TBT coins deducted.`);
              } catch (spendErr: any) {
                toast.error(spendErr?.response?.data?.error ?? "Not enough TBT coins");
              }
            } else {
              setCoinDialog(null);
            }
          } catch {
            setCoinPurchaseOpen(false);
            toast.error("Payment received but verification failed. Contact support.", { duration: 8000 });
          }
        },
        modal: { ondismiss: () => { setCoinPurchaseOpen(false); } },
      });
      rzp.on("payment.failed", () => { setCoinPurchaseOpen(false); });
      setCoinPurchaseOpen(true);
      rzp.open();
    } catch {
      setCoinPurchaseOpen(false);
      toast.error("Could not open payment — please try again.");
    }
  };

  const handleManualUseLifeline = async (lesson: any, duration: number) => {
    if (lifelineInFlightRef.current) return;
    lifelineInFlightRef.current = true;
    setLifelineBusy(true);
    try {
      const result = await consumeFreeLifeline(lesson);
      // On "failed" keep the dialog open so the re-enabled button can retry.
      if (result === "failed") return;
      setLifelineDialog(null);
      if (result === "exhausted") { setCoinDialog({ lesson, duration }); return; }
      unlockAfterLifeline(lesson, duration);
      resumePlayerRef.current();
      const remaining = lifelinesLeftRef.current;
      toast.success(`Lifeline used! ${remaining} lifeline${remaining !== 1 ? "s" : ""} remaining.`, { id: "lifeline" });
    } finally {
      lifelineInFlightRef.current = false;
      setLifelineBusy(false);
    }
  };

  const handleRewatch = () => {
    if (!selectedLesson) return;
    clearInterval(upNextTimerRef.current);
    liveWatchedRef.current = 0;
    lastHeartbeatWatchedRef.current = 0;
    setLiveWatched(0);
    setWatchState("not_started");
    // markCalledRef stays true so we don't re-trigger completion
    setVideoKey((k) => k + 1);
  };

  const handleShareCert = async () => {
    if (!me?.id || certSharing) return;
    const certId = btoa(`${me.id}:${courseId}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    const certUrl = `${window.location.origin}/verify/course/${certId}`;
    const courseName = (course as any)?.title ?? "this course";
    const shareText = `I have successfully completed the ${courseName} course on TBT Coaches Programs. View my certificate here: ${certUrl}`;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      setCertSharing(true);
      try {
        await navigator.share({
          title: `${courseName} — Certificate of Completion`,
          text: shareText,
          url: certUrl,
        });
      } catch (err: unknown) {
        // AbortError = user dismissed the share sheet — no toast needed
        if ((err as any)?.name !== "AbortError") {
          try {
            await navigator.clipboard.writeText(certUrl);
            setCertCopied(true);
            toast.success("Certificate link copied");
            setTimeout(() => setCertCopied(false), 2000);
          } catch {
            toast.error("Failed to share certificate");
          }
        }
      } finally {
        setCertSharing(false);
      }
      return;
    }

    // Fallback: copy URL for browsers without Web Share API support
    try {
      await navigator.clipboard.writeText(certUrl);
      setCertCopied(true);
      toast.success("Certificate link copied");
      setTimeout(() => setCertCopied(false), 2000);
    } catch {
      toast.error("Failed to copy link");
    }
  };

  const activeDuration = liveRealDuration > 0 ? liveRealDuration : (selectedLesson?.durationSeconds ?? 0);
  const activeTimerSecs = selectedLesson ? lessonTimers[selectedLesson.id] : undefined;
  const showTimerOverlay = typeof activeTimerSecs === "number" && activeTimerSecs > 0;
  // Heart rows always show the holding cap (5): buying refills toward it, never past it.
  const maxLifelines = MAX_LIFELINES_HELD;
  // What the member sees: the server's course-pool count, clamped to the cap the hearts
  // show. null until the server answers, so no page shows the placeholder 5 as a real count.
  const shownLifelines: number | null = courseLifelinesData != null ? heldLifelines(lifelinesLeft) : null;

  // Sections — group lessons by sectionId when sections exist
  const courseSections: any[] = (course as any)?.sections ?? [];
  // Modules — topic-area tabs that filter the lesson sidebar
  const courseModules: any[] = (course as any)?.modules ?? [];
  // Sidebar rows grouped by section (admin order: sections by sortOrder, then
  // "General"). When ?section= is active, only that section's lessons are shown.
  const sectionGroups = buildSectionGroups(
    sectionFilteredLessons as any[], courseSections, completedIds,
    selectedModule ? (l: any) => ((l as any).moduleIds ?? []).includes(selectedModule) : undefined,
  );
  const sidebarRows = sectionGroups.flatMap((group) =>
    group.visibleLessons.map((lesson: any, i: number) => ({ lesson: lesson as Lesson, group, isFirstInSection: i === 0 })),
  );
  // Sidebar-scoped counts (may differ from full course when section filter active)
  const sidebarCompletedCount = completedLessonIds(sectionFilteredLessons, completedIds).size;
  // Course-wide count (for gamification stat tiles, not the sidebar header)
  const completedCount = completedLessonIds(lessons, completedIds).size;
  // Floating Learning Roadmap always shows full-course progress regardless of filter
  const roadmapLevels = buildRoadmapLevels(
    buildSectionGroups(lessons as any[], courseSections, completedIds),
    completedIds,
    courseSections,
  );

  return (
    <div className="space-y-6 pb-12 max-w-[1440px] mx-auto px-4 md:px-6 py-6">

      <LearningRoadmap levels={roadmapLevels} onOpenLesson={(lesson: any) => handleSelectLessonWithFocus(lesson)} />

      {/* ── Start-Video Confirmation Dialog ─────────────────────────────────
          Shown before every fresh (not-yet-started, not-yet-completed) lesson
          plays — reached from the sidebar list, Previous/Next, the up-next
          banner, and the `?lesson=` deep link. The video begins only when
          the member clicks "Start Video"; closing/cancelling never starts
          playback. When a focus timer actually applies (duration > 0) this
          also carries the existing lifeline/lock copy; otherwise it's a
          plain start confirmation. */}
      {focusDialog && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.75)" }}>
          <div className="w-full max-w-sm rounded-2xl p-6 space-y-5" style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}>
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--color-accent) 15%, transparent)" }}>
                <Zap size={22} style={{ color: "var(--color-accent)" }} />
              </div>
              <div>
                <p className="font-bold text-base">Ready to start this lesson?</p>
                <p className="text-xs text-muted-foreground mt-0.5">{focusDialog.lesson.title}</p>
              </div>
              <button onClick={() => setFocusDialog(null)} className="ml-auto p-1 rounded-lg hover:opacity-70">
                <X size={16} className="opacity-50" />
              </button>
            </div>
            <p className="text-sm leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
              {focusDialog.duration > 0 ? (
                <>
                  This lesson will be <strong style={{ color: "var(--color-accent)" }}>locked</strong> after{" "}
                  <strong>{fmtTime(focusDialog.duration)}</strong> if not completed.
                  {shownLifelines != null && (
                    <>
                      {" "}You have <strong>{shownLifelines} of {maxLifelines} lifelines</strong> left.
                      After that, lifelines cost <strong>{LIFELINE_COIN_COST} TBT coins</strong> each.
                    </>
                  )}
                </>
              ) : focusDialog.lesson.videoUrl ? (
                "The video will start playing once you confirm."
              ) : (
                "Open this lesson to read the content."
              )}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setFocusDialog(null)}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium border transition-all"
                style={{ borderColor: "var(--color-border-medium)", background: "transparent" }}
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  handleSelectLesson(focusDialog.lesson);
                  if (focusDialog.duration > 0) startLessonTimer(focusDialog.lesson.id, focusDialog.duration);
                  setFocusDialog(null);
                }}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold text-white transition-all"
                style={{ background: "var(--color-accent)" }}
              >
                <Zap size={14} />
                {focusDialog.lesson.videoUrl ? "Start Video" : "Start Lesson"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Coin-Spend Lifeline Dialog ──────────────────────────────────── */}
      {coinDialog && (() => {
        const hasEnoughCoins = (coinBalance ?? 0) >= LIFELINE_COIN_COST;
        const allLifelinesUsed = lifelinesLeft === 0;
        const showGetCoinsPath = allLifelinesUsed && !hasEnoughCoins && razorpayOn;
        return (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.75)" }}>
            <div className="w-full max-w-sm rounded-2xl p-6 space-y-5" style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}>
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: "rgba(251,191,36,0.15)" }}>
                  <Coins size={22} style={{ color: "#fbbf24" }} />
                </div>
                <div>
                  <p className="font-bold text-base">{showGetCoinsPath ? "Get TBT Coins" : "Use TBT Coins?"}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {showGetCoinsPath ? `${COIN_PACKAGE_COINS} coins for ₹${COIN_PACKAGE_PRICE}` : "No free lifelines remaining"}
                  </p>
                </div>
                <button onClick={() => setCoinDialog(null)} className="ml-auto p-1 rounded-lg hover:opacity-70">
                  <X size={16} className="opacity-50" />
                </button>
              </div>
              <div className="rounded-xl p-4 space-y-2" style={{ background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.2)" }}>
                {showGetCoinsPath ? (
                  <>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Coin package</span>
                      <span className="font-bold" style={{ color: "#fbbf24" }}>{COIN_PACKAGE_COINS} TBT Coins</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Price</span>
                      <span className="font-bold">₹{COIN_PACKAGE_PRICE}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Your balance</span>
                      <span className="font-bold">{coinBalance ?? "—"} coins</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Lifeline cost</span>
                      <span className="font-bold" style={{ color: "#fbbf24" }}>{LIFELINE_COIN_COST} coins</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Your balance</span>
                      <span className="font-bold">{coinBalance ?? "—"} coins</span>
                    </div>
                  </>
                )}
              </div>
              <p className="text-sm leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
                {allLifelinesUsed
                  ? `You have used all ${maxLifelines} Lifelines, but the video is still not completed. You need additional TBT Coins to continue watching this video.`
                  : `Spending ${LIFELINE_COIN_COST} TBT coins will reset the ${fmtTime(coinDialog.duration)} focus timer for this lesson.`
                }
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setCoinDialog(null)}
                  className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium border"
                  style={{ borderColor: "var(--color-border-medium)" }}
                >
                  Cancel
                </button>
                {showGetCoinsPath ? (
                  <button
                    onClick={handleGetTbtCoins}
                    disabled={createCoinOrder.isPending || verifyCoinPayment.isPending || coinPurchaseOpen}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold text-white disabled:opacity-50"
                    style={{ background: "var(--color-accent)" }}
                  >
                    {(createCoinOrder.isPending || verifyCoinPayment.isPending) ? <Loader2 size={14} className="animate-spin" /> : <Coins size={14} />}
                    Get TBT Coins
                  </button>
                ) : (
                  <button
                    onClick={() => handleSpendCoinsForLesson(coinDialog.lesson, coinDialog.duration)}
                    disabled={lifelineBusy || !hasEnoughCoins}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold text-white disabled:opacity-50"
                    style={{ background: "#d97706" }}
                  >
                    {lifelineBusy ? <Loader2 size={14} className="animate-spin" /> : <Coins size={14} />}
                    Spend {LIFELINE_COIN_COST} Coins
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Time's Up — Manual Lifeline Dialog ────────────────────────────── */}
      {lifelineDialog && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.82)" }}>
          <div className="w-full max-w-sm rounded-2xl p-6 space-y-5" style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}>
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: "rgba(239,68,68,0.15)" }}>
                <span className="text-xl">⏰</span>
              </div>
              <div>
                <p className="font-bold text-base">Time's up!</p>
                <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>{lifelineDialog.lesson.title}</p>
              </div>
            </div>
            <p className="text-sm leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
              {(() => {
                const usedLifelines = maxLifelines - heldLifelines(lifelinesLeft);
                return usedLifelines === 0 ? (
                  <>Your allotted time has ended. Please use your <strong style={{ color: "var(--color-text-normal)" }}>{ordinal(1)} Lifeline</strong> to continue watching this video.</>
                ) : (
                  <>You have completed your <strong style={{ color: "var(--color-text-normal)" }}>{ordinal(usedLifelines)}</strong> Lifeline. Please use your <strong style={{ color: "var(--color-text-normal)" }}>{ordinal(usedLifelines + 1)} Lifeline</strong> to continue watching this video.</>
                );
              })()}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => {
                  setLifelineDialog(null);
                  setCoinDialog({ lesson: lifelineDialog.lesson, duration: lifelineDialog.duration });
                }}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium border transition-all"
                style={{ borderColor: "var(--color-border-medium)", background: "transparent" }}
              >
                Use Coins
              </button>
              <button
                onClick={() => handleManualUseLifeline(lifelineDialog.lesson, lifelineDialog.duration)}
                disabled={lifelineBusy}
                aria-busy={lifelineBusy}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold text-white transition-all disabled:opacity-50"
                style={{ background: "var(--color-accent)" }}
              >
                <Heart size={14} />
                Use Lifeline
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Exit Warning Modal ────────────────────────────────────────────────
          Shown when the user presses the browser Back button while a focus timer
          is running on an incomplete lesson. "Stay & Continue" dismisses; "Leave
          Page" navigates back — the timer session is preserved server-side. */}
      {exitWarning && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.82)" }}>
          <div className="w-full max-w-sm rounded-2xl p-6 space-y-5" style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}>
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--color-accent) 15%, transparent)" }}>
                <span className="text-xl">⏱️</span>
              </div>
              <div>
                <p className="font-bold text-base" style={{ color: "var(--color-text-normal)" }}>Focus timer still running</p>
                <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>Your session will be saved</p>
              </div>
            </div>
            <p className="text-sm leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
              Your focus timer is active. If you leave, your timer progress is{" "}
              <strong style={{ color: "var(--color-text-normal)" }}>saved on the server</strong> and will
              resume exactly where you left off when you return to this lesson.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => {
                  exitWarningActiveRef.current = false;
                  setExitWarning(null);
                }}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all"
                style={{ borderColor: "var(--color-border-medium)", background: "transparent", color: "var(--color-text-normal)" }}
              >
                Stay &amp; Continue
              </button>
              <button
                onClick={exitWarning.onLeave}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold text-white transition-all"
                style={{ background: "var(--color-accent)" }}
              >
                Leave Page
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Two-column layout ── */}
      <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start">
        {/* LEFT: video / content */}
        <div className="flex-1 min-w-0 space-y-5">

      {/* Back */}
      <button
        onClick={() => {
          const lessonId = timerLessonRef.current;
          const timerActive = !!lessonId && !completedIds.has(lessonId);
          if (timerActive) {
            exitWarningActiveRef.current = true;
            setExitWarning({
              onLeave: () => {
                exitWarningActiveRef.current = false;
                setExitWarning(null);
                bypassingExitRef.current = true;
                window.history.length > 1 ? router.back() : router.push(courseCatalogHref);
                setTimeout(() => { bypassingExitRef.current = false; }, 200);
              },
            });
            return;
          }
          window.history.length > 1 ? router.back() : router.push(courseCatalogHref);
        }}
        aria-label={`Back to ${course.title}`}
        className="inline-flex items-center gap-1.5 text-sm transition-colors hover:opacity-100 cursor-pointer"
        style={{ color: "var(--color-text-subtle)" }}
      >
        <ChevronLeft size={16} />
        {course.title}
      </button>

      {/* Access expiry warning */}
      {course.accessExpiresAt && course.accessType !== "lifetime" && (
        <ExpiryWarning expiresAt={course.accessExpiresAt} />
      )}

      {/* Top area */}
      <div ref={topRef}>
        {selectedLesson ? (
          <div className="space-y-4">
            {(course as any).weeklyReportLocked ? (
              <WeeklyReportLockedCard />
            ) : !selectedLesson.videoUrl ? (
              /* ── Text lesson: full-width content block, no aspect-ratio constraint ── */
              (() => {
                const sc = (selectedLesson as any).sideContent;
                const interactionType: string = sc?.interactionType ?? "";
                const body = (sc?.enabled && sc?.text?.trim()) ? sc.text.trim()
                  : (selectedLesson.description?.trim() ?? "");
                const isQuestion = !!interactionType;
                return (
                  <div
                    className="w-full rounded-xl overflow-hidden"
                    style={{ background: "var(--color-bg-surface)", border: `1px solid ${isQuestion ? "color-mix(in srgb, var(--color-accent) 25%, transparent)" : "var(--color-border-subtle, rgba(255,255,255,0.08))"}` }}
                  >
                    <div className="p-6 md:p-8">
                      <div className="flex items-center gap-2 mb-4">
                        {isQuestion
                          ? <Brain size={18} style={{ color: "var(--color-accent)" }} />
                          : <FileText size={18} style={{ color: "var(--color-accent)" }} />}
                        <span className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-text-subtle)" }}>
                          {isQuestion ? "Question" : "Reading Material"}
                        </span>
                      </div>
                      {body ? (
                        <p className="text-base font-semibold leading-relaxed whitespace-pre-wrap"
                          style={{ color: isQuestion ? "var(--color-text-normal)" : "var(--color-text-secondary)" }}>
                          {body}
                        </p>
                      ) : (
                        <p className="text-sm italic" style={{ color: "var(--color-text-subtle)" }}>
                          No content for this lesson yet.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })()
            ) : (
            <VideoWatermark
              className="w-full aspect-video rounded-xl overflow-hidden relative bg-black"
              containerId="course-video-root"
              showFullscreenButton={!!(selectedLesson.hlsUrl || isBunnyEmbed(selectedLesson.videoUrl))}
            >
              {selectedLesson.hlsUrl && !hlsFailed ? (
                <PlyrPlayer
                  ref={playerRef}
                  key={`${selectedLesson.id}-${videoKey}`}
                  hlsUrl={selectedLesson.hlsUrl}
                  startAt={videoKey > 0 ? 0 : (selectedLesson.resumeAtSeconds ?? 0)}
                  speed={playbackSpeed}
                  autoplay={true}
                  className="absolute inset-0 w-full h-full bg-black"
                  onReady={handleVideoReady}
                  onTimeUpdate={handleVideoProgress}
                  onPlay={handleVideoPlay}
                  onPause={handleVideoPause}
                  onEnded={handleVideoEnded}
                  onSpeedChange={handleVideoSpeedChange}
                  onError={() => setHlsFailed(true)}
                />
              ) : isBunnyEmbed(selectedLesson.videoUrl) ? (
                <iframe
                  ref={iframeRef}
                  key={`${selectedLesson.id}-${videoKey}-iframe`}
                  src={withResumeTime(normalizeBunnyUrl(selectedLesson.videoUrl) + "&autoplay=true", videoKey > 0 ? 0 : (selectedLesson.resumeAtSeconds ?? 0))}
                  className="w-full h-full border-0"
                  allow="accelerometer; gyroscope; autoplay; encrypted-media"
                  title={selectedLesson.title}
                />
              ) : (
                <VideoPlayer
                  key={`${selectedLesson.id}-${videoKey}`}
                  src={selectedLesson.videoUrl}
                  lessonId={selectedLesson.id}
                  resumeAtSeconds={videoKey > 0 ? 0 : (selectedLesson.resumeAtSeconds ?? 0)}
                  onReady={handleVideoReady}
                  onPlay={handleVideoPlay}
                  onPause={handleVideoPause}
                  onSeeked={handleVideoSeeked}
                  onProgress={handleVideoProgress}
                  onSpeedChange={handleVideoSpeedChange}
                  onEnded={handleVideoEnded}
                />
              )}
              {showTimerOverlay && (() => {
                const totalDuration = getLessonTimerDuration(selectedLesson);
                const fraction = totalDuration > 0
                  ? Math.max(0, Math.min(1, (activeTimerSecs ?? 0) / totalDuration))
                  : 1;
                const R = 38;
                const C = 2 * Math.PI * R;
                const ringColor = (activeTimerSecs ?? 0) < 30 ? "#ef4444"
                  : (activeTimerSecs ?? 0) < 60 ? "#f59e0b"
                  : "#22c55e";
                return (
                  // Size only: 56px on phones, 64px on short landscape screens
                  // (e.g. phone fullscreen), 88px from sm up (desktop unchanged).
                  // Countdown, ring colours and hearts logic are untouched.
                  <div className={cn(
                    "absolute top-2 right-2 sm:top-3 sm:right-3 z-[55] pointer-events-none flex flex-col items-center gap-1 sm:gap-1.5",
                    (activeTimerSecs ?? 0) < 30 ? "animate-pulse" : ""
                  )}>
                    <div className="relative w-14 h-14 sm:w-[88px] sm:h-[88px] [@media(max-height:500px)]:w-16 [@media(max-height:500px)]:h-16 drop-shadow-lg">
                      <svg width="100%" height="100%" viewBox="0 0 88 88" className="block">
                        <circle cx="44" cy="44" r={R} fill="rgba(0,0,0,0.65)" stroke="rgba(255,255,255,0.12)" strokeWidth="5" />
                        <circle
                          cx="44" cy="44" r={R}
                          fill="none" stroke={ringColor} strokeWidth="5" strokeLinecap="round"
                          strokeDasharray={`${C}`}
                          strokeDashoffset={C * (1 - fraction)}
                          transform="rotate(-90, 44, 44)"
                          style={{ transition: "stroke-dashoffset 0.5s linear, stroke 0.3s ease" }}
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-px sm:gap-0.5">
                        <span className="text-white font-mono font-bold text-[11px] sm:text-sm [@media(max-height:500px)]:text-xs tabular-nums leading-none"
                          style={{ textShadow: "0 1px 4px rgba(0,0,0,0.9)" }}>
                          {fmtTime(activeTimerSecs!)}
                        </span>
                        <Timer size={10} className="text-white/60 w-2 h-2 sm:w-2.5 sm:h-2.5" />
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 sm:gap-1 px-1.5 py-0.5 sm:px-2 sm:py-1 rounded-full"
                      style={{ background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.1)" }}>
                      {Array.from({ length: maxLifelines }).map((_, i) => (
                        <Heart key={i} size={12} className="w-2.5 h-2.5 sm:w-3 sm:h-3"
                          fill={i < (shownLifelines ?? 0) ? "#ef4444" : "transparent"}
                          stroke={i < (shownLifelines ?? 0) ? "#ef4444" : "rgba(255,255,255,0.3)"}
                          style={{ transition: "fill 0.3s, stroke 0.3s" }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })()}
            </VideoWatermark>
            )}

            {/* ── Learning Challenge Timer Card ──────────────────────────────
                Shows while timer is active OR when the lesson is already done
                (completed-challenge badge). Wired to existing state only. */}
            {(activeTimerSecs !== undefined || (selectedLesson && completedIds.has(selectedLesson.id) && getLessonTimerDuration(selectedLesson) > 0)) && (
              <LearningChallengeCard
                timerSecs={activeTimerSecs ?? 0}
                totalSeconds={timerDurationRef.current || getLessonTimerDuration(selectedLesson)}
                lifelinesLeft={shownLifelines ?? 0}
                maxLifelines={maxLifelines}
                coinBalance={coinBalance ?? undefined}
                lifelineCoinCost={LIFELINE_COIN_COST}
                onBuyWithCoins={() => {
                  const lesson = courseRef.current?.lessons?.find((l: any) => l.id === selectedLesson.id);
                  if (lesson) setCoinDialog({ lesson, duration: timerDurationRef.current });
                }}
                isPurchasing={spendCoins.isPending}
                isDone={activeTimerSecs === undefined && completedIds.has(selectedLesson.id)}
              />
            )}

            <div className="flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <h2 className="text-lg font-semibold text-foreground leading-snug">{selectedLesson.title}</h2>
                {/* Show description for video lessons only — text lessons render it inside the player panel */}
                {selectedLesson.description && !!selectedLesson.videoUrl && (
                  <p className="text-sm mt-1" style={{ color: "var(--color-text-secondary)" }}>
                    {selectedLesson.description}
                  </p>
                )}
              </div>
              {(() => {
                const isLessonCompleted = watchState === "completed" || !!selectedLesson.isCompleted;
                const isAutoCompleting = autoCompletingId === selectedLesson.id;
                const isTextLesson = !selectedLesson.videoUrl;
                const sc = isTextLesson ? (selectedLesson as any).sideContent : null;
                const interactionType: string = sc?.interactionType ?? "";
                const hasInteraction = interactionType === "yes_no" || interactionType === "agree_disagree";

                if (isAutoCompleting) {
                  return (
                    <span
                      className="shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap opacity-80"
                      style={{ background: "var(--color-success)", color: "#fff" }}
                      aria-live="polite"
                    >
                      <Loader2 size={13} className="animate-spin" /> Saving progress…
                    </span>
                  );
                }

                // Interaction text lessons (yes_no / agree_disagree) always show their buttons
                // so the user can read the question context. When already completed the positive
                // button becomes a green "Completed" indicator and both buttons are disabled.
                if (isTextLesson && hasInteraction) {
                  const [posLabel, negLabel] = interactionType === "yes_no"
                    ? ["Yes", "No"]
                    : ["I Agree", "I Disagree"];
                  return (
                    <div className="shrink-0 flex items-center gap-2">
                      <button
                        onClick={handleTextAgree}
                        disabled={markComplete.isPending}
                        className="shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed"
                        style={{ background: isLessonCompleted ? "var(--color-success)" : "var(--color-accent)", color: "#fff" }}
                      >
                        <CheckCircle2 size={13} /> {posLabel}
                      </button>
                      <button
                        onClick={handleTextDisagree}
                        disabled={markComplete.isPending}
                        className="shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed"
                        style={{ background: "var(--color-accent)", color: "#fff" }}
                      >
                        {negLabel}
                      </button>
                    </div>
                  );
                }

                if (isLessonCompleted) {
                  return (
                    <span
                      className="shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap"
                      style={{ background: "var(--color-success)", color: "#fff" }}
                    >
                      <CheckCircle2 size={13} /> Completed
                    </span>
                  );
                }

                if (isTextLesson) {
                  return (
                    <span
                      className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap opacity-60"
                      style={{ color: "var(--color-text-subtle)" }}
                    >
                      <Loader2 size={12} className="animate-spin" />
                      {textLessonCountdown !== null && textLessonCountdown > 0
                        ? `Completing in ${textLessonCountdown}s…`
                        : "Completing…"}
                    </span>
                  );
                }

                return null;
              })()}
            </div>

            {/* Lesson navigation — Previous / counter / Next */}
            {currentLessonIdx >= 0 && (
              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={() => {
                    if (currentLessonIdx > 0) handleSelectLessonWithFocus(lessons[currentLessonIdx - 1] as any);
                  }}
                  disabled={currentLessonIdx === 0}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-opacity hover:opacity-80 disabled:opacity-30 disabled:cursor-not-allowed"
                  style={{ border: "1px solid var(--color-border-strong)", color: "var(--color-text-subtle)" }}
                >
                  <ChevronLeft size={12} /> Previous
                </button>
                <span className="text-xs" style={{ color: "var(--color-text-subtle)" }}>
                  {currentLessonIdx + 1} / {lessons.length}
                </span>
                <button
                  // Locked-next stays clickable (not disabled) so the click
                  // reaches handleSelectLessonWithFocus and surfaces the
                  // lock toast, instead of a disabled button silently
                  // swallowing the click. Only a real dead end (last lesson) is disabled.
                  onClick={() => {
                    if (currentLessonIdx < lessons.length - 1) handleSelectLessonWithFocus(lessons[currentLessonIdx + 1] as any);
                  }}
                  disabled={currentLessonIdx === lessons.length - 1}
                  title={
                    (lessons[currentLessonIdx + 1] as any)?.locked === true && watchState !== "completed"
                      ? "Complete the previous lesson to unlock."
                      : undefined
                  }
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-opacity hover:opacity-80 disabled:opacity-30 disabled:cursor-not-allowed"
                  style={{ border: "1px solid var(--color-border-strong)", color: "var(--color-text-subtle)" }}
                >
                  Next <ChevronRight size={12} />
                </button>
              </div>
            )}

            {/* 90% completion progress indicator */}
            {watchState !== "completed" && !selectedLesson.isCompleted && activeDuration > 0 && liveWatched > 0 && (() => {
              const pct = Math.min(100, Math.round((liveWatched / activeDuration) * 100));
              const toComplete = Math.max(0, Math.ceil(activeDuration * AUTO_COMPLETE_FRACTION - liveWatched));
              const currentLesson = course?.lessons?.find((l: any) => l.id === selectedLesson.id) as any;
              const hasQuiz = !!currentLesson?.hasQuiz;
              const quizUnlockPct: number = currentLesson?.quizUnlockPercent ?? 80;
              const quizApproaching = hasQuiz && pct >= (quizUnlockPct - 5) && pct < quizUnlockPct && !quizHintShown;
              if (quizApproaching && !quizHintShown) setQuizHintShown(true);
              return (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs" style={{ color: "var(--color-text-subtle)" }}>
                    <span>{pct}% watched</span>
                    {pct < AUTO_COMPLETE_FRACTION * 100 ? (
                      <span>
                        {toComplete > 60
                          ? `${Math.ceil(toComplete / 60)}m to complete`
                          : `${toComplete}s to complete`}
                      </span>
                    ) : (
                      <span style={{ color: "var(--color-success)" }}>✓ Eligible to complete</span>
                    )}
                  </div>
                  <div className="h-1 rounded-full overflow-hidden" style={{ background: "var(--color-progress-track)" }}>
                    <div
                      className="h-full rounded-full transition-all duration-1000"
                      style={{
                        width: `${Math.min(100, Math.round((pct / 95) * 100))}%`,
                        background: pct >= 95 ? "var(--color-success)" : "var(--color-accent)",
                      }}
                    />
                  </div>
                  {hasQuiz && pct >= (quizUnlockPct - 5) && pct < 100 && (
                    <p className="text-xs flex items-center gap-1" style={{ color: "var(--color-accent)" }}>
                      <Zap size={11} /> Quiz unlocking soon — keep watching!
                    </p>
                  )}
                </div>
              );
            })()}

            {/* Up-next banner — never auto-plays or auto-navigates. The member
                must click "Play →", which routes through
                handleSelectLessonWithFocus and always shows the start
                confirmation dialog before the next lesson begins playing. */}
            {upNextVisible && nextLesson && (
              <div
                className="flex items-center justify-between gap-4 px-4 py-3 rounded-xl text-sm"
                style={{
                  background: "color-mix(in srgb, var(--color-accent) 10%, var(--color-bg-surface))",
                  border: "1px solid color-mix(in srgb, var(--color-accent) 25%, transparent)",
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <SkipForward size={14} style={{ color: "var(--color-accent)", flexShrink: 0 }} />
                  <span className="truncate" style={{ color: "var(--color-text-normal)" }}>
                    Next: <span className="text-foreground font-medium">{nextLesson.title}</span>
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => { setUpNextVisible(false); handleSelectLessonWithFocus(nextLesson as any); }}
                    className="text-xs px-2.5 py-1 rounded-md font-semibold text-white transition-opacity hover:opacity-90"
                    style={{ background: "var(--color-accent)" }}
                  >
                    Play →
                  </button>
                  <button
                    onClick={() => { clearInterval(upNextTimerRef.current); setUpNextVisible(false); }}
                    className="text-xs px-2 py-1 rounded-md transition-opacity hover:opacity-70"
                    style={{ border: "1px solid var(--color-border-strong)", color: "var(--color-text-subtle)" }}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {/* Rewatch button (only when completed and banner not showing) */}
            {watchState === "completed" && !upNextVisible && (
              <button
                onClick={handleRewatch}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-opacity hover:opacity-80"
                style={{ border: "1px solid var(--color-border-strong)", color: "var(--color-text-subtle)" }}
              >
                <RotateCcw size={11} /> Rewatch from start
              </button>
            )}

            {/* Episode Resources */}
            <EpisodeResourcesSection
              resources={episodeResources}
              heading={uiStrings?.courseResourcesHeading ?? "Resources"}
              defaultDownloadLabel={uiStrings?.resourcesDownloadLabel ?? "Download"}
              showEmpty
            />

            {/* Episode Tasks */}
            {episodeTasks.length > 0 && (
              <div className="rounded-xl overflow-hidden" style={{ border: "1px solid var(--color-border-card)" }}>
                <div
                  className="flex items-center gap-2 px-4 py-3"
                  style={{ background: "var(--color-bg-surface)" }}
                >
                  <ClipboardList size={14} style={{ color: "var(--color-accent)" }} />
                  <span className="text-sm font-semibold" style={{ color: "var(--color-text-normal)" }}>
                    Tasks ({episodeTasks.length})
                  </span>
                </div>
                <div className="divide-y" style={{ borderColor: "var(--color-border-card)" }}>
                  {episodeTasks.map((t: EpisodeTask, i: number) => (
                    <EpisodeTaskItem key={t.id} episodeId={selectedLesson!.id} task={t} index={i} onPauseVideo={() => pausePlayerRef.current()} onResumeVideo={() => resumePlayerRef.current()} />
                  ))}
                </div>
              </div>
            )}

            {/* Episode Side Content (admin-configured text + buttons) — suppress for text lessons
                since the text content is already rendered inside the player area */}
            {!!(selectedLesson as any)?.sideContent?.enabled && !!selectedLesson.videoUrl && (
              <EpisodeSideContent config={(selectedLesson as any).sideContent} />
            )}
            {/* For text lessons, still render any side-content buttons so links stay accessible */}
            {!!(selectedLesson as any)?.sideContent?.enabled && !selectedLesson.videoUrl &&
              !!((selectedLesson as any)?.sideContent?.buttons?.filter((b: any) => b.label).length) && (
              <EpisodeSideContent config={{ ...(selectedLesson as any).sideContent, text: "" }} />
            )}

            {/* Episode Custom Form */}
            {(selectedLesson as any)?.formConfig?.enabled && (
              <EpisodeCustomForm
                episodeId={selectedLesson!.id}
                config={(selectedLesson as any).formConfig}
              />
            )}
          </div>
        ) : (
          /* Course banner */
          <div>
            <div
              className="relative w-full aspect-video rounded-xl overflow-hidden"
              style={{ background: "var(--color-bg-surface)" }}
            >
              {course.thumbnailUrl ? (
                <img src={course.thumbnailUrl} alt={course.title} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <Play size={48} style={{ color: "var(--color-accent)" }} />
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent flex flex-col justify-end p-6">
                <h1 className="text-2xl font-bold leading-tight overlay-text">{course.title}</h1>
                {course.description && (
                  <p className="text-sm mt-1 line-clamp-2 overlay-meta">
                    {course.description}
                  </p>
                )}
                <p className="text-xs mt-2 overlay-meta">
                  {completedCount} / {lessons.length} completed
                </p>
              </div>
            </div>
            {course.instructor && (
              <div className="mt-3">
                <InstructorCard instructor={course.instructor} />
              </div>
            )}
            {/* Gamification summary — only when no lesson playing */}
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { icon: <CheckCircle2 size={14} />, label: "Completed", value: `${completedCount} / ${lessons.length}` },
                { icon: <Zap size={14} />, label: "XP / Lesson", value: `+${(course as any).xpPerEpisode ?? 10}` },
                { icon: <Trophy size={14} />, label: "Pass Score", value: `${(course as any).passingScorePercent ?? 70}%` },
                { icon: <Award size={14} />, label: "Quizzes", value: lessons.filter((l: any) => l.hasQuiz).length },
              ].map(({ icon, label, value }) => (
                <div
                  key={label}
                  className="rounded-xl p-3 text-center"
                  style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}
                >
                  <div className="flex justify-center mb-1.5" style={{ color: "var(--color-accent)" }}>{icon}</div>
                  <p className="text-sm font-bold text-foreground">{value}</p>
                  <p className="text-xs mt-0.5" style={{ color: "var(--color-text-subtle)" }}>{label}</p>
                </div>
              ))}
            </div>

            {/* Weekly progress report + feedback */}
            <button
              onClick={() => router.push(`/learning/${courseId}/weekly`)}
              className="mt-3 w-full flex items-center justify-center gap-2 h-10 rounded-lg text-sm font-semibold transition-colors"
              style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)", color: "var(--color-foreground)" }}
            >
              <ClipboardList size={14} style={{ color: "var(--color-accent)" }} />
              Weekly Report &amp; Feedback
            </button>

            {/* Start / Resume / Review button */}
            {lessons.length > 0 && (() => {
              const firstUnfinished = lessons.find((l: any) => !completedIds.has(l.id));
              const targetLesson = firstUnfinished ?? (lessons[0] as any ?? null);
              if (!targetLesson) return null;
              const label =
                completedCount === 0 ? "Start Learning"
                : completedCount >= lessons.length ? "Review Course"
                : "Resume Course";
              return (
                <button
                  onClick={() => handleSelectLessonWithFocus(targetLesson as any)}
                  className="w-full mt-2 flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90"
                  style={{ background: "var(--color-accent)" }}
                >
                  <Play size={15} fill="white" /> {label}
                </button>
              );
            })()}
          </div>
        )}
      </div>

        </div>{/* end left panel */}

        {/* ── Right sidebar: Activities ── */}
        <div className="w-full lg:w-[380px] shrink-0 lg:sticky lg:top-4 space-y-4 overflow-hidden">
          {/* Activities header + progress ring (section-scoped when ?section= active) */}
          {(() => {
            const ringTotal = sectionFilteredLessons.length;
            const ringDone = sidebarCompletedCount;
            const pct = ringTotal > 0 ? Math.round((ringDone / ringTotal) * 100) : 0;
            const R = 28; const C = 2 * Math.PI * R;
            const allDone = ringDone === ringTotal && ringTotal > 0;
            return (
              <div className="rounded-xl overflow-hidden" style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}>
                <div className="px-5 py-4 border-b flex items-center justify-between gap-2" style={{ borderColor: "var(--color-border-subtle)" }}>
                  <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-text-subtle)" }}>
                    {activeSectionMeta ? activeSectionMeta.title : "Activities"}
                  </p>
                  {activeSectionMeta && (
                    <Link
                      href={courseCatalogHref}
                      className="flex items-center gap-1 text-xs font-semibold shrink-0 transition-opacity hover:opacity-70"
                      style={{ color: "var(--color-accent)" }}
                    >
                      <ChevronLeft size={12} /> All Modules
                    </Link>
                  )}
                </div>
                <div className="flex items-center gap-5 px-5 py-5">
                  <div className="relative shrink-0 w-16 h-16">
                    <svg width="64" height="64" viewBox="0 0 64 64">
                      <circle cx="32" cy="32" r={R} fill="none" strokeWidth="4" stroke="var(--color-surface-overlay-md)" />
                      <circle cx="32" cy="32" r={R} fill="none" strokeWidth="4" strokeLinecap="round"
                        strokeDasharray={`${C}`} strokeDashoffset={C * (1 - pct / 100)}
                        transform="rotate(-90 32 32)"
                        style={{ stroke: allDone ? "var(--color-success)" : "var(--color-accent)", transition: "stroke-dashoffset 0.8s ease" }} />
                    </svg>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="text-xs font-bold tabular-nums" style={{ color: "var(--color-text-normal)" }}>{pct}%</span>
                    </div>
                  </div>
                  <div>
                    <p className="text-base font-semibold" style={{ color: "var(--color-text-normal)" }}>
                      {allDone ? "Module done!" : activeSectionMeta ? "Module Progress" : "Overall Progress"}
                    </p>
                    <p className="text-sm mt-1" style={{ color: "var(--color-text-subtle)" }}>{ringDone} of {ringTotal} lessons</p>
                  </div>
                </div>
              </div>
            );
          })()}

      {/* Lesson / Task panel */}
      <div className="rounded-xl overflow-hidden border" style={{ borderColor: "var(--color-border-subtle)" }}>

        {/* Tab bar — always shown; Tasks tab only when current lesson has tasks */}
        <div
          className="px-4 pt-3 pb-0 border-b"
          style={{ borderColor: "var(--color-border-subtle)", background: "var(--color-bg-surface)" }}
        >
          <div className="flex items-center justify-between gap-2 pb-3">
            {/* Tab buttons */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => setRightTab("lessons")}
                className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
                style={rightTab === "lessons"
                  ? { background: "var(--color-accent)", color: "#fff" }
                  : { background: "var(--color-surface-xs)", color: "var(--color-text-subtle)" }}
              >
                {activeSectionMeta
                  ? activeSectionMeta.title
                  : `${lessons.length} ${lessons.length === 1 ? "Lesson" : "Lessons"}`}
                {sidebarCompletedCount > 0 && rightTab !== "lessons" && (
                  <span className="text-[10px] font-normal opacity-70">
                    · {sidebarCompletedCount}/{sectionFilteredLessons.length}
                  </span>
                )}
              </button>
              {episodeTasks.length > 0 && (
                <button
                  onClick={() => setRightTab("tasks")}
                  className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
                  style={rightTab === "tasks"
                    ? { background: "var(--color-accent)", color: "#fff" }
                    : { background: "var(--color-surface-xs)", color: "var(--color-text-subtle)" }}
                >
                  <ClipboardList size={11} />
                  Tasks
                  <span
                    className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                    style={rightTab === "tasks"
                      ? { background: "rgba(255,255,255,0.25)", color: "#fff" }
                      : { background: "color-mix(in srgb, var(--color-accent) 20%, transparent)", color: "var(--color-accent)" }}
                  >
                    {episodeTasks.length}
                  </span>
                </button>
              )}
            </div>

            {/* Utility icons row */}
            <div className="flex items-center gap-2 flex-wrap">
              {reviewDueIds.length > 0 && (
                <span
                  className="text-[10px] px-2 py-1 rounded-full font-bold flex items-center gap-1"
                  style={{ background: "color-mix(in srgb, #f59e0b 15%, transparent)", color: "#f59e0b" }}
                >
                  <RefreshCw size={9} /> {reviewDueIds.length}
                </span>
              )}
              <span
                className="flex items-center gap-0.5 px-2 py-1 rounded-full"
                style={{ background: (shownLifelines ?? 0) > 0 ? "rgba(239,68,68,0.1)" : "rgba(251,191,36,0.1)" }}
                title={shownLifelines != null ? `${shownLifelines} of ${maxLifelines} lifelines remaining` : undefined}
              >
                {Array.from({ length: maxLifelines }).map((_, i) => (
                  <Heart key={i} size={10}
                    fill={i < (shownLifelines ?? 0) ? "#ef4444" : "transparent"}
                    stroke={i < (shownLifelines ?? 0) ? "#ef4444" : "rgba(255,255,255,0.2)"}
                    style={{ transition: "fill 0.3s, stroke 0.3s" }}
                  />
                ))}
              </span>
              {coinBalance != null && (
                <span
                  className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full"
                  style={{ background: "rgba(251,191,36,0.12)", color: "#fbbf24" }}
                  title="Your TBT coin balance"
                >
                  <Coins size={9} />
                  {coinBalance}
                </span>
              )}
              <button
                onClick={() => setPracticeOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-opacity hover:opacity-80"
                style={{ background: "color-mix(in srgb, var(--color-accent) 15%, transparent)", color: "var(--color-accent)" }}
              >
                <Brain size={11} /> Practice
              </button>
            </div>
          </div>
        </div>

        {/* Tasks panel — visible when Tasks tab is active */}
        {rightTab === "tasks" && episodeTasks.length > 0 && (
          <div className="divide-y" style={{ borderColor: "var(--color-border-card)", maxHeight: "55vh", overflowY: "auto" }}>
            {(episodeTasks as EpisodeTask[]).map((t, i) => (
              <EpisodeTaskItem
                key={t.id}
                episodeId={selectedLesson!.id}
                task={t}
                index={i}
                onPauseVideo={() => pausePlayerRef.current()}
                onResumeVideo={() => resumePlayerRef.current()}
              />
            ))}
          </div>
        )}

        {/* Lesson list — visible when Lessons tab is active */}
        {rightTab === "lessons" && (
        <div className="divide-y" style={{ borderColor: "var(--color-border-subtle)", maxHeight: "55vh", overflowY: "auto" }}>
          {sidebarRows.length === 0 ? (
            <p className="text-center py-10 text-sm" style={{ color: "var(--color-text-disabled)" }}>
              No lessons in this module yet.
            </p>
          ) : (
            sidebarRows.map(({ lesson, group, isFirstInSection }, idx) => {
              // Section grouping — a header precedes the first lesson of each group
              const lessonSectionId = courseSections.length > 0 ? (group.id ?? "__unsectioned__") : null;
              const section = group.section;
              const isSectionCollapsed = lessonSectionId !== null && collapsedSections.has(lessonSectionId);
              const isCompleted = completedIds.has(lesson.id);
              const isActive = selectedLesson?.id === lesson.id;
              const isLocked = (lesson as any).locked === true;
              const isFocusLocked = focusLockedIds.has(lesson.id) && !isCompleted;
              const hasVideo = !!lesson.videoUrl;
              const canPlay = !isLocked && !isFocusLocked;
              const duration = isActive && liveRealDuration > 0 ? liveRealDuration : (lesson.durationSeconds ?? 0);
              const activeLessonDuration = (isActive && activeDuration > 0 ? activeDuration : duration) ?? 0;
              const livePct = isActive && liveWatched > 0 && activeLessonDuration > 0
                ? Math.min(100, Math.round((liveWatched / activeLessonDuration) * 100))
                : 0;
              const focusTimerDuration = getLessonTimerDuration(lesson);
              const timerSecs = lessonTimers[lesson.id];
              const timerStarted = timerSecs !== undefined;
              const timerDone = timerSecs === 0;
              const timerWarn = timerStarted && !timerDone && (timerSecs ?? focusTimerDuration) <= 60;
              const thumbUrl = lesson.thumbnailUrl;

              return (
                <React.Fragment key={lesson.id}>
                  {/* Section header — full-width row spanning all columns */}
                  {isFirstInSection && courseSections.length > 0 && (
                    <div>
                      {section ? (
                        <button
                          onClick={() => setCollapsedSections(prev => { const next = new Set(prev); if (next.has(lessonSectionId!)) next.delete(lessonSectionId!); else next.add(lessonSectionId!); return next; })}
                          className="w-full flex items-center gap-3 px-4 py-3 text-left rounded-lg border"
                          style={{ background: "var(--color-bg-surface)", borderColor: "var(--color-border-subtle)" }}
                        >
                          <ChevronDown size={13} className={`shrink-0 transition-transform ${isSectionCollapsed ? "-rotate-90" : ""}`} style={{ color: "var(--color-text-subtle)" }} />
                          <p className="flex-1 text-xs font-bold uppercase tracking-wide truncate" style={{ color: "var(--color-text-normal)" }}>{section.title}</p>
                          {(section as any).timerSeconds != null && (
                            <span className="text-[10px] shrink-0 font-bold flex items-center gap-0.5 px-1.5 py-0.5 rounded" style={{ background: "color-mix(in srgb, var(--color-accent) 12%, transparent)", color: "var(--color-accent)" }}>
                              <Timer size={9} />
                              {Math.round((section as any).timerSeconds / 60)}m
                            </span>
                          )}
                          <span
                            className="text-[10px] shrink-0 font-semibold tabular-nums"
                            title={`${group.percent}%`}
                            aria-label={`${group.completed}/${group.total} (${group.percent}%)`}
                            style={{ color: group.total > 0 && group.completed === group.total ? "var(--color-success)" : "var(--color-text-disabled)" }}
                          >
                            {group.completed}/{group.total}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-expanded={!isSectionCollapsed}
                          onClick={() => setCollapsedSections(prev => { const next = new Set(prev); if (next.has(lessonSectionId!)) next.delete(lessonSectionId!); else next.add(lessonSectionId!); return next; })}
                          className="w-full text-left flex items-center gap-3 px-4 py-3 rounded-lg text-[10px] font-bold uppercase tracking-wide" style={{ color: "var(--color-text-subtle)", background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}>
                          <ChevronDown size={13} className={`shrink-0 transition-transform ${isSectionCollapsed ? "-rotate-90" : ""}`} />
                          <span className="flex-1">General</span>
                          <span
                            className="shrink-0 font-semibold tabular-nums normal-case"
                            title={`${group.percent}%`}
                            aria-label={`${group.completed}/${group.total} (${group.percent}%)`}
                            style={{ color: group.total > 0 && group.completed === group.total ? "var(--color-success)" : "var(--color-text-disabled)" }}
                          >
                            {group.completed}/{group.total}
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                  {!isSectionCollapsed && (
                    <div
                      style={{
                        background: isActive ? "color-mix(in srgb, var(--color-accent) 7%, var(--color-bg-surface))" : isFocusLocked ? "rgba(239,68,68,0.04)" : "var(--color-bg-surface)",
                        borderLeft: isActive ? "3px solid var(--color-accent)" : "3px solid transparent",
                      }}
                    >
                      <button
                        onClick={() => handleSelectLessonWithFocus(lesson)}
                        aria-disabled={!canPlay}
                        title={isLocked ? lessonLockedMessage(lesson) : isFocusLocked ? "Use a lifeline to unlock this lesson." : undefined}
                        className={cn("w-full flex items-center gap-3 px-4 py-3.5 text-left transition-colors", canPlay ? "cursor-pointer hover:opacity-90" : "cursor-default")}
                      >
                        {/* Status circle */}
                        <div
                          className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center"
                          style={{
                            background: isCompleted ? "color-mix(in srgb, var(--color-success) 15%, transparent)" : isActive ? "color-mix(in srgb, var(--color-accent) 15%, transparent)" : isLocked || isFocusLocked ? "rgba(255,255,255,0.05)" : "var(--color-surface-overlay-xs)",
                            color: isCompleted ? "var(--color-success)" : isActive ? "var(--color-accent)" : isLocked || isFocusLocked ? "var(--color-text-disabled)" : "var(--color-text-subtle)",
                          }}
                        >
                          {isCompleted ? (
                            <CheckCircle2 size={15} />
                          ) : isLocked ? (
                            <Lock size={12} />
                          ) : isFocusLocked ? (
                            <Lock size={12} style={{ color: "#ef4444" }} />
                          ) : isActive ? (
                            !hasVideo ? <FileText size={13} /> : <Play size={13} fill="currentColor" />
                          ) : (
                            !hasVideo ? <FileText size={11} /> : <span className="text-xs font-bold">{idx + 1}</span>
                          )}
                        </div>
                        {/* Title + meta badges */}
                        <div className="flex-1 min-w-0">
                          <p
                            className={cn("text-sm font-semibold leading-snug line-clamp-2", !canPlay && "opacity-60")}
                            style={{ color: "var(--color-text-strong)" }}
                          >
                            {lesson.title}
                          </p>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            {duration > 0 && (
                              <span className="text-[10px] flex items-center gap-0.5" style={{ color: "var(--color-text-subtle)" }}>
                                <Clock size={8} /> {fmtDuration(duration)}
                              </span>
                            )}
                            {!isCompleted && focusTimerDuration > 0 && (
                              <span
                                className="flex items-center gap-0.5 text-[9px] font-bold px-1 py-0.5 rounded"
                                style={{
                                  background: timerDone ? "rgba(34,197,94,0.12)" : timerWarn ? "rgba(239,68,68,0.1)" : timerStarted ? "color-mix(in srgb, var(--color-accent) 12%, transparent)" : "color-mix(in srgb, var(--color-text-subtle) 12%, transparent)",
                                  color: timerDone ? "#22c55e" : timerWarn ? "#ef4444" : timerStarted ? "var(--color-accent)" : "var(--color-text-secondary)",
                                }}
                              >
                                <Timer size={8} />
                                {timerDone ? "Time's up!" : timerStarted ? fmtTime(timerSecs!) : fmtTime(focusTimerDuration)}
                              </span>
                            )}
                            {(lesson as any).hasQuiz && (
                              <span
                                className="text-[9px] px-1 py-0.5 rounded font-bold uppercase tracking-wide"
                                style={{ background: "color-mix(in srgb, var(--color-accent) 15%, transparent)", color: "var(--color-accent)" }}
                              >
                                Quiz
                              </span>
                            )}
                            {((course as any).xpPerEpisode ?? 0) > 0 && (
                              <span className="text-[9px] flex items-center gap-0.5 font-semibold" style={{ color: "var(--color-text-disabled)" }}>
                                <Zap size={8} />+{(course as any).xpPerEpisode}
                              </span>
                            )}
                            {((lesson as any).streakPoints ?? 0) > 0 && (
                              <span className="text-[9px] flex items-center gap-0.5 font-semibold" style={{ color: "#f59e0b" }}>
                                <Coins size={8} />+{(lesson as any).streakPoints}
                              </span>
                            )}
                            {reviewDueIds.includes(lesson.id) && (
                              <span
                                className="text-[9px] px-1 py-0.5 rounded font-bold uppercase tracking-wide flex items-center gap-0.5"
                                style={{ background: "color-mix(in srgb, #f59e0b 12%, transparent)", color: "#f59e0b" }}
                              >
                                <RefreshCw size={7} /> Review
                              </span>
                            )}
                            {isActive && livePct > 0 && (
                              <span className="text-[9px] font-semibold" style={{ color: "var(--color-accent)" }}>
                                {livePct}%
                              </span>
                            )}
                          </div>
                        </div>
                        {/* Bookmark button */}
                        <button
                          type="button"
                          onClick={e => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (savedEpisodeIds.has(lesson.id)) {
                              unsaveVideo.mutate(lesson.id);
                            } else {
                              saveVideo.mutate({ episodeId: lesson.id, episodeType: "course" });
                            }
                          }}
                          title={savedEpisodeIds.has(lesson.id) ? "Remove bookmark" : "Bookmark this lesson"}
                          className="shrink-0 p-1 rounded transition-colors hover:opacity-80"
                          style={{ color: savedEpisodeIds.has(lesson.id) ? "var(--color-accent)" : "var(--color-text-disabled)" }}
                        >
                          {savedEpisodeIds.has(lesson.id)
                            ? <BookmarkCheck size={13} fill="currentColor" />
                            : <Bookmark size={13} />}
                        </button>
                        {isActive && <span className="w-1.5 h-1.5 rounded-full shrink-0 animate-pulse" style={{ background: "var(--color-accent)" }} />}
                      </button>
                      {/* Focus-locked lifeline row */}
                      {isFocusLocked && (
                        <div
                          className="flex items-center justify-between gap-2 px-4 pb-3"
                          style={{ borderTop: "1px solid rgba(239,68,68,0.15)" }}
                        >
                          <span className="text-[10px] font-bold" style={{ color: "#ef4444" }}>Timer expired</span>
                          <button
                            onClick={(e) => { e.stopPropagation(); handleUseLifeline(lesson, focusTimerDuration); }}
                            disabled={lifelineBusy}
                            aria-busy={lifelineBusy}
                            className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold text-white shrink-0 transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-wait"
                            style={{ background: lifelinesLeft > 0 ? "var(--color-accent)" : "#d97706" }}
                          >
                            <Zap size={9} />
                            {lifelinesLeft > 0 ? `${heldLifelines(lifelinesLeft)} left` : `${LIFELINE_COIN_COST}c`}
                          </button>
                        </div>
                      )}
                      {/* Resources — shown inline for the active lesson */}
                      {isActive && (allEpisodeResourcesMap[lesson.id]?.length ?? 0) > 0 && (
                        <div className="px-4 pb-3 pt-2" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
                          <EpisodeResourcesSection
                            resources={allEpisodeResourcesMap[lesson.id] ?? []}
                            heading={uiStrings?.courseResourcesHeading ?? "Resources"}
                            defaultDownloadLabel={uiStrings?.resourcesDownloadLabel ?? "Download"}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </React.Fragment>
              );
            })
          )}
        </div>
        )}{/* end rightTab === "lessons" */}
      </div>

        </div>{/* end right sidebar */}
      </div>{/* end two-column layout */}

      {/* XP + Streak */}
      <XpStreakWidget courseId={courseId} />

      {/* Reflections panel — shows after first reflection saved; click to review */}
      {reflectionCount > 0 && (
        <button
          onClick={() => setReflectionsOpen(true)}
          className="w-full rounded-xl px-4 py-3 flex items-center gap-3 text-left transition-opacity hover:opacity-80"
          style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}
        >
          <PenLine size={14} style={{ color: "var(--color-accent)" }} />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-text-subtle)" }}>
              Reflections
            </p>
            <p className="text-sm font-semibold text-foreground">
              {reflectionCount} saved — tap to review
            </p>
          </div>
          <ChevronDown size={14} style={{ color: "var(--color-text-disabled)" }} className="rotate-[-90deg]" />
        </button>
      )}

      {/* Leaderboard */}
      <LeaderboardWidget courseId={courseId} />

      {/* Certificate progress — always visible when not yet complete */}
      {certData && !certData.eligible && (
        <div
          className="rounded-xl p-4"
          style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle)" }}
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Award size={14} style={{ color: "var(--color-text-subtle)" }} />
              <span className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-text-subtle)" }}>
                Certificate Progress
              </span>
            </div>
            {(certData.remainingLessons ?? 0) > 0 && (
              <span className="text-xs" style={{ color: "var(--color-text-subtle)" }}>
                {certData.remainingLessons} lesson{certData.remainingLessons !== 1 ? "s" : ""} left
              </span>
            )}
          </div>
          <div className="h-2 rounded-full overflow-hidden mb-2" style={{ background: "var(--color-progress-track)" }}>
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${certData.completionPercentage ?? 0}%`,
                background: "var(--color-accent)",
              }}
            />
          </div>
          <p className="text-xs" style={{ color: "var(--color-text-subtle)" }}>
            {certData.completionPercentage ?? 0}% complete — finish all lessons to earn your certificate
          </p>
        </div>
      )}

      {/* Certificate CTA */}
      {certData?.eligible && (
        <div
          className="rounded-xl p-5 flex items-center gap-4"
          style={{
            background: "color-mix(in srgb, var(--color-accent) 12%, var(--color-bg-surface))",
            border: "1px solid color-mix(in srgb, var(--color-accent) 30%, transparent)",
          }}
        >
          <div
            className="shrink-0 w-12 h-12 rounded-full flex items-center justify-center"
            style={{ background: "color-mix(in srgb, var(--color-accent) 20%, transparent)" }}
          >
            <Award size={24} style={{ color: "var(--color-accent)" }} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-foreground text-sm">You completed this course!</p>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-normal)" }}>
              Your certificate of completion is ready.
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            {me?.id && (
              <button
                onClick={handleShareCert}
                disabled={certSharing}
                aria-label={certSharing ? "Sharing certificate..." : certCopied ? "Certificate link copied" : "Share certificate"}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-opacity hover:opacity-80 disabled:opacity-60"
                style={{
                  border: "1px solid color-mix(in srgb, var(--color-accent) 40%, transparent)",
                  color: "var(--color-accent)",
                }}
              >
                {certSharing
                  ? <Loader2 size={13} className="animate-spin" />
                  : certCopied
                  ? <Check size={13} />
                  : <Share2 size={13} />}
                {certSharing ? "Sharing..." : certCopied ? "Copied!" : "Share"}
              </button>
            )}
            <button
              disabled={downloadingCert}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
              style={{ background: "var(--color-accent)" }}
              onClick={async () => {
                setDownloadingCert(true);
                try {
                                    const res = await fetch(`${apiBase()}/api/user/courses/${courseId}/certificate`, { credentials: "include" });
                  if (!res.ok) { toast.error("Certificate not ready yet."); return; }
                  const blob = await res.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `certificate-${courseId}.pdf`;
                  a.click();
                  URL.revokeObjectURL(url);
                } catch {
                  toast.error("Failed to download certificate.");
                } finally {
                  setDownloadingCert(false);
                }
              }}
            >
              {downloadingCert ? <Loader2 size={13} className="animate-spin" /> : <Award size={13} />}
              {downloadingCert ? "Preparing..." : "Download"}
            </button>
          </div>
        </div>
      )}

      {/* Related courses */}
      {(course as any).upsellCourses?.length > 0 && (
        <RelatedCourses courses={(course as any).upsellCourses} title="You might also like" />
      )}
      {(course as any).crossSellCourses?.length > 0 && (
        <RelatedCourses courses={(course as any).crossSellCourses} title="Related Courses" />
      )}

      {/* Mid-video cue quiz — pauses player until dismissed */}
      {cueQuizModal && (
        <CueQuizModal questions={cueQuizModal.questions} onClose={handleCloseCueQuiz} />
      )}

      {/* Practice Arena modal */}
      {practiceOpen && (
        <PracticeArenaModal course={course} completedIds={completedIds} onClose={() => setPracticeOpen(false)} />
      )}

      {/* Video feedback modal — triggered after lesson completion */}
      {feedbackEpisodeId && feedbackQuestions.length > 0 && (
        <FeedbackModal
          episodeId={feedbackEpisodeId}
          episodeType="course"
          questions={feedbackQuestions}
          onClose={() => setFeedbackEpisodeId(null)}
        />
      )}

      {/* Reflection modal — triggered after lesson completion */}
      {pendingReflection && (
        <ReflectionModal
          lessonId={pendingReflection.lessonId}
          lessonTitle={pendingReflection.title}
          courseId={courseId}
          onClose={(saved) => {
            setPendingReflection(null);
            if (saved) setReflectionCount(c => c + 1);
          }}
        />
      )}

      {/* Reflections viewer — opened from the panel */}
      {reflectionsOpen && reflectionCount > 0 && (
        <ReflectionsViewerModal
          reflections={visibleReflections}
          lessons={course?.lessons ?? []}
          onClose={() => setReflectionsOpen(false)}
        />
      )}

      {/* Mission Complete cinematic overlay */}
      {missionComplete && (
        <>
          <style>{`
            @keyframes mc-overlay{0%{opacity:0}8%{opacity:1}78%{opacity:1}100%{opacity:0}}
            @keyframes mc-pop{0%{transform:scale(0) rotate(-15deg);opacity:0}55%{transform:scale(1.2) rotate(4deg);opacity:1}75%{transform:scale(0.93)}100%{transform:scale(1);opacity:1}}
            @keyframes mc-rise{0%{transform:translateY(18px);opacity:0}100%{transform:translateY(0);opacity:1}}
            @keyframes mc-particle{0%{transform:translate(0,0) scale(1);opacity:1}100%{transform:translate(var(--ptx),var(--pty)) scale(0);opacity:0}}
          `}</style>
          <div
            className="fixed inset-0 z-[65] pointer-events-none flex items-center justify-center"
            style={{ animation: "mc-overlay 2.8s ease-in-out forwards", background: "radial-gradient(ellipse at center, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0.88) 100%)" }}
          >
            {/* Radial burst particles */}
            {([
              [0,-90,"#f59e0b"],[64,-64,"#ef4444"],[90,0,"#22c55e"],[64,64,"#3b82f6"],
              [0,90,"#a855f7"],[-64,64,"#ec4899"],[-90,0,"#14b8a6"],[-64,-64,"#f97316"],
            ] as [number,number,string][]).map(([tx, ty, color], i) => (
              <div key={i} className="absolute rounded-full"
                style={{
                  width: 10, height: 10, top: "50%", left: "50%",
                  marginTop: -5, marginLeft: -5, background: color,
                  ["--ptx" as string]: `${tx}px`, ["--pty" as string]: `${ty}px`,
                  animation: `mc-particle 0.9s cubic-bezier(0.25,0.46,0.45,0.94) ${0.25 + i * 0.04}s forwards`,
                }}
              />
            ))}
            {/* Content */}
            <div className="flex flex-col items-center gap-4 text-center px-8 select-none">
              <div style={{ animation: "mc-pop 0.65s cubic-bezier(0.34,1.56,0.64,1) 0.15s both" }}>
                <Trophy size={80} style={{ color: "#f59e0b", filter: "drop-shadow(0 0 24px rgba(245,158,11,0.7))" }} />
              </div>
              <div style={{ animation: "mc-rise 0.5s ease-out 0.55s both" }}>
                <p className="text-4xl font-black tracking-widest text-white uppercase"
                  style={{ textShadow: "0 0 30px rgba(245,158,11,0.5), 0 2px 8px rgba(0,0,0,0.8)" }}>
                  Mission Complete
                </p>
              </div>
              <div style={{ animation: "mc-rise 0.5s ease-out 0.7s both" }}>
                <p className="text-sm font-medium max-w-xs leading-snug" style={{ color: "rgba(255,255,255,0.7)" }}>
                  {missionComplete.title}
                </p>
              </div>
              {missionComplete.xp > 0 && (
                <div style={{ animation: "mc-rise 0.5s ease-out 0.85s both" }}>
                  <span
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-sm font-bold text-white"
                    style={{ background: "color-mix(in srgb, var(--color-accent) 80%, transparent)", boxShadow: "0 0 20px rgba(239,68,68,0.45)" }}
                  >
                    <Zap size={14} /> +{missionComplete.xp} XP earned
                  </span>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* XP flash */}
      {xpFlash !== null && (
        <div
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl shadow-xl font-bold text-white text-sm animate-bounce"
          style={{ background: "var(--color-accent)" }}
        >
          <Zap size={16} /> +{xpFlash} XP earned!
        </div>
      )}
      {/* MG-04: Early completion bonus flash */}
      {bonusXpFlash !== null && (
        <div
          className="fixed bottom-20 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl shadow-xl font-bold text-white text-sm animate-bounce"
          style={{ background: "#16a34a" }}
        >
          <Zap size={16} /> +{bonusXpFlash} Early Bird Bonus!
        </div>
      )}

      {/* Quiz modal */}
      {quizModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className="w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl"
            style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-medium)" }}
          >
            <div className="px-6 py-5 border-b flex items-center justify-between" style={{ borderColor: "var(--color-border-subtle)" }}>
              <div>
                <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--color-accent)" }}>Episode Quiz</p>
                <p className="text-sm font-semibold text-foreground mt-0.5">
                  {(course as any)?.lessons?.find((l: any) => l.id === quizModal.episodeId)?.title ?? "Quiz"}
                </p>
              </div>
              {!quizResult && (
                <button onClick={() => handleCloseQuiz(false)} className="text-muted-foreground hover:text-foreground transition-colors">
                  <X size={18} />
                </button>
              )}
            </div>

            {quizResult ? (
              <div className="p-6 text-center space-y-4">
                <div className={`text-5xl font-bold ${quizResult.passed ? "text-green-400" : "text-red-400"}`}>
                  {quizResult.score}%
                </div>
                <p className="text-foreground font-semibold">{quizResult.passed ? "🎉 Passed!" : "Not quite — try again"}</p>
                <p className="text-sm" style={{ color: "var(--color-text-subtle)" }}>
                  {quizResult.correct} / {quizResult.total} correct
                </p>
                {quizResult.passed && xpFlash !== null && (
                  <div className="flex items-center justify-center gap-1.5 text-sm font-bold" style={{ color: "var(--color-accent)" }}>
                    <Zap size={14} /> +{xpFlash} XP awarded
                  </div>
                )}
                <div className="flex gap-3 pt-2">
                  {!quizResult.passed && (
                    <button
                      onClick={() => { setQuizAnswers({}); setQuizResult(null); }}
                      className="flex-1 py-2.5 rounded-lg text-sm font-semibold border transition-colors"
                      style={{ borderColor: "var(--color-border-strong)", color: "var(--color-text-normal)" }}
                    >
                      Try Again
                    </button>
                  )}
                  <button
                    onClick={() => handleCloseQuiz(true)}
                    className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-white transition-colors"
                    style={{ background: "var(--color-accent)" }}
                  >
                    {quizResult.passed ? "Continue" : "Skip"}
                  </button>
                </div>
              </div>
            ) : (
              <QuizQuestions
                questions={quizModal.questions}
                courseId={courseId}
                episodeId={quizModal.episodeId}
                answers={quizAnswers}
                setAnswers={setQuizAnswers}
                onSubmit={async (answers) => {
                  try {
                    const res = await submitQuiz.mutateAsync(answers);
                    const result = (res as any).data ?? res;
                    setQuizResult(result);
                    if (result.passed && (course as any).xpPerEpisode) {
                      setXpFlash((course as any).xpPerEpisode);
                      xpFlashedRef.current = selectedLessonRef.current?.id ?? null;
                      setTimeout(() => setXpFlash(null), 3000);
                    }
                  } catch (e: any) {
                    toast.error(e.message || "Failed to submit quiz");
                  }
                }}
                isSubmitting={submitQuiz.isPending}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Quiz questions component ──────────────────────────────────────────────────
function QuizQuestions({
  questions, courseId, episodeId, answers, setAnswers, onSubmit, isSubmitting,
}: {
  questions: any[]; courseId: string; episodeId: string;
  answers: Record<string, string>; setAnswers: (a: Record<string, string>) => void;
  onSubmit: (a: Record<string, string>) => void; isSubmitting: boolean;
}) {

  if (!questions.length) {
    return (
      <div className="p-6 text-center text-sm" style={{ color: "var(--color-text-subtle)" }}>
        No quiz questions configured.
      </div>
    );
  }

  const allAnswered = questions.every((q: any) => answers[q.id]);

  return (
    <div className="p-5 space-y-5 max-h-[60vh] overflow-y-auto">
      {questions.map((q: any, qi: number) => (
        <div key={q.id}>
          <p className="text-sm font-medium text-foreground mb-3">{qi + 1}. {q.question}</p>
          <div className="space-y-2">
            {q.options?.map((opt: any) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAnswers({ ...answers, [q.id]: opt.id })}
                className="w-full text-left px-4 py-2.5 rounded-lg text-sm transition-all border"
                style={{
                  borderColor: answers[q.id] === opt.id ? "var(--color-accent)" : "var(--color-border-medium)",
                  background: answers[q.id] === opt.id ? "color-mix(in srgb, var(--color-accent) 15%, transparent)" : "transparent",
                  color: answers[q.id] === opt.id ? "var(--color-text-strong)" : "var(--color-text-normal)",
                }}
              >
                {opt.text}
              </button>
            ))}
          </div>
        </div>
      ))}
      <button
        onClick={() => onSubmit(answers)}
        disabled={!allAnswered || isSubmitting}
        className="w-full py-3 rounded-lg text-sm font-semibold text-white transition-opacity disabled:opacity-40"
        style={{ background: "var(--color-accent)" }}
      >
        {isSubmitting ? "Submitting..." : "Submit Answers"}
      </button>
    </div>
  );
}
