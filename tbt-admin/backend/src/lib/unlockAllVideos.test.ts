import { describe, it, expect } from 'vitest';
import { forgetUnlockAllMember, isUnlockAllMember } from './unlockAllVideos';

const db = (value: unknown, calls = { n: 0 }) => ({
  calls,
  $queryRawUnsafe: async () => { calls.n++; if (value instanceof Error) throw value; return value; },
});

describe('isUnlockAllMember', () => {
  it('is on only when the column is true', async () => {
    expect(await isUnlockAllMember(db([{ on: true }]), 'a1')).toBe(true);
    expect(await isUnlockAllMember(db([{ on: false }]), 'a2')).toBe(false);
    expect(await isUnlockAllMember(db([]), 'a3')).toBe(false);
  });
  it('treats a lookup error or no member as off', async () => {
    expect(await isUnlockAllMember(db(new Error('down')), 'a4')).toBe(false);
    expect(await isUnlockAllMember(db([{ on: true }]), null)).toBe(false);
  });
  it('caches per member until forgotten', async () => {
    const calls = { n: 0 };
    const d = db([{ on: true }], calls);
    await isUnlockAllMember(d, 'a5');
    await isUnlockAllMember(d, 'a5');
    expect(calls.n).toBe(1);
    forgetUnlockAllMember('a5');
    await isUnlockAllMember(d, 'a5');
    expect(calls.n).toBe(2);
  });
});
