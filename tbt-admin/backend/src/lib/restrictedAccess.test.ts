import { describe, expect, it, vi } from 'vitest';
import {
  episodeSet, isSetLocked, loadSetLockedEpisodeIds, nextSetStatus, restrictionApplies, SET_PERIOD_DAYS,
} from './restrictedAccess.js';

const DAY = 24 * 60 * 60 * 1000;

describe('Restrict Access — video sets', () => {
  it('a chapter with no set, a bad set or no chapter is Set 1', () => {
    expect(episodeSet(null)).toBe(1);
    expect(episodeSet(undefined)).toBe(1);
    expect(episodeSet(0)).toBe(1);
    expect(episodeSet(-2)).toBe(1);
    expect(episodeSet(3)).toBe(3);
  });

  it('only applies to mentorship courses while the restriction is on', () => {
    expect(restrictionApplies(true, 'mentorship')).toBe(true);
    expect(restrictionApplies(true, null)).toBe(true);
    expect(restrictionApplies(true, 'mini_course')).toBe(false);
    expect(restrictionApplies(false, 'mentorship')).toBe(false);
    expect(restrictionApplies(null, 'mentorship')).toBe(false);
  });

  it('locks every set above the one the member has been given', () => {
    expect(isSetLocked(1, 1)).toBe(false);
    expect(isSetLocked(null, 1)).toBe(false);
    expect(isSetLocked(2, 1)).toBe(true);
    expect(isSetLocked(2, null)).toBe(true);
    expect(isSetLocked(2, 2)).toBe(false);
    expect(isSetLocked(3, 2)).toBe(true);
  });
});

describe('Restrict Access — next set status', () => {
  const now = new Date('2026-12-09T10:00:00Z');

  it('is ready once a month has passed since the current set opened', () => {
    const s = nextSetStatus({ unlockedSet: 1, totalSets: 3, since: new Date(now.getTime() - SET_PERIOD_DAYS * DAY), now });
    expect(s).toMatchObject({ hasMore: true, nextSet: 2, readyForNext: true, daysUntilNext: 0 });
  });

  it('counts the days left before then', () => {
    const s = nextSetStatus({ unlockedSet: 2, totalSets: 3, since: new Date(now.getTime() - 10 * DAY), now });
    expect(s).toMatchObject({ readyForNext: false, daysUntilNext: SET_PERIOD_DAYS - 10, nextSet: 3 });
  });

  it('has nothing more to unlock on the last set', () => {
    const s = nextSetStatus({ unlockedSet: 3, totalSets: 3, since: new Date(now.getTime() - 90 * DAY), now });
    expect(s).toMatchObject({ hasMore: false, nextSet: null, readyForNext: false, daysUntilNext: 0 });
  });

  it('a course with one set never has a next set', () => {
    expect(nextSetStatus({ unlockedSet: 1, totalSets: 1, since: now, now }).hasMore).toBe(false);
  });
});

describe('loadSetLockedEpisodeIds', () => {
  it('returns no locks without querying episodes when the restriction is off', async () => {
    const db = { $queryRawUnsafe: vi.fn(async () => [{ enabled: false, course_type: 'mentorship', unlocked_set: null }]) };
    expect((await loadSetLockedEpisodeIds(db, 'm', 'c')).size).toBe(0);
    expect(db.$queryRawUnsafe).toHaveBeenCalledTimes(1);
  });

  it('locks the episodes in sets the member has not been given', async () => {
    const db = {
      $queryRawUnsafe: vi.fn()
        .mockResolvedValueOnce([{ enabled: true, course_type: 'mentorship', unlocked_set: 2 }])
        .mockResolvedValueOnce([
          { id: 'e1', access_set: null }, { id: 'e2', access_set: 2 }, { id: 'e3', access_set: 3 }, { id: 'e4', access_set: 4 },
        ]),
    };
    expect([...(await loadSetLockedEpisodeIds(db, 'm', 'c'))]).toEqual(['e3', 'e4']);
  });

  it('never locks a mini course', async () => {
    const db = { $queryRawUnsafe: vi.fn(async () => [{ enabled: true, course_type: 'mini_course', unlocked_set: 1 }]) };
    expect((await loadSetLockedEpisodeIds(db, 'm', 'c')).size).toBe(0);
  });
});
