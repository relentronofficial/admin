// Last week's course report as a private chat message: pure rules and copy.
// The DB side is in batchCourseReports.ts.
import { computeCourseStats } from './courseReportLogic.js';
import { IST_OFFSET_MS, istWeekStart } from './weeklyReportGate.js';

const WEEK_MS = 7 * 86_400_000;
const MAX_TITLES = 10;

export interface ReportWeek {
  /** "2026-11-23": the IST Monday, also the send-once key. */
  key: string;
  label: string;
  start: Date;
  /** Exclusive. */
  end: Date;
}

/** The last finished Monday–Sunday week (IST). */
export function lastWeek(now: Date): ReportWeek {
  const end = istWeekStart(now);
  const start = new Date(end.getTime() - WEEK_MS);
  const ist = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS);
  const show = (d: Date) => ist(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return {
    key: ist(start).toISOString().slice(0, 10),
    label: `${show(start)} to ${show(new Date(end.getTime() - 1))}`,
    start,
    end,
  };
}

/** The Monday report goes to this batch number and every later one. */
export const FIRST_AUTO_BATCH = 55;

/** "TBT Batch - 55" → 55. Batches carry their number only in the name. */
export function batchNumber(name: string): number | null {
  const m = /batch\D*(\d+)/i.exec(name);
  return m ? Number(m[1]) : null;
}

export const getsMondayReport = (name: string) => (batchNumber(name) ?? 0) >= FIRST_AUTO_BATCH;

export interface LessonState {
  title: string;
  completed: boolean;
  completedAt: Date | null;
}

export interface CourseWeek {
  courseName: string;
  totalLessons: number;
  /** By the end of the week. */
  completedLessons: number;
  progressPercentage: number;
  completedThatWeek: string[];
}

/** Progress as it stood at the end of the week. A completed lesson with no date counts as older. */
export function courseWeek(courseName: string, lessons: LessonState[], week: ReportWeek): CourseWeek {
  const done = lessons.filter((l) => l.completed && (!l.completedAt || l.completedAt < week.end));
  const stats = computeCourseStats({ totalLessons: lessons.length, completedLessons: done.length });
  return {
    courseName,
    totalLessons: stats.totalLessons,
    completedLessons: stats.completedLessons,
    progressPercentage: stats.progressPercentage,
    completedThatWeek: done.filter((l) => l.completedAt && l.completedAt >= week.start).map((l) => l.title),
  };
}

const greeting = (firstName: string, week: ReportWeek) =>
  `Hi ${firstName}, here is your course report for last week (${week.label}).`;

/** For a member who has not opened any course. */
export function buildNotStartedReport(firstName: string, week: ReportWeek): string {
  return [
    greeting(firstName, week), '',
    'You have not started a course yet. Open Courses in the app to begin your first lesson.',
    'If you need help getting started, reply to this message.', '',
    'TBT Team',
  ].join('\n');
}

export function buildChatReport(firstName: string, courses: CourseWeek[], week: ReportWeek): string {
  const lines = [greeting(firstName, week)];
  for (const c of courses) {
    lines.push('', c.courseName, `Progress: ${c.progressPercentage}% (${c.completedLessons} of ${c.totalLessons} lessons)`);
    const titles = c.completedThatWeek;
    if (titles.length === 0) {
      lines.push('No lessons completed last week.');
      continue;
    }
    lines.push(`Completed last week: ${titles.length}`, ...titles.slice(0, MAX_TITLES).map((t) => `• ${t}`));
    if (titles.length > MAX_TITLES) lines.push(`and ${titles.length - MAX_TITLES} more`);
  }
  lines.push('', 'TBT Team');
  return lines.join('\n');
}
