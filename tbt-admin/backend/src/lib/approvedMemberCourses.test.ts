import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FREE_FOR_APPROVED_COURSE_IDS,
  FREE_COURSE_NOTE,
  buildFreeCourseGrantSql,
  buildFreeForApprovedSeedSql,
  grantFreeCoursesToApprovedMembers,
  isEligibleForFreeCourses,
} from './approvedMemberCourses.js';

const MEMBER = '11111111-2222-3333-4444-555555555555';
const COURSE = 'fa616594-52b4-4f10-8300-883ecb6064f9';

describe('isEligibleForFreeCourses', () => {
  it('approved after onboarding', () => {
    expect(isEligibleForFreeCourses({ status: 'paused', onboardingCompleted: true, verificationStatus: 'verified' })).toBe(true);
  });
  it('admin-created / active members who never filled the form', () => {
    expect(isEligibleForFreeCourses({ status: 'active', onboardingCompleted: false, verificationStatus: 'awaiting_kyc' })).toBe(true);
    expect(isEligibleForFreeCourses({ status: 'active', onboardingCompleted: false, verificationStatus: 'verified' })).toBe(true);
  });
  it('not self-signups still waiting, inactive members, or rejected members', () => {
    expect(isEligibleForFreeCourses({ status: 'pending', onboardingCompleted: false, verificationStatus: 'under_review' })).toBe(false);
    expect(isEligibleForFreeCourses({ status: 'inactive', onboardingCompleted: false, verificationStatus: 'awaiting_kyc' })).toBe(false);
    expect(isEligibleForFreeCourses({ status: 'active', onboardingCompleted: false, verificationStatus: 'rejected' })).toBe(false);
    expect(isEligibleForFreeCourses({})).toBe(false);
  });
});

describe('buildFreeCourseGrantSql', () => {
  it('only grants flagged courses to approved or active members, never rejected', () => {
    const { sql, params } = buildFreeCourseGrantSql();
    expect(sql).toContain('c.free_for_approved_members = TRUE');
    expect(sql).toContain("((m.onboarding_completed = TRUE AND m.verification_status = 'verified') OR m.status = 'active')");
    expect(sql).toContain("m.verification_status <> 'rejected'");
    expect(params).toEqual([FREE_COURSE_NOTE]);
  });

  it('grants lifetime access with no payment', () => {
    const { sql } = buildFreeCourseGrantSql();
    expect(sql).toMatch(/'lifetime'::"CourseAccessDuration", NULL, TRUE/);
    expect(sql).not.toMatch(/payment_id/);
  });

  it('never re-grants an admin revoke and never touches active lifetime access', () => {
    const { sql } = buildFreeCourseGrantSql();
    expect(sql).toContain('ON CONFLICT (member_id, course_id) DO UPDATE');
    expect(sql).toContain('course_access.revoked_at IS NULL');
    expect(sql).toContain(`NOT (course_access.is_active = TRUE AND course_access.access_type = 'lifetime'::"CourseAccessDuration")`);
  });

  it('scopes to one member and/or one course with numbered params', () => {
    const m = buildFreeCourseGrantSql({ memberId: MEMBER });
    expect(m.sql).toContain('m.id = $2::uuid');
    expect(m.params).toEqual([FREE_COURSE_NOTE, MEMBER]);

    const both = buildFreeCourseGrantSql({ memberId: MEMBER, courseId: COURSE });
    expect(both.sql).toContain('m.id = $2::uuid');
    expect(both.sql).toContain('c.id = $3::uuid');
    expect(both.params).toEqual([FREE_COURSE_NOTE, MEMBER, COURSE]);
  });

  it('rejects ids that are not UUIDs', () => {
    expect(() => buildFreeCourseGrantSql({ memberId: "x' OR 1=1 --" })).toThrow();
    expect(() => buildFreeCourseGrantSql({ courseId: 'abc' })).toThrow();
  });
});

describe('grantFreeCoursesToApprovedMembers', () => {
  it('runs the grant SQL with its params and returns the row count', async () => {
    const exec = vi.fn().mockResolvedValue(3);
    const n = await grantFreeCoursesToApprovedMembers({ $executeRawUnsafe: exec }, { memberId: MEMBER });
    expect(n).toBe(3);
    const { sql, params } = buildFreeCourseGrantSql({ memberId: MEMBER });
    expect(exec).toHaveBeenCalledWith(sql, ...params);
  });
});

describe('buildFreeForApprovedSeedSql', () => {
  it('turns on Canva, CapCut and Google My Business once, and leaves admin choices alone', () => {
    const sql = buildFreeForApprovedSeedSql();
    expect(DEFAULT_FREE_FOR_APPROVED_COURSE_IDS).toHaveLength(3);
    for (const id of DEFAULT_FREE_FOR_APPROVED_COURSE_IDS) expect(sql).toContain(`'${id}'`);
    expect(sql).toContain('WHERE free_for_approved_members IS NULL');
  });
});
