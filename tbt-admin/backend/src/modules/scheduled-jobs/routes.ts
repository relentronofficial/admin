import type { FastifyInstance } from 'fastify';
import { listScheduledJobsHandler, previewScheduledJobHandler, setScheduledJobHandler } from './controller.js';

/** Admin → System → Scheduled Jobs (Clerk; Admin/Super Admin only, checked in each handler). */
export async function scheduledJobRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.get('/', listScheduledJobsHandler);
  fastify.get('/:key/preview', previewScheduledJobHandler);
  fastify.put('/:key', setScheduledJobHandler);
}
