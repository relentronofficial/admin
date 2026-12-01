import type { FastifyInstance } from 'fastify';
import * as home from './controller.js';

/**
 * Sign-in for the /home page only (`/api/home`). It has its own codes, its own
 * cookie and its own tables: it never reads or sets the member session.
 */
export async function homeRoutes(fastify: FastifyInstance) {
  fastify.post('/code', home.sendCodeHandler);
  fastify.post('/verify', home.verifyCodeHandler);
  fastify.get('/me', home.meHandler);
  fastify.put('/profile', home.saveProfileHandler);
  fastify.put('/path', home.savePathHandler);
  fastify.post('/logout', home.logoutHandler);

  // Admin list (Clerk).
  fastify.get('/admin/signups', { preHandler: [fastify.authenticate] }, home.listSignupsHandler);
}
