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
  // v2: seats, waitlist, request deadline, paid add-ons, check-in points, venue, replay.
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS start_time TEXT`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS capacity INT`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS request_deadline DATE`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS price_inr NUMERIC(10,2)`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS points INT NOT NULL DEFAULT 0`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS venue_address TEXT`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS map_url TEXT`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS recording_url TEXT`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS photo_urls JSONB`,
  `ALTER TABLE planner_events ADD COLUMN IF NOT EXISTS check_in_code TEXT`,
  `ALTER TABLE planner_event_requests ADD COLUMN IF NOT EXISTS hold_until TIMESTAMPTZ`,
  `ALTER TABLE planner_event_requests ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT`,
  `ALTER TABLE planner_event_requests ADD COLUMN IF NOT EXISTS amount_paise INT`,
  `ALTER TABLE planner_event_requests ADD COLUMN IF NOT EXISTS payment_id TEXT`,
  `ALTER TABLE planner_event_requests ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_planner_requests_order ON planner_event_requests (razorpay_order_id) WHERE razorpay_order_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS planner_attendance (
     event_id      UUID NOT NULL REFERENCES planner_events(id) ON DELETE CASCADE,
     member_id     UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
     method        TEXT NOT NULL DEFAULT 'qr',
     marked_by     UUID,
     points        INT NOT NULL DEFAULT 0,
     checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (event_id, member_id)
   )`,
  `CREATE TABLE IF NOT EXISTS planner_reminders (
     event_id   UUID NOT NULL REFERENCES planner_events(id) ON DELETE CASCADE,
     member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
     kind       TEXT NOT NULL,
     sent_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (event_id, member_id, kind)
   )`,
];

/** A paid add-on seat is held this long while the member pays. */
export const PAY_HOLD_MINUTES = 30;
/** A seat offered to the next waitlisted member is held this long. */
export const OFFER_HOLD_HOURS = 24;
/** Default start time (IST) for reminders when an event has none. */
export const DEFAULT_START_TIME = '09:00';
/** Past events stay on the member's calendar (with replay/photos) this many days. */
export const PAST_EVENT_DAYS = 180;

export type RequestStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'waitlisted' | 'awaiting_payment' | 'offered';
export const REQUEST_STATUSES: readonly RequestStatus[] = ['pending', 'confirmed', 'declined', 'cancelled', 'waitlisted', 'awaiting_payment', 'offered'];
/** Request states that keep the member "in" the event's queue (not a final answer). */
export const OPEN_REQUEST_STATUSES: readonly RequestStatus[] = ['pending', 'waitlisted', 'awaiting_payment', 'offered'];

/** What the member sees on an event. */
export type MemberEventStatus =
  | 'included' | 'confirmed' | 'pending' | 'declined' | 'addon' | 'hidden'
  | 'waitlisted' | 'awaiting_payment' | 'offered';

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
  startTime?: string | null;       // HH:MM, IST
  capacity?: number | null;        // add-on seats; null = unlimited
  requestDeadline?: string | null; // YYYY-MM-DD, last day to request
  priceInr?: number | null;        // null/0 = free add-on
  points?: number;                 // coins awarded on check-in
  venueAddress?: string | null;
  mapUrl?: string | null;
  recordingUrl?: string | null;
  photoUrls?: string[] | null;
}

export interface MemberPlannerEvent extends Omit<PlannerEventRow, 'includedBatchIds' | 'allowAddon' | 'parentId'> {
  status: MemberEventStatus;
  canRequest: boolean;
  daysUntil: number;
  ongoing: boolean;
  children: MemberPlannerEvent[];
  /** Children included/confirmed for this member, of the visible children. */
  forYouCount: number;
  /** Add-on seats left; null = no limit. */
  seatsLeft: number | null;
  /** Past the request deadline (or already started): no new requests. */
  requestsClosed: boolean;
  /** A request now would join the waitlist. */
  full: boolean;
  /** The member has a seat to pay for (held or offered). */
  canPay: boolean;
  /** Can withdraw their open request. */
  canWithdraw: boolean;
  attended: boolean;
}

export interface PlannerExtras {
  /** eventId → seats taken (confirmed + live holds). */
  seatsTaken?: Map<string, number>;
  /** Event ids the member checked in to. */
  attended?: Set<string>;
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
  if (request === 'confirmed' || request === 'pending' || request === 'waitlisted' || request === 'awaiting_payment' || request === 'offered') return request;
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
export function seatsLeft(capacity: number | null | undefined, taken: number): number | null {
  if (capacity === null || capacity === undefined) return null;
  return Math.max(0, capacity - taken);
}

/** Requests close after the deadline day, or once the event has started. */
export function requestsClosed(ev: Pick<PlannerEventRow, 'requestDeadline' | 'startDate'>, today: string): boolean {
  if (ev.requestDeadline && today > ev.requestDeadline) return true;
  return today >= ev.startDate;
}

export const isPaid = (priceInr: number | null | undefined): boolean => typeof priceInr === 'number' && priceInr > 0;

/**
 * Where a new add-on request goes: full → waitlist; free → admin review (pending);
 * paid → a held seat waiting for payment.
 */
export function newRequestStatus(ev: Pick<PlannerEventRow, 'capacity' | 'priceInr'>, taken: number): 'pending' | 'waitlisted' | 'awaiting_payment' {
  const left = seatsLeft(ev.capacity, taken);
  if (left !== null && left <= 0) return 'waitlisted';
  return isPaid(ev.priceInr) ? 'awaiting_payment' : 'pending';
}

/** How many waitlisted members can move up, and to what state. */
export function waitlistPromotion(
  ev: Pick<PlannerEventRow, 'capacity' | 'priceInr'>,
  taken: number,
  waiting: number,
): { count: number; to: 'pending' | 'offered' } {
  const left = seatsLeft(ev.capacity, taken);
  const count = left === null ? waiting : Math.min(left, waiting);
  return { count: Math.max(0, count), to: isPaid(ev.priceInr) ? 'offered' : 'pending' };
}

/** Event start as an instant: its date at its start time (or 09:00) in IST. */
export function eventStartInstant(startDate: string, startTime: string | null | undefined): Date {
  const t = startTime && /^\d{2}:\d{2}$/.test(startTime) ? startTime : DEFAULT_START_TIME;
  return new Date(Date.parse(`${startDate}T${t}:00+05:30`));
}

export type ReminderKind = '1d' | '1h';

/** Reminder kinds due now: '1d' in the 24 h before the start, '1h' in the last hour (only when a start time is set). */
export function remindersDue(startDate: string, startTime: string | null | undefined, now: Date): ReminderKind[] {
  const start = eventStartInstant(startDate, startTime).getTime();
  const t = now.getTime();
  if (t >= start) return [];
  const due: ReminderKind[] = [];
  if (startTime && t >= start - 3_600_000) due.push('1h');
  else if (t >= start - 86_400_000) due.push('1d');
  return due;
}

export function reminderText(kind: ReminderKind, title: string, startDate: string, startTime: string | null | undefined, city: string | null): string {
  const when = kind === '1h' ? `starts in about an hour${startTime ? ` (${startTime})` : ''}` : `is tomorrow${startTime ? ` at ${startTime}` : ''}`;
  return `Reminder: ${title} ${when}${city ? ` in ${city}` : ''}. Open your TBT calendar for details.`;
}

/** Check-in is open on the event's days (IST). */
export function canCheckIn(ev: Pick<PlannerEventRow, 'startDate' | 'endDate'>, today: string): boolean {
  return ev.startDate <= today && today <= ev.endDate;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** A short check-in code from random bytes (no I/O here: the caller passes the bytes). */
export function checkInCodeFrom(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < 8; i++) out += CODE_CHARS[bytes[i % bytes.length] % CODE_CHARS.length];
  return out;
}

/** RFC 5545 calendar file for one event (all-day, or timed when a start time is set). */
export function eventIcs(ev: Pick<PlannerEventRow, 'id' | 'title' | 'startDate' | 'endDate' | 'city' | 'description' | 'venueAddress' | 'startTime'>, url: string, stamp: Date): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const ymd = (d: string) => d.replace(/-/g, '');
  const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TBT//Calendar//EN', 'BEGIN:VEVENT', `UID:${ev.id}@tbt`, `DTSTAMP:${utc(stamp)}`];
  if (ev.startTime) {
    const start = eventStartInstant(ev.startDate, ev.startTime);
    const end = ev.endDate === ev.startDate ? new Date(start.getTime() + 2 * 3_600_000) : eventStartInstant(ev.endDate, '18:00');
    lines.push(`DTSTART:${utc(start)}`, `DTEND:${utc(end)}`);
  } else {
    const end = new Date(Date.parse(`${ev.endDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    lines.push(`DTSTART;VALUE=DATE:${ymd(ev.startDate)}`, `DTEND;VALUE=DATE:${ymd(end)}`);
  }
  lines.push(`SUMMARY:${esc(ev.title)}`);
  const place = [ev.venueAddress, ev.city].filter(Boolean).join(', ');
  if (place) lines.push(`LOCATION:${esc(place)}`);
  lines.push(`DESCRIPTION:${esc(`${ev.description ? `${ev.description}\n\n` : ''}${url}`)}`, `URL:${url}`, 'END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function buildMemberPlanner(
  rows: PlannerEventRow[],
  memberBatchId: string | null,
  requests: Map<string, RequestStatus>,
  today: string,
  extras: PlannerExtras = {},
): { events: MemberPlannerEvent[]; lineup: MemberPlannerEvent[]; past: MemberPlannerEvent[] } {
  const order = (a: PlannerEventRow, b: PlannerEventRow) =>
    a.startDate.localeCompare(b.startDate) || a.sortOrder - b.sortOrder || a.title.localeCompare(b.title);

  const toMember = (r: PlannerEventRow, children: MemberPlannerEvent[]): MemberPlannerEvent => {
    const status = memberEventStatus(r, memberBatchId, requests.get(r.id) ?? null);
    const { includedBatchIds: _i, allowAddon: _a, parentId: _p, ...rest } = r;
    const left = seatsLeft(r.capacity, extras.seatsTaken?.get(r.id) ?? 0);
    const closed = requestsClosed(r, today);
    return {
      ...rest,
      status,
      seatsLeft: left,
      requestsClosed: closed,
      full: left !== null && left <= 0,
      canPay: (status === 'awaiting_payment' || status === 'offered') && isPaid(r.priceInr) && r.endDate >= today,
      canWithdraw: status === 'pending' || status === 'waitlisted' || status === 'awaiting_payment' || status === 'offered',
      attended: extras.attended?.has(r.id) ?? false,
      canRequest: (status === 'addon' || status === 'declined') && children.length === 0 && !closed,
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

  const build = (r: PlannerEventRow): MemberPlannerEvent | null => {
    const children = (byParent.get(r.id) ?? [])
      .sort(order)
      .map((c) => toMember(c, []))
      .filter((c) => c.status !== 'hidden');
    const ev = toMember(r, children);
    // A bundle shows if any event inside it is visible to this member.
    if (ev.status === 'hidden' && children.length === 0) return null;
    if (ev.status === 'hidden') ev.status = children.some((c) => c.status === 'included') ? 'included' : 'addon';
    return ev;
  };

  const events: MemberPlannerEvent[] = [];
  for (const r of rows.filter((x) => !x.parentId && x.endDate >= today).sort(order)) {
    const ev = build(r);
    if (ev) events.push(ev);
  }

  const engaged = (s: MemberEventStatus) =>
    s === 'included' || s === 'confirmed' || s === 'pending' || s === 'waitlisted' || s === 'awaiting_payment' || s === 'offered';
  const lineup = events.filter((e) => engaged(e.status) || e.children.some((c) => engaged(c.status)));

  // Past events the member was part of (included / confirmed), newest first, for replays and photos.
  const inIt = (s: MemberEventStatus) => s === 'included' || s === 'confirmed';
  const pastFrom = new Date(Date.parse(`${today}T00:00:00Z`) - PAST_EVENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const past: MemberPlannerEvent[] = [];
  for (const r of rows.filter((x) => !x.parentId && x.endDate < today && x.endDate >= pastFrom).sort((a, b) => order(b, a))) {
    const ev = build(r);
    if (ev && (inIt(ev.status) || ev.children.some((c) => inIt(c.status)))) past.push(ev);
  }
  return { events, lineup, past };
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
  if (has('startTime')) {
    const t = b.startTime;
    if (t === null || t === '') out.startTime = null;
    else if (typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) out.startTime = t;
    else return { ok: false, error: 'Start time must be HH:MM' };
  }
  if (has('capacity')) {
    const c = b.capacity;
    if (c === null || c === '') out.capacity = null;
    else if (Number.isInteger(Number(c)) && Number(c) >= 0 && Number(c) <= 100000) out.capacity = Number(c);
    else return { ok: false, error: 'Seats must be a whole number' };
  }
  if (has('requestDeadline')) {
    const d = b.requestDeadline;
    if (d === null || d === '') out.requestDeadline = null;
    else if (isIsoDate(d)) out.requestDeadline = d;
    else return { ok: false, error: 'Request deadline must be YYYY-MM-DD' };
  }
  if (has('priceInr')) {
    const p = b.priceInr;
    if (p === null || p === '' || Number(p) === 0) out.priceInr = null;
    else if (Number.isFinite(Number(p)) && Number(p) >= 1 && Number(p) <= 500000) out.priceInr = Math.round(Number(p) * 100) / 100;
    else return { ok: false, error: 'Price must be between ₹1 and ₹5,00,000' };
  }
  if (has('points')) {
    const n = Number(b.points ?? 0);
    if (!Number.isInteger(n) || n < 0 || n > 10000) return { ok: false, error: 'Points must be a whole number from 0 to 10000' };
    out.points = n;
  }
  for (const [k, max] of [['venueAddress', 500]] as const) {
    if (has(k)) out[k] = str(b[k], max);
  }
  for (const k of ['mapUrl', 'recordingUrl'] as const) {
    if (has(k)) {
      const u = str(b[k], 2048);
      if (u && !/^https:\/\//i.test(u)) return { ok: false, error: `${k === 'mapUrl' ? 'Map link' : 'Recording link'} must be an https URL` };
      out[k] = u;
    }
  }
  if (has('photoUrls')) {
    const v = b.photoUrls;
    if (v === null) out.photoUrls = null;
    else if (Array.isArray(v) && v.length <= 30 && v.every((x) => typeof x === 'string' && /^https:\/\//i.test(x) && x.length <= 2048)) out.photoUrls = v;
    else return { ok: false, error: 'Photos must be up to 30 https image links' };
  }
  if (has('parentId')) {
    const p = b.parentId;
    if (p !== null && !(typeof p === 'string' && /^[0-9a-f-]{36}$/i.test(p))) return { ok: false, error: 'parentId must be an event id' };
    out.parentId = p;
  }
  return { ok: true, value: out };
}
