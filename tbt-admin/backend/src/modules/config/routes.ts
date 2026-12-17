import { FastifyInstance } from 'fastify';
import {
  getSiteConfigHandler, updateSiteConfigHandler,
  getUiStringsHandler, updateUiStringsHandler,
  listNavItemsHandler, createNavItemHandler, updateNavItemHandler, deleteNavItemHandler, reorderNavItemsHandler,
  getProductsPageConfigHandler, updateProductsPageConfigHandler,
  getResourcesPageConfigHandler, updateResourcesPageConfigHandler,
  listModuleConfigsHandler, updateModuleConfigHandler,
} from './controller.js';
import { requireAdminRole } from '../../lib/adminRole.js';

export async function configRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  // Reading settings is open to every admin; changing site-wide settings is
  // admin / super admin only.
  const settingsWrite = { preHandler: requireAdminRole() };

  fastify.get('/site', getSiteConfigHandler);
  fastify.put('/site', settingsWrite, updateSiteConfigHandler);

  fastify.get('/ui-strings', getUiStringsHandler);
  fastify.put('/ui-strings', settingsWrite, updateUiStringsHandler);

  fastify.get('/nav', listNavItemsHandler);
  fastify.post('/nav', settingsWrite, createNavItemHandler);
  fastify.put('/nav/reorder', settingsWrite, reorderNavItemsHandler);
  fastify.put('/nav/:id', settingsWrite, updateNavItemHandler);
  fastify.delete('/nav/:id', settingsWrite, deleteNavItemHandler);

  fastify.get('/products-page', getProductsPageConfigHandler);
  fastify.put('/products-page', settingsWrite, updateProductsPageConfigHandler);

  fastify.get('/resources-page', getResourcesPageConfigHandler);
  fastify.put('/resources-page', settingsWrite, updateResourcesPageConfigHandler);

  fastify.get('/modules', listModuleConfigsHandler);
  fastify.put('/modules/:name', settingsWrite, updateModuleConfigHandler);
}
