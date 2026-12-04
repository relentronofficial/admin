import { describe, expect, it } from 'vitest';
import { summarizeCourseLessons, type LessonInput } from './memberCourseSkips.js';

const l = (order: number, p: Partial<LessonInput> = {}): LessonInput => ({
  id: `e${order}`, title: `Lesson ${order}`, order, durationSeconds: 600,
  started: false, completed: false, watchedSeconds: 0, jumpEvents: 0, ...p,
});

describe('summarizeCourseLessons', () => {
  it('counts a lesson moved past with under half watched as skipped', () => {
    const s = summarizeCourseLessons([
      l(1, { started: true, completed: true, watchedSeconds: 600 }),
      l(2, { started: true, watchedSeconds: 120 }),   // 20% then moved on
      l(3, { started: false }),                         // never opened, moved past
      l(4, { started: true, watchedSeconds: 400 }),   // furthest, partly watched
      l(5),
    ]);
    expect(s).toMatchObject({ total: 5, completed: 1, skipped: 2, partial: 1, notStarted: 1, percentComplete: 20 });
    expect(s.lessons.map((x) => x.skipped)).toEqual([false, true, true, false, false]);
  });

  it('does not count a lesson watched past half as skipped', () => {
    const s = summarizeCourseLessons([l(1, { started: true, watchedSeconds: 360 }), l(2, { started: true, completed: true, watchedSeconds: 600 })]);
    expect(s.skipped).toBe(0);
    expect(s.partial).toBe(1);
  });

  it('counts a logged forward jump as a skip, even on the current lesson', () => {
    const s = summarizeCourseLessons([l(1, { started: true, watchedSeconds: 500, jumpEvents: 2 })]);
    expect(s.skipped).toBe(1);
    expect(s.lessons[0]).toMatchObject({ state: 'partial', skipped: true, watchedPercent: 83, jumpEvents: 2 });
  });

  it('sorts by order and handles lessons with no duration', () => {
    const s = summarizeCourseLessons([l(2, { started: true, durationSeconds: 0 }), l(1, { durationSeconds: 0 })]);
    expect(s.lessons.map((x) => x.id)).toEqual(['e1', 'e2']);
    expect(s.lessons[0]).toMatchObject({ skipped: true, watchedPercent: null });
    expect(summarizeCourseLessons([])).toMatchObject({ total: 0, percentComplete: 0 });
  });
});
