import { describe, expect, it } from 'vitest';
import { buildChatReport, courseWeek, lastWeek } from './batchCourseReportLogic.js';

const week = lastWeek(new Date('2026-12-01T06:00:00Z')); // a Tuesday

describe('lastWeek', () => {
  it('is the finished Monday to Sunday in IST', () => {
    expect(week.key).toBe('2026-11-23');
    expect(week.label).toBe('23 Nov to 29 Nov');
    expect(week.start.toISOString()).toBe('2026-11-22T18:30:00.000Z');
    expect(week.end.toISOString()).toBe('2026-11-29T18:30:00.000Z');
  });

  it('changes at Monday 00:00 IST', () => {
    expect(lastWeek(new Date('2026-11-29T18:29:59Z')).key).toBe('2026-11-16');
    expect(lastWeek(new Date('2026-11-29T18:30:00Z')).key).toBe('2026-11-23');
  });
});

describe('courseWeek', () => {
  const lesson = (title: string, at: string | null, completed = true) => ({
    title, completed, completedAt: at ? new Date(at) : null,
  });

  it('counts progress at the end of the week and lists only that week', () => {
    const c = courseWeek('Ecom', [
      lesson('undated', null),
      lesson('before', '2026-11-20T00:00:00Z'),
      lesson('first minute', '2026-11-22T18:30:00Z'),
      lesson('last minute', '2026-11-29T18:29:59Z'),
      lesson('after', '2026-11-29T18:30:00Z'),
      lesson('open', null, false),
    ], week);
    expect(c).toMatchObject({ totalLessons: 6, completedLessons: 4, progressPercentage: 67 });
    expect(c.completedThatWeek).toEqual(['first minute', 'last minute']);
  });
});

describe('buildChatReport', () => {
  it('writes each course', () => {
    const text = buildChatReport('Asha', [
      { courseName: 'Ecom', totalLessons: 10, completedLessons: 2, progressPercentage: 20, completedThatWeek: ['BMC'] },
      { courseName: 'Ads', totalLessons: 4, completedLessons: 0, progressPercentage: 0, completedThatWeek: [] },
    ], week);
    expect(text.split('\n')).toEqual([
      'Hi Asha, here is your course report for last week (23 Nov to 29 Nov).', '',
      'Ecom', 'Progress: 20% (2 of 10 lessons)', 'Completed last week: 1', '• BMC', '',
      'Ads', 'Progress: 0% (0 of 4 lessons)', 'No lessons completed last week.', '',
      'TBT Team',
    ]);
  });

  it('shortens a long list', () => {
    const completedThatWeek = Array.from({ length: 13 }, (_, i) => `L${i}`);
    const text = buildChatReport('A', [
      { courseName: 'C', totalLessons: 20, completedLessons: 13, progressPercentage: 65, completedThatWeek },
    ], week);
    expect(text).toContain('• L9\nand 3 more');
    expect(text).not.toContain('L10');
  });
});
