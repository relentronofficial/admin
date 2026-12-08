import { describe, expect, it, vi } from 'vitest';
import { applyAudience, HOME_USER_IDS_SQL, parseAudience, whereForAudience } from './memberAudience.js';

describe('member audience (Members vs Users)', () => {
  it('only accepts members or users; anything else means everyone', () => {
    expect(parseAudience('members')).toBe('members');
    expect(parseAudience('users')).toBe('users');
    expect(parseAudience(undefined)).toBeNull();
    expect(parseAudience('all')).toBeNull();
  });

  it('users lists only the /home user ids; members lists everyone else', () => {
    const base = { deletedAt: null, status: 'pending' };
    expect(applyAudience(base, 'users', ['a', 'b'])).toEqual({ ...base, AND: [{ id: { in: ['a', 'b'] } }] });
    expect(applyAudience(base, 'members', ['a'])).toEqual({ ...base, AND: [{ id: { notIn: ['a'] } }] });
  });

  it('with no /home users, Users is empty and Members is everyone', () => {
    expect(applyAudience({}, 'users', [])).toEqual({ AND: [{ id: { in: [] } }] });
    expect(applyAudience({}, 'members', [])).toEqual({ AND: [{ id: { notIn: [] } }] });
  });

  it('keeps an existing AND and leaves the where alone with no audience', () => {
    const where = { AND: [{ batchId: 'x' }] };
    expect(applyAudience(where, 'users', ['a']).AND).toEqual([{ batchId: 'x' }, { id: { in: ['a'] } }]);
    expect(applyAudience(where, null, ['a'])).toBe(where);
  });

  it('only queries the ids when an audience is asked for', async () => {
    const db = { $queryRawUnsafe: vi.fn(async () => [{ id: 'h1' }]) };
    expect(await whereForAudience(db, { deletedAt: null }, undefined)).toEqual({ deletedAt: null });
    expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
    expect(await whereForAudience(db, { deletedAt: null }, 'users')).toEqual({ deletedAt: null, AND: [{ id: { in: ['h1'] } }] });
    expect(db.$queryRawUnsafe).toHaveBeenCalledWith(HOME_USER_IDS_SQL);
  });

  it('a /home account stops being a user once it is in a batch, approved or has submitted onboarding', () => {
    expect(HOME_USER_IDS_SQL).toMatch(/signup_source = 'home'/);
    expect(HOME_USER_IDS_SQL).toMatch(/batch_id IS NULL/);
    expect(HOME_USER_IDS_SQL).toMatch(/status::text <> 'active'/);
    expect(HOME_USER_IDS_SQL).toMatch(/onboarding_submitted_at IS NULL/);
  });
});
