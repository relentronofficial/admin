// Member calendar / planner (user-web header calendar icon → /calendar).
// Admin-managed planner events with a date range, city and cover image. An event
// can hold "events inside" (child events, one level deep). Each event is either
// included for the member (by batch) or offered as an add-on the member requests
// and an admin confirms or declines.
//
// Pure: no I/O, `today` is passed in as an IST calendar date (YYYY-MM-DD).

export const PLANNER_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS planner_events (
     id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     parent_id          UUID REFERENCES planner_events(id) ON DELETE CASCADE,
     title              TEXT NOT NULL,
     description        TEXT,
     audience_note      TEXT,
     tag_label          TEXT,
     city               TEXT,
     cover_image_url    TEXT,
     start_date         DATE NOT NULL,
     end_date           DATE NOT NULL,
     included_batch_ids JSONB,
     allow_addon        BOOLEAN NOT NULL DEFAULT TRUE,
     is_published       BOOLEAN NOT NULL DEFAULT TRUE,
     sort_order         INT NOT NULL DEFAULT 0,
     created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_planner_events_dates ON planner_events (start_date, end_date)`,
  `CREATE INDEX IF NOT EXISTS idx_planner_events_parent ON planner_events (parent_id)`,
  `CREATE TABLE IF NOT EXISTS planner_event_requests (
     id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     event_id    UUID NOT NULL REFERENCES planner_events(id) ON DELETE CASCADE,
     member_id   UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
     status      TEXT NOT NULL DEFAULT 'pending',
     note        TEXT,
     admin_note  TEXT,
     decided_by  UUID,
     decided_at  TIMESTAMPTZ,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (event_id, member_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_planner_requests_status ON planner_event_requests (status, created_at DESC)`,
];

export type RequestStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled';
export const REQUEST_STATUSES: readonly RequestStatus[] = ['pending', 'confirmed', 'declined', 'cancelled'];

/** What the member sees on an event. */
export type MemberEventStatus = 'included' | 'confirmed' | 'pending' | 'declined' | 'addon' | 'hidden';

export interface PlannerEventRow {
  id: string;
  parentId: string | null;
  title: string;
  description: string | null;
  audienceNote: string | null;
  tagLabel: string | null;
  city: string | null;
  coverImageUrl: string | null;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  includedBatchIds: string[] | null;
  allowAddon: boolean;
  sortOrder: number;
}

export interface MemberPlannerEvent extends Omit<PlannerEventRow, 'includedBatchIds' | 'allowAddon' | 'parentId'> {
  status: MemberEventStatus;
  canRequest: boolean;
  daysUntil: number;
  ongoing: boolean;
  children: MemberPlannerEvent[];
  /** Children included/confirmed for this member, of the visible children. */
  forYouCount: number;
}

/** Is this event part of the member's plan (by batch)? null = everyone; [] = nobody. */
export function isIncluded(includedBatchIds: string[] | null, memberBatchId: string | null): boolean {
  if (includedBatchIds === null) return true;
  return !!memberBatchId && includedBatchIds.includes(memberBatchId);
}

export function memberEventStatus(
  ev: Pick<PlannerEventRow, 'includedBatchIds' | 'allowAddon'>,
  memberBatchId: string | null,
  request: RequestStatus | null,
): MemberEventStatus {
  if (isIncluded(ev.includedBatchIds, memberBatchId)) return 'included';
  if (request === 'confirmed' || request === 'pending') return request;
  if (!ev.allowAddon) return 'hidden';
  if (request === 'declined') return 'declined';
  return 'addon';
}

/** Whole days from `today` to `date`, both YYYY-MM-DD (calendar dates, no time zone drift). */
export function daysBetween(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (s: unknown): s is string => typeof s === 'string' && ISO_DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** Today's calendar date in IST. */
export function istToday(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * Build the member's calendar from every published event and the member's requests.
 * Returns upcoming top-level events (not yet ended), oldest first, with their children,
 * and the member's line-up: the events that are in their plan or requested.
 */
export function buildMemberPlanner(
  rows: PlannerEventRow[],
  memberBatchId: string | null,
  requests: Map<string, RequestStatus>,
  today: string,
): { events: MemberPlannerEvent[]; lineup: MemberPlannerEvent[] } {
  const order = (a: PlannerEventRow, b: PlannerEventRow) =>
    a.startDate.localeCompare(b.startDate) || a.sortOrder - b.sortOrder || a.title.localeCompare(b.title);

  const toMember = (r: PlannerEventRow, children: MemberPlannerEvent[]): MemberPlannerEvent => {
    const status = memberEventStatus(r, memberBatchId, requests.get(r.id) ?? null);
    const { includedBatchIds: _i, allowAddon: _a, parentId: _p, ...rest } = r;
    return {
      ...rest,
      status,
      canRequest: (status === 'addon' || status === 'declined') && children.length === 0,
      daysUntil: daysBetween(today, r.startDate),
      ongoing: r.startDate <= today && today <= r.endDate,
      children,
      forYouCount: children.filter((c) => c.status === 'included' || c.status === 'confirmed').length,
    };
  };

  const byParent = new Map<string, PlannerEventRow[]>();
  for (const r of rows) {
    if (!r.parentId) continue;
    const list = byParent.get(r.parentId) ?? [];
    list.push(r);
    byParent.set(r.parentId, list);
  }

  const events: MemberPlannerEvent[] = [];
  for (const r of rows.filter((x) => !x.parentId && x.endDate >= today).sort(order)) {
    const children = (byParent.get(r.id) ?? [])
      .sort(order)
      .map((c) => toMember(c, []))
      .filter((c) => c.status !== 'hidden');
    const ev = toMember(r, children);
    // A bundle shows if any event inside it is visible to this member.
    if (ev.status === 'hidden' && children.length === 0) continue;
    if (ev.status === 'hidden') ev.status = children.some((c) => c.status === 'included') ? 'included' : 'addon';
    events.push(ev);
  }

  const engaged = (s: MemberEventStatus) => s === 'included' || s === 'confirmed' || s === 'pending';
  const lineup = events.filter((e) => engaged(e.status) || e.children.some((c) => engaged(c.status)));
  return { events, lineup };
}

export type PlannerInputResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: string };

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
};

/** Validate an admin create/update body. `partial` for updates (only given fields). */
export function parsePlannerEventInput(body: unknown, partial: boolean): PlannerInputResult {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const has = (k: string) => Object.prototype.hasOwnProperty.call(b, k);

  if (!partial || has('title')) {
    const title = str(b.title, 200);
    if (!title) return { ok: false, error: 'Title is required' };
    out.title = title;
  }
  for (const [k, max] of [['description', 5000], ['audienceNote', 1000], ['tagLabel', 60], ['city', 120]] as const) {
    if (has(k)) out[k] = str(b[k], max);
  }
  if (has('coverImageUrl')) {
    const u = str(b.coverImageUrl, 2048);
    if (u && !/^https:\/\//i.test(u)) return { ok: false, error: 'Cover image must be an https URL' };
    out.coverImageUrl = u;
  }
  if (!partial || has('startDate')) {
    if (!isIsoDate(b.startDate)) return { ok: false, error: 'Start date must be YYYY-MM-DD' };
    out.startDate = b.startDate;
  }
  if (!partial || has('endDate') || has('startDate')) {
    const end = b.endDate === undefined || b.endDate === null || b.endDate === '' ? (b.startDate ?? null) : b.endDate;
    if (end !== null || !partial) {
      if (!isIsoDate(end)) return { ok: false, error: 'End date must be YYYY-MM-DD' };
      if (typeof out.startDate === 'string' && end < out.startDate) return { ok: false, error: 'End date is before the start date' };
      out.endDate = end;
    }
  }
  if (has('includedBatchIds')) {
    const v = b.includedBatchIds;
    if (v === null) out.includedBatchIds = null;
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))) out.includedBatchIds = [...new Set(v as string[])];
    else return { ok: false, error: 'includedBatchIds must be null or a list of batch ids' };
  }
  for (const k of ['allowAddon', 'isPublished'] as const) {
    if (has(k)) {
      if (typeof b[k] !== 'boolean') return { ok: false, error: `${k} must be true or false` };
      out[k] = b[k];
    }
  }
  if (has('sortOrder')) {
    const n = Number(b.sortOrder);
    if (!Number.isInteger(n)) return { ok: false, error: 'sortOrder must be a whole number' };
    out.sortOrder = n;
  }
  if (has('parentId')) {
    const p = b.parentId;
    if (p !== null && !(typeof p === 'string' && /^[0-9a-f-]{36}$/i.test(p))) return { ok: false, error: 'parentId must be an event id' };
    out.parentId = p;
  }
  return { ok: true, value: out };
}
