import { getMySetupFormHandler, submitMySetupFormHandler } from './ecommerceSetupForm.controller.js';
import { FastifyInstance } from 'fastify';
import {
  getMentorshipLockHandler,
  unlockMentorshipHandler,
  sendMentorshipPasswordCodeHandler,
  setMentorshipPasswordHandler,
} from './mentorshipLock.controller.js';
import {
  getMeHandler,
  updateMeHandler,
  updateAvatarHandler,
  uploadAvatarHandler,
  avatarPresignHandler,
  assignmentImagePresignHandler,
  assignmentFilePresignHandler,
  revokeDeviceHandler,
  registerFcmTokenHandler,
  removeFcmTokenHandler,
  getNotificationPrefsHandler,
  updateNotificationPrefsHandler,
  listUserCourseCategories,
  listCourseModuleTabsHandler,
  listUserCoursesHandler,
  getUserCourseHandler,
  enrollCourseHandler,
  getCertificateEligibilityHandler,
  getCourseCertificateHandler,
  getEnrollmentsHandler,
  getLessonProgressHandler,
  markLessonCompleteHandler,
  getDashboardStatsHandler,
  getContinueLearningHandler,
  listUserEventsHandler,
  getUserEventHandler,
  registerForEventHandler,
  listUserWebinarsHandler,
  getUserWebinarHandler,
  getWebinarTokenHandler,
  getUserNotificationsHandler,
  markNotificationReadHandler,
  markAllNotificationsReadHandler,
  getNotificationUnreadCountHandler,
  dismissNotificationHandler,
  clearReadNotificationsHandler,
  getUserMessagesHandler,
  markMessageReadHandler,
  markAllMessagesReadHandler,
  getHomeHeroHandler,
  getHomeSectionsHandler,
  listWorkshopsHandler,
  getMyWorkshopsHandler,
  requestWorkshopAccessHandler,
  getWorkshopDetailHandler,
  getWorkshopFlowHandler,
  getWorkshopQaHandler,
  postWorkshopQaHandler,
  postQaReplyHandler,
  getWorkshopAssignmentsHandler,
  submitAssignmentHandler,
  getEpisodePlaybackHandler,
  postEpisodeProgressHandler,
  getUserEpisodeResourcesHandler,
  getCourseAllEpisodeResourcesHandler,
  getUserEpisodeTasksHandler,
  submitUserEpisodeTaskHandler,
  getUserProductsHandler,
  submitProductInquiryHandler,
  getUserResourcesHandler,
  startConversationHandler,
  listMemberConversationsHandler,
  getMemberConversationMessagesHandler,
  sendMemberChatMessageHandler,
  getConversationUnreadCountHandler,
  archiveConversationHandler,
  markConversationReadHandler,
  getWorkshopChallengesHandler,
  getWorkshopOverviewHandler,
  completeChallengeHandler,
  completeWorkshopEpisodeHandler,
  getWatchHistoryHandler,
  removeFromHistoryHandler,
  getSavedVideosHandler,
  saveVideoHandler,
  unsaveVideoHandler,
  getMyDevicesHandler,
  getWorkshopCertificateHandler,
  joinLiveCallHandler,
  getLiveCallStatusUserHandler,
  getUserPollsHandler,
  votePollHandler,
  upsertRsvpHandler,
  getRsvpStatusHandler,
  getLiveCallResourcesHandler,
  postLiveCallQuestionHandler,
  getLiveCallQuestionsHandler,
  getLiveCallChaptersHandler,
  postLiveCallFeedbackHandler,
  getMyLiveCallFeedbackHandler,
  getMyLiveCallCertificateHandler,
  getResourceDownloadHandler,
  submitCourseQuizHandler,
  getCourseXpHandler,
  getUserCourseLeaderboardHandler,
  getUserBadgesHandler,
  requestCourseAccessHandler,
  upsertReflectionHandler,
  listReflectionsHandler,
  upsertLessonFeedbackHandler,
  listLessonFeedbackHandler,
  searchHandler,
  getMyInquiredProductsHandler,
  listUserProgramsHandler,
  getUserProgramHandler,
  enrollInProgramHandler,
  getMyConnectionsHandler,
  getMyPostsHandler,
  getSupportQuotaHandler,
  listSupportCallsHandler,
  bookSupportCallHandler,
  cancelSupportCallBookingHandler,
  joinSupportCallHandler,
  endSupportCallLegHandler,
  reportMissedSupportCallHandler,
  buyExtraSupportCallsHandler,
  getMyStreakPointsHandler,
  getMyStreakHandler,
  activityHeartbeatHandler,
  activityHistoryHandler,
  startEpisodeTimerHandler,
  getEpisodeTimerSessionHandler,
  heartbeatEpisodeTimerHandler,
  getEpisodeLifelinesHandler,
  useEpisodeLifelineHandler,
  getCourseLifelinesHandler,
  consumeCourseLifelineHandler,
  purchaseCourseLifelinesHandler,
  submitEpisodeFormHandler,
  getMyEpisodeFormSubmissionHandler,
  getPsychometricQuestionsHandler,
  submitPsychometricHandler,
  getMyPsychometricResultHandler,
  createRazorpayOrderHandler,
  verifyRazorpayPaymentHandler,
  createBundleOrderHandler,
  verifyBundlePaymentHandler,
  createAllAccessOrderHandler,
  verifyAllAccessPaymentHandler,
  razorpayWebhookHandler,
  createCoinOrderHandler,
  verifyCoinPaymentHandler,
  listCoinPackagesHandler,
  getCoinBalanceHandler,
  getSupportCallsSummaryHandler,
  getMentorshipStatsHandler,
  getMentorshipModulesHandler,
  updateMentorshipModulesHandler,
  getMentorshipRevenueHandler,
  getMentorshipRevenueHistoryHandler,
  upsertMentorshipRevenueHandler,
  getMentorshipSocialHandler,
  upsertMentorshipSocialHandler,
  getInstagramAuthUrlHandler,
  handleInstagramCallbackHandler,
  getInstagramStatusHandler,
  disconnectInstagramHandler,
  syncInstagramNowHandler,
} from './controller.js';
import { liveLocationHandlers } from '../../lib/chatLocationHandlers.js';
import { getUserCreditPricingHandler, createCreditPurchaseHandler, getMyCreditPurchasesHandler } from '../credits/controller.js';
import { createLifelineOrderHandler, verifyLifelinePaymentHandler } from './lifelinePurchase.js';
import {
  editConversationMessageHandler,
  deleteConversationMessageHandler,
  reactConversationMessageHandler,
  forwardConversationMessageHandler,
} from './conversationMessageActions.js';
import {
  starConversationMessageHandler,
  listDmStarredMessagesHandler,
  pinConversationMessageHandler,
  unpinConversationMessageHandler,
  getPinnedConversationMessageHandler,
  getDmMessageInfoHandler,
} from './dmMessageActions.js';

const AVATAR_BODY_LIMIT = 10 * 1024 * 1024; // profile page allows up to 5 MB; headroom for the raw body

export async function userRoutes(fastify: FastifyInstance) {
  // All routes in this module require member authentication.
  fastify.addHook('preHandler', fastify.authenticateUser);

  // ── Profile ────────────────────────────────────────────────────────────────
  fastify.get('/me', getMeHandler);
  fastify.patch('/me', updateMeHandler);
  fastify.patch('/me/avatar', updateAvatarHandler);
  fastify.post('/me/avatar-presign', avatarPresignHandler);
  // Photo bytes go through the backend (raw image body); scoped so the image parser applies only here.
  fastify.register(async (scope) => {
    scope.addContentTypeParser(/^image\//, { parseAs: 'buffer', bodyLimit: AVATAR_BODY_LIMIT }, (_req, body, done) => done(null, body));
    scope.post('/me/avatar/upload', { bodyLimit: AVATAR_BODY_LIMIT }, uploadAvatarHandler);
  });
  fastify.get('/me/connections', getMyConnectionsHandler);
  fastify.get('/me/posts', getMyPostsHandler);
  fastify.get('/support-quota', getSupportQuotaHandler);

  // ── Expert Support Call booking (SUPPORT_CALLS_SPECKIT.md) ─────────────────
  fastify.get('/support-calls', listSupportCallsHandler);
  fastify.get('/support-calls/summary', getSupportCallsSummaryHandler);
  fastify.post('/support-calls/sessions/:id/book', bookSupportCallHandler);
  fastify.post('/support-calls/bookings/:id/cancel', cancelSupportCallBookingHandler);
  fastify.get('/support-calls/bookings/:id/join', joinSupportCallHandler);
  fastify.post('/support-calls/legs/:legId/end', endSupportCallLegHandler);
  fastify.post('/support-calls/bookings/:id/missed', reportMissedSupportCallHandler);
  fastify.post('/support-calls/buy', buyExtraSupportCallsHandler);

  // ── Mentorship Dashboard ───────────────────────────────────────────────────
  // Mentorship password prompt for /home sign-ins (lib/mentorshipLock.ts)
  fastify.get('/mentorship/lock', getMentorshipLockHandler);
  fastify.post('/mentorship/unlock', unlockMentorshipHandler);
  fastify.post('/mentorship/password/code', sendMentorshipPasswordCodeHandler);
  fastify.post('/mentorship/password', setMentorshipPasswordHandler);
  fastify.get('/mentorship/stats',   getMentorshipStatsHandler);
  fastify.get('/mentorship/modules', getMentorshipModulesHandler);
  fastify.put('/mentorship/modules', updateMentorshipModulesHandler);
  fastify.get('/mentorship/revenue', getMentorshipRevenueHandler);
  fastify.get('/mentorship/revenue/history', getMentorshipRevenueHistoryHandler);
  fastify.put('/mentorship/revenue', upsertMentorshipRevenueHandler);
  fastify.get('/mentorship/social',  getMentorshipSocialHandler);
  fastify.put('/mentorship/social',  upsertMentorshipSocialHandler);
  fastify.get('/mentorship/instagram/auth-url',  getInstagramAuthUrlHandler);
  fastify.get('/mentorship/instagram/status',    getInstagramStatusHandler);
  fastify.delete('/mentorship/instagram/disconnect', disconnectInstagramHandler);
  fastify.post('/mentorship/instagram/sync',     syncInstagramNowHandler);

  // ── Credits ───────────────────────────────────────────────────────────────
  fastify.get('/credits/pricing', getUserCreditPricingHandler);
  fastify.post('/credits/purchase', createCreditPurchaseHandler);
  fastify.get('/credits/purchases', getMyCreditPurchasesHandler);

  // ── Courses ────────────────────────────────────────────────────────────────
  fastify.get('/courses/categories', listUserCourseCategories);
  fastify.get('/courses/module-tabs', listCourseModuleTabsHandler);
  fastify.get('/courses', listUserCoursesHandler);
  fastify.get('/courses/:id', getUserCourseHandler);
  // Shopify Tech Setup Form — required before the e-commerce course videos (lib/ecommerceSetupForm.ts)
  fastify.get('/ecommerce-setup-form', getMySetupFormHandler);
  fastify.post('/ecommerce-setup-form', submitMySetupFormHandler);
  fastify.post('/courses/:id/enroll', enrollCourseHandler);
  fastify.post('/courses/:id/request-access', requestCourseAccessHandler);
  fastify.get('/courses/:courseId/certificate-eligibility', getCertificateEligibilityHandler);
  fastify.get('/courses/:courseId/certificate', getCourseCertificateHandler);
  fastify.put('/courses/:courseId/reflections/:lessonId', upsertReflectionHandler);
  fastify.get('/courses/:courseId/reflections', listReflectionsHandler);
  fastify.put('/courses/:courseId/lesson-feedback/:lessonId', upsertLessonFeedbackHandler);
  fastify.get('/courses/:courseId/lesson-feedback', listLessonFeedbackHandler);
  fastify.get('/courses/:courseId/episode-resources', getCourseAllEpisodeResourcesHandler);

  // ── Enrollments & lesson progress ─────────────────────────────────────────
  fastify.get('/enrollments', getEnrollmentsHandler);
  fastify.get('/enrollments/:courseId/progress', getLessonProgressHandler);
  fastify.post('/enrollments/:courseId/progress/:lessonId', markLessonCompleteHandler);

  // ── Course gamification ────────────────────────────────────────────────────
  fastify.post('/courses/:id/episodes/:epId/quiz', submitCourseQuizHandler);
  fastify.get('/courses/:id/xp', getCourseXpHandler);
  fastify.get('/courses/:id/leaderboard', getUserCourseLeaderboardHandler);
  fastify.get('/badges', getUserBadgesHandler);
  fastify.get('/streak-points', getMyStreakPointsHandler);
  fastify.get('/streak', getMyStreakHandler);
  fastify.post('/activity/heartbeat', activityHeartbeatHandler);
  fastify.get('/activity/history', activityHistoryHandler);

  // ── Dashboard ──────────────────────────────────────────────────────────────
  fastify.get('/dashboard/stats', getDashboardStatsHandler);
  fastify.get('/dashboard/continue-learning', getContinueLearningHandler);
  fastify.get('/dashboard/watch-history', getWatchHistoryHandler);
  fastify.delete('/dashboard/watch-history/:episodeId', removeFromHistoryHandler);
  fastify.get('/saved-videos', getSavedVideosHandler);
  fastify.post('/saved-videos', saveVideoHandler);
  fastify.delete('/saved-videos/:episodeId', unsaveVideoHandler);

  // ── Events ────────────────────────────────────────────────────────────────
  fastify.get('/events', listUserEventsHandler);
  fastify.get('/events/:id', getUserEventHandler);
  fastify.post('/events/:id/register', registerForEventHandler);

  // ── Webinars ──────────────────────────────────────────────────────────────
  fastify.get('/webinars', listUserWebinarsHandler);
  fastify.get('/webinars/:id', getUserWebinarHandler);
  fastify.post('/webinars/:id/token', getWebinarTokenHandler);

  // ── Push notifications (FCM device registration) ─────────────────────────
  fastify.post('/fcm-token', registerFcmTokenHandler);
  fastify.delete('/fcm-token', removeFcmTokenHandler);

  // ── Notifications ─────────────────────────────────────────────────────────
  fastify.get('/notifications/unread-count', getNotificationUnreadCountHandler);
  fastify.get('/notifications/preferences', getNotificationPrefsHandler);
  fastify.patch('/notifications/preferences', updateNotificationPrefsHandler);
  fastify.get('/notifications', getUserNotificationsHandler);
  fastify.patch('/notifications/:id/read', markNotificationReadHandler);
  fastify.post('/notifications/read-all', markAllNotificationsReadHandler);
  fastify.delete('/notifications/:id', dismissNotificationHandler);
  fastify.delete('/notifications', clearReadNotificationsHandler);

  // ── Messages ──────────────────────────────────────────────────────────────
  fastify.get('/messages', getUserMessagesHandler);
  fastify.patch('/messages/:id/read', markMessageReadHandler);
  fastify.post('/messages/read-all', markAllMessagesReadHandler);

  // ── Home ──────────────────────────────────────────────────────────────────
  fastify.get('/home/hero', getHomeHeroHandler);
  fastify.get('/home/sections', getHomeSectionsHandler);

  // ── Workshops (user-facing) ───────────────────────────────────────────────
  fastify.get('/workshops', listWorkshopsHandler);
  fastify.get('/workshops/my', getMyWorkshopsHandler);
  fastify.post('/workshops/:slug/request-access', requestWorkshopAccessHandler);
  fastify.get('/workshops/:slug/overview', getWorkshopOverviewHandler);
  fastify.get('/workshops/:slug/detail', getWorkshopDetailHandler);
  fastify.get('/workshops/:slug/flow', getWorkshopFlowHandler);
  fastify.get('/workshops/:slug/qa', getWorkshopQaHandler);
  fastify.post('/workshops/:slug/qa', postWorkshopQaHandler);
  fastify.post('/qa/:postId/reply', postQaReplyHandler);
  fastify.get('/workshops/:slug/assignments', getWorkshopAssignmentsHandler);
  fastify.post('/assignments/:id/submit', submitAssignmentHandler);
  fastify.post('/assignments/upload/presign', assignmentImagePresignHandler);
  fastify.post('/assignments/upload/file-presign', assignmentFilePresignHandler);

  // ── Challenges ────────────────────────────────────────────────────────────
  fastify.get('/workshops/:slug/challenges', getWorkshopChallengesHandler);
  fastify.get('/workshops/:slug/certificate', getWorkshopCertificateHandler);
  fastify.post('/challenges/:id/complete', completeChallengeHandler);
  fastify.post('/workshop-episodes/:id/complete', completeWorkshopEpisodeHandler);
  fastify.get('/workshop/live-calls/:id/status', getLiveCallStatusUserHandler);
  fastify.post('/workshop/live-calls/:id/token', joinLiveCallHandler);
  fastify.post('/workshop/live-calls/:id/token/refresh', joinLiveCallHandler);
  fastify.get('/workshop/live-calls/:id/polls', getUserPollsHandler);
  fastify.post('/workshop/live-calls/polls/:pollId/vote', votePollHandler);
  fastify.post('/workshop/live-calls/:id/rsvp', upsertRsvpHandler);
  fastify.get('/workshop/live-calls/:id/rsvp', getRsvpStatusHandler);
  fastify.get('/workshop/live-calls/:id/resources', getLiveCallResourcesHandler);
  fastify.post('/workshop/live-calls/:id/questions', postLiveCallQuestionHandler);
  fastify.get('/workshop/live-calls/:id/questions', getLiveCallQuestionsHandler);
  fastify.get('/workshop/live-calls/:id/chapters', getLiveCallChaptersHandler);
  fastify.post('/workshop/live-calls/:id/feedback', postLiveCallFeedbackHandler);
  fastify.get('/workshop/live-calls/:id/feedback', getMyLiveCallFeedbackHandler);
  fastify.get('/workshop/live-calls/:id/certificate', getMyLiveCallCertificateHandler);

  // ── Episodes ──────────────────────────────────────────────────────────────
  fastify.get('/episodes/:id/playback', getEpisodePlaybackHandler);
  fastify.post('/episodes/:id/progress', postEpisodeProgressHandler);
  fastify.get('/episodes/:id/resources', getUserEpisodeResourcesHandler);
  fastify.get('/episodes/:id/tasks', getUserEpisodeTasksHandler);
  fastify.post('/episodes/:id/tasks/:taskId/submit', submitUserEpisodeTaskHandler);
  fastify.post('/episodes/:id/timer/start', startEpisodeTimerHandler);
  fastify.get('/episodes/:id/timer/session', getEpisodeTimerSessionHandler);
  fastify.post('/episodes/:id/timer/heartbeat', heartbeatEpisodeTimerHandler);
  fastify.get('/episodes/:id/lifelines', getEpisodeLifelinesHandler);
  fastify.post('/episodes/:id/lifelines/use', useEpisodeLifelineHandler);
  // ── Course-scoped lifeline pool ───────────────────────────────────────────
  fastify.get('/courses/:id/lifelines', getCourseLifelinesHandler);
  fastify.post('/courses/:id/lifelines/consume', consumeCourseLifelineHandler);
  fastify.post('/courses/:id/lifelines/purchase', purchaseCourseLifelinesHandler);
  fastify.post('/episodes/:id/form-submissions', submitEpisodeFormHandler);
  fastify.get('/episodes/:id/form-submissions/mine', getMyEpisodeFormSubmissionHandler);

  // ── Products & Resources ──────────────────────────────────────────────────
  fastify.get('/products', getUserProductsHandler);
  fastify.get('/products/my', getMyInquiredProductsHandler);
  fastify.post('/products/:id/inquire', submitProductInquiryHandler);
  fastify.get('/resources', getUserResourcesHandler);
  fastify.get('/resources/:id/download', getResourceDownloadHandler);

  // ── Conversations (live chat) ─────────────────────────────────────────────
  fastify.post('/conversations',                      startConversationHandler);
  fastify.get('/conversations/unread-count',          getConversationUnreadCountHandler);
  fastify.get('/conversations',                       listMemberConversationsHandler);
  fastify.get('/conversations/:id/messages',          getMemberConversationMessagesHandler);
  fastify.post('/conversations/:id/messages',         sendMemberChatMessageHandler);
  fastify.patch('/conversations/:id/archive',         archiveConversationHandler);
  fastify.post('/conversations/:id/read',             markConversationReadHandler);
  fastify.put('/conversations/:id/messages/:messageId',               editConversationMessageHandler);
  fastify.delete('/conversations/:id/messages/:messageId',            deleteConversationMessageHandler);
  fastify.post('/conversations/:id/messages/:messageId/react',        reactConversationMessageHandler);
  fastify.post('/conversations/:id/messages/:messageId/forward',      forwardConversationMessageHandler);
  fastify.post('/conversations/:id/messages/:messageId/star',         starConversationMessageHandler);
  fastify.get('/messages/starred',                                    listDmStarredMessagesHandler);
  fastify.get('/conversations/:id/pinned',                            getPinnedConversationMessageHandler);
  fastify.post('/conversations/:id/messages/:messageId/pin',          pinConversationMessageHandler);
  fastify.delete('/conversations/:id/messages/:messageId/pin',        unpinConversationMessageHandler);
  fastify.get('/conversations/:id/messages/:messageId/info',          getDmMessageInfoHandler);
  const directLive = liveLocationHandlers('directMember');
  fastify.patch('/conversations/:id/messages/:messageId/location',    directLive.update);
  fastify.post('/conversations/:id/messages/:messageId/location/stop', directLive.stop);

  // ── Device Tracking ───────────────────────────────────────────────────────
  fastify.get('/my-devices', getMyDevicesHandler);
  fastify.delete('/my-devices/:id', revokeDeviceHandler);

  // ── Programs ──────────────────────────────────────────────────────────────
  fastify.get('/programs', listUserProgramsHandler);
  fastify.get('/programs/:id', getUserProgramHandler);
  fastify.post('/programs/:id/enroll', enrollInProgramHandler);

  // ── Global search ─────────────────────────────────────────────────────────
  fastify.get('/search', searchHandler);

  // ── Psychometric Assessment ────────────────────────────────────────────────
  fastify.get('/psychometric/questions', getPsychometricQuestionsHandler);
  fastify.post('/psychometric/submit',   submitPsychometricHandler);
  fastify.get('/psychometric/result',    getMyPsychometricResultHandler);

  // ── Razorpay Course Payments (authenticated) ──────────────────────────────
  fastify.post('/courses/:id/razorpay/create-order', createRazorpayOrderHandler);
  fastify.post('/courses/:id/razorpay/verify', verifyRazorpayPaymentHandler);
  fastify.post('/courses/:id/razorpay/bundle-order', createBundleOrderHandler);
  fastify.post('/courses/:id/razorpay/bundle-verify', verifyBundlePaymentHandler);
  fastify.post('/courses/:id/razorpay/all-access-order', createAllAccessOrderHandler);
  fastify.post('/courses/:id/razorpay/all-access-verify', verifyAllAccessPaymentHandler);

  // ── TBT Coin Purchase via Razorpay ─────────────────────────────────────────
  fastify.get('/coins/balance', getCoinBalanceHandler);
  fastify.get('/coins/packages', listCoinPackagesHandler);
  fastify.post('/coins/razorpay/create-order', createCoinOrderHandler);
  fastify.post('/coins/razorpay/verify', verifyCoinPaymentHandler);

  // ── Extra Lifeline Purchase via Razorpay ───────────────────────────────────
  fastify.post('/lifelines/razorpay/create-order', createLifelineOrderHandler);
  fastify.post('/lifelines/razorpay/verify', verifyLifelinePaymentHandler);
}

// Webhook — registered separately (no authenticateUser hook).
// Parses application/json but preserves the raw body string for HMAC.
export async function userWebhookRoutes(fastify: FastifyInstance) {
  // Instagram OAuth callback — unauthenticated, browser redirect from Meta
  fastify.get('/mentorship/instagram/callback', handleInstagramCallbackHandler);

  fastify.register(async (child) => {
    // Remove the inherited parser before adding our own so Fastify doesn't
    // throw FST_ERR_CTP_ALREADY_PRESENT (child scopes inherit parent parsers).
    child.removeContentTypeParser('application/json');
    child.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
      try {
        const parsed = JSON.parse(body as string);
        (req as any).rawBody = body as string;
        done(null, parsed);
      } catch (err: any) {
        done(err);
      }
    });
    child.post('/courses/razorpay/webhook', razorpayWebhookHandler);
  });
}
