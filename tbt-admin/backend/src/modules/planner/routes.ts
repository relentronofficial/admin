import type { FastifyInstance } from 'fastify';
import {
  adminAttendeesHandler, adminCreateEventHandler, adminDecideRequestHandler, adminDeleteEventHandler,
  adminListEventsHandler, adminListRequestsHandler, adminMarkAttendanceHandler, adminResetCheckInCodeHandler,
  adminUpdateEventHandler,
  memberCancelRequestHandler, memberCheckInHandler, memberIcsHandler, memberLatestHandler, memberPayHandler,
  memberPlannerHandler, memberRequestHandler, memberVerifyPaymentHandler,
} from './controller.js';

/**
 * Member calendar / planner at `/api/planner`.
 *   * `/api/planner/admin/*` — Clerk auth: events, add-on requests, attendance, check-in QR.
 *   * `/api/planner/*`       — JWT cookie, always scoped to `req.memberId`.
 * Paid add-ons are confirmed by /pay/verify or the shared Razorpay webhook
 * (`/api/user/courses/razorpay/webhook` → lib/plannerData.ts handlePlannerWebhookEvent).
 */
export async function plannerRoutes(fastify: FastifyInstance) {
  fastify.register(
    async (admin) => {
      admin.addHook('preHandler', admin.authenticate);
      admin.get('/events', adminListEventsHandler);
      admin.post('/events', adminCreateEventHandler);
      admin.put('/events/:id', adminUpdateEventHandler);
      admin.delete('/events/:id', adminDeleteEventHandler);
      admin.get('/events/:id/attendees', adminAttendeesHandler);
      admin.post('/events/:id/attendance', adminMarkAttendanceHandler);
      admin.post('/events/:id/check-in-code', adminResetCheckInCodeHandler);
      admin.get('/requests', adminListRequestsHandler);
      admin.post('/requests/:id/decide', adminDecideRequestHandler);
    },
    { prefix: '/admin' },
  );

  fastify.register(async (member) => {
    member.addHook('preHandler', member.authenticateUser);
    member.get('/', memberPlannerHandler);
    member.get('/latest', memberLatestHandler);
    member.post('/events/:id/request', memberRequestHandler);
    member.delete('/events/:id/request', memberCancelRequestHandler);
    member.post('/events/:id/pay', memberPayHandler);
    member.post('/events/:id/pay/verify', memberVerifyPaymentHandler);
    member.post('/events/:id/check-in', memberCheckInHandler);
    member.get('/events/:id/ics', memberIcsHandler);
  });
}
