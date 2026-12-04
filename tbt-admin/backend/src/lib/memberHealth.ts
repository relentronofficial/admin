/**
 * Member health badge for the admin Member 360 panel: one level plus the
 * reasons behind it, so an Account Manager sees in seconds why a member
 * might be struggling. Pure: no I/O. MEMBER_CALL_PROFILE_SPECKIT.md §6.1.
 *
 * Uses the same activity signal as /api/members/analytics/at-risk (active
 * days in the last 14 days), so the two lists agree.
 */

export type HealthLevel = 'on_track' | 'needs_attention' | 'at_risk';

export interface HealthInput {
  /** Days since the member was last active; null = never. */
  daysSinceActive: number | null;
  /** Days with activity in the last 14 days (0–14). */
  activeDaysLast14: number;
  /** Days since the member joined; null = unknown. A newer member is scored over the days they have had. */
  daysSinceJoined?: number | null;
  /** Days since the last lesson was completed; null = never. */
  daysSinceLesson: number | null;
  /** Enrolled in at least one course or workshop. */
  enrolled: boolean;
  /** Task submissions rejected (or sent back) in the last 30 days. */
  rejectedTasks30d: number;
  /** Tickets still open after 3 days. */
  staleOpenTickets: number;
  /** Support calls missed (no-show) in the last 60 days. */
  noShows60d: number;
  /** Average % complete across enrolled courses; null = none. */
  avgCoursePercent: number | null;
}

export interface HealthResult {
  level: HealthLevel;
  /** 0–100, higher is healthier. */
  score: number;
  reasons: string[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function computeMemberHealth(h: HealthInput): HealthResult {
  // Scored over the last 14 days, or since joining when that is shorter.
  const window = h.daysSinceJoined == null ? 14 : Math.max(1, Math.min(14, h.daysSinceJoined + 1));
  const activeDays = Math.max(0, Math.min(window, h.activeDaysLast14));
  let score = Math.round((activeDays / window) * 100);
  const reasons: { text: string; weight: number }[] = [];
  // Low activity lowers the score; say so, so a low score never comes without a reason.
  if (window >= 7 && activeDays / window < 0.4 && h.daysSinceActive !== null && h.daysSinceActive < 7) {
    reasons.push({ text: `Active on only ${activeDays} of the last ${plural(window, 'day')}`, weight: 0 });
  }

  if (h.daysSinceActive === null) reasons.push({ text: 'Never active on the app', weight: 40 });
  else if (h.daysSinceActive >= 7) reasons.push({ text: `Not active for ${plural(h.daysSinceActive, 'day')}`, weight: h.daysSinceActive >= 14 ? 40 : 25 });

  if (h.enrolled) {
    if (h.daysSinceLesson === null) reasons.push({ text: 'Has not completed a lesson yet', weight: 15 });
    else if (h.daysSinceLesson >= 7) reasons.push({ text: `No lesson completed in ${plural(h.daysSinceLesson, 'day')}`, weight: 15 });
    if (h.avgCoursePercent !== null && h.avgCoursePercent < 25 && (h.daysSinceLesson ?? 99) >= 7) {
      reasons.push({ text: `Courses only ${h.avgCoursePercent}% done on average`, weight: 10 });
    }
  }
  if (h.rejectedTasks30d >= 2) reasons.push({ text: `${plural(h.rejectedTasks30d, 'task')} sent back in 30 days`, weight: 10 });
  if (h.staleOpenTickets > 0) reasons.push({ text: `${plural(h.staleOpenTickets, 'ticket')} open for over 3 days`, weight: 10 });
  if (h.noShows60d > 0) reasons.push({ text: `Missed ${plural(h.noShows60d, 'booked call')}`, weight: 10 });

  for (const r of reasons) score -= Math.round(r.weight / 2);
  score = Math.max(0, Math.min(100, score));

  const heavy = reasons.reduce((s, r) => s + r.weight, 0);
  const level: HealthLevel = heavy >= 40 || score < 30 ? 'at_risk' : heavy >= 15 || score < 60 ? 'needs_attention' : 'on_track';
  return { level, score, reasons: reasons.sort((a, b) => b.weight - a.weight).slice(0, 3).map((r) => r.text) };
}
