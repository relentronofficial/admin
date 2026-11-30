import { describe, expect, it } from 'vitest';
import { isLive, locationBody, locationFromBody, locationJson, parseGeoFix, parseLocationInput } from './chatLocationLogic.js';

const NOW = new Date('2026-11-30T10:00:00.000Z');
const FIX = { latitude: 13.0827, longitude: 80.2707, accuracy: 4.2 };
const live = () => {
  const r = parseLocationInput({ kind: 'live', durationSeconds: 900, ...FIX }, NOW);
  if (!r.ok) throw new Error(r.message);
  return r.value;
};

describe('parseGeoFix', () => {
  it('keeps the position and never flatters the accuracy', () => {
    expect(parseGeoFix({ latitude: 13.08271234567, longitude: -80.1, accuracy: 4.91 })).toEqual({
      ok: true,
      value: { latitude: 13.0827123, longitude: -80.1, accuracy: 5 },
    });
    expect(parseGeoFix({ ...FIX, accuracy: 5.01 })).toMatchObject({ value: { accuracy: 5.1 } });
  });
  it.each([
    [undefined], [null], ['x'], [{}],
    [{ ...FIX, latitude: 90.1 }], [{ ...FIX, longitude: -180.1 }],
    [{ ...FIX, latitude: '13' }], [{ ...FIX, latitude: NaN }], [{ ...FIX, longitude: Infinity }],
    [{ latitude: 1, longitude: 1 }], [{ ...FIX, accuracy: 0 }], [{ ...FIX, accuracy: -1 }], [{ ...FIX, accuracy: 5001 }],
  ])('refuses %j', (raw) => expect(parseGeoFix(raw).ok).toBe(false));
});

describe('parseLocationInput', () => {
  it('current: no expiry', () => {
    expect(parseLocationInput({ kind: 'current', durationSeconds: 900, ...FIX }, NOW)).toEqual({
      ok: true,
      value: { kind: 'current', ...FIX, updatedAt: NOW.toISOString() },
    });
  });
  it('live: expires by the server clock', () => {
    expect(live()).toMatchObject({ kind: 'live', expiresAt: '2026-11-30T10:15:00.000Z' });
  });
  it.each([[undefined], [60], ['900'], [86400]])('live: refuses a duration of %j', (durationSeconds) => {
    expect(parseLocationInput({ kind: 'live', durationSeconds, ...FIX }, NOW).ok).toBe(false);
  });
  it('refuses an unknown kind', () => expect(parseLocationInput({ kind: 'x', ...FIX }, NOW).ok).toBe(false));
});

it('locationFromBody: alone or not at all', () => {
  const location = { kind: 'current', ...FIX };
  expect(locationFromBody({ body: 'hi' })).toEqual({ location: null });
  expect(locationFromBody(undefined)).toEqual({ location: null });
  expect(locationFromBody({ location }).location).toMatchObject(FIX);
  for (const extra of [{ body: 'hi' }, { mediaUrl: 'u' }, { poll: {} }]) {
    expect(locationFromBody({ location, ...extra }).error).toBeTruthy();
  }
});

describe('what others see', () => {
  it('a live location until it expires, is stopped or deleted, then no place', () => {
    const loc = live();
    expect(isLive(loc, NOW)).toBe(true);
    expect(locationJson(loc, null, NOW)).toMatchObject({ live: true, ...FIX });
    const gone = { live: false, latitude: null, longitude: null, accuracy: null };
    expect(locationJson(loc, null, new Date('2026-11-30T10:15:00.000Z'))).toMatchObject(gone);
    expect(locationJson({ ...loc, endedAt: NOW.toISOString() }, null, NOW)).toMatchObject(gone);
    expect(locationJson(loc, NOW, NOW)).toMatchObject(gone);
  });
  it('a current location stays', () => {
    const loc = { kind: 'current' as const, ...FIX, updatedAt: NOW.toISOString() };
    expect(locationJson(loc, null, new Date('2027-01-01'))).toMatchObject({ live: false, ...FIX });
  });
  it('the message text has no coordinates', () => {
    expect(locationBody(live())).toBe('📍 Live location');
    expect(locationBody({ kind: 'current', ...FIX, updatedAt: '' })).toBe('📍 Location');
  });
});
