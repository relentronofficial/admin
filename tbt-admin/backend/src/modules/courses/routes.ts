import { FastifyInstance } from 'fastify';
import {
  listCoursesHandler, createCourseHandler, getCourseHandler,
  updateCourseHandler, deleteCourseHandler, publishCourseHandler,
  listEnrollmentsHandler, updateCurriculumHandler,
  listCourseEpisodesHandler, createCourseEpisodeHandler,
  updateCourseEpisodeHandler, deleteCourseEpisodeHandler, reorderCourseEpisodesHandler,
  listCoursePaymentsHandler,
  repairPackageAccessHandler,
  listCourseAccessHandler, grantCourseAccessHandler, revokeCourseAccessHandler,
  approveCoursePaymentHandler, refundCoursePaymentHandler,
  getCourseAnalyticsHandler, getCourseLeaderboardAdminHandler,
  listCourseBadgesHandler, createCourseBadgeHandler, updateCourseBadgeHandler,
  deleteCourseBadgeHandler, awardCourseBadgeHandler,
  resetMemberCourseProgressHandler, unlockAllLessonsForMemberHandler,
  listEpisodeResourcesHandler, createEpisodeResourceHandler,
  updateEpisodeResourceHandler, deleteEpisodeResourceHandler, reorderEpisodeResourcesHandler,
  listEpisodeTasksHandler, createEpisodeTaskHandler,
  updateEpisodeTaskHandler, deleteEpisodeTaskHandler, reorderEpisodeTasksHandler,
  listEpisodeTaskSubmissionsHandler, reviewEpisodeTaskSubmissionHandler,
  listCourseSectionsHandler, createCourseSectionHandler,
  updateCourseSectionHandler, deleteCourseSectionHandler, reorderCourseSectionsHandler,
  listCourseModulesHandler, createCourseModuleHandler,
  updateCourseModuleHandler, deleteCourseModuleHandler, reorderCourseModulesHandler,
  listCourseFaqsAdminHandler, createCourseFaqHandler, updateCourseFaqHandler,
  deleteCourseFaqHandler, reorderCourseFaqsHandler,
  listEpisodeFormSubmissionsHandler,
} from './controller.js';
import { requireAdminRole } from '../../lib/adminRole.js';

export async function courseRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  // Static paths before /:id to prevent param capture
  fastify.get('/payments', listCoursePaymentsHandler);
  fastify.post('/payments/repair-package-access', { preHandler: requireAdminRole() }, repairPackageAccessHandler);

  fastify.get('/', listCoursesHandler);
  fastify.post('/', createCourseHandler);
  fastify.get('/:id', getCourseHandler);
  fastify.put('/:id', updateCourseHandler);
  fastify.delete('/:id', deleteCourseHandler);
  fastify.post('/:id/publish', publishCourseHandler);
  fastify.get('/:id/enrollments', listEnrollmentsHandler);
  fastify.post('/:id/curriculum', updateCurriculumHandler);

  // Access management
  fastify.get('/:id/access', listCourseAccessHandler);
  fastify.post('/:id/grant-access', { preHandler: requireAdminRole() }, grantCourseAccessHandler);
  fastify.delete('/:id/access/:accessId', { preHandler: requireAdminRole() }, revokeCourseAccessHandler);
  fastify.post('/:id/payments/:paymentId/approve', { preHandler: requireAdminRole() }, approveCoursePaymentHandler);
  fastify.post('/:id/payments/:paymentId/refund', { preHandler: requireAdminRole() }, refundCoursePaymentHandler);

  // Analytics & leaderboard
  fastify.get('/:id/analytics', getCourseAnalyticsHandler);
  fastify.get('/:id/leaderboard', getCourseLeaderboardAdminHandler);

  // Badges
  fastify.get('/:id/badges', listCourseBadgesHandler);
  fastify.post('/:id/badges', createCourseBadgeHandler);
  fastify.put('/:id/badges/:badgeId', updateCourseBadgeHandler);
  fastify.delete('/:id/badges/:badgeId', deleteCourseBadgeHandler);
  fastify.post('/:id/badges/:badgeId/award', awardCourseBadgeHandler);

  // Per-member progression controls (sequential-unlock admin overrides)
  fastify.post('/:id/members/:memberId/reset-progress', resetMemberCourseProgressHandler);
  fastify.post('/:id/members/:memberId/unlock-all', unlockAllLessonsForMemberHandler);

  // Sections (static 'reorder' before /:sectionId to avoid param capture)
  fastify.get('/:id/sections', listCourseSectionsHandler);
  fastify.post('/:id/sections', createCourseSectionHandler);
  fastify.put('/:id/sections/reorder', reorderCourseSectionsHandler);
  fastify.put('/:id/sections/:sectionId', updateCourseSectionHandler);
  fastify.delete('/:id/sections/:sectionId', deleteCourseSectionHandler);

  // Modules (static 'reorder' before /:moduleId to avoid param capture)
  fastify.get('/:id/modules', listCourseModulesHandler);
  fastify.post('/:id/modules', createCourseModuleHandler);
  fastify.put('/:id/modules/reorder', reorderCourseModulesHandler);
  fastify.put('/:id/modules/:moduleId', updateCourseModuleHandler);
  fastify.delete('/:id/modules/:moduleId', deleteCourseModuleHandler);

  // Course Page FAQs (global — not per-course)
  fastify.get('/faqs', listCourseFaqsAdminHandler);
  fastify.post('/faqs', createCourseFaqHandler);
  fastify.put('/faqs/reorder', reorderCourseFaqsHandler);
  fastify.put('/faqs/:faqId', updateCourseFaqHandler);
  fastify.delete('/faqs/:faqId', deleteCourseFaqHandler);

  // Episodes
  fastify.get('/:id/episodes', listCourseEpisodesHandler);
  fastify.post('/:id/episodes', createCourseEpisodeHandler);
  fastify.put('/:id/episodes/reorder', reorderCourseEpisodesHandler);
  fastify.put('/episodes/:eid', updateCourseEpisodeHandler);
  fastify.delete('/episodes/:eid', deleteCourseEpisodeHandler);

  // Per-episode resources (static 'reorder' before /:rid to avoid param capture)
  fastify.get('/episodes/:eid/resources', listEpisodeResourcesHandler);
  fastify.post('/episodes/:eid/resources', createEpisodeResourceHandler);
  fastify.put('/episodes/:eid/resources/reorder', reorderEpisodeResourcesHandler);
  fastify.put('/episodes/:eid/resources/:rid', updateEpisodeResourceHandler);
  fastify.delete('/episodes/:eid/resources/:rid', deleteEpisodeResourceHandler);

  // Episode form submissions (admin read-only)
  fastify.get('/episodes/:eid/form-submissions', listEpisodeFormSubmissionsHandler);

  // Per-episode tasks
  fastify.get('/episodes/:eid/tasks', listEpisodeTasksHandler);
  fastify.post('/episodes/:eid/tasks', createEpisodeTaskHandler);
  fastify.put('/episodes/:eid/tasks/reorder', reorderEpisodeTasksHandler);
  fastify.put('/episodes/:eid/tasks/:tid', updateEpisodeTaskHandler);
  fastify.delete('/episodes/:eid/tasks/:tid', deleteEpisodeTaskHandler);
  fastify.get('/episodes/:eid/tasks/:tid/submissions', listEpisodeTaskSubmissionsHandler);
  fastify.put('/episodes/:eid/tasks/:tid/submissions/:sid/review', reviewEpisodeTaskSubmissionHandler);
}
