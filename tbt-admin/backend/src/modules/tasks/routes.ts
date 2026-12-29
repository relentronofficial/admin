import { FastifyInstance } from 'fastify';
import {
  listTasksHandler,
  createTaskInitiativeHandler,
  getTaskHandler,
  updateTaskHandler,
  deleteTaskHandler,
  archiveTasksHandler,
  restoreTasksHandler,
  reviewTaskSubmissionHandler,
  updateTaskFeedbackHandler,
  listAllTaskSubmissionsHandler,
} from './controller.js';

export async function taskRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/', listTasksHandler);
  fastify.get('/submissions', listAllTaskSubmissionsHandler);
  fastify.post('/initiative', createTaskInitiativeHandler);
  fastify.post('/archive', archiveTasksHandler);
  fastify.post('/restore', restoreTasksHandler);
  fastify.get('/:id', getTaskHandler);
  fastify.put('/:id', updateTaskHandler);
  fastify.delete('/:id', deleteTaskHandler);
  fastify.put('/submissions/:subId/review', reviewTaskSubmissionHandler);
  fastify.put('/submissions/:subId/feedback', updateTaskFeedbackHandler);
}
