import { FastifyInstance } from 'fastify';
import { pubSiteConfigHandler, pubNavItemsHandler, pubUiStringsHandler, pubMemberSyncHandler, livekitWebhookHandler, pubSessionCheckHandler, pubHomeHeroHandler, pubHomeSectionsHandler, pubCourseCertVerifyHandler, pubLegalPageHandler, pubEbookPreviewHandler, whatsappIntakeHandler, pubCourseFaqsHandler, pubModuleFaqsHandler } from './controller.js';
import { trymZrmPaymentHandler } from './trymZrm.js';
import { env } from '../../config/env.js';
import { hasWebhookSecret } from '../../lib/webhookSecret.js';

export async function pubRoutes(fastify: FastifyInstance) {
  fastify.get('/config/site', pubSiteConfigHandler);
  fastify.get('/config/nav', pubNavItemsHandler);
  fastify.get('/config/ui-strings', pubUiStringsHandler);
  fastify.get('/session-check', pubSessionCheckHandler);
  fastify.get('/home/hero', pubHomeHeroHandler);
  fastify.get('/home/sections', pubHomeSectionsHandler);
  fastify.post('/auth/sync', pubMemberSyncHandler);
  fastify.get('/legal/:slug', pubLegalPageHandler);
  fastify.get('/module-faqs', pubModuleFaqsHandler);

  // LiveKit webhook — accepts raw text/string body for HMAC verification
  fastify.addContentTypeParser('application/webhook+json', { parseAs: 'string' }, (req, body, done) => {
    done(null, body);
  });
  fastify.post('/workshops/livekit/webhook', livekitWebhookHandler);
  // Trym → ZRM course unlock (X-TBT-Secret; lib/trymZrm.ts)
  fastify.post('/trym/zrm-payment', trymZrmPaymentHandler);

  fastify.get('/certificates/course/:certId', pubCourseCertVerifyHandler);
  fastify.get('/ebooks/:slug', pubEbookPreviewHandler);
  fastify.get('/course-faqs', pubCourseFaqsHandler);

  // WhatsApp → autonomous dev pipeline. The sender number inside the body can be
  // faked, so the URL must also carry ?secret=<CRON_SECRET> (same as /api/devops).
  fastify.post('/whatsapp-intake', async (req, reply) => {
    if (!hasWebhookSecret((req.query as any)?.secret, env.CRON_SECRET)) {
      return reply.status(401).send({ error: 'invalid secret' });
    }
    return whatsappIntakeHandler(req, reply);
  });
}
