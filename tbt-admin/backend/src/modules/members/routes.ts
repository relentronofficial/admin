import { FastifyInstance } from 'fastify';
import { listOnlineMembersHandler } from './presence.controller.js';
import {
  listMembersHandler,
  createMemberHandler,
  getMemberHandler,
  updateMemberHandler,
  deleteMemberHandler,
  getManagersHandler,
  createManagerHandler,
  getMemberProgressHandler,
  listMemberBadgesHandler,
  listAllBadgesHandler,
  assignBadgeHandler,
  removeBadgeHandler,
  listMemberEnrollmentsHandler,
  enrollMemberInWorkshopHandler,
  removeMemberEnrollmentHandler,
  getMemberWatchAnalyticsHandler,
  getMemberActivityTimelineHandler,
  getMemberDailyActivityHandler,
  getAnalyticsOverviewHandler,
  getAtRiskMembersHandler,
  getMemberActivityAnalyticsHandler,
  getCompletionMatrixHandler,
  reviewAssignmentHandler,
  listAllAssignmentSubmissionsHandler,
  approveMemberHandler,
  rejectMemberHandler,
  requestMemberChangesHandler,
  exportMembersHandler,
  addMemberCoinsHandler,
  grantCoinsHandler,
  getMemberRevenueAdminHandler,
  getMemberRevenueHistoryAdminHandler,
  upsertMemberRevenueAdminHandler,
  getMemberTbtActivityLogHandler,
  getUnlockAllVideosHandler, setUnlockAllVideosHandler,
} from './controller.js';
import {
  getMemberOverviewHandler, revealMemberContactHandler, listCallNotesHandler, saveCallNoteHandler,
  createFollowUpHandler, updateFollowUpHandler, myFollowUpsHandler, memberBriefHandler,
} from './overview.controller.js';
import { adminRevokeMemberSessions } from '../user-auth/controller.js';
import { getMemberSetupFormHandler, listSetupFormsHandler, reviewSetupFormHandler } from '../user/ecommerceSetupForm.controller.js';
import { getRestrictAccessHandler, setRestrictAccessHandler, unlockNextSetHandler } from './restrictAccess.controller.js';
import { requireAdminRole } from '../../lib/adminRole.js';

export async function memberRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  // Analytics (overview routes first to avoid :id capture)
  fastify.get('/analytics/overview', getAnalyticsOverviewHandler);
  fastify.get('/analytics/at-risk', getAtRiskMembersHandler);
  fastify.get('/analytics/members', getMemberActivityAnalyticsHandler);
  fastify.get('/analytics/workshop/:workshopId/matrix', getCompletionMatrixHandler);
  fastify.get('/assignments', listAllAssignmentSubmissionsHandler);
  fastify.patch('/assignments/:submissionId/review', reviewAssignmentHandler);

  fastify.get('/managers', getManagersHandler);
  fastify.post('/managers', createManagerHandler);
  fastify.get('/badges/all', listAllBadgesHandler);
  // CSV export — accepts the same filter query params as the list
  // endpoint. Placed BEFORE `/` so no capture conflict.
  // Member 360 (MEMBER_CALL_PROFILE_SPECKIT.md) — static paths before /:id.
  fastify.get('/follow-ups/mine', myFollowUpsHandler);
  // Shopify Tech Setup Form submissions (e-commerce course) — static path before /:id
  fastify.get('/ecommerce-setup-forms', listSetupFormsHandler);
  fastify.get('/:id/ecommerce-setup-form', getMemberSetupFormHandler);
  fastify.patch('/:id/ecommerce-setup-form/review', reviewSetupFormHandler);
  fastify.patch('/follow-ups/:followUpId', updateFollowUpHandler);
  fastify.get('/:id/overview', getMemberOverviewHandler);
  fastify.post('/:id/reveal-contact', revealMemberContactHandler);
  fastify.get('/:id/call-notes', listCallNotesHandler);
  fastify.put('/:id/call-notes', saveCallNoteHandler);
  fastify.post('/:id/follow-ups', createFollowUpHandler);
  fastify.post('/:id/brief', memberBriefHandler);
  // Restrict Access (admin-only monthly video sets) - lib/restrictedAccess.ts
  fastify.get('/:id/restrict-access', getRestrictAccessHandler);
  fastify.put('/:id/restrict-access', setRestrictAccessHandler);
  fastify.post('/:id/restrict-access/courses/:courseId/unlock-next', unlockNextSetHandler);

  fastify.get('/export', exportMembersHandler);
  fastify.get('/online', listOnlineMembersHandler);
  fastify.get('/', listMembersHandler);
  fastify.post('/', createMemberHandler);
  fastify.get('/:id', getMemberHandler);
  fastify.put('/:id', updateMemberHandler);
  fastify.post('/:id/approve', approveMemberHandler);
  // Test accounts: unlock every course and mentorship video (lib/unlockAllVideos.ts).
  fastify.get('/:id/unlock-all-videos', getUnlockAllVideosHandler);
  fastify.put('/:id/unlock-all-videos', setUnlockAllVideosHandler);
  fastify.post('/:id/reject', rejectMemberHandler);
  fastify.post('/:id/request-changes', requestMemberChangesHandler);
  // Admin can force-sign-out every device this member is signed in on.
  // Useful when disabling a leaked account or after a support handoff.
  fastify.post('/:id/sessions/revoke', (req, reply) =>
    adminRevokeMemberSessions(fastify, req, reply));
  // Permanent delete is admin / super admin only.
  fastify.delete('/:id', { preHandler: requireAdminRole() }, deleteMemberHandler);
  fastify.get('/:id/progress', getMemberProgressHandler);
  fastify.get('/:id/badges', listMemberBadgesHandler);
  fastify.post('/:id/badges', assignBadgeHandler);
  fastify.delete('/:id/badges/:badgeId', removeBadgeHandler);
  fastify.get('/:id/enrollments', listMemberEnrollmentsHandler);
  fastify.post('/:id/enrollments', enrollMemberInWorkshopHandler);
  fastify.delete('/:id/enrollments/:workshopId', removeMemberEnrollmentHandler);
  fastify.get('/:id/watch-analytics', getMemberWatchAnalyticsHandler);
  fastify.get('/:id/activity-timeline', getMemberActivityTimelineHandler);
  fastify.get('/:id/daily-activity', getMemberDailyActivityHandler);
  fastify.post('/:id/coins', { preHandler: requireAdminRole() }, addMemberCoinsHandler);
  fastify.post('/coins/grant', { preHandler: requireAdminRole() }, grantCoinsHandler);

  // ARM-01: Admin revenue management for member mentorship dashboard
  fastify.get('/:id/mentorship/revenue',         getMemberRevenueAdminHandler);
  fastify.get('/:id/mentorship/revenue/history', getMemberRevenueHistoryAdminHandler);
  fastify.put('/:id/mentorship/revenue',         upsertMemberRevenueAdminHandler);

  // AL-01: Per-member points & activity log viewer
  fastify.get('/:id/tbt-activity-log', getMemberTbtActivityLogHandler);
}
