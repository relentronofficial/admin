import { requireAdminRole } from '../../lib/adminRole.js';
import { FastifyInstance } from 'fastify';
import {
  listPendingPurchasesHandler,
  listAllPurchasesHandler,
  approvePurchaseHandler,
  rejectPurchaseHandler,
  getCreditPricingHandler,
  updateCreditPricingHandler,
  listCoinPackagesAdminHandler,
  createCoinPackageHandler,
  updateCoinPackageHandler,
  deleteCoinPackageHandler,
} from './controller.js';

export async function creditsRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/pending', listPendingPurchasesHandler);
  fastify.get('/all', listAllPurchasesHandler);
  fastify.post<{ Params: { id: string } }>('/:id/approve', { preHandler: requireAdminRole() }, approvePurchaseHandler);
  fastify.post<{ Params: { id: string } }>('/:id/reject', { preHandler: requireAdminRole() }, rejectPurchaseHandler);
  fastify.get('/pricing', getCreditPricingHandler);
  fastify.put<{ Params: { creditType: string } }>('/pricing/:creditType', { preHandler: requireAdminRole() }, updateCreditPricingHandler);

  // TBT coin packages sold via Razorpay
  fastify.get('/coin-packages', listCoinPackagesAdminHandler);
  fastify.post('/coin-packages', { preHandler: requireAdminRole() }, createCoinPackageHandler);
  fastify.put<{ Params: { id: string } }>('/coin-packages/:id', { preHandler: requireAdminRole() }, updateCoinPackageHandler);
  fastify.delete<{ Params: { id: string } }>('/coin-packages/:id', { preHandler: requireAdminRole() }, deleteCoinPackageHandler);
}
