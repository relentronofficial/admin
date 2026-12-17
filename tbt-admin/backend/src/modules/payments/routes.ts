import type { FastifyInstance } from 'fastify';
import {
  getPaymentStatsHandler,
  getPaymentListHandler,
  getPaymentAnalyticsHandler,
  razorpaySyncHandler,
  approvePaymentHandler,
  refundPaymentHandler,
  getRevenueByCourseHandler,
  razorpayReconcileHandler,
  markPaymentManualHandler,
  markPaymentDuplicateHandler,
} from './controller.js';
import { requireAdminRole } from '../../lib/adminRole.js';

export async function paymentRoutes(fastify: FastifyInstance) {
  // Money movements are admin / super admin only (lib/adminRole.ts).
  const sensitive = requireAdminRole();
  fastify.get('/stats', { preHandler: fastify.authenticate }, getPaymentStatsHandler);
  fastify.get('/list', { preHandler: fastify.authenticate }, getPaymentListHandler);
  fastify.get('/analytics', { preHandler: fastify.authenticate }, getPaymentAnalyticsHandler);
  fastify.get('/revenue-by-course', { preHandler: fastify.authenticate }, getRevenueByCourseHandler);
  fastify.get('/razorpay-reconcile', { preHandler: fastify.authenticate }, razorpayReconcileHandler);
  fastify.get('/:paymentId/razorpay-sync', { preHandler: fastify.authenticate }, razorpaySyncHandler);
  fastify.post('/:paymentId/approve', { preHandler: [fastify.authenticate, sensitive] }, approvePaymentHandler);
  fastify.post('/:paymentId/mark-manual', { preHandler: [fastify.authenticate, sensitive] }, markPaymentManualHandler);
  fastify.post('/:paymentId/mark-duplicate', { preHandler: [fastify.authenticate, sensitive] }, markPaymentDuplicateHandler);
  fastify.post('/:paymentId/refund', { preHandler: [fastify.authenticate, sensitive] }, refundPaymentHandler);
}
