import type { FastifyInstance } from 'fastify';
import {
  adminGetWhatsappCopyHandler,
  adminListWhatsappSendsHandler,
  adminSendWhatsappNowHandler,
  adminSetWhatsappCopyHandler,
} from './whatsappCopy.controller.js';
import {
  adminCreateGroupHandler,
  adminListGroupsHandler,
  adminGetGroupHandler,
  adminUpdateGroupHandler,
  adminDeleteGroupHandler,
  adminAddMembersHandler,
  adminRemoveMemberHandler,
  adminPinMessageHandler,
  adminUnpinMessageHandler,
  adminSetAnnouncementOnlyHandler,
  adminSetDisappearingHandler,
  memberSetDisappearingHandler,
  adminListGroupMessagesHandler,
  adminSendMessageHandler,
  adminRaiseTicketHandler,
  adminEditMessageHandler,
  adminDeleteMessageHandler,
  adminForwardMessageHandler,
  adminMessageInfoHandler,
  memberListMyGroupsHandler,
  memberGetGroupHandler,
  memberListMessagesHandler,
  memberSendMessageHandler,
  memberEditMessageHandler,
  memberDeleteMessageHandler,
  memberToggleReactionHandler,
  memberVotePollHandler,
  memberMarkReadHandler,
  memberSearchMessagesHandler,
  memberLeaveGroupHandler,
  memberGetGroupPresenceHandler,
  memberForwardMessageHandler,
  memberMuteGroupHandler,
  memberStarMessageHandler,
  memberUnstarMessageHandler,
  memberListStarredHandler,
  memberListPinnedHandler,
  memberPinMessageHandler,
  memberUnpinMessageHandler,
  memberMessageInfoHandler,
  memberListGroupMediaHandler,
  memberRaiseTicketHandler,
} from './controller.js';
import { liveLocationHandlers } from '../../lib/chatLocationHandlers.js';
import {
  adminListScheduledHandler,
  adminBulkCreateRelativeHandler,
  adminCreateScheduledHandler,
  adminGetScheduleStartHandler,
  adminSetScheduleStartHandler,
  adminUpdateScheduledHandler,
  adminSetScheduledStatusHandler,
  adminDeleteScheduledHandler,
} from './scheduled.controller.js';

/**
 * Chat groups (WhatsApp-inspired) routes at `/api/chat-groups`.
 *   * `/api/chat-groups/admin/*` — Clerk auth. Full group + member CRUD.
 *   * `/api/chat-groups/*`       — JWT-cookie auth. Members read/write
 *                                    the groups they belong to.
 */
export async function chatGroupsRoutes(fastify: FastifyInstance) {
  const adminLive = liveLocationHandlers('groupAdmin');
  const memberLive = liveLocationHandlers('groupMember');
  // ── Admin (Clerk) ───────────────────────────────────────────────
  fastify.register(
    async (adminScope) => {
      adminScope.addHook('preHandler', adminScope.authenticate);
      adminScope.get('/', adminListGroupsHandler);
      adminScope.get('/:id', adminGetGroupHandler);
      adminScope.post('/', adminCreateGroupHandler);
      adminScope.put('/:id', adminUpdateGroupHandler);
      adminScope.delete('/:id', adminDeleteGroupHandler);
      adminScope.post('/:id/members', adminAddMembersHandler);
      adminScope.delete('/:id/members/:memberId', adminRemoveMemberHandler);
      adminScope.post('/:id/messages/:messageId/pin', adminPinMessageHandler);
      adminScope.delete('/:id/messages/:messageId/pin', adminUnpinMessageHandler);
      adminScope.patch('/:id/announcement-only', adminSetAnnouncementOnlyHandler);
      adminScope.patch('/:id/disappearing', adminSetDisappearingHandler);
      adminScope.get('/:id/messages', adminListGroupMessagesHandler);
      adminScope.post('/:id/messages', adminSendMessageHandler);
      adminScope.post('/:id/messages/:messageId/raise-ticket', adminRaiseTicketHandler);
      adminScope.put('/:id/messages/:messageId', adminEditMessageHandler);
      adminScope.delete('/:id/messages/:messageId', adminDeleteMessageHandler);
      adminScope.post('/:id/messages/:messageId/forward', adminForwardMessageHandler);
      adminScope.get('/:id/messages/:messageId/info', adminMessageInfoHandler);
      adminScope.patch('/:id/messages/:messageId/location', adminLive.update);
      adminScope.post('/:id/messages/:messageId/location/stop', adminLive.stop);
      // Scheduled messages (one-time or daily) — scheduled.controller.ts
      adminScope.get('/:id/scheduled-messages', adminListScheduledHandler);
      adminScope.post('/:id/scheduled-messages', adminCreateScheduledHandler);
      adminScope.post('/:id/scheduled-messages/bulk', adminBulkCreateRelativeHandler);
      adminScope.get('/:id/schedule-start', adminGetScheduleStartHandler);
      adminScope.put('/:id/schedule-start', adminSetScheduleStartHandler);
      adminScope.put('/:id/scheduled-messages/:scheduleId', adminUpdateScheduledHandler);
      adminScope.patch('/:id/scheduled-messages/:scheduleId/status', adminSetScheduledStatusHandler);
      adminScope.delete('/:id/scheduled-messages/:scheduleId', adminDeleteScheduledHandler);
      // WhatsApp copies of the scheduled messages — whatsappCopy.controller.ts
      adminScope.get('/:id/whatsapp', adminGetWhatsappCopyHandler);
      adminScope.put('/:id/whatsapp', adminSetWhatsappCopyHandler);
      adminScope.post('/:id/scheduled-messages/:scheduleId/whatsapp-now', adminSendWhatsappNowHandler);
      adminScope.get('/:id/scheduled-messages/:scheduleId/whatsapp-sends', adminListWhatsappSendsHandler);
    },
    { prefix: '/admin' },
  );

  // ── Member (JWT cookie) ─────────────────────────────────────────
  fastify.register(async (userScope) => {
    userScope.addHook('preHandler', userScope.authenticateUser);
    userScope.get('/mine', memberListMyGroupsHandler);
    userScope.get('/starred', memberListStarredHandler);
    userScope.get('/:id', memberGetGroupHandler);
    userScope.get('/:id/messages', memberListMessagesHandler);
    userScope.post('/:id/messages', memberSendMessageHandler);
    userScope.put('/:id/messages/:messageId', memberEditMessageHandler);
    userScope.delete('/:id/messages/:messageId', memberDeleteMessageHandler);
    userScope.post('/:id/messages/:messageId/react', memberToggleReactionHandler);
    userScope.post('/:id/messages/:messageId/vote', memberVotePollHandler);
    userScope.post('/:id/messages/:messageId/forward', memberForwardMessageHandler);
    userScope.post('/:id/messages/:messageId/star', memberStarMessageHandler);
    userScope.delete('/:id/messages/:messageId/star', memberUnstarMessageHandler);
    userScope.get('/:id/pinned', memberListPinnedHandler);
    userScope.post('/:id/messages/:messageId/pin', memberPinMessageHandler);
    userScope.delete('/:id/messages/:messageId/pin', memberUnpinMessageHandler);
    userScope.get('/:id/messages/:messageId/info', memberMessageInfoHandler);
    userScope.patch('/:id/messages/:messageId/location', memberLive.update);
    userScope.post('/:id/messages/:messageId/location/stop', memberLive.stop);
    userScope.post('/:id/messages/:messageId/raise-ticket', memberRaiseTicketHandler);
    userScope.patch('/:id/disappearing', memberSetDisappearingHandler);
    userScope.post('/:id/mute', memberMuteGroupHandler);
    userScope.post('/:id/read', memberMarkReadHandler);
    userScope.get('/:id/search', memberSearchMessagesHandler);
    userScope.get('/:id/presence', memberGetGroupPresenceHandler);
    userScope.post('/:id/leave', memberLeaveGroupHandler);
    userScope.get('/:id/media', memberListGroupMediaHandler);
  });
}
