// Pure rules for in-app support voice calls: call history, missed calls and the
// monthly usage alert. No I/O and no clock — callers pass `now`.
//
// A "leg" is one person's time on a session's call: it opens when they join
// (the join endpoint mints their token) and closes when they hang up. A leg the
// client never closed (tab closed, phone died) is counted as ending at the
// slot's end plus LEG_GRACE_MS, or `now` if that is earlier — LiveKit tokens
// stop working by then, so the person cannot have stayed longer.

export const LEG_GRACE_MS = 30 * 60_000;
/** A member who rings this long with no host picking up raises a missed-call alert. */
export const MISSED_AFTER_MS = 60_000;

export interface CallLeg {
  id: string;
  kind: 'member' | 'host';
  personId: string;
  name: string | null;
  joinedAt: Date;
  leftAt: Date | null;
}

export interface CallSessionInfo {
  startsAt: Date;
  durationMinutes: number;
}

export type CallOutcome = 'answered' | 'missed' | 'not_joined';

export interface CallSummary {
  outcome: CallOutcome;
  /** First time a member joined. */
  firstMemberJoinAt: Date | null;
  /** First moment a host and a member were on the call together. */
  answeredAt: Date | null;
  /** Last moment anyone was on the call. */
  endedAt: Date | null;
  /** Seconds the first member waited before a host joined (or until they gave up). */
  waitSeconds: number | null;
  /** Seconds a host and at least one member were on the call together. */
  talkSeconds: number;
  /** Billable LiveKit participant minutes: each leg rounded up to whole minutes. */
  participantMinutes: number;
  memberNames: string[];
  hostNames: string[];
}

export function legEnd(leg: Pick<CallLeg, 'joinedAt' | 'leftAt'>, session: CallSessionInfo, now: Date): Date {
  if (leg.leftAt) return leg.leftAt;
  const cap = session.startsAt.getTime() + session.durationMinutes * 60_000 + LEG_GRACE_MS;
  return new Date(Math.max(leg.joinedAt.getTime(), Math.min(now.getTime(), cap)));
}

export function legMinutes(leg: Pick<CallLeg, 'joinedAt' | 'leftAt'>, session: CallSessionInfo, now: Date): number {
  const ms = legEnd(leg, session, now).getTime() - leg.joinedAt.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / 60_000);
}

type Span = [number, number];

/** Merge overlapping [start, end) spans. */
function union(spans: Span[]): Span[] {
  const sorted = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Span[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

function intersect(a: Span[], b: Span[]): Span[] {
  const out: Span[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]);
    const hi = Math.min(a[i][1], b[j][1]);
    if (hi > lo) out.push([lo, hi]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}

const uniqueNames = (legs: CallLeg[]) => [...new Set(legs.map((l) => l.name?.trim() || '').filter(Boolean))];

export function summarizeCall(legs: CallLeg[], session: CallSessionInfo, now: Date): CallSummary {
  const span = (l: CallLeg): Span => [l.joinedAt.getTime(), legEnd(l, session, now).getTime()];
  const members = legs.filter((l) => l.kind === 'member');
  const hosts = legs.filter((l) => l.kind === 'host');
  const memberSpans = union(members.map(span));
  const hostSpans = union(hosts.map(span));
  const together = intersect(memberSpans, hostSpans);

  const talkSeconds = Math.round(together.reduce((acc, [a, b]) => acc + (b - a), 0) / 1000);
  const answeredAt = together.length ? new Date(together[0][0]) : null;
  const firstMemberJoinAt = memberSpans.length ? new Date(memberSpans[0][0]) : null;
  const all = union([...memberSpans, ...hostSpans]);
  const endedAt = all.length ? new Date(all[all.length - 1][1]) : null;

  let waitSeconds: number | null = null;
  if (firstMemberJoinAt) {
    const until = answeredAt ?? new Date(memberSpans[0][1]);
    waitSeconds = Math.max(0, Math.round((until.getTime() - firstMemberJoinAt.getTime()) / 1000));
  }

  const outcome: CallOutcome = answeredAt ? 'answered' : members.length ? 'missed' : 'not_joined';
  return {
    outcome,
    firstMemberJoinAt,
    answeredAt,
    endedAt,
    waitSeconds,
    talkSeconds,
    participantMinutes: legs.reduce((acc, l) => acc + legMinutes(l, session, now), 0),
    memberNames: uniqueNames(members),
    hostNames: uniqueNames(hosts),
  };
}

/**
 * The member may raise a missed-call alert once they have been ringing for
 * MISSED_AFTER_MS with no host on the call. `memberJoinedAt` is their open leg.
 */
export function canRaiseMissedCall(input: { memberJoinedAt: Date | null; hostOnCall: boolean; now: Date }): boolean {
  if (!input.memberJoinedAt || input.hostOnCall) return false;
  return input.now.getTime() - input.memberJoinedAt.getTime() >= MISSED_AFTER_MS - 2_000; // 2 s clock slack
}

// ── Monthly usage alert ─────────────────────────────────────────────────────

export interface UsageSettings {
  /** LiveKit participant minutes included per month on the current plan. */
  allowanceMinutes: number;
  /** Alert once usage reaches this percent of the allowance. */
  alertPercent: number;
}

export const DEFAULT_USAGE_SETTINGS: UsageSettings = { allowanceMinutes: 5000, alertPercent: 80 };

export function parseUsageSettings(value: unknown): UsageSettings {
  const v = (value ?? {}) as Record<string, unknown>;
  const allowance = Number(v.allowanceMinutes);
  const percent = Number(v.alertPercent);
  return {
    allowanceMinutes: Number.isInteger(allowance) && allowance > 0 ? allowance : DEFAULT_USAGE_SETTINGS.allowanceMinutes,
    alertPercent: Number.isInteger(percent) && percent >= 1 && percent <= 100 ? percent : DEFAULT_USAGE_SETTINGS.alertPercent,
  };
}

export function usageThresholdMinutes(s: UsageSettings): number {
  return Math.ceil((s.allowanceMinutes * s.alertPercent) / 100);
}

/** True when this month's usage has crossed the threshold and no alert was sent for this month yet. */
export function shouldSendUsageAlert(input: { minutes: number; settings: UsageSettings; month: string; lastAlertMonth: string | null }): boolean {
  return input.minutes >= usageThresholdMinutes(input.settings) && input.lastAlertMonth !== input.month;
}

/** YYYY-MM of an instant in IST, and the UTC bounds of that IST month. */
export function istMonth(now: Date): { month: string; start: Date; end: Date } {
  const IST = 330 * 60_000;
  const local = new Date(now.getTime() + IST);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const start = new Date(Date.UTC(y, m, 1) - IST);
  const end = new Date(Date.UTC(y, m + 1, 1) - IST);
  return { month: `${y}-${String(m + 1).padStart(2, '0')}`, start, end };
}
