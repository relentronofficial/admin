import { describe, expect, it } from 'vitest';
import { canManageScheduledJobs, canMessageMembers, currentSlot, nextRunAt, type JobSchedule } from './scheduledJobLogic.js';
import { buildCombinedCourseReportMessage } from './courseReportLogic.js';

/** IST wall clock → instant. */
const ist = (s: string) => new Date(`${s}:00+05:30`);

const saturday6pm: JobSchedule = { kind: 'daily', weekday: 6, hour: 18, minute: 0, catchUpMinutes: 240 };
const monthEnd: JobSchedule = { kind: 'daily', lastDayOfMonth: true, hour: 21, minute: 0, catchUpMinutes: 150 };
const daily8: JobSchedule = { kind: 'daily', hour: 8, minute: 0, catchUpMinutes: 240 };

describe('currentSlot', () => {
  it('opens at the IST time and closes after the catch-up window', () => {
    expect(currentSlot(saturday6pm, ist('2026-12-05T17:59'))).toBeNull();
    expect(currentSlot(saturday6pm, ist('2026-12-05T18:00'))).toEqual({ key: '2026-12-05', startsAt: ist('2026-12-05T18:00') });
    expect(currentSlot(saturday6pm, ist('2026-12-05T22:00'))?.key).toBe('2026-12-05');
    expect(currentSlot(saturday6pm, ist('2026-12-05T22:01'))).toBeNull();
    expect(currentSlot(saturday6pm, ist('2026-12-04T18:00'))).toBeNull(); // Friday
  });

  it('uses the IST date while UTC is still on the day before', () => {
    expect(currentSlot({ ...daily8, hour: 1 }, ist('2026-12-05T01:30'))?.key).toBe('2026-12-05');
  });

  it('runs monthly jobs only on the last day, leap years included', () => {
    expect(currentSlot(monthEnd, ist('2026-12-31T21:10'))?.key).toBe('2026-12-31');
    expect(currentSlot(monthEnd, ist('2026-12-30T21:10'))).toBeNull();
    expect(currentSlot(monthEnd, ist('2028-02-28T21:10'))).toBeNull();
    expect(currentSlot(monthEnd, ist('2028-02-29T21:10'))?.key).toBe('2028-02-29');
  });

  it('gives every instance the same key within an interval', () => {
    const s: JobSchedule = { kind: 'every', minutes: 15 };
    const a = currentSlot(s, ist('2026-12-01T10:00'))!;
    expect(currentSlot(s, ist('2026-12-01T10:14'))).toEqual(a);
    expect(currentSlot(s, ist('2026-12-01T10:15'))!.key).not.toBe(a.key);
  });
});

describe('nextRunAt', () => {
  it('finds the next start', () => {
    expect(nextRunAt(saturday6pm, ist('2026-12-05T18:00'))).toEqual(ist('2026-12-12T18:00'));
    expect(nextRunAt(daily8, ist('2026-12-05T07:00'))).toEqual(ist('2026-12-05T08:00'));
    expect(nextRunAt(monthEnd, ist('2026-12-31T21:00'))).toEqual(ist('2027-01-31T21:00'));
    expect(nextRunAt({ kind: 'every', minutes: 2 }, ist('2026-12-05T18:00'))).toEqual(ist('2026-12-05T18:02'));
  });
});

describe('who and where', () => {
  it('messages members only from production', () => {
    expect(['tbt-backend', 'tbt-backend-staging', '', undefined].map(canMessageMembers)).toEqual([true, false, false, false]);
  });
  it('is for admins and super admins', () => {
    expect(['super_admin', 'admin', 'mentor', 'moderator', undefined].map(canManageScheduledJobs)).toEqual([true, true, false, false, false]);
  });
});

describe('buildCombinedCourseReportMessage', () => {
  it('lists every course once', () => {
    const stats = { totalLessons: 10, completedLessons: 4, pendingLessons: 6, progressPercentage: 40 };
    expect(buildCombinedCourseReportMessage({
      userName: 'Asha',
      courses: [
        { courseName: 'Ads', stats, nextLesson: 'Budget', remarks: ' Good ' },
        { courseName: 'Sales', stats, nextLesson: null, remarks: null },
      ],
    })).toBe([
      'Weekly Course Report', '', 'User: Asha',
      '', 'Course: Ads', 'Progress: 40% (4 of 10 lessons)', 'Next: Budget', 'Admin Remarks: Good',
      '', 'Course: Sales', 'Progress: 40% (4 of 10 lessons)',
    ].join('\n'));
  });
});
