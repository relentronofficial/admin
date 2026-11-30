import { FastifyInstance } from 'fastify';
import {
  listAdminConversationsHandler,
  getAdminConversationMessagesHandler,
  sendAdminChatMessageHandler,
  editAdminChatMessageHandler,
  deleteAdminChatMessageHandler,
  closeConversationHandler,
  raiseTicketFromDmHandler,
  toggleDmReactionHandler,
  forwardDmMessageHandler,
  toggleDmPinHandler,
  toggleDmAdminStarHandler,
  listAdminStarredMessagesHandler,
} from './controller.js';
import { liveLocationHandlers } from '../../lib/chatLocationHandlers.js';

export async function conversationsRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  const live = liveLocationHandlers('directAdmin');

  fastify.get('/',         listAdminConversationsHandler);
  fastify.get('/starred',  listAdminStarredMessagesHandler);   // before /:id to avoid param conflict

  fastify.get('/:id/messages', getAdminConversationMessagesHandler);
  fastify.post('/:id/messages', {
    schema: {
      body: {
        type: 'object',
        // Text, an attachment or a location — checked by the handler.
        properties: { body: { type: 'string', maxLength: 5000 } },
      },
    },
  }, sendAdminChatMessageHandler);
  fastify.put('/:id/messages/:messageId',                      editAdminChatMessageHandler);
  fastify.delete('/:id/messages/:messageId',                   deleteAdminChatMessageHandler);
  fastify.post('/:id/messages/:messageId/raise-ticket',        raiseTicketFromDmHandler);
  fastify.post('/:id/messages/:messageId/react',               toggleDmReactionHandler);
  fastify.post('/:id/messages/:messageId/forward',             forwardDmMessageHandler);
  fastify.patch('/:id/messages/:messageId/pin',                toggleDmPinHandler);
  fastify.patch('/:id/messages/:messageId/star',               toggleDmAdminStarHandler);
  fastify.patch('/:id/messages/:messageId/location',           live.update);
  fastify.post('/:id/messages/:messageId/location/stop',       live.stop);
  fastify.patch('/:id/close',                                  closeConversationHandler);
}
