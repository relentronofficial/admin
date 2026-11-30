// When each scheduled job is due — pure (no Prisma, no env, `now` passed in); see
// scheduledJobLogic.test.ts. Times are IST (fixed +05:30).

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export type JobSchedule =
  | { kind: 'every'; minutes: number }
  | {
      kind: 'daily';
      /** IST wall clock. */
      hour: number;
      minute: number;
      /** Only on this IST weekday (0 = Sunday). */
      weekday?: number;
      /** Only on the last day of the IST month. */
      lastDayOfMonth?: boolean;
      /** How late the run may still start. Must end before midnight IST. */
      catchUpMinutes: number;
    };

/** One due run. `key` is the same on every instance, so a run can be claimed once. */
export interface JobSlot {
  key: string;
  startsAt: Date;
}

function istDay(now: Date, addDays: number) {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS + addDays * DAY_MS);
  const midnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return {
    date: new Date(midnight).toISOString().slice(0, 10),
    weekday: new Date(midnight).getUTCDay(),
    isLastOfMonth: new Date(midnight + DAY_MS).getUTCDate() === 1,
    startMs: midnight - IST_OFFSET_MS,
  };
}

function dailySlot(s: Extract<JobSchedule, { kind: 'daily' }>, now: Date, addDays: number): JobSlot | null {
  const day = istDay(now, addDays);
  if (s.weekday !== undefined && day.weekday !== s.weekday) return null;
  if (s.lastDayOfMonth && !day.isLastOfMonth) return null;
  return { key: day.date, startsAt: new Date(day.startMs + (s.hour * 60 + s.minute) * 60_000) };
}

/** The run that should start now, or null. */
export function currentSlot(s: JobSchedule, now: Date): JobSlot | null {
  if (s.kind === 'every') {
    const step = s.minutes * 60_000;
    const startsAt = new Date(Math.floor(now.getTime() / step) * step);
    return { key: startsAt.toISOString().slice(0, 16), startsAt };
  }
  const slot = dailySlot(s, now, 0);
  if (!slot) return null;
  const late = now.getTime() - slot.startsAt.getTime();
  return late >= 0 && late <= s.catchUpMinutes * 60_000 ? slot : null;
}

/** The next start strictly after `now`. */
export function nextRunAt(s: JobSchedule, now: Date): Date {
  if (s.kind === 'every') {
    const step = s.minutes * 60_000;
    return new Date((Math.floor(now.getTime() / step) + 1) * step);
  }
  for (let d = 0; d <= 62; d++) {
    const slot = dailySlot(s, now, d);
    if (slot && slot.startsAt.getTime() > now.getTime()) return slot.startsAt;
  }
  throw new Error('schedule never runs');
}

/**
 * WhatsApp and push go to real people. Staging has production's WhatsApp
 * credentials, so jobs that message members run only on the production service
 * (K_SERVICE is set by Cloud Run).
 */
export function canMessageMembers(service: string | undefined): boolean {
  return service === 'tbt-backend';
}

const JOB_MANAGER_ROLES = new Set(['super_admin', 'admin']);
export function canManageScheduledJobs(role: string | null | undefined): boolean {
  return !!role && JOB_MANAGER_ROLES.has(role);
}
