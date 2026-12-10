import { describe, it, expect } from 'vitest';
import {
  buildMemberPlanner, daysBetween, istToday, isIncluded, memberEventStatus, parsePlannerEventInput,
  canCheckIn, checkInCodeFrom, eventIcs, eventStartInstant, newRequestStatus, reminderText, remindersDue,
  requestsClosed, seatsLeft, waitlistPromotion,
  type PlannerEventRow, type RequestStatus,
} from './plannerLogic';

const B1 = '11111111-1111-1111-1111-111111111111';
const B2 = '22222222-2222-2222-2222-222222222222';

const row = (p: Partial<PlannerEventRow> & { id: string }): PlannerEventRow => ({
  parentId: null, title: p.id, description: null, audienceNote: null, tagLabel: null, city: 'Chennai',
  coverImageUrl: null, startDate: '2026-12-16', endDate: '2026-12-19', includedBatchIds: null,
  allowAddon: true, sortOrder: 0, ...p,
});

describe('isIncluded / memberEventStatus', () => {
  it('null includes everyone, [] nobody, a list only those batches', () => {
    expect(isIncluded(null, null)).toBe(true);
    expect(isIncluded([], B1)).toBe(false);
    expect(isIncluded([B1], B1)).toBe(true);
    expect(isIncluded([B1], B2)).toBe(false);
    expect(isIncluded([B1], null)).toBe(false);
  });

  it('included wins over any request; otherwise the request decides', () => {
    expect(memberEventStatus({ includedBatchIds: null, allowAddon: false }, null, 'declined')).toBe('included');
    expect(memberEventStatus({ includedBatchIds: [], allowAddon: true }, B1, null)).toBe('addon');
    expect(memberEventStatus({ includedBatchIds: [], allowAddon: true }, B1, 'pending')).toBe('pending');
    expect(memberEventStatus({ includedBatchIds: [], allowAddon: true }, B1, 'confirmed')).toBe('confirmed');
    expect(memberEventStatus({ includedBatchIds: [], allowAddon: true }, B1, 'declined')).toBe('declined');
    expect(memberEventStatus({ includedBatchIds: [], allowAddon: true }, B1, 'cancelled')).toBe('addon');
  });

  it('hides an event the member is not in and cannot request, unless already confirmed', () => {
    expect(memberEventStatus({ includedBatchIds: [B2], allowAddon: false }, B1, null)).toBe('hidden');
    expect(memberEventStatus({ includedBatchIds: [B2], allowAddon: false }, B1, 'confirmed')).toBe('confirmed');
  });
});

describe('dates', () => {
  it('counts calendar days', () => {
    expect(daysBetween('2026-12-03', '2026-12-16')).toBe(13);
    expect(daysBetween('2026-12-31', '2027-01-20')).toBe(20);
    expect(daysBetween('2026-12-16', '2026-12-10')).toBe(-6);
  });
  it('uses the IST date', () => {
    expect(istToday(new Date('2026-12-09T19:00:00Z'))).toBe('2026-12-10');
    expect(istToday(new Date('2026-12-09T18:00:00Z'))).toBe('2026-12-09');
  });
});

describe('buildMemberPlanner', () => {
  const today = '2026-12-03';

  it('lists upcoming top-level events in date order, skips ended ones, nests children', () => {
    const rows = [
      row({ id: 'jan', startDate: '2027-01-20', endDate: '2027-01-22', includedBatchIds: [] }),
      row({ id: 'past', startDate: '2026-11-01', endDate: '2026-11-02' }),
      row({ id: 'dec', startDate: '2026-12-16', endDate: '2026-12-19' }),
      row({ id: 'dec-a', parentId: 'dec', includedBatchIds: [B1] }),
      row({ id: 'dec-b', parentId: 'dec', includedBatchIds: [] }),
    ];
    const { events, lineup } = buildMemberPlanner(rows, B1, new Map(), today);
    expect(events.map((e) => e.id)).toEqual(['dec', 'jan']);
    expect(events[0].children.map((c) => [c.id, c.status])).toEqual([['dec-a', 'included'], ['dec-b', 'addon']]);
    expect(events[0].forYouCount).toBe(1);
    expect(events[0].daysUntil).toBe(13);
    expect(events[0].canRequest).toBe(false);
    expect(events[1]).toMatchObject({ status: 'addon', canRequest: true });
    expect(lineup.map((e) => e.id)).toEqual(['dec']);
  });

  it('keeps an ongoing event and puts requested events in the line-up', () => {
    const rows = [
      row({ id: 'now', startDate: '2026-12-01', endDate: '2026-12-05', includedBatchIds: [] }),
      row({ id: 'later', startDate: '2027-02-04', endDate: '2027-02-06', includedBatchIds: [] }),
    ];
    const reqs = new Map<string, RequestStatus>([['later', 'pending']]);
    const { events, lineup } = buildMemberPlanner(rows, B1, reqs, today);
    expect(events[0]).toMatchObject({ id: 'now', ongoing: true });
    expect(lineup.map((e) => [e.id, e.status])).toEqual([['later', 'pending']]);
  });

  it('drops events hidden from the member, but keeps a bundle with a visible child', () => {
    const rows = [
      row({ id: 'secret', includedBatchIds: [B2], allowAddon: false }),
      row({ id: 'bundle', includedBatchIds: [B2], allowAddon: false }),
      row({ id: 'bundle-x', parentId: 'bundle', includedBatchIds: [B1] }),
      row({ id: 'bundle-y', parentId: 'bundle', includedBatchIds: [B2], allowAddon: false }),
    ];
    const { events } = buildMemberPlanner(rows, B1, new Map(), today);
    expect(events.map((e) => [e.id, e.status])).toEqual([['bundle', 'included']]);
    expect(events[0].children.map((c) => c.id)).toEqual(['bundle-x']);
  });
});

describe('parsePlannerEventInput', () => {
  it('needs a title and valid dates; end defaults to start', () => {
    expect(parsePlannerEventInput({ startDate: '2026-12-16' }, false)).toMatchObject({ ok: false });
    expect(parsePlannerEventInput({ title: 'X', startDate: '16-12-2026' }, false)).toMatchObject({ ok: false });
    expect(parsePlannerEventInput({ title: 'X', startDate: '2026-12-16', endDate: '2026-12-10' }, false)).toMatchObject({ ok: false });
    const r = parsePlannerEventInput({ title: ' Mega ', startDate: '2026-12-16' }, false);
    expect(r).toEqual({ ok: true, value: { title: 'Mega', startDate: '2026-12-16', endDate: '2026-12-16' } });
  });

  it('checks the cover URL, batch ids and flags', () => {
    const base = { title: 'X', startDate: '2026-12-16' };
    expect(parsePlannerEventInput({ ...base, coverImageUrl: 'http://a.com/x.png' }, false).ok).toBe(false);
    expect(parsePlannerEventInput({ ...base, includedBatchIds: ['nope'] }, false).ok).toBe(false);
    expect(parsePlannerEventInput({ ...base, allowAddon: 'yes' }, false).ok).toBe(false);
    const r = parsePlannerEventInput({ ...base, includedBatchIds: [B1, B1], allowAddon: false, coverImageUrl: 'https://cdn/x.webp' }, false);
    expect(r).toMatchObject({ ok: true, value: { includedBatchIds: [B1], allowAddon: false, coverImageUrl: 'https://cdn/x.webp' } });
  });
});

describe('seats, waitlist and payment', () => {
  it('counts seats left; null capacity means no limit', () => {
    expect(seatsLeft(null, 50)).toBeNull();
    expect(seatsLeft(10, 4)).toBe(6);
    expect(seatsLeft(3, 5)).toBe(0);
  });
  it('sends a new request to review, payment or the waitlist', () => {
    expect(newRequestStatus({ capacity: null, priceInr: null }, 99)).toBe('pending');
    expect(newRequestStatus({ capacity: 5, priceInr: null }, 5)).toBe('waitlisted');
    expect(newRequestStatus({ capacity: 5, priceInr: 1500 }, 4)).toBe('awaiting_payment');
    expect(newRequestStatus({ capacity: 5, priceInr: 1500 }, 5)).toBe('waitlisted');
  });
  it('moves up only as many waitlisted members as there are seats', () => {
    expect(waitlistPromotion({ capacity: 5, priceInr: null }, 3, 10)).toEqual({ count: 2, to: 'pending' });
    expect(waitlistPromotion({ capacity: 5, priceInr: 999 }, 5, 10)).toEqual({ count: 0, to: 'offered' });
    expect(waitlistPromotion({ capacity: null, priceInr: 999 }, 5, 4)).toEqual({ count: 4, to: 'offered' });
  });
  it('closes requests after the deadline and once the event starts', () => {
    expect(requestsClosed({ requestDeadline: '2026-12-10', startDate: '2026-12-16' }, '2026-12-10')).toBe(false);
    expect(requestsClosed({ requestDeadline: '2026-12-10', startDate: '2026-12-16' }, '2026-12-11')).toBe(true);
    expect(requestsClosed({ requestDeadline: null, startDate: '2026-12-16' }, '2026-12-16')).toBe(true);
  });
  it('shows seats, full, pay and withdraw states on the member calendar', () => {
    const rows = [
      row({ id: 'paid', includedBatchIds: [], capacity: 2, priceInr: 1000 }),
      row({ id: 'full', includedBatchIds: [], capacity: 1 }),
    ];
    const reqs = new Map<string, RequestStatus>([['paid', 'offered']]);
    const { events, lineup } = buildMemberPlanner(rows, B1, reqs, '2026-12-03', { seatsTaken: new Map([['paid', 1], ['full', 1]]) });
    const paid = events.find((e) => e.id === 'paid')!;
    expect(paid).toMatchObject({ status: 'offered', seatsLeft: 1, canPay: true, canWithdraw: true, canRequest: false });
    expect(events.find((e) => e.id === 'full')).toMatchObject({ status: 'addon', full: true, canRequest: true });
    expect(lineup.map((e) => e.id)).toEqual(['paid']);
  });
  it('lists recent past events the member was part of, newest first', () => {
    const rows = [
      row({ id: 'old', startDate: '2026-01-01', endDate: '2026-01-02' }),
      row({ id: 'p1', startDate: '2026-10-01', endDate: '2026-10-02', recordingUrl: 'https://x/y' }),
      row({ id: 'p2', startDate: '2026-11-01', endDate: '2026-11-02' }),
      row({ id: 'notmine', startDate: '2026-11-05', endDate: '2026-11-05', includedBatchIds: [] }),
    ];
    const { past } = buildMemberPlanner(rows, B1, new Map(), '2026-12-03', { attended: new Set(['p1']) });
    expect(past.map((e) => e.id)).toEqual(['p2', 'p1']);
    expect(past[1].attended).toBe(true);
  });
});

describe('reminders, check-in and calendar file', () => {
  it('uses 09:00 IST when no start time is set', () => {
    expect(eventStartInstant('2026-12-16', null).toISOString()).toBe('2026-12-16T03:30:00.000Z');
    expect(eventStartInstant('2026-12-16', '18:30').toISOString()).toBe('2026-12-16T13:00:00.000Z');
  });
  it('is due a day before, then an hour before when timed', () => {
    const at = (iso: string) => new Date(iso);
    expect(remindersDue('2026-12-16', '10:00', at('2026-12-14T04:00:00Z'))).toEqual([]);
    expect(remindersDue('2026-12-16', '10:00', at('2026-12-15T05:00:00Z'))).toEqual(['1d']);
    expect(remindersDue('2026-12-16', '10:00', at('2026-12-16T04:00:00Z'))).toEqual(['1h']);
    expect(remindersDue('2026-12-16', null, at('2026-12-16T03:00:00Z'))).toEqual(['1d']);
    expect(remindersDue('2026-12-16', '10:00', at('2026-12-16T05:00:00Z'))).toEqual([]);
  });
  it('writes a readable reminder', () => {
    expect(reminderText('1d', 'Leadership', '2026-12-16', '10:00', 'Chennai')).toBe('Reminder: Leadership is tomorrow at 10:00 in Chennai. Open your TBT calendar for details.');
  });
  it('allows check-in only on the event days', () => {
    expect(canCheckIn({ startDate: '2026-12-16', endDate: '2026-12-19' }, '2026-12-15')).toBe(false);
    expect(canCheckIn({ startDate: '2026-12-16', endDate: '2026-12-19' }, '2026-12-19')).toBe(true);
  });
  it('makes 8-character check-in codes without look-alike letters', () => {
    const code = checkInCodeFrom(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });
  it('builds an all-day .ics with escaped text', () => {
    const ics = eventIcs({ id: 'e1', title: 'Meet, greet; learn', startDate: '2026-12-16', endDate: '2026-12-19', city: 'Chennai', description: null, venueAddress: null, startTime: null }, 'https://app/calendar?event=e1', new Date('2026-12-01T00:00:00Z'));
    expect(ics).toContain('DTSTART;VALUE=DATE:20261216');
    expect(ics).toContain('DTEND;VALUE=DATE:20261220');
    expect(ics).toContain('SUMMARY:Meet\\, greet\\; learn');
  });
  it('parses the new admin fields', () => {
    const r = parsePlannerEventInput({ title: 'x', startDate: '2026-12-16', startTime: '18:30', capacity: '40', priceInr: '1499', points: 50, requestDeadline: '2026-12-10', mapUrl: 'https://maps.google.com/?q=x' }, false);
    expect(r).toMatchObject({ ok: true, value: { startTime: '18:30', capacity: 40, priceInr: 1499, points: 50, requestDeadline: '2026-12-10' } });
    expect(parsePlannerEventInput({ title: 'x', startDate: '2026-12-16', startTime: '25:00' }, false).ok).toBe(false);
    expect(parsePlannerEventInput({ title: 'x', startDate: '2026-12-16', priceInr: 0 }, false)).toMatchObject({ ok: true, value: { priceInr: null } });
  });
});
