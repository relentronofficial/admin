import { describe, expect, it } from 'vitest';
import { allDaysCompleted, attendedAllDays, canAnswer, cleanPrepItems, dayStates, testimonialsOf, validateSalesPage, istInstant, JOIN_EARLY_MS, tasksVisible, validateRunInput, type ZrmDayTimes, type ZrmProgressRow } from './zrmLogic.js';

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

  it('unlocks each day once the one before is completed or over', () => {
    const late = at('2026-12-12T00:00:00Z');
    // Nobody answered: each day still opened once the day before it ended.
    expect(dayStates(DAYS, [], late)).toEqual(['ask', 'ask', 'ask']);
    expect(dayStates(DAYS, [done('d1')], late)).toEqual(['done', 'ask', 'ask']);
    expect(dayStates(DAYS, [done('d1'), done('d2', { answer: 'no' })], late)).toEqual(['done', 'done', 'ask']);
    // Day 1 completed early: Day 2 is unlocked but waits for its own time.
    expect(dayStates(DAYS, [done('d1')], at('2026-12-09T12:00:00Z'))).toEqual(['done', 'upcoming', 'locked']);
    // Day 1 over but unanswered: Day 2 opens anyway, Day 3 waits for Day 2.
    expect(dayStates(DAYS, [], at('2026-12-09T12:00:00Z'))).toEqual(['ask', 'upcoming', 'locked']);
    expect(dayStates(DAYS, [], at('2026-12-10T03:20:00Z'))).toEqual(['ask', 'live', 'locked']);
  });

  it('keeps a day locked while the day before has not started', () => {
    expect(dayStates(DAYS, [], at('2026-12-09T03:00:00Z'))).toEqual(['upcoming', 'locked', 'locked']);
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

describe('allDaysCompleted', () => {
  it('needs all 3 days done (a pending recording counts)', () => {
    expect(allDaysCompleted(['done', 'recording_pending', 'done'])).toBe(true);
    expect(allDaysCompleted(['done', 'done', 'ask'])).toBe(false);
    expect(allDaysCompleted(['done', 'done'])).toBe(false);
  });
});

describe('cleanPrepItems', () => {
  it('keeps known-looking ids once and refuses anything else', () => {
    expect(cleanPrepItems(['zoom', 'calendar', 'zoom'])).toEqual(['zoom', 'calendar']);
    expect(cleanPrepItems([])).toEqual([]);
    expect(cleanPrepItems('zoom')).toBeNull();
    expect(cleanPrepItems(['Bad Id'])).toBeNull();
    expect(cleanPrepItems(Array.from({ length: 21 }, (_, i) => `x${i}`))).toBeNull();
  });
});

describe('validateSalesPage', () => {
  it('accepts a preview link and real quotes, dropping empty rows', () => {
    const v = validateSalesPage({
      previewVideoUrl: ' https://iframe.mediadelivery.net/embed/1/abc ',
      testimonials: [{ name: 'Priya', business: 'Cakes, Madurai', quote: 'Got 40 enquiries in a week.' }, { name: '', quote: '' }],
    });
    expect(v).toEqual({
      ok: true,
      previewVideoUrl: 'https://iframe.mediadelivery.net/embed/1/abc',
      testimonials: [{ name: 'Priya', business: 'Cakes, Madurai', quote: 'Got 40 enquiries in a week.' }],
    });
  });

  it('reports a bad link and half-filled quotes by field', () => {
    const v = validateSalesPage({ previewVideoUrl: 'http://x.com', testimonials: [{ name: 'A' }, { quote: 'B' }] });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(Object.keys(v.errors).sort()).toEqual(['previewVideoUrl', 'testimonials.1.quote', 'testimonials.2.name']);
  });

  it('reads stored testimonials leniently', () => {
    expect(testimonialsOf(null)).toEqual([]);
    expect(testimonialsOf([{ name: 'A', quote: 'Q' }, 5])).toEqual([{ name: 'A', business: null, quote: 'Q' }]);
  });
});

describe('3-day completion bonus', () => {
  const ids = ['d1', 'd2', 'd3'];
  const row = (dayId: string, answer: 'yes' | 'no' | null, verified = false): ZrmProgressRow => ({
    dayId, answer, completedAt: answer ? new Date('2026-12-12T00:00:00Z') : null, verified,
  });

  it('opens once every day was attended — Yes or admin-marked', () => {
    expect(attendedAllDays(ids, [row('d1', 'yes'), row('d2', 'yes'), row('d3', 'yes')])).toBe(true);
    expect(attendedAllDays(ids, [row('d1', 'yes'), row('d2', null, true), row('d3', 'no', true)])).toBe(true);
  });

  it('stays shut with a day missing, or a day answered No without an admin mark', () => {
    expect(attendedAllDays(ids, [row('d1', 'yes'), row('d2', 'yes')])).toBe(false);
    expect(attendedAllDays(ids, [row('d1', 'yes'), row('d2', 'no'), row('d3', 'yes')])).toBe(false);
    expect(attendedAllDays(ids, [])).toBe(false);
  });

  it('needs a full 3-day run', () => {
    expect(attendedAllDays(['d1', 'd2'], [row('d1', 'yes'), row('d2', 'yes')])).toBe(false);
  });
});
