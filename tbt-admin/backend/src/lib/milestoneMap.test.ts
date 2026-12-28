import { describe, expect, it } from 'vitest';
import { mapWithConcurrency, memberCells, milestoneLevel, planMilestoneCount, summarizeMap, type MapMilestone } from './milestoneMap.js';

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
    expect(cells).toEqual([{ reached: true, reachedBy: 'activity' }, { reached: false, reachedBy: null }, { reached: true, reachedBy: 'revenue' }]);
  });
  it('matches built-in defaults (id null) by label', () => {
    expect(memberCells([{ id: null, label: 'Ads', kind: 'activity', threshold: null }], [st(null, 'ads', true)])[0].reached).toBe(true);
  });
  it('no graph → nothing reached', () => {
    expect(memberCells(M, null).every((c) => !c.reached)).toBe(true);
  });
});

describe('milestoneLevel', () => {
  it('is the highest reached position, 0 when none', () => {
    expect(milestoneLevel([{ reached: true, reachedBy: 'activity' }, { reached: false, reachedBy: null }, { reached: true, reachedBy: 'record' }])).toBe(3);
    expect(milestoneLevel([{ reached: true, reachedBy: 'activity' }, { reached: false, reachedBy: null }])).toBe(1);
    expect(milestoneLevel([{ reached: false, reachedBy: null }])).toBe(0);
    expect(milestoneLevel([])).toBe(0);
  });
});

describe('summarizeMap', () => {
  it('counts members per milestone and per level', () => {
    const y = { reached: true, reachedBy: 'activity' as const }, n = { reached: false, reachedBy: null };
    const s = summarizeMap(2, [{ cells: [y, n], level: 1 }, { cells: [y, y], level: 2 }, { cells: [n, n], level: 0 }]);
    expect(s.reachedPerMilestone).toEqual([2, 1]);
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
