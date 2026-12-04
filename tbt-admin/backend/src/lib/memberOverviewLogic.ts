/**
 * Pure rules behind the admin Member 360 panel (MEMBER_CALL_PROFILE_SPECKIT.md).
 * No I/O: the controller loads rows and hands them here, so the rules are
 * unit-tested in memberOverviewLogic.test.ts.
 */

// ── Who may see a member's overview ──────────────────────────────────────────

/** Roles that may open any member's overview. */
export const OVERVIEW_ALL_MEMBERS_ROLES = new Set(['super_admin', 'admin']);

export interface OverviewRelation {
  /** The member's account manager is the acting admin. */
  isAccountManager: boolean;
  /** The member booked a support call the acting admin hosts (any time). */
  bookedOnTheirCall: boolean;
  /** The acting admin is a host of an onboarding meeting with this member. */
  inTheirMeeting: boolean;
}

export function canViewMemberOverview(role: string | null | undefined, rel: OverviewRelation): boolean {
  if (role && OVERVIEW_ALL_MEMBERS_ROLES.has(role)) return true;
  return rel.isAccountManager || rel.bookedOnTheirCall || rel.inTheirMeeting;
}

/** Contact details are shown in full to admins; other roles reveal them on purpose (and that is logged). */
export function seesFullContact(role: string | null | undefined): boolean {
  return !!role && OVERVIEW_ALL_MEMBERS_ROLES.has(role);
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\s+/g, '');
  if (digits.length <= 4) return '••••';
  return `${digits.slice(0, Math.min(3, digits.length - 4))}••••${digits.slice(-3)}`;
}

export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.indexOf('@');
  if (at <= 0) return '••••';
  return `${email[0]}•••${email.slice(at)}`;
}

// ── Stuck points ─────────────────────────────────────────────────────────────

export interface StuckLessonInput { courseTitle: string; lessonTitle: string; startedAt: Date; completed: boolean }
export interface StuckTaskInput { taskTitle: string; status: string }
export interface StuckQuizInput { lessonTitle: string; passed: boolean; attemptedAt: Date }

export interface StuckPoint { kind: 'lesson' | 'task' | 'quiz'; text: string }

/**
 * The likely reasons a member is calling: the unfinished lesson they opened
 * longest ago (3+ days), any task sent back more than once, and a quiz
 * failed with no pass since.
 */
export function findStuckPoints(
  lessons: StuckLessonInput[],
  submissions: StuckTaskInput[],
  quizzes: StuckQuizInput[],
  now: Date,
): StuckPoint[] {
  const out: StuckPoint[] = [];
  const open = lessons
    .filter((l) => !l.completed)
    .map((l) => ({ ...l, days: Math.floor((now.getTime() - l.startedAt.getTime()) / 86_400_000) }))
    .filter((l) => l.days >= 3)
    .sort((a, b) => b.days - a.days)[0];
  if (open) out.push({ kind: 'lesson', text: `On "${open.lessonTitle}" (${open.courseTitle}) for ${open.days} days without finishing` });

  const rejects = new Map<string, number>();
  for (const s of submissions) {
    if (s.status === 'rejected' || s.status === 'resubmission_required') rejects.set(s.taskTitle, (rejects.get(s.taskTitle) ?? 0) + 1);
  }
  for (const [title, n] of [...rejects].sort((a, b) => b[1] - a[1])) {
    if (n >= 2) out.push({ kind: 'task', text: `"${title}" sent back ${n} times` });
  }

  const byLesson = new Map<string, StuckQuizInput[]>();
  for (const q of quizzes) byLesson.set(q.lessonTitle, [...(byLesson.get(q.lessonTitle) ?? []), q]);
  for (const [title, attempts] of byLesson) {
    if (attempts.some((a) => a.passed)) continue;
    out.push({ kind: 'quiz', text: `Failed the "${title}" quiz ${attempts.length === 1 ? 'once' : `${attempts.length} times`}, not passed yet` });
  }
  return out.slice(0, 5);
}

// ── Quiz insight ─────────────────────────────────────────────────────────────

export interface QuizQuestion { id: string; question: string; options?: Array<{ id: string; correct?: boolean }> }
export interface QuizAttemptInput { lessonTitle: string; score: number; passed: boolean; answers: Record<string, string> | null; questions: QuizQuestion[] }

export interface QuizInsight {
  attempts: number;
  passed: number;
  averageScore: number | null;
  /** Questions answered wrong most often, most first. */
  weakQuestions: Array<{ lessonTitle: string; question: string; wrong: number }>;
}

export function quizInsight(attempts: QuizAttemptInput[]): QuizInsight {
  const wrong = new Map<string, { lessonTitle: string; question: string; wrong: number }>();
  for (const a of attempts) {
    if (!a.answers) continue;
    for (const q of a.questions) {
      const correct = q.options?.find((o) => o.correct)?.id;
      if (!correct) continue;
      if (a.answers[q.id] !== correct) {
        const key = `${a.lessonTitle}::${q.id}`;
        const cur = wrong.get(key) ?? { lessonTitle: a.lessonTitle, question: q.question, wrong: 0 };
        cur.wrong += 1;
        wrong.set(key, cur);
      }
    }
  }
  return {
    attempts: attempts.length,
    passed: attempts.filter((a) => a.passed).length,
    averageScore: attempts.length ? Math.round(attempts.reduce((s, a) => s + a.score, 0) / attempts.length) : null,
    weakQuestions: [...wrong.values()].sort((a, b) => b.wrong - a.wrong).slice(0, 5),
  };
}

// ── Since the last call ──────────────────────────────────────────────────────

export interface DatedEvent { kind: string; at: Date }

/** Counts of each kind of event after `since`; null `since` = first call. */
export function sinceLastCall(since: Date | null, events: DatedEvent[]): { since: string | null; counts: Record<string, number> } | null {
  if (!since) return null;
  const counts: Record<string, number> = {};
  for (const e of events) if (e.at > since) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  return { since: since.toISOString(), counts };
}

// ── Engagement grid ──────────────────────────────────────────────────────────

/** Last `weeks` weeks of days (oldest first) ending on `today` (YYYY-MM-DD), with active minutes. */
export function buildHeatmap(today: string, rows: Array<{ date: string; activeMinutes: number }>, weeks = 12) {
  const byDate = new Map(rows.map((r) => [r.date, r.activeMinutes]));
  const end = Date.parse(`${today}T00:00:00Z`);
  const days: Array<{ date: string; minutes: number }> = [];
  for (let i = weeks * 7 - 1; i >= 0; i--) {
    const date = new Date(end - i * 86_400_000).toISOString().slice(0, 10);
    days.push({ date, minutes: byDate.get(date) ?? 0 });
  }
  const active = days.filter((d) => d.minutes > 0);
  return {
    days,
    activeDays: active.length,
    avgMinutesPerActiveDay: active.length ? Math.round(active.reduce((s, d) => s + d.minutes, 0) / active.length) : 0,
  };
}

// ── Compared with the batch ──────────────────────────────────────────────────

/** Share of the others this value beats or ties, 0–100; null when there is nobody to compare with. */
export function percentile(value: number, others: number[]): number | null {
  if (!others.length) return null;
  const atOrBelow = others.filter((o) => o <= value).length;
  return Math.round((atOrBelow / others.length) * 100);
}

// ── Recent activity timeline ─────────────────────────────────────────────────

export interface TimelineItem { kind: string; title: string; at: string; href?: string | null }

/** Newest first, at most `limit`, dropping exact duplicates. */
export function mergeTimeline(items: TimelineItem[], limit = 30): TimelineItem[] {
  const seen = new Set<string>();
  return items
    .filter((i) => i.at && !Number.isNaN(Date.parse(i.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .filter((i) => {
      const k = `${i.kind}|${i.title}|${i.at}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, limit);
}

// ── Device ───────────────────────────────────────────────────────────────────

export function describeDevice(userAgent: string | null | undefined): { app: 'mobile_app' | 'web'; browser: string; os: string } {
  const ua = userAgent ?? '';
  const app = /dart|okhttp|flutter|tbt_app/i.test(ua) ? 'mobile_app' : 'web';
  const os = /android/i.test(ua) ? 'Android' : /iphone|ipad|ios/i.test(ua) ? 'iOS' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'macOS' : /linux/i.test(ua) ? 'Linux' : 'Unknown';
  const browser = app === 'mobile_app' ? 'TBT app'
    : /edg\//i.test(ua) ? 'Edge' : /chrome\//i.test(ua) ? 'Chrome' : /firefox\//i.test(ua) ? 'Firefox' : /safari\//i.test(ua) ? 'Safari' : 'Unknown';
  return { app, browser, os };
}

// ── AI brief ─────────────────────────────────────────────────────────────────

/** Briefs one admin may generate per IST day. */
export const BRIEF_DAILY_LIMIT = 20;
