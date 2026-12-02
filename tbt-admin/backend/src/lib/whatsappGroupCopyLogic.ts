// WhatsApp copies of a group's scheduled messages: each scheduled message
// becomes its own approved WhatsApp template, and only the member's name
// changes per send. Pure: no I/O. Used by jobs/whatsappGroupCopy.ts.
import crypto from 'node:crypto';

/** WhatsApp's limit for a template body. */
export const BODY_LIMIT = 1024;
const GREETING = 'Vanakkam {{1}},\n\n';
export const SAMPLE_NAME = 'Priya';

export type TemplateBody = { ok: true; text: string } | { ok: false; reason: string };

/**
 * The template body for a scheduled message: a greeting with the member's
 * name ({{1}}), then the message as written. Text that WhatsApp would read as
 * a variable is removed, and runs of blank lines are shortened.
 */
export function templateBodyFor(message: string): TemplateBody {
  const clean = message
    .replace(/\r\n?/g, '\n')
    .replace(/\{\{|\}\}/g, '')
    .replace(/\t/g, ' ')
    .replace(/ {4,}/g, '   ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return { ok: false, reason: 'The message is empty.' };
  const text = GREETING + clean;
  if (text.length > BODY_LIMIT) {
    return {
      ok: false,
      reason: `Too long for WhatsApp: ${text.length} of ${BODY_LIMIT} characters, including the greeting. Shorten it to send it on WhatsApp.`,
    };
  }
  return { ok: true, text };
}

/** A name WhatsApp accepts, unique to the message and its wording (a new name when it is edited). */
export function templateNameFor(scheduleId: string, text: string): string {
  const id = scheduleId.replace(/[^0-9a-f]/gi, '').toLowerCase().slice(0, 12);
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 8);
  return `tbt_day_${id}_${hash}`;
}

/** The {{1}} value: the member's first name, on one line, never empty. */
export function nameValue(firstName: string | null | undefined): string {
  const n = (firstName ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return n || 'Friend';
}

export type SendStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'missed';
export type TemplateStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED' | 'ERROR' | 'TOO_LONG';

/**
 * What to do with a queued send given its template's state. A send waits for
 * approval until the end of its IST day, then counts as missed.
 */
export function decideQueued(
  template: { status: TemplateStatus; reason: string | null } | null,
  runDate: string,
  today: string,
): { action: 'send' } | { action: 'wait' } | { action: 'fail' | 'miss'; reason: string } {
  if (template?.status === 'APPROVED') return { action: 'send' };
  if (template && ['REJECTED', 'ERROR', 'TOO_LONG', 'PAUSED', 'DISABLED'].includes(template.status)) {
    return { action: 'fail', reason: template.reason || `WhatsApp template ${template.status.toLowerCase()}.` };
  }
  if (runDate < today) return { action: 'miss', reason: 'The WhatsApp template was not approved by the end of the day.' };
  return { action: 'wait' };
}
