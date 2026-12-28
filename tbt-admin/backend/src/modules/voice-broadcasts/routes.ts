import type { FastifyInstance } from 'fastify';
import {
  cancelBroadcastHandler,
  createBroadcastHandler,
  deleteBroadcastHandler,
  listBroadcastsHandler,
  listCallsHandler,
  recipientsHandler,
  updateBroadcastHandler,
} from './controller.js';

// Admin-only (Clerk); Admin / Super Admin checked in the handlers.
// Calls are started by the "voice_broadcasts" scheduled job, never by these routes.
export async function voiceBroadcastRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.get('/', listBroadcastsHandler);
  fastify.get('/recipients', recipientsHandler);
  fastify.post('/', createBroadcastHandler);
  fastify.get('/:id/calls', listCallsHandler);
  fastify.put('/:id', updateBroadcastHandler);
  fastify.post('/:id/cancel', cancelBroadcastHandler);
  fastify.delete('/:id', deleteBroadcastHandler);
}
