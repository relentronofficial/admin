import { describe, expect, it } from 'vitest';
import { computeMemberHealth, type HealthInput } from './memberHealth.js';

const base: HealthInput = {
  daysSinceActive: 0, activeDaysLast14: 12, daysSinceLesson: 1, enrolled: true,
  rejectedTasks30d: 0, staleOpenTickets: 0, noShows60d: 0, avgCoursePercent: 60,
};

describe('computeMemberHealth', () => {
  it('an active member is on track with no reasons', () => {
    expect(computeMemberHealth(base)).toEqual({ level: 'on_track', score: 86, reasons: [] });
  });

  it('two weeks away is at risk, with the reason first', () => {
    const r = computeMemberHealth({ ...base, daysSinceActive: 15, activeDaysLast14: 0, daysSinceLesson: 20, avgCoursePercent: 10 });
    expect(r.level).toBe('at_risk');
    expect(r.reasons[0]).toBe('Not active for 15 days');
    expect(r.reasons.length).toBeLessThanOrEqual(3);
  });

  it('smaller problems give needs attention', () => {
    const r = computeMemberHealth({ ...base, staleOpenTickets: 1, rejectedTasks30d: 2 });
    expect(r.level).toBe('needs_attention');
    expect(r.reasons).toEqual(['2 tasks sent back in 30 days', '1 ticket open for over 3 days']);
  });

  it('never active and not enrolled', () => {
    const r = computeMemberHealth({ ...base, daysSinceActive: null, activeDaysLast14: 0, enrolled: false, daysSinceLesson: null });
    expect(r).toMatchObject({ level: 'at_risk', reasons: ['Never active on the app'] });
  });

  it('a new member is scored over the days since joining', () => {
    expect(computeMemberHealth({ ...base, activeDaysLast14: 2, daysSinceJoined: 1 })).toMatchObject({ level: 'on_track', score: 100, reasons: [] });
  });

  it('a low score always comes with a reason', () => {
    const r = computeMemberHealth({ ...base, daysSinceActive: 1, activeDaysLast14: 2, daysSinceJoined: 60 });
    expect(r.level).toBe('at_risk');
    expect(r.reasons).toEqual(['Active on only 2 of the last 14 days']);
  });
});
