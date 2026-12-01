import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getActingAdmin } from '../../lib/adminRole.js';
import { lastWeek } from '../../lib/batchCourseReportLogic.js';
import { previewBatchCourseReports, sendBatchCourseReports } from '../../lib/batchCourseReports.js';
import { canManageScheduledJobs } from '../../lib/scheduledJobLogic.js';

const fail = (reply: FastifyReply, status: number, message: string) =>
  reply.status(status).send({ success: false, data: null, error: { message } });

async function requireManager(req: FastifyRequest, reply: FastifyReply) {
  const admin = await getActingAdmin(req);
  if (admin && canManageScheduledJobs(admin.role)) return admin;
  fail(reply, 403, 'Only Admins and Super Admins can send batch reports.');
  return null;
}

const paramsSchema = z.object({ batchId: z.string().uuid() });
const sendSchema = z.object({
  weekKey: z.string(),
  memberIds: z.array(z.string().uuid()).min(1).max(200),
});

export async function previewBatchReportsHandler(req: FastifyRequest, reply: FastifyReply) {
  if (!(await requireManager(req, reply))) return reply;
  const params = paramsSchema.safeParse(req.params);
  if (!params.success) return fail(reply, 400, 'Unknown batch.');
  const { week, rows } = await previewBatchCourseReports(req.server.prisma, params.data.batchId, new Date());
  return reply.send({ success: true, data: { weekKey: week.key, weekLabel: week.label, rows }, error: null });
}

export async function sendBatchReportsHandler(req: FastifyRequest, reply: FastifyReply) {
  const admin = await requireManager(req, reply);
  if (!admin) return reply;
  const params = paramsSchema.safeParse(req.params);
  const body = sendSchema.safeParse(req.body);
  if (!params.success || !body.success) return fail(reply, 400, 'Choose between 1 and 200 members.');
  const now = new Date();
  if (body.data.weekKey !== lastWeek(now).key) {
    return fail(reply, 409, 'A new week has started. Load the reports again before sending.');
  }
  const result = await sendBatchCourseReports(req.server, {
    batchId: params.data.batchId,
    memberIds: [...new Set(body.data.memberIds)],
    adminId: admin.id,
    now,
  });
  req.log.info(`[batch-course-report] admin ${admin.id} sent ${result.sent}, skipped ${result.skipped}, failed ${result.failed.length}`);
  return reply.send({ success: true, data: result, error: null });
}
