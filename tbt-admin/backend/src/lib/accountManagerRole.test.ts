import { describe, expect, it } from 'vitest';
import { accountManagerFlagFor, adminRoleLabel, canAlsoBeAccountManager, isAccountManager } from './accountManagerRole.js';

describe('isAccountManager', () => {
  it('is true for the Account Manager role', () => {
    expect(isAccountManager({ role: 'account_manager' })).toBe(true);
    expect(isAccountManager({ role: 'account_manager', isAccountManager: false })).toBe(true);
  });
  it('is true for an Admin / Super Admin who also holds the role', () => {
    expect(isAccountManager({ role: 'admin', isAccountManager: true })).toBe(true);
    expect(isAccountManager({ role: 'super_admin', isAccountManager: true })).toBe(true);
  });
  it('is false for an Admin / Super Admin without it', () => {
    expect(isAccountManager({ role: 'admin' })).toBe(false);
    expect(isAccountManager({ role: 'super_admin', isAccountManager: false })).toBe(false);
  });
  it('ignores a stray flag on roles that cannot hold it', () => {
    expect(isAccountManager({ role: 'mentor', isAccountManager: true })).toBe(false);
    expect(isAccountManager({ role: 'moderator', isAccountManager: true })).toBe(false);
    expect(isAccountManager(null)).toBe(false);
  });
});

describe('accountManagerFlagFor', () => {
  it('always stores true for the Account Manager role', () => {
    expect(accountManagerFlagFor('account_manager', false)).toBe(true);
  });
  it('keeps the request for Admin / Super Admin', () => {
    expect(accountManagerFlagFor('admin', true)).toBe(true);
    expect(accountManagerFlagFor('super_admin', false)).toBe(false);
  });
  it('clears it for other roles', () => {
    expect(accountManagerFlagFor('mentor', true)).toBe(false);
    expect(accountManagerFlagFor('moderator', true)).toBe(false);
  });
  it('only Admin / Super Admin can add it', () => {
    expect(['super_admin', 'admin', 'account_manager', 'mentor', 'moderator'].filter(canAlsoBeAccountManager)).toEqual(['super_admin', 'admin']);
  });
});

describe('adminRoleLabel', () => {
  it('adds Account Manager to an Admin who holds both', () => {
    expect(adminRoleLabel({ role: 'super_admin', isAccountManager: true })).toBe('Super Admin · Account Manager');
    expect(adminRoleLabel({ role: 'admin' })).toBe('Admin');
    expect(adminRoleLabel({ role: 'account_manager', isAccountManager: true })).toBe('Account Manager');
  });
});
