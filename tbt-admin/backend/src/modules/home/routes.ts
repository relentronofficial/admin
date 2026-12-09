import type { FastifyInstance } from 'fastify';
import * as home from './controller.js';
import * as zrm from './zrm.controller.js';
import * as trymAdmin from './trymAdmin.controller.js';

/**
 * Sign-in for the /home page only (`/api/home`). It has its own codes, its own
 * cookie and its own tables. The one link to the member session: a verified code
 * for a member (lib/homeMember.ts) also signs them in to the platform, and signing
 * out here signs them out of it.
 */
export async function homeRoutes(fastify: FastifyInstance) {
  fastify.post('/code', home.sendCodeHandler);
  fastify.post('/verify', home.verifyCodeHandler);
  fastify.get('/me', home.meHandler);
  fastify.put('/profile', home.saveProfileHandler);
  fastify.put('/path', home.savePathHandler);
  fastify.post('/logout', home.logoutHandler);
  fastify.post('/enter', home.enterHandler);

  // Admin list (Clerk).
  fastify.get('/admin/signups', { preHandler: [fastify.authenticate] }, home.listSignupsHandler);

  // ZRM workshop (zrm.controller.ts): the person's 3 days, and the admin's runs.
  fastify.get('/zrm', zrm.zrmGetHandler);
  fastify.post('/zrm/days/:dayNumber/answer', zrm.zrmAnswerHandler);
  // The same workshop on the ZRM course page (member session; bought course unlocks it).
  fastify.get('/member/zrm', { preHandler: [fastify.authenticateUser] }, zrm.zrmMemberGetHandler);
  fastify.post<{ Params: { dayNumber: string } }>('/member/zrm/days/:dayNumber/answer', { preHandler: [fastify.authenticateUser] }, zrm.zrmMemberAnswerHandler);
  fastify.put<{ Params: { dayNumber: string } }>('/member/zrm/days/:dayNumber/tasks', { preHandler: [fastify.authenticateUser] }, zrm.zrmMemberTaskHandler);
  fastify.put<{ Body: { items?: unknown } }>('/member/zrm/prep', { preHandler: [fastify.authenticateUser] }, zrm.zrmMemberPrepHandler);
  fastify.get('/member/zrm/certificate', { preHandler: [fastify.authenticateUser] }, zrm.zrmMemberCertificateHandler);
  await fastify.register(async (scope) => {
    scope.addHook('preHandler', fastify.authenticate);
    scope.get('/settings', zrm.zrmAdminGetSettingsHandler);
    scope.put('/settings', zrm.zrmAdminSaveSettingsHandler);
    scope.put('/sales-page', zrm.zrmAdminSaveSalesPageHandler);
    scope.get('/runs', zrm.zrmAdminListRunsHandler);
    scope.post('/runs', zrm.zrmAdminCreateRunHandler);
    scope.put('/runs/:id', zrm.zrmAdminUpdateRunHandler);
    scope.delete('/runs/:id', zrm.zrmAdminDeleteRunHandler);
    scope.post('/runs/:id/live', zrm.zrmAdminSetLiveHandler);
    scope.get('/runs/:id/attendance', zrm.zrmAdminAttendanceHandler);
    scope.put('/days/:dayId/attendance', zrm.zrmAdminMarkAttendanceHandler);
    scope.post('/days/:dayId/bonus-videos', zrm.zrmAdminAddBonusHandler);
    scope.put('/days/:dayId/bonus-videos/reorder', zrm.zrmAdminReorderBonusHandler);
    scope.put('/days/:dayId/bonus-videos/:videoId', zrm.zrmAdminUpdateBonusHandler);
    scope.delete('/days/:dayId/bonus-videos/:videoId', zrm.zrmAdminDeleteBonusHandler);
    // 3-day completion bonus (ZRM-wide; shown once a person attended all 3 days)
    scope.get('/completion-bonus', zrm.zrmAdminListCompletionBonusHandler);
    scope.post('/completion-bonus', zrm.zrmAdminAddCompletionBonusHandler);
    scope.put('/completion-bonus/reorder', zrm.zrmAdminReorderCompletionBonusHandler);
    scope.put('/completion-bonus/:videoId', zrm.zrmAdminUpdateCompletionBonusHandler);
    scope.delete('/completion-bonus/:videoId', zrm.zrmAdminDeleteCompletionBonusHandler);
    // Trym payments (Trym → ZRM course unlock webhook; trymAdmin.controller.ts)
    scope.get('/trym/payments', trymAdmin.trymAdminListHandler);
    scope.get('/trym/payments/:id', trymAdmin.trymAdminGetHandler);
    scope.post('/trym/payments/:id/grant', trymAdmin.trymAdminGrantHandler);
    scope.post('/trym/payments/:id/rematch', trymAdmin.trymAdminRematchHandler);
    scope.post('/trym/payments/:id/review', trymAdmin.trymAdminReviewHandler);
    scope.get('/trym/rejections', trymAdmin.trymAdminRejectionsHandler);
    scope.get('/trym/payments/export.csv', trymAdmin.trymAdminExportHandler);
    scope.get('/trym/payments/:id/suggestions', trymAdmin.trymAdminSuggestionsHandler);
    scope.post('/trym/payments/:id/create-member', trymAdmin.trymAdminCreateMemberHandler);
    scope.post('/trym/payments/:id/undo', trymAdmin.trymAdminUndoHandler);
    scope.get('/trym/daily', trymAdmin.trymAdminDailyHandler);
    scope.post('/trym/check', trymAdmin.trymAdminCheckHandler);
    scope.put('/trym/settings', trymAdmin.trymAdminSettingsHandler);
  }, { prefix: '/admin/zrm' });
}
