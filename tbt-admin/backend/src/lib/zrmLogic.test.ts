import { describe, expect, it } from 'vitest';
import { canAnswer, cleanHeroImageUrl, dayStates, zrmCountdown, istInstant, JOIN_EARLY_MS, tasksVisible, validateRunInput, type ZrmDayTimes, type ZrmProgressRow } from './zrmLogic.js';

const at = (s: string) => new Date(s);
const day = (n: number, start: string, end: string, over: Partial<ZrmDayTimes> = {}): ZrmDayTimes => ({
  id: `d${n}`, dayNumber: n, startsAt: at(start), endsAt: at(end), hasRecording: true, hasZoomRecording: true, ...over,
});
// 9, 10, 11 Dec 2026, 09:00–11:00 IST
const DAYS = [
  day(1, '2026-12-09T03:30:00Z', '2026-12-09T05:30:00Z'),
  day(2, '2026-12-10T03:30:00Z', '2026-12-10T05:30:00Z'),
  day(3, '2026-12-11T03:30:00Z', '2026-12-11T05:30:00Z'),
];
const done = (dayId: string, over: Partial<ZrmProgressRow> = {}): ZrmProgressRow => ({
  dayId, answer: 'yes', completedAt: at('2026-12-09T06:00:00Z'), verified: false, ...over,
});

describe('dayStates', () => {
  it('starts with Day 1 upcoming and the others locked', () => {
    expect(dayStates(DAYS, [], at('2026-12-08T00:00:00Z'))).toEqual(['upcoming', 'locked', 'locked']);
  });

  it('opens Join 15 minutes before the start, until the end', () => {
    const start = DAYS[0].startsAt!.getTime();
    expect(dayStates(DAYS, [], new Date(start - JOIN_EARLY_MS - 1))[0]).toBe('upcoming');
    expect(dayStates(DAYS, [], new Date(start - JOIN_EARLY_MS))[0]).toBe('live');
    expect(dayStates(DAYS, [], new Date(DAYS[0].endsAt!.getTime() - 1))[0]).toBe('live');
    expect(dayStates(DAYS, [], DAYS[0].endsAt!)[0]).toBe('ask');
  });

  it('unlocks each day once the one before is completed, never by date alone', () => {
    const late = at('2026-12-12T00:00:00Z');
    expect(dayStates(DAYS, [], late)).toEqual(['ask', 'locked', 'locked']);
    expect(dayStates(DAYS, [done('d1')], late)).toEqual(['done', 'ask', 'locked']);
    expect(dayStates(DAYS, [done('d1'), done('d2', { answer: 'no' })], late)).toEqual(['done', 'done', 'ask']);
    // Day 1 completed early: Day 2 is unlocked but waits for its own time.
    expect(dayStates(DAYS, [done('d1')], at('2026-12-09T12:00:00Z'))).toEqual(['done', 'upcoming', 'locked']);
  });

  it('counts an admin Attended mark as completing the day', () => {
    const late = at('2026-12-12T00:00:00Z');
    expect(dayStates(DAYS, [done('d1', { answer: null, completedAt: null, verified: true })], late)[1]).toBe('ask');
  });

  it('says the recording is coming when there is nothing to watch for the answer', () => {
    const late = at('2026-12-12T00:00:00Z');
    const noUpload = [day(1, '2026-12-09T03:30:00Z', '2026-12-09T05:30:00Z', { hasRecording: false }), DAYS[1], DAYS[2]];
    expect(dayStates(noUpload, [done('d1')], late)[0]).toBe('recording_pending'); // Yes needs the upload
    expect(dayStates(noUpload, [done('d1', { answer: 'no' })], late)[0]).toBe('done'); // No has the Zoom link
  });

  it('treats a day without times as upcoming', () => {
    const noTime = [{ ...DAYS[0], startsAt: null, endsAt: null }, DAYS[1], DAYS[2]];
    expect(dayStates(noTime, [], at('2026-12-12T00:00:00Z'))[0]).toBe('upcoming');
  });
});

describe('tasksVisible', () => {
  it('shows tasks to people who said Yes or were marked attended, not to No or the unanswered', () => {
    expect(tasksVisible(done('d1'))).toBe(true);
    expect(tasksVisible(done('d1', { answer: 'no' }))).toBe(false);
    expect(tasksVisible(done('d1', { answer: 'no', verified: true }))).toBe(true);
    expect(tasksVisible(done('d1', { answer: null, completedAt: null, verified: true }))).toBe(true);
    expect(tasksVisible(undefined)).toBe(false);
  });
});

describe('canAnswer', () => {
  it('refuses locked days and days that have not ended', () => {
    expect(canAnswer('locked', DAYS[1], at('2026-12-12T00:00:00Z'))).toBe('locked');
    expect(canAnswer('live', DAYS[0], at('2026-12-09T04:00:00Z'))).toBe('not_ended');
    expect(canAnswer('ask', DAYS[0], DAYS[0].endsAt!)).toBe('ok');
    expect(canAnswer('done', DAYS[0], at('2026-12-12T00:00:00Z'))).toBe('ok'); // may change the answer
  });
});

describe('istInstant', () => {
  it('reads IST and refuses impossible dates', () => {
    expect(istInstant('2026-12-09', '11:00')?.toISOString()).toBe('2026-12-09T05:30:00.000Z');
    expect(istInstant('2026-02-31', '09:00')).toBeNull();
    expect(istInstant('2026-12-09', '24:00')).toBeNull();
  });
});

describe('validateRunInput', () => {
  const good = {
    title: 'ZRM December',
    days: [1, 2, 3].map((n) => ({
      title: `Day ${n}`, date: `2026-12-0${n + 6}`, startTime: '09:00', endTime: '11:00',
      zoomJoinUrl: 'https://zoom.us/j/1', zoomRecordingUrl: '',
    })),
  };

  it('accepts 3 days in order', () => {
    const r = validateRunInput(good);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.days.map((d) => d.endsAt.toISOString())).toEqual([
        '2026-12-07T05:30:00.000Z', '2026-12-08T05:30:00.000Z', '2026-12-09T05:30:00.000Z',
      ]);
      expect(r.days[0].zoomRecordingUrl).toBeNull();
    }
  });

  it('keeps any number of tasks in order, dropping empty rows', () => {
    const withTasks = structuredClone(good) as any;
    withTasks.days[0].tasks = [
      { title: ' Post one reel ', detail: '' },
      { title: '', detail: '' },
      { title: 'Message 10 old customers', detail: 'Use the script from the session.' },
      { title: 'Update WhatsApp status' },
      { title: 'Share your result in the group' },
    ];
    const r = validateRunInput(withTasks);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.days[0].tasks).toEqual([
        { title: 'Post one reel', detail: null },
        { title: 'Message 10 old customers', detail: 'Use the script from the session.' },
        { title: 'Update WhatsApp status', detail: null },
        { title: 'Share your result in the group', detail: null },
      ]);
      expect(r.days[1].tasks).toEqual([]);
    }
    withTasks.days[0].tasks.push({ title: '', detail: 'no title' });
    const bad = validateRunInput(withTasks);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors['days.1.tasks.6']).toMatch(/title/);
    withTasks.days[0].tasks = Array.from({ length: 31 }, (_, i) => ({ title: `T${i}` }));
    const many = validateRunInput(withTasks);
    expect(!many.ok && many.errors['days.1.tasks']).toMatch(/at most 30/);
  });

  it('reports each problem by field', () => {
    const bad = structuredClone(good);
    bad.title = ' ';
    bad.days[0].endTime = '08:00';
    bad.days[1].zoomJoinUrl = 'http://zoom.us/j/1';
    bad.days[2].date = '2026-12-07';
    const r = validateRunInput(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.title).toBeTruthy();
      expect(r.errors['days.1.endTime']).toMatch(/after the start/);
      expect(r.errors['days.2.zoomJoinUrl']).toMatch(/https/);
      expect(r.errors['days.3.date']).toMatch(/after Day 2/);
    }
    expect(validateRunInput({ title: 'x', days: good.days.slice(0, 2) }).ok).toBe(false);
  });
});

describe('zrmCountdown', () => {
  const run = (id: string, isLive: boolean, starts: string[]) => ({
    id, title: `Run ${id}`, isLive,
    days: starts.map((s, i) => ({ dayNumber: i + 1, title: `Day ${i + 1} topic`, startsAt: at(s), endsAt: new Date(at(s).getTime() + 2 * 3600_000) })),
  });
  const A = run('a', true, ['2026-12-09T03:30:00Z', '2026-12-10T03:30:00Z', '2026-12-11T03:30:00Z']);
  const B = run('b', false, ['2026-12-23T03:30:00Z', '2026-12-24T03:30:00Z', '2026-12-25T03:30:00Z']);

  it('counts down to the next day of the live run', () => {
    expect(zrmCountdown([A, B], at('2026-12-08T00:00:00Z')).next).toMatchObject({ kind: 'session', dayNumber: 1, runTitle: 'Run a' });
    const during = zrmCountdown([A, B], at('2026-12-10T04:00:00Z'));
    expect(during.next).toMatchObject({ kind: 'session', dayNumber: 3 });
    expect(during.liveNow).toMatchObject({ dayNumber: 2 });
  });

  it('moves on to Day 1 of the next batch once the live run has no day left to start', () => {
    const r = zrmCountdown([A, B], at('2026-12-11T04:00:00Z'));
    expect(r.next).toMatchObject({ kind: 'batch', runTitle: 'Run b', dayNumber: 1 });
    expect(r.next!.startsAt).toEqual(at('2026-12-23T03:30:00Z'));
    expect(r.liveNow).toMatchObject({ dayNumber: 3 });
    expect(zrmCountdown([A, B], at('2026-12-12T00:00:00Z')).liveNow).toBeNull();
  });

  it('picks the earliest next batch, skips past ones, and works with no live run', () => {
    const C = run('c', false, ['2027-01-06T03:30:00Z']);
    const old = run('o', false, ['2026-11-01T03:30:00Z']);
    expect(zrmCountdown([C, old, B], at('2026-12-12T00:00:00Z')).next).toMatchObject({ runTitle: 'Run b' });
    expect(zrmCountdown([C, old], at('2026-12-12T00:00:00Z')).next).toMatchObject({ kind: 'batch', runTitle: 'Run c' });
  });

  it('has nothing to count down to when nothing is scheduled', () => {
    expect(zrmCountdown([A], at('2026-12-12T00:00:00Z'))).toEqual({ next: null, liveNow: null });
    expect(zrmCountdown([], at('2026-12-12T00:00:00Z')).next).toBeNull();
  });
});

describe('cleanHeroImageUrl', () => {
  it('takes https links and clearing, refuses the rest', () => {
    expect(cleanHeroImageUrl('https://cdn.example.com/h.webp')).toEqual({ ok: true, url: 'https://cdn.example.com/h.webp' });
    expect(cleanHeroImageUrl(null)).toEqual({ ok: true, url: null });
    expect(cleanHeroImageUrl('')).toEqual({ ok: true, url: null });
    expect(cleanHeroImageUrl('http://x.com/a.png').ok).toBe(false);
    expect(cleanHeroImageUrl('javascript:alert(1)').ok).toBe(false);
    expect(cleanHeroImageUrl(42).ok).toBe(false);
  });
});
