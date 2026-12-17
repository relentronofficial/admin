import { describe, expect, it } from 'vitest';
import { decideAdminMemberCreate } from './adminMemberCreate.js';
import { isHomeUser } from './memberAudience.js';

const homeUser = { id: 'u1', firstName: 'Priya', lastName: 'K', memberId: 'TBT-1111', signupSource: 'home', status: 'pending', verificationStatus: 'awaiting_kyc' };
const member = { id: 'm1', firstName: 'Ravi', lastName: null, memberId: 'TBT-2222', signupSource: null, status: 'active', verificationStatus: 'verified' };

describe('isHomeUser (same rule as HOME_USER_IDS_SQL)', () => {
  it('a /home sign-up that has not become a member', () => {
    expect(isHomeUser(homeUser)).toBe(true);
  });
  it('becomes a member once onboarding is submitted, approved, or put in a batch', () => {
    expect(isHomeUser({ ...homeUser, onboardingSubmittedAt: new Date() })).toBe(false);
    expect(isHomeUser({ ...homeUser, verificationStatus: 'under_review' })).toBe(false);
    expect(isHomeUser({ ...homeUser, verificationStatus: 'changes_requested' })).toBe(false);
    expect(isHomeUser({ ...homeUser, status: 'active' })).toBe(false);
    expect(isHomeUser({ ...homeUser, batchId: 'b1' })).toBe(false);
  });
  it('accounts from other sign-ups are members', () => {
    expect(isHomeUser({ ...homeUser, signupSource: null })).toBe(false);
    expect(isHomeUser({ ...homeUser, signupSource: 'admin' })).toBe(false);
    expect(isHomeUser(null)).toBe(false);
  });
});

describe('decideAdminMemberCreate', () => {
  it('nobody holds the phone or email: create', () => {
    expect(decideAdminMemberCreate({ byPhone: null, byEmail: null })).toEqual({ action: 'create' });
  });
  it('a /home user holds them: upgrade that account, never a second one', () => {
    expect(decideAdminMemberCreate({ byPhone: homeUser, byEmail: null })).toEqual({ action: 'upgrade', id: 'u1' });
    expect(decideAdminMemberCreate({ byPhone: null, byEmail: homeUser })).toEqual({ action: 'upgrade', id: 'u1' });
    expect(decideAdminMemberCreate({ byPhone: homeUser, byEmail: homeUser })).toEqual({ action: 'upgrade', id: 'u1' });
  });
  it('a member holds them: refuse, naming the account', () => {
    const d = decideAdminMemberCreate({ byPhone: member, byEmail: null });
    expect(d).toEqual({ action: 'conflict', message: 'This phone number is already registered to Ravi (TBT-2222).' });
    const e = decideAdminMemberCreate({ byPhone: null, byEmail: member });
    expect(e.action === 'conflict' && e.message).toBe('This email address is already registered to Ravi (TBT-2222).');
  });
  it('a /home user who already submitted onboarding is a member: refuse', () => {
    const d = decideAdminMemberCreate({ byPhone: { ...homeUser, verificationStatus: 'under_review' }, byEmail: null });
    expect(d.action).toBe('conflict');
  });
  it('phone and email of two different people: refuse', () => {
    const d = decideAdminMemberCreate({ byPhone: homeUser, byEmail: member });
    expect(d.action).toBe('conflict');
    expect(d.action === 'conflict' && d.message).toContain('Priya K (TBT-1111)');
    expect(d.action === 'conflict' && d.message).toContain('Ravi (TBT-2222)');
  });
});
