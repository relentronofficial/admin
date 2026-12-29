import type { FastifyReply, FastifyRequest } from 'fastify';
import { notArchivedWhere } from '../../lib/taskArchive.js';

export async function getMetricsHandler(request: FastifyRequest, reply: FastifyReply) {
  const [memberCount, adminCount, courseCount, taskCount] = await Promise.all([
    request.server.prisma.member.count(),
    request.server.prisma.admin.count(),
    request.server.prisma.course.count(),
    notArchivedWhere(request.server.prisma).then((where) => request.server.prisma.task.count({ where })),
  ]);

  return reply.send({
    success: true,
    data: {
      members: memberCount,
      admins: adminCount,
      courses: courseCount,
      tasks: taskCount,
    },
    error: null
  });
}

export async function getRecentActivityHandler(request: FastifyRequest, reply: FastifyReply) {
  // Logic to fetch recent logs or activities
  return reply.send({ success: true, data: [], error: null });
}

export async function getAnalyticsHandler(request: FastifyRequest, reply: FastifyReply) {
  // Logic to fetch analytics data
  return reply.send({ success: true, data: {}, error: null });
}
