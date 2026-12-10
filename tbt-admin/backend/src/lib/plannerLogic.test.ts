import { describe, it, expect } from 'vitest';
import {
  buildMemberPlanner, daysBetween, istToday, isIncluded, memberEventStatus, parsePlannerEventInput,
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
