// Voice Broadcasts (admin Support → Voice Broadcasts): an admin uploads a
// recorded message, picks a batch and a time; at that time every active member
// of the batch gets a call, hears the recording when they answer, and the call
// ends with it. Calls ring inside the member web and mobile apps
// (lib/inAppVoiceCalls.ts); phoning members through Twilio is kept but not used
// (activeVoiceChannel). Pure rules only — no I/O, `now` is always passed in.
import { normalizePhone } from './phoneNumber.js';

/** The scheduled job (jobs/scheduledJobs.ts) that places the calls; switched on at /scheduled-jobs. */
export const VOICE_BROADCAST_JOB_KEY = 'voice_broadcasts';

export type VoiceChannel = 'in_app' | 'phone';
/**
 * How broadcasts reach members. 'in_app' rings inside the open app. 'phone'
 * (Twilio: voiceBroadcastDispatch.ts + voiceCallProvider.ts) is kept for later.
 * Stored on each broadcast, and each path only touches its own.
 */
export function activeVoiceChannel(): VoiceChannel {
  return 'in_app';
}

/** An in-app call rings this long. */
export const RING_SECONDS = 60;
/** Open apps ask for calls at least this often. Below MIN_LEAD_MINUTES, so a new broadcast is always known before it starts. */
export const IDLE_CHECK_SECONDS = 240;

/**
 * When an open app should ask for calls again, given the seconds until the
 * member's next scheduled broadcast (negative = due but not started; the job
 * runs every minute, so ask often for a few minutes, then ease off).
 */
export function nextCheckSeconds(secondsUntilNext: number | null): number {
  if (secondsUntilNext == null) return IDLE_CHECK_SECONDS;
  if (secondsUntilNext > 0) return Math.min(IDLE_CHECK_SECONDS, secondsUntilNext + 2);
  return secondsUntilNext > -180 ? 10 : 60;
}

export type BroadcastStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled' | 'missed';
export type CallStatus =
  | 'queued' | 'skipped' | 'calling' | 'ringing' | 'in_progress'
  | 'answered' | 'no_answer' | 'busy' | 'failed' | 'canceled'
  | 'declined' | 'not_open';

export const FINAL_CALL_STATUSES: readonly CallStatus[] = ['skipped', 'answered', 'no_answer', 'busy', 'failed', 'canceled', 'declined', 'not_open'];
export const IN_FLIGHT_CALL_STATUSES: readonly CallStatus[] = ['calling', 'ringing', 'in_progress'];

/** A broadcast this many minutes past its time is not started any more (e.g. the job was off) — it is marked missed. */
export const MAX_LATE_MINUTES = 60;
/** Calls are placed between these IST hours only (9:00 AM – 9:00 PM). */
export const CALL_WINDOW_START_HOUR = 9;
export const CALL_WINDOW_END_HOUR = 21;
export const MAX_AUDIO_SECONDS = 300;
export const MIN_LEAD_MINUTES = 5;
export const MAX_SCHEDULE_DAYS = 60;
export const MAX_TITLE_LENGTH = 150;
/** A placed call with no final status after this long is given up on (no retry — never ring twice). */
export const STALE_CALL_MINUTES = 120;
/** Extra seconds a call may last beyond the recording (answer delay, audio fetch) before the provider ends it. */
export const CALL_TIME_LIMIT_PADDING_SECONDS = 30;

const VOICE_BROADCAST_ROLES = new Set(['super_admin', 'admin']);
export function canManageVoiceBroadcasts(role: string | null | undefined): boolean {
  return !!role && VOICE_BROADCAST_ROLES.has(role);
}

export function isFinalCallStatus(s: string): boolean {
  return (FINAL_CALL_STATUSES as readonly string[]).includes(s);
}

/** Provider (Twilio) call status → ours. Unknown values stay as they were. */
export function mapProviderCallStatus(providerStatus: string, current: CallStatus): CallStatus {
  switch ((providerStatus || '').toLowerCase()) {
    case 'queued':
    case 'initiated': return 'calling';
    case 'ringing': return 'ringing';
    case 'in-progress': return 'in_progress';
    case 'completed': return 'answered';
    case 'busy': return 'busy';
    case 'no-answer': return 'no_answer';
    case 'failed': return 'failed';
    case 'canceled': return 'canceled';
    default: return current;
  }
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** What the call does once answered: play the recording once, then hang up. */
export function playAndHangupTwiml(audioUrl: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Play>${xmlEscape(audioUrl)}</Play><Hangup/></Response>`;
}

/** Longest a call may last: the recording plus padding. The provider ends it then, whatever happens. */
export function callTimeLimitSeconds(audioSeconds: number): number {
  return Math.max(1, Math.ceil(audioSeconds)) + CALL_TIME_LIMIT_PADDING_SECONDS;
}

/** IST hour + minute of an instant. */
function istClock(d: Date): { hour: number; minute: number } {
  const ist = new Date(d.getTime() + 330 * 60_000);
  return { hour: ist.getUTCHours(), minute: ist.getUTCMinutes() };
}

/** True between 9:00 AM and 9:00 PM IST (9:00 PM itself is outside). */
export function isWithinCallWindow(d: Date): boolean {
  const { hour } = istClock(d);
  return hour >= CALL_WINDOW_START_HOUR && hour < CALL_WINDOW_END_HOUR;
}

export interface BroadcastInput {
  title: unknown;
  batchId: unknown;
  audioUrl: unknown;
  audioName?: unknown;
  audioSeconds: unknown;
  scheduledAt: unknown;
}
export interface ValidBroadcast {
  title: string; batchId: string; audioUrl: string; audioName: string | null; audioSeconds: number; scheduledAt: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUDIO_EXT = /\.(mp3|wav)(\?.*)?$/i;

/** Checks a create/edit request. Returns the clean values or the first problem, in words an admin understands. */
export function validateBroadcastInput(b: BroadcastInput, now: Date): { ok: true; value: ValidBroadcast } | { ok: false; error: string } {
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if (!title) return { ok: false, error: 'Give the broadcast a name.' };
  if (title.length > MAX_TITLE_LENGTH) return { ok: false, error: `The name can be at most ${MAX_TITLE_LENGTH} characters.` };
  if (typeof b.batchId !== 'string' || !UUID.test(b.batchId)) return { ok: false, error: 'Choose a batch.' };
  if (typeof b.audioUrl !== 'string' || !/^https:\/\/\S+$/i.test(b.audioUrl)) return { ok: false, error: 'Upload the recorded message.' };
  if (!AUDIO_EXT.test(b.audioUrl)) return { ok: false, error: 'The recording must be an MP3 or WAV file.' };
  const seconds = Number(b.audioSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return { ok: false, error: 'Could not read the length of the recording — upload it again.' };
  if (seconds > MAX_AUDIO_SECONDS) return { ok: false, error: `The recording can be at most ${MAX_AUDIO_SECONDS / 60} minutes long.` };
  const at = typeof b.scheduledAt === 'string' || typeof b.scheduledAt === 'number' ? new Date(b.scheduledAt) : null;
  if (!at || Number.isNaN(at.getTime())) return { ok: false, error: 'Choose when to call.' };
  if (at.getTime() < now.getTime() + MIN_LEAD_MINUTES * 60_000) return { ok: false, error: `Schedule it at least ${MIN_LEAD_MINUTES} minutes from now.` };
  if (at.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) return { ok: false, error: `Schedule it within the next ${MAX_SCHEDULE_DAYS} days.` };
  if (!isWithinCallWindow(at)) return { ok: false, error: 'Calls can only go out between 9:00 AM and 9:00 PM (IST).' };
  const audioName = typeof b.audioName === 'string' && b.audioName.trim() ? b.audioName.trim().slice(0, 200) : null;
  return { ok: true, value: { title, batchId: b.batchId, audioUrl: b.audioUrl, audioName, audioSeconds: Math.ceil(seconds), scheduledAt: at } };
}

export interface RecipientInput { memberId: string; name: string; phone: string | null }
export interface PlannedCall { memberId: string; name: string; phone: string; status: 'queued' | 'skipped'; error: string | null }

/**
 * One call per phone number: numbers are normalized to E.164 (India by
 * default); a member without a valid number is listed as skipped so the admin
 * sees who was not called; a number shared by two members is called once.
 */
export function planRecipients(members: RecipientInput[]): PlannedCall[] {
  const out: PlannedCall[] = [];
  const seen = new Set<string>();
  for (const m of members) {
    const n = normalizePhone(m.phone ?? '');
    if (!n.ok) {
      out.push({ memberId: m.memberId, name: m.name, phone: (m.phone ?? '').trim().slice(0, 20) || '-', status: 'skipped', error: 'No valid phone number' });
      continue;
    }
    if (seen.has(n.e164)) continue;
    seen.add(n.e164);
    out.push({ memberId: m.memberId, name: m.name, phone: n.e164, status: 'queued', error: null });
  }
  return out;
}

/** Counts of calls by outcome, for the list and detail views. */
export function summarizeCalls(statuses: string[]) {
  const s = { total: statuses.length, answered: 0, noAnswer: 0, busy: 0, failed: 0, skipped: 0, canceled: 0, declined: 0, notOpen: 0, pending: 0 };
  for (const st of statuses) {
    if (st === 'answered') s.answered++;
    else if (st === 'no_answer') s.noAnswer++;
    else if (st === 'busy') s.busy++;
    else if (st === 'failed') s.failed++;
    else if (st === 'skipped') s.skipped++;
    else if (st === 'canceled') s.canceled++;
    else if (st === 'declined') s.declined++;
    else if (st === 'not_open') s.notOpen++;
    else s.pending++;
  }
  return s;
}
