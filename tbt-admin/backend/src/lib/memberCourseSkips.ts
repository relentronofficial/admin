/**
 * Which course lessons a member skipped, for the admin Member 360 panel
 * (MEMBER_CALL_PROFILE_SPECKIT.md §5). Pure: no I/O.
 *
 * A lesson is SKIPPED when the member moved past it without watching most
 * of it:
 *   (a) a later lesson (by order) has progress, this lesson is not
 *       completed and under SKIP_WATCH_SHARE of it was watched; or
 *   (b) the player logged a big forward jump on it (EXCESSIVE_SKIPPING).
 * A lesson that is started but not completed (and not skipped) is PARTLY
 * WATCHED. Completed follows the stored `completed` flag, the same one the
 * member's own course page uses.
 */

/** Under this share of a lesson watched, moving past it counts as skipping it. */
export const SKIP_WATCH_SHARE = 0.5;

export interface LessonInput {
  id: string;
  title: string;
  order: number;
  durationSeconds: number;
  /** A progress row exists (the member opened the lesson). */
  started: boolean;
  completed: boolean;
  watchedSeconds: number;
  /** EXCESSIVE_SKIPPING events logged on this lesson. */
  jumpEvents: number;
}

export type LessonState = 'completed' | 'partial' | 'not_started';

export interface LessonResult {
  id: string;
  title: string;
  state: LessonState;
  skipped: boolean;
  /** 0–100, null when the lesson has no duration. */
  watchedPercent: number | null;
  jumpEvents: number;
}

export interface CourseSkipSummary {
  total: number;
  completed: number;
  skipped: number;
  /** Started, not completed and not skipped. */
  partial: number;
  notStarted: number;
  percentComplete: number;
  lessons: LessonResult[];
}

export function watchedShare(watchedSeconds: number, durationSeconds: number): number | null {
  if (!durationSeconds || durationSeconds <= 0) return null;
  return Math.max(0, Math.min(1, watchedSeconds / durationSeconds));
}

export function summarizeCourseLessons(input: LessonInput[]): CourseSkipSummary {
  const lessons = [...input].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  // Index of the furthest lesson the member has touched.
  let furthest = -1;
  lessons.forEach((l, i) => { if (l.started || l.completed) furthest = i; });

  const results: LessonResult[] = lessons.map((l, i) => {
    const share = watchedShare(l.watchedSeconds, l.durationSeconds);
    const state: LessonState = l.completed ? 'completed' : l.started ? 'partial' : 'not_started';
    const passedOver = i < furthest && !l.completed && (share === null ? !l.started : share < SKIP_WATCH_SHARE);
    return {
      id: l.id,
      title: l.title,
      state,
      skipped: passedOver || l.jumpEvents > 0,
      watchedPercent: share === null ? null : Math.round(share * 100),
      jumpEvents: l.jumpEvents,
    };
  });

  const total = results.length;
  const completed = results.filter((r) => r.state === 'completed').length;
  const skipped = results.filter((r) => r.skipped).length;
  const partial = results.filter((r) => r.state === 'partial' && !r.skipped).length;
  const notStarted = results.filter((r) => r.state === 'not_started' && !r.skipped).length;
  return {
    total,
    completed,
    skipped,
    partial,
    notStarted,
    percentComplete: total ? Math.round((completed / total) * 100) : 0,
    lessons: results,
  };
}
