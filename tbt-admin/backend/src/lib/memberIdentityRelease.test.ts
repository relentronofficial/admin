import { describe, expect, it, vi } from 'vitest';
import { deleteClerkUsers, freeClerkEmail, releasedIdentity, releaseFromRemovedMembers } from './memberIdentityRelease.js';

type Row = { id: string; email: string; phone: string; clerk_id: string | null; deleted_at: Date | null };

function fakeDb(members: Row[], adminClerkIds: string[] = []) {
  return {
    members,
    $queryRawUnsafe: vi.fn(async (sql: string, ...v: any[]) => {
      if (sql.includes('FROM members') && sql.includes('deleted_at IS NOT NULL')) {
        return members
          .filter((m) => m.deleted_at && (m.email.toLowerCase() === String(v[0]).toLowerCase() || m.phone === v[1]))
          .map((m) => ({ id: m.id, clerk_id: m.clerk_id }));
      }
      if (sql.includes('FROM admins')) return [{ n: adminClerkIds.includes(v[0]) ? 1 : 0 }];
      if (sql.includes('FROM members WHERE clerk_id')) return [{ n: members.filter((m) => m.clerk_id === v[0]).length }];
      throw new Error(`unexpected query: ${sql}`);
    }),
    $executeRawUnsafe: vi.fn(async (sql: string, id: string, email: string, phone: string) => {
      const m = members.find((r) => r.id === id && r.deleted_at);
      if (!m) return 0;
      Object.assign(m, { email, phone, clerk_id: null });
      return 1;
    }),
  };
}

const removed = (over: Partial<Row> = {}): Row => ({
  id: 'old-1', email: 'Ravi@x.com', phone: '+919876543210', clerk_id: 'user_old', deleted_at: new Date('2026-09-01'), ...over,
});
const live = (over: Partial<Row> = {}): Row => ({
  id: 'live-1', email: 'other@x.com', phone: '+919000000000', clerk_id: 'user_live', deleted_at: null, ...over,
});

describe('releaseFromRemovedMembers', () => {
  it('frees the email and phone of a removed member and returns its Clerk id', async () => {
    const db = fakeDb([removed(), live()]);
    const r = await releaseFromRemovedMembers(db, { email: 'ravi@x.com', phone: '+919876543210' });
    expect(r).toEqual({ released: 1, clerkIds: ['user_old'] });
    expect(db.members[0]).toMatchObject({ ...releasedIdentity('old-1'), clerk_id: null });
    expect(db.members[1]).toMatchObject(live()); // live members are never touched
  });

  it('matches on phone alone', async () => {
    const db = fakeDb([removed({ email: 'someone-else@x.com', clerk_id: null })]);
    const r = await releaseFromRemovedMembers(db, { email: 'new@x.com', phone: '+919876543210' });
    expect(r).toEqual({ released: 1, clerkIds: [] });
    expect(db.members[0].phone).toBe('removed:old-1');
  });

  it('does nothing when no removed member holds them', async () => {
    const db = fakeDb([live()]);
    expect(await releaseFromRemovedMembers(db, { email: 'other@x.com', phone: '+919000000000' })).toEqual({ released: 0, clerkIds: [] });
    expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('released values are unique per member and never a real address or number', () => {
    expect(releasedIdentity('a')).not.toEqual(releasedIdentity('b'));
    expect(releasedIdentity('a').email.endsWith('.invalid')).toBe(true);
    expect(releasedIdentity('a').phone.startsWith('removed:')).toBe(true);
  });
});

describe('freeClerkEmail', () => {
  const clerk = (ids: string[], shape: 'paged' | 'array' = 'paged') => ({
    getUserList: vi.fn(async () => (shape === 'paged' ? { data: ids.map((id) => ({ id })), totalCount: ids.length } : ids.map((id) => ({ id })))),
    deleteUser: vi.fn(async () => ({})),
  });

  it('deletes a Clerk user nobody is linked to (for example a deleted member\'s)', async () => {
    const users = clerk(['user_orphan']);
    expect(await freeClerkEmail(fakeDb([]), users, 'ravi@x.com')).toEqual({ ok: true, deleted: 1 });
    expect(users.deleteUser).toHaveBeenCalledWith('user_orphan');
  });

  it('works with the older array response too', async () => {
    const users = clerk(['user_orphan'], 'array');
    expect(await freeClerkEmail(fakeDb([]), users, 'ravi@x.com')).toEqual({ ok: true, deleted: 1 });
  });

  it('never deletes an admin\'s Clerk user', async () => {
    const users = clerk(['user_admin']);
    expect(await freeClerkEmail(fakeDb([], ['user_admin']), users, 'boss@x.com')).toEqual({ ok: false, reason: 'admin' });
    expect(users.deleteUser).not.toHaveBeenCalled();
  });

  it('never deletes a Clerk user linked to a member', async () => {
    const users = clerk(['user_live']);
    expect(await freeClerkEmail(fakeDb([live()]), users, 'other@x.com')).toEqual({ ok: false, reason: 'member' });
    expect(users.deleteUser).not.toHaveBeenCalled();
  });

  it('nothing in Clerk: nothing to do', async () => {
    const users = clerk([]);
    expect(await freeClerkEmail(fakeDb([]), users, 'new@x.com')).toEqual({ ok: true, deleted: 0 });
  });

  it('a Clerk user already gone (404) is fine', async () => {
    const users = clerk(['user_gone']);
    users.deleteUser.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }));
    expect(await freeClerkEmail(fakeDb([]), users, 'x@x.com')).toEqual({ ok: true, deleted: 0 });
  });
});

describe('deleteClerkUsers', () => {
  it('deletes each and never throws', async () => {
    const users = { getUserList: vi.fn(), deleteUser: vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({}) };
    await expect(deleteClerkUsers(users, ['a', 'b'])).resolves.toBeUndefined();
    expect(users.deleteUser).toHaveBeenCalledTimes(2);
  });
});

describe('phoneDataDeletes', () => {
  it('clears /home and ZRM data for every stored form of the number, keeps payments', async () => {
    const { phoneDataDeletes } = await import('./memberIdentityRelease.js');
    const deletes = phoneDataDeletes('m-1', '7806928166');
    const tables = deletes.map((d) => d.sql.match(/DELETE FROM (\w+)/)![1]);
    expect(tables).toEqual(['home_signups', 'home_sessions', 'zrm_progress', 'zrm_task_done', 'zrm_prep', 'pending_registrations']);
    expect(deletes.some((d) => d.sql.includes('trym'))).toBe(false);
    const phones = deletes[0].params[0] as string[];
    expect(phones).toEqual(expect.arrayContaining(['+917806928166', '7806928166', '917806928166']));
    expect(deletes[0].sql).toContain('member_id = $2::uuid');
    expect(deletes[0].params[1]).toBe('m-1');
  });
});
