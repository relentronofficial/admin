import type { FastifyInstance } from 'fastify';
import {
  adminCreateEventHandler, adminDecideRequestHandler, adminDeleteEventHandler, adminListEventsHandler,
  adminListRequestsHandler, adminUpdateEventHandler,
  memberCancelRequestHandler, memberPlannerHandler, memberRequestHandler,
} from './controller.js';

/**
 * Member calendar / planner at `/api/planner`.
 *   * `/api/planner/admin/*` — Clerk auth: manage events, confirm/decline add-on requests.
 *   * `/api/planner/*`       — JWT cookie, always scoped to `req.memberId`.
 */
export async function plannerRoutes(fastify: FastifyInstance) {
  fastify.register(
    async (admin) => {
      admin.addHook('preHandler', admin.authenticate);
      admin.get('/events', adminListEventsHandler);
      admin.post('/events', adminCreateEventHandler);
      admin.put('/events/:id', adminUpdateEventHandler);
      admin.delete('/events/:id', adminDeleteEventHandler);
      admin.get('/requests', adminListRequestsHandler);
      admin.post('/requests/:id/decide', adminDecideRequestHandler);
    },
    { prefix: '/admin' },
  );

  fastify.register(async (member) => {
    member.addHook('preHandler', member.authenticateUser);
    member.get('/', memberPlannerHandler);
    member.post('/events/:id/request', memberRequestHandler);
    member.delete('/events/:id/request', memberCancelRequestHandler);
  });
}
