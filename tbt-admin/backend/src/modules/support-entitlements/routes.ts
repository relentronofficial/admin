import { FastifyInstance } from 'fastify';
import { requireAdminRole } from '../../lib/adminRole.js';
import { PLAN_DURATION_EDITOR_ROLES } from '../../lib/memberCallAllocation.js';
import {
  listPlanDurationsHandler,
  updatePlanDurationHandler,
  getMemberAllocationHandler,
  updateMemberAllocationHandler,
} from './allocation.controller.js';
import {
  listEntitlementsHandler,
  updateEntitlementHandler,
  listUsageHandler,
  recordUsageHandler,
  deleteUsageHandler,
  getMemberSupportQuotaHandler,
  listSupportSessionsHandler,
  createSupportSessionHandler,
  updateSupportSessionHandler,
  cancelSupportSessionHandler,
  deleteSupportSessionHandler,
  publishSupportSlotsHandler,
  listSupportSessionBookingsHandler,
  joinSupportSessionAudioHandler,
  listIncomingSupportCallsHandler,
  listSupportCallHostsHandler,
  endHostCallLegHandler,
  listCallHistoryHandler,
  getCallUsageHandler,
  updateCallUsageSettingsHandler,
  startCallRecordingHandler,
  stopCallRecordingHandler,
  getCallRecordingUrlHandler,
  markSupportBookingHandler,
  listCallCoinPricingHandler,
  updateCallCoinPricingHandler,
} from './controller.js';

export async function supportEntitlementsRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/', listEntitlementsHandler);
  fastify.put('/:plan', updateEntitlementHandler);
  fastify.get('/usage', listUsageHandler);
  fastify.post('/usage', recordUsageHandler);
  fastify.delete('/usage/:id', deleteUsageHandler);
  fastify.get('/member/:memberId', getMemberSupportQuotaHandler);
  // Plan durations + per-member call numbers (lib/memberCallAllocation.ts)
  fastify.get('/durations', listPlanDurationsHandler);
  fastify.put<{ Params: { plan: string; days: string } }>('/durations/:plan/:days', { preHandler: requireAdminRole(PLAN_DURATION_EDITOR_ROLES) }, updatePlanDurationHandler);
  fastify.get('/member/:memberId/allocation', getMemberAllocationHandler);
  fastify.put('/member/:memberId/allocation', updateMemberAllocationHandler);

  // Coin price per extra call once a member's included calls are used.
  fastify.get('/coin-pricing', listCallCoinPricingHandler);
  fastify.put('/coin-pricing/:category', updateCallCoinPricingHandler);

  // Expert Support Call sessions — role-gated in the handlers (admin/super_admin all, mentor own).
  fastify.get('/sessions/hosts', listSupportCallHostsHandler);
  fastify.get('/sessions', listSupportSessionsHandler);
  fastify.post('/sessions', createSupportSessionHandler);
  fastify.post('/sessions/bulk', publishSupportSlotsHandler);
  fastify.put('/sessions/:id', updateSupportSessionHandler);
  fastify.post('/sessions/:id/cancel', cancelSupportSessionHandler);
  fastify.delete('/sessions/:id', deleteSupportSessionHandler);
  fastify.get('/sessions/:id/bookings', listSupportSessionBookingsHandler);
  fastify.post('/sessions/:id/join', joinSupportSessionAudioHandler);
  fastify.get('/calls/incoming', listIncomingSupportCallsHandler);
  fastify.post('/calls/legs/:legId/end', endHostCallLegHandler);
  fastify.get('/calls/history', listCallHistoryHandler);
  fastify.get('/calls/usage', getCallUsageHandler);
  fastify.put('/calls/usage-settings', updateCallUsageSettingsHandler);
  fastify.post('/sessions/:id/recording/start', startCallRecordingHandler);
  fastify.post('/sessions/:id/recording/stop', stopCallRecordingHandler);
  fastify.get('/calls/recordings/:recId/url', getCallRecordingUrlHandler);
  fastify.put('/bookings/:id/status', markSupportBookingHandler);
}
