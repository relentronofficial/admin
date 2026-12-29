import { describe, expect, it } from 'vitest';
import { mapWithConcurrency, memberCells, milestoneLevel, parseSkipReason, planCellStatus, planMilestoneCount, summarizeMap, type MapCell, type MapMilestone } from './milestoneMap.js';

const M: MapMilestone[] = [
  { id: 'a', label: 'Ads', kind: 'activity', threshold: null },
  { id: 'b', label: 'Website', kind: 'activity', threshold: null },
  { id: 'c', label: '1 lakh', kind: 'revenue', threshold: 100000 },
];
const st = (id: string | null, label: string, reached: boolean, reachedBy: any = reached ? 'activity' : null) =>
  ({ id, label, kind: 'activity', reached, threshold: null, reachedBy, reachedWeek: null, dayNumber: null } as any);

describe('memberCells', () => {
  it('matches by id, keeps milestone order and fills missing as not reached', () => {
    const cells = memberCells(M, [st('c', '1 lakh', true, 'revenue'), st('a', 'Ads', true)]);
    expect(cells).toEqual([
      { reached: true, reachedBy: 'activity', status: 'completed' },
      { reached: false, reachedBy: null, status: 'not_started' },
      { reached: true, reachedBy: 'revenue', status: 'completed' },
    ]);
  });
  it('matches built-in defaults (id null) by label', () => {
    expect(memberCells([{ id: null, label: 'Ads', kind: 'activity', threshold: null }], [st(null, 'ads', true)])[0].reached).toBe(true);
  });
  it('no graph → nothing reached', () => {
    expect(memberCells(M, null).every((c) => !c.reached && c.status === 'not_started')).toBe(true);
  });
  it('shows a mark only while the milestone is not reached, and the reason only for Skipped', () => {
    const mark = (status: any, reason: string | null = null) => ({ status, reason, by: 'Asha', at: null });
    const cells = memberCells(M, [st('a', 'Ads', true)], new Map([['a', mark('skipped', 'n/a')], ['b', mark('yet_to_start')], ['c', mark('skipped', 'Has a site')]]));
    expect(cells).toEqual([
      { reached: true, reachedBy: 'activity', status: 'completed' },
      { reached: false, reachedBy: null, status: 'yet_to_start' },
      { reached: false, reachedBy: null, status: 'skipped', skip: { reason: 'Has a site', voiceUrl: null, by: 'Asha', at: null } },
    ]);
  });
});

describe('milestoneLevel', () => {
  it('is the highest reached position, 0 when none', () => {
    const y = (by: any): MapCell => ({ reached: true, reachedBy: by, status: 'completed' });
    const n: MapCell = { reached: false, reachedBy: null, status: 'in_progress' };
    expect(milestoneLevel([y('activity'), n, y('record')])).toBe(3);
    expect(milestoneLevel([y('activity'), n])).toBe(1);
    expect(milestoneLevel([n])).toBe(0);
    expect(milestoneLevel([])).toBe(0);
  });
});

describe('summarizeMap', () => {
  it('counts members per milestone and per level', () => {
    const y: MapCell = { reached: true, reachedBy: 'activity', status: 'completed' };
    const n: MapCell = { reached: false, reachedBy: null, status: 'not_started' };
    const p: MapCell = { reached: false, reachedBy: null, status: 'in_progress' };
    const s = summarizeMap(2, [{ cells: [y, p], level: 1 }, { cells: [y, y], level: 2 }, { cells: [n, n], level: 0 }]);
    expect(s.reachedPerMilestone).toEqual([2, 1]);
    expect(s.inProgressPerMilestone).toEqual([0, 1]);
    expect(s.skippedPerMilestone).toEqual([0, 0]);
    expect(s.membersPerLevel).toEqual([1, 1, 1]);
  });
});

describe('planMilestoneCount', () => {
  const rows = [
    { id: '1', label: 'Ads', sortOrder: 0, isActive: true },
    { id: '2', label: 'Website', sortOrder: 1, isActive: true },
    { id: '3', label: 'Funnels', sortOrder: 2, isActive: false },
    { id: '4', label: 'Milestone 1', sortOrder: 3, isActive: true },
  ];
  it('disables trailing active milestones when lowering', () => {
    expect(planMilestoneCount(rows, 1)).toEqual({ enable: [], disable: ['2', '4'], create: [] });
  });
  it('no change at the current count', () => {
    expect(planMilestoneCount(rows, 3)).toEqual({ enable: [], disable: [], create: [] });
  });
  it('re-enables disabled milestones before creating, and never reuses a taken label', () => {
    expect(planMilestoneCount(rows, 6)).toEqual({ enable: ['3'], disable: [], create: ['Milestone 2', 'Milestone 3'] });
  });
  it('0 disables every active milestone', () => {
    expect(planMilestoneCount(rows, 0).disable).toEqual(['1', '2', '4']);
  });
});

describe('mapWithConcurrency', () => {
  it('keeps order and never exceeds the limit', async () => {
    let inFlight = 0, peak = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5 - n));
      inFlight--; return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBeLessThanOrEqual(2);
  });
  it('handles an empty list', async () => {
    expect(await mapWithConcurrency([], 4, async (x) => x)).toEqual([]);
  });
});

describe('planCellStatus', () => {
  const none = { reached: false, reachedBy: null };
  const rec = { reached: true, reachedBy: 'record' as const };
  it('Completed adds an admin record and clears In progress', () => {
    expect(planCellStatus(none, 'completed')).toEqual({ ok: true, record: 'add', progress: 'clear' });
  });
  it('Yet to start and Skipped are marks, like In progress', () => {
    for (const s of ['yet_to_start', 'skipped'] as const) expect(planCellStatus(rec, s)).toEqual({ ok: true, record: 'remove', progress: 'set' });
  });
  it('Skipped needs a reason of 1–500 characters', () => {
    for (const bad of [undefined, null, 5, '', '  \n ', 'x'.repeat(501)]) expect(parseSkipReason(bad).ok).toBe(false);
    expect(parseSkipReason('  Has a site ')).toEqual({ ok: true, reason: 'Has a site' });
    // A voice note can stand in for the text, but not for an over-long one.
    expect(parseSkipReason(' ', 'https://cdn/v.m4a')).toEqual({ ok: true, reason: null });
    expect(parseSkipReason('x'.repeat(501), 'https://cdn/v.m4a').ok).toBe(false);
  });
  it('In progress / Not started remove an admin record', () => {
    expect(planCellStatus(rec, 'in_progress')).toEqual({ ok: true, record: 'remove', progress: 'set' });
    expect(planCellStatus(rec, 'not_started')).toEqual({ ok: true, record: 'remove', progress: 'clear' });
    expect(planCellStatus(none, 'not_started')).toEqual({ ok: true, record: 'remove', progress: 'clear' });
  });
  it('never undoes a milestone reached by an approved task or reported revenue', () => {
    for (const by of ['activity', 'revenue'] as const) {
      expect(planCellStatus({ reached: true, reachedBy: by }, 'not_started').ok).toBe(false);
      expect(planCellStatus({ reached: true, reachedBy: by }, 'in_progress').ok).toBe(false);
      expect(planCellStatus({ reached: true, reachedBy: by }, 'completed')).toEqual({ ok: true, record: 'keep', progress: 'clear' });
    }
  });
});
