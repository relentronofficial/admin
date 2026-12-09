// ZRM (Zero Rupee Marketing) workshop on /home: what each of the 3 days shows
// a person, and when the next day unlocks. Pure: no I/O, `now` is passed in.
// Used by modules/home/zrm.controller.ts. Spec: ZRM_WORKSHOP_SPECKIT.md §3.

/** "Join on Zoom" shows from this long before the start until the end. */
export const JOIN_EARLY_MS = 15 * 60_000;
export const DAY_COUNT = 3;

export interface ZrmDayTimes {
  id: string;
  dayNumber: number;
  startsAt: Date | null;
  endsAt: Date | null;
  /** The uploaded recording is there (played on our site). */
  hasRecording: boolean;
  /** The Zoom recording link is there. */
  hasZoomRecording: boolean;
}

export interface ZrmProgressRow {
  dayId: string;
  answer: 'yes' | 'no' | null;
  completedAt: Date | null;
  verified: boolean;
}

/**
 * locked: the previous day is neither completed nor over yet.
 * upcoming: unlocked, before the join window (or no time set yet).
 * live: unlocked, join window open.
 * ask: unlocked, ended, not answered yet.
 * done: completed, and there is something to watch for the answer given.
 * recording_pending: completed, but nothing to watch yet.
 */
export type ZrmDayState = 'locked' | 'upcoming' | 'live' | 'ask' | 'done' | 'recording_pending';

export const hasEnded = (day: Pick<ZrmDayTimes, 'endsAt'>, now: Date) =>
  !!day.endsAt && now.getTime() >= day.endsAt.getTime();

export const joinWindowOpen = (day: Pick<ZrmDayTimes, 'startsAt' | 'endsAt'>, now: Date) =>
  !!day.startsAt && !!day.endsAt &&
  now.getTime() >= day.startsAt.getTime() - JOIN_EARLY_MS && now.getTime() < day.endsAt.getTime();

/** A day is completed once answered after it ended, or once an admin marks the person attended. */
export const isCompleted = (p: ZrmProgressRow | undefined) => !!p && (!!p.completedAt || p.verified);

/** Tasks show with the recording for people who attended: answered Yes, or marked by an admin. */
export const tasksVisible = (p: ZrmProgressRow | undefined) =>
  isCompleted(p) && (p!.answer === 'yes' || p!.verified);

/** Whether the person has something to watch for their answer. */
function hasSomethingToWatch(day: ZrmDayTimes, p: ZrmProgressRow | undefined): boolean {
  // "No" gets the Zoom link (and the upload below it); "Yes" and admin-verified get the upload.
  if (p?.answer === 'no') return day.hasZoomRecording || day.hasRecording;
  return day.hasRecording;
}

/**
 * The state of each day, in day order (days must be 1..3, sorted).
 * A day unlocks once the day before is completed (answered or marked attended)
 * or once the day before has ended, so a person who never comes back to answer
 * "Did you attend?" can still join the next live session. The answer is only
 * needed to get that day's recording.
 */
export function dayStates(days: ZrmDayTimes[], progress: ZrmProgressRow[], now: Date): ZrmDayState[] {
  const byDay = new Map(progress.map((p) => [p.dayId, p]));
  const sorted = [...days].sort((a, b) => a.dayNumber - b.dayNumber);
  let previousOpen = true; // Day 1 is always unlocked.
  return sorted.map((day) => {
    const p = byDay.get(day.id);
    const unlocked = previousOpen;
    previousOpen = isCompleted(p) || (unlocked && hasEnded(day, now));
    if (!unlocked && !isCompleted(p)) return 'locked';
    if (isCompleted(p)) return hasSomethingToWatch(day, p) ? 'done' : 'recording_pending';
    if (hasEnded(day, now)) return 'ask';
    if (joinWindowOpen(day, now)) return 'live';
    return 'upcoming';
  });
}

/** Whether a Yes/No answer is accepted for a day: unlocked (or already completed) and ended. */
export function canAnswer(state: ZrmDayState, day: ZrmDayTimes, now: Date): 'ok' | 'locked' | 'not_ended' {
  if (state === 'locked') return 'locked';
  if (!hasEnded(day, now)) return 'not_ended';
  return 'ok';
}

// ── Admin input ──────────────────────────────────────────────────────────────

/** A task in a day's list. People tick it off (zrm_task_done); there is nothing to upload. */
export interface ZrmTask {
  title: string;
  detail: string | null;
}
export const MAX_TASKS = 30;

export interface ZrmDayInput {
  title: string;
  description?: string | null;
  /** IST date YYYY-MM-DD and times HH:MM. */
  date: string;
  startTime: string;
  endTime: string;
  zoomJoinUrl?: string | null;
  zoomRecordingUrl?: string | null;
  recordingBunnyId?: string | null;
  recordingEmbedUrl?: string | null;
  tasks?: Array<{ title?: unknown; detail?: unknown }> | null;
}

export interface ZrmRunInput {
  title: string;
  subtitle?: string | null;
  days: ZrmDayInput[];
}

export interface ValidDay {
  dayNumber: number;
  title: string;
  description: string | null;
  startsAt: Date;
  endsAt: Date;
  zoomJoinUrl: string | null;
  zoomRecordingUrl: string | null;
  recordingBunnyId: string | null;
  recordingEmbedUrl: string | null;
  tasks: ZrmTask[];
}

/** An IST date + time as an instant (IST is a fixed +05:30). */
export function istInstant(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const d = new Date(`${date}T${time}:00+05:30`);
  if (Number.isNaN(d.getTime())) return null;
  // Rejects dates like 2026-02-31 that Date rolls over.
  const back = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
  return back === date ? d : null;
}

const cleanText = (s: unknown, max: number) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
const cleanUrl = (s: unknown): string | null | 'bad' => {
  const v = cleanText(s, 2000);
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? v : 'bad';
  } catch {
    return 'bad';
  }
};

/** Validates a run with exactly 3 days. Errors are keyed like "days.1.endTime". */
export function validateRunInput(
  input: unknown,
): { ok: true; title: string; subtitle: string | null; days: ValidDay[] } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const body = (input ?? {}) as Partial<ZrmRunInput>;
  const title = cleanText(body.title, 150);
  if (!title) errors.title = 'Enter a title.';
  const subtitle = cleanText(body.subtitle, 300) || null;
  const rawDays = Array.isArray(body.days) ? body.days : [];
  if (rawDays.length !== DAY_COUNT) errors.days = `The workshop has exactly ${DAY_COUNT} days.`;

  const days: ValidDay[] = [];
  rawDays.slice(0, DAY_COUNT).forEach((raw, i) => {
    const d = (raw ?? {}) as Partial<ZrmDayInput>;
    const key = (f: string) => `days.${i + 1}.${f}`;
    const dayTitle = cleanText(d.title, 150) || `Day ${i + 1}`;
    const startsAt = istInstant(cleanText(d.date, 10), cleanText(d.startTime, 5));
    const endsAt = istInstant(cleanText(d.date, 10), cleanText(d.endTime, 5));
    if (!istInstant(cleanText(d.date, 10), '00:00')) errors[key('date')] = 'Choose a date.';
    else {
      if (!startsAt) errors[key('startTime')] = 'Choose a start time.';
      if (!endsAt) errors[key('endTime')] = 'Choose an end time.';
      else if (startsAt && endsAt <= startsAt) errors[key('endTime')] = 'The end time must be after the start time.';
    }
    const urls = {
      zoomJoinUrl: cleanUrl(d.zoomJoinUrl),
      zoomRecordingUrl: cleanUrl(d.zoomRecordingUrl),
      recordingEmbedUrl: cleanUrl(d.recordingEmbedUrl),
    };
    for (const [f, v] of Object.entries(urls)) if (v === 'bad') errors[key(f)] = 'Enter a full https:// link.';
    // Empty rows are dropped; a row with a detail but no title is an error.
    const tasks: ZrmTask[] = [];
    const rawTasks = Array.isArray(d.tasks) ? d.tasks : [];
    rawTasks.forEach((t, j) => {
      const title = cleanText(t?.title, 200);
      const detail = cleanText(t?.detail, 1000) || null;
      if (!title && !detail) return;
      if (!title) errors[`days.${i + 1}.tasks.${j + 1}`] = 'Give this task a title.';
      else tasks.push({ title, detail });
    });
    if (tasks.length > MAX_TASKS) errors[key('tasks')] = `A day can have at most ${MAX_TASKS} tasks.`;
    if (startsAt && endsAt && endsAt > startsAt) {
      days.push({
        dayNumber: i + 1,
        title: dayTitle,
        description: cleanText(d.description, 1000) || null,
        startsAt,
        endsAt,
        zoomJoinUrl: urls.zoomJoinUrl === 'bad' ? null : urls.zoomJoinUrl,
        zoomRecordingUrl: urls.zoomRecordingUrl === 'bad' ? null : urls.zoomRecordingUrl,
        recordingBunnyId: cleanText(d.recordingBunnyId, 100) || null,
        recordingEmbedUrl: urls.recordingEmbedUrl === 'bad' ? null : urls.recordingEmbedUrl,
        tasks,
      });
    }
  });
  for (let i = 1; i < days.length; i++) {
    if (days[i].startsAt < days[i - 1].endsAt) {
      errors[`days.${days[i].dayNumber}.date`] = `Day ${days[i].dayNumber} must start after Day ${days[i - 1].dayNumber} ends.`;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, title, subtitle, days };
}

/** Every day is completed: the workshop certificate can be issued. */
/**
 * The 3-day completion bonus opens once the person attended every day of the run:
 * answered "Yes, I attended" or was marked Attended by an admin (the tasksVisible rule).
 * Answering "No" (and watching the Zoom recording instead) does not count.
 */
export const attendedAllDays = (dayIds: string[], progress: ZrmProgressRow[]) =>
  dayIds.length === DAY_COUNT && dayIds.every((id) => tasksVisible(progress.find((p) => p.dayId === id)));

export const allDaysCompleted = (states: ZrmDayState[]) =>
  states.length === DAY_COUNT && states.every((s) => s === 'done' || s === 'recording_pending');

// ── Get-ready checklist and the sales page ──────────────────────────────────

/** Ids of ticked "get ready" items (the ids live in user-web zrmContent.ts). */
export function cleanPrepItems(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length > 20) return null;
  const out: string[] = [];
  for (const x of input) {
    if (typeof x !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(x)) return null;
    if (!out.includes(x)) out.push(x);
  }
  return out;
}

export interface ZrmTestimonial {
  name: string;
  business: string | null;
  quote: string;
}
export const MAX_TESTIMONIALS = 8;

/** What the admin enters for the page before paying: a preview video and real member quotes. */
export function validateSalesPage(input: unknown):
  | { ok: true; previewVideoUrl: string | null; testimonials: ZrmTestimonial[] }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const body = (input ?? {}) as { previewVideoUrl?: unknown; testimonials?: unknown };
  const url = cleanUrl(body.previewVideoUrl);
  if (url === 'bad') errors.previewVideoUrl = 'Enter a full https:// link.';
  const raw = Array.isArray(body.testimonials) ? body.testimonials : [];
  const testimonials: ZrmTestimonial[] = [];
  raw.forEach((t, i) => {
    const r = (t ?? {}) as Record<string, unknown>;
    const name = cleanText(r.name, 80);
    const business = cleanText(r.business, 120) || null;
    const quote = cleanText(r.quote, 600);
    if (!name && !quote && !business) return;
    if (!name) errors[`testimonials.${i + 1}.name`] = "Enter the person's name.";
    if (!quote) errors[`testimonials.${i + 1}.quote`] = 'Enter what they said.';
    if (name && quote) testimonials.push({ name, business, quote });
  });
  if (testimonials.length > MAX_TESTIMONIALS) errors.testimonials = `At most ${MAX_TESTIMONIALS} testimonials.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, previewVideoUrl: url === 'bad' ? null : url, testimonials };
}

/** The stored testimonials, cleaned (bad JSON reads as none). */
export function testimonialsOf(raw: unknown): ZrmTestimonial[] {
  const v = validateSalesPage({ testimonials: Array.isArray(raw) ? raw : [] });
  return v.ok ? v.testimonials : [];
}
