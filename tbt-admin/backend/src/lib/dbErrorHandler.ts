import type { FastifyInstance } from 'fastify';
import { DB_UNAVAILABLE_MESSAGE, DB_UNAVAILABLE_RETRY_AFTER_S, isTransientDbError } from './dbResilience.js';

/**
 * Root error handler: a request that failed because the database is briefly
 * unreachable answers 503 + Retry-After (not 500). Every other error is passed
 * back to Fastify's default handling unchanged (status codes, validation 400s,
 * error logging). Install before any route is registered.
 */
export function installDbAwareErrorHandler(fastify: FastifyInstance): void {
  fastify.setErrorHandler(function dbAwareErrorHandler(error, request, reply) {
    if (isTransientDbError(error)) {
      request.log.warn({ err: error, url: request.url }, 'database unavailable — answering 503');
      return reply
        .status(503)
        .header('Retry-After', String(DB_UNAVAILABLE_RETRY_AFTER_S))
        .send({ success: false, data: null, error: DB_UNAVAILABLE_MESSAGE });
    }
    // Sending the error from inside an error handler hands it to Fastify's
    // default handler, so non-database errors behave exactly as before.
    return reply.send(error);
  });
}
