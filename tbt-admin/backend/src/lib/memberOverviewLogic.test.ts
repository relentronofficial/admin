import { describe, expect, it } from 'vitest';
import {
  buildHeatmap, canViewMemberOverview, describeDevice, findStuckPoints, maskEmail, maskPhone, mergeTimeline,
  percentile, quizInsight, seesFullContact, sinceLastCall,
} from './memberOverviewLogic.js';

const none = { isAccountManager: false, bookedOnTheirCall: false, inTheirMeeting: false };

describe('who may see an overview', () => {
  it('admins see anyone; others only their own members', () => {
    expect(canViewMemberOverview('admin', none)).toBe(true);
    expect(canViewMemberOverview('super_admin', none)).toBe(true);
    expect(canViewMemberOverview('account_manager', none)).toBe(false);
    expect(canViewMemberOverview('account_manager', { ...none, isAccountManager: true })).toBe(true);
    expect(canViewMemberOverview('mentor', { ...none, bookedOnTheirCall: true })).toBe(true);
    expect(canViewMemberOverview('moderator', { ...none, inTheirMeeting: true })).toBe(true);
    expect(canViewMemberOverview(null, none)).toBe(false);
  });

  it('masks contact details for other roles', () => {
    expect(seesFullContact('admin')).toBe(true);
    expect(seesFullContact('account_manager')).toBe(false);
    expect(maskPhone('+919876543210')).toBe('+91••••210');
    expect(maskPhone('123')).toBe('••••');
    expect(maskEmail('priya@example.com')).toBe('p•••@example.com');
    expect(maskPhone(null)).toBeNull();
  });
});

describe('findStuckPoints', () => {
  const now = new Date('2026-12-05T00:00:00Z');
  it('finds the oldest open lesson, repeated rejects and unpassed quizzes', () => {
    const out = findStuckPoints(
      [
        { courseTitle: 'Ads', lessonTitle: 'Budgets', startedAt: new Date('2026-11-20T00:00:00Z'), completed: false },
        { courseTitle: 'Ads', lessonTitle: 'Intro', startedAt: new Date('2026-11-01T00:00:00Z'), completed: true },
        { courseTitle: 'Ads', lessonTitle: 'Fresh', startedAt: new Date('2026-12-04T00:00:00Z'), completed: false },
      ],
      [{ taskTitle: 'Post a reel', status: 'rejected' }, { taskTitle: 'Post a reel', status: 'resubmission_required' }, { taskTitle: 'Other', status: 'rejected' }],
      [{ lessonTitle: 'Budgets', passed: false, attemptedAt: now }, { lessonTitle: 'Intro', passed: false, attemptedAt: now }, { lessonTitle: 'Intro', passed: true, attemptedAt: now }],
      now,
    );
    expect(out).toEqual([
      { kind: 'lesson', text: 'On "Budgets" (Ads) for 15 days without finishing' },
      { kind: 'task', text: '"Post a reel" sent back 2 times' },
      { kind: 'quiz', text: 'Failed the "Budgets" quiz once, not passed yet' },
    ]);
  });
});

describe('quizInsight', () => {
  it('averages scores and ranks the questions most often wrong', () => {
    const questions = [
      { id: 'q1', question: 'What is ROAS?', options: [{ id: 'a', correct: true }, { id: 'b' }] },
      { id: 'q2', question: 'What is CPC?', options: [{ id: 'a' }, { id: 'b', correct: true }] },
    ];
    const r = quizInsight([
      { lessonTitle: 'L1', score: 50, passed: false, answers: { q1: 'b', q2: 'b' }, questions },
      { lessonTitle: 'L1', score: 100, passed: true, answers: { q1: 'a', q2: 'b' }, questions },
      { lessonTitle: 'L1', score: 0, passed: false, answers: { q1: 'b', q2: 'a' }, questions },
    ]);
    expect(r).toEqual({
      attempts: 3, passed: 1, averageScore: 50,
      weakQuestions: [{ lessonTitle: 'L1', question: 'What is ROAS?', wrong: 2 }, { lessonTitle: 'L1', question: 'What is CPC?', wrong: 1 }],
    });
    expect(quizInsight([]).averageScore).toBeNull();
  });
});

describe('small helpers', () => {
  it('sinceLastCall counts events after the previous call', () => {
    const since = new Date('2026-12-01T00:00:00Z');
    expect(sinceLastCall(null, [])).toBeNull();
    expect(sinceLastCall(since, [
      { kind: 'lesson', at: new Date('2026-12-02T00:00:00Z') },
      { kind: 'lesson', at: new Date('2026-11-30T00:00:00Z') },
      { kind: 'task', at: new Date('2026-12-03T00:00:00Z') },
    ])).toEqual({ since: since.toISOString(), counts: { lesson: 1, task: 1 } });
  });

  it('buildHeatmap fills 12 weeks ending today', () => {
    const h = buildHeatmap('2026-12-05', [{ date: '2026-12-05', activeMinutes: 30 }, { date: '2026-12-01', activeMinutes: 10 }, { date: '2026-01-01', activeMinutes: 99 }]);
    expect(h.days).toHaveLength(84);
    expect(h.days[83]).toEqual({ date: '2026-12-05', minutes: 30 });
    expect(h).toMatchObject({ activeDays: 2, avgMinutesPerActiveDay: 20 });
  });

  it('percentile, timeline and device', () => {
    expect(percentile(50, [10, 50, 90, 100])).toBe(50);
    expect(percentile(5, [])).toBeNull();
    expect(mergeTimeline([
      { kind: 'a', title: 'x', at: '2026-12-01T00:00:00Z' },
      { kind: 'a', title: 'x', at: '2026-12-01T00:00:00Z' },
      { kind: 'b', title: 'y', at: '2026-12-03T00:00:00Z' },
      { kind: 'c', title: 'bad', at: 'nope' },
    ]).map((i) => i.kind)).toEqual(['b', 'a']);
    expect(describeDevice('Mozilla/5.0 (Linux; Android 14) Chrome/120.0')).toEqual({ app: 'web', browser: 'Chrome', os: 'Android' });
    expect(describeDevice('Dart/3.5 (dart:io)')).toMatchObject({ app: 'mobile_app', browser: 'TBT app' });
  });
});
