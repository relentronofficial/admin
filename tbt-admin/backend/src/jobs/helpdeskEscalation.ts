import type { PrismaClient } from '@prisma/client';
import { createAdminNotification } from '../lib/adminNotifications.js';
import { logTicketActivity } from '../lib/helpdeskActivityLog.js';

type Io = { to: (room: string) => { emit: (event: string, data: unknown) => void } } | null;

/** Older tickets are left alone, so switching the job on never alerts about a backlog. */
const RECENT_MINUTES = 24 * 60;

// Still 'new' (nobody acknowledged it, the alarm is active), past the threshold
// ($1 minutes) and not escalated before.
const OVERDUE = `status = 'new' AND escalated_at IS NULL AND created_at < NOW() - make_interval(mins => $1::int)`;
const RECENT = `created_at > NOW() - make_interval(mins => $1::int + ${RECENT_MINUTES})`;

const escalationMinutesOf = async (prisma: PrismaClient) =>
  (await prisma.helpdeskSettings.findFirst({ select: { escalationMinutes: true } }))?.escalationMinutes ?? 10;

export async function runEscalationSweep(prisma: PrismaClient, io: Io) {
  const escalationMinutes = await escalationMinutesOf(prisma);
  // Marked and read in one statement, so each ticket is escalated once.
  const due = await prisma.$queryRawUnsafe<Array<{ id: string; subject: string; name: string; display_number: number | null }>>(
    `UPDATE helpdesk_tickets SET escalated_at = NOW()
      WHERE ${OVERDUE} AND ${RECENT}
      RETURNING id::text AS id, subject, name, display_number`,
    escalationMinutes,
  );

  for (const ticket of due) {
    void logTicketActivity(prisma, { ticketId: ticket.id, actorType: 'system', action: 'escalated' });
    io?.to('admin').emit('admin:helpdesk_ticket_escalated', {
      ticketId: ticket.id,
      subject: ticket.subject,
      submitterName: ticket.name,
    });
    void createAdminNotification(prisma, {
      title: `⚠️ ESCALATED — Unacknowledged Ticket #TBT-${ticket.display_number ?? ''}`,
      body: `${ticket.name}: ${ticket.subject} has been unacknowledged for ${escalationMinutes}+ minutes.`,
      type: 'helpdesk_ticket_escalated',
      metadata: { ticketId: ticket.id },
    });
  }
  return { escalated: due.length };
}

export async function previewEscalationSweep(prisma: PrismaClient) {
  const escalationMinutes = await escalationMinutesOf(prisma);
  const [row] = await prisma.$queryRawUnsafe<Array<{ recent: number; total: number }>>(
    `SELECT COUNT(*) FILTER (WHERE ${RECENT})::int AS recent, COUNT(*)::int AS total
       FROM helpdesk_tickets WHERE ${OVERDUE}`,
    escalationMinutes,
  );
  const recent = row?.recent ?? 0;
  return {
    count: recent,
    unit: 'tickets to alert admins about',
    notes: [`${(row?.total ?? 0) - recent} older unacknowledged tickets are left alone.`],
  };
}
