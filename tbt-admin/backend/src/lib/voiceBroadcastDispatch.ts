// Voice Broadcasts by phone (Twilio). NOT USED while activeVoiceChannel() is
// 'in_app' — see lib/inAppVoiceCalls.ts; kept so phone calls can be added back.
// Dispatch — run every minute by the "voice_broadcasts"
// scheduled job (jobs/scheduledJobs.ts), only while it is switched on at
// /scheduled-jobs, only on the production service, and only when the calling
// provider is set up. Each run:
//   1. marks broadcasts more than MAX_LATE_MINUTES past their time as missed
//      (they are never started late — e.g. after the job was off);
//   2. starts due broadcasts: snapshots the batch's active members into one
//      call row per phone number;
//   3. reads back the outcome of calls already placed;
//   4. places queued calls one at a time (paced), each claimed before dialling
//      so a member is never rung twice — a call whose result is lost is marked
//      failed, never retried;
//   5. marks broadcasts with no open calls completed.
// The SQL lives in VoiceBroadcastStore (voiceBroadcastData.ts) so this file is
// tested against an in-memory store and a fake provider.
import {
  CALL_WINDOW_END_HOUR,
  MAX_LATE_MINUTES,
  STALE_CALL_MINUTES,
  isWithinCallWindow,
  mapProviderCallStatus,
  planRecipients,
  type CallStatus,
  type PlannedCall,
  type RecipientInput,
} from './voiceBroadcastLogic.js';
import type { VoiceCallProvider } from './voiceCallProvider.js';

export interface InFlightCall { id: string; sid: string | null; status: CallStatus; placedAt: Date | null }
export interface ClaimedCall { id: string; phone: string; broadcastId: string; audioUrl: string; audioSeconds: number }

export interface VoiceBroadcastStore {
  markMissed(now: Date, maxLateMinutes: number): Promise<number>;
  claimDue(now: Date, maxLateMinutes: number): Promise<Array<{ id: string; batchId: string | null }>>;
  batchRecipients(batchId: string): Promise<RecipientInput[]>;
  insertCalls(broadcastId: string, calls: PlannedCall[]): Promise<void>;
  inFlightCalls(limit: number): Promise<InFlightCall[]>;
  updateCall(id: string, patch: { status: CallStatus; sid?: string; durationSeconds?: number | null; error?: string | null; ended?: boolean }): Promise<void>;
  /** Atomically moves the next queued call of an in-progress broadcast to 'calling'. */
  claimQueuedCall(now: Date): Promise<ClaimedCall | null>;
  /** Cancels every queued call (outside calling hours); returns how many. */
  cancelQueued(reason: string): Promise<number>;
  completeFinished(now: Date): Promise<number>;
}

export interface DispatchOptions {
  now: () => Date;
  shouldStop: () => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  /** Most calls placed per run. */
  maxCallsPerRun?: number;
  /** Gap between dialling two calls (provider default rate is 1 call / second). */
  paceMs?: number;
}

export async function runVoiceBroadcastDispatch(store: VoiceBroadcastStore, provider: VoiceCallProvider, opts: DispatchOptions) {
  const maxCalls = opts.maxCallsPerRun ?? 300;
  const pace = opts.paceMs ?? 1100;
  const summary = { missed: 0, started: 0, queued: 0, skipped: 0, statusChecked: 0, placed: 0, placeFailed: 0, canceledAfterHours: 0, completed: 0 };

  summary.missed = await store.markMissed(opts.now(), MAX_LATE_MINUTES);

  for (const b of await store.claimDue(opts.now(), MAX_LATE_MINUTES)) {
    const planned = b.batchId ? planRecipients(await store.batchRecipients(b.batchId)) : [];
    await store.insertCalls(b.id, planned);
    summary.started++;
    summary.queued += planned.filter((c) => c.status === 'queued').length;
    summary.skipped += planned.filter((c) => c.status === 'skipped').length;
  }

  // Outcomes of calls already placed.
  for (const c of await store.inFlightCalls(500)) {
    const ageMin = c.placedAt ? (opts.now().getTime() - c.placedAt.getTime()) / 60_000 : Infinity;
    if (!c.sid) {
      // Claimed but the provider's answer was lost (instance died mid-dial). Never redial.
      if (ageMin > 10) await store.updateCall(c.id, { status: 'failed', error: 'Call could not be confirmed', ended: true });
      continue;
    }
    try {
      const r = await provider.getCall(c.sid);
      const next = mapProviderCallStatus(r.status, c.status);
      summary.statusChecked++;
      const final = ['answered', 'no_answer', 'busy', 'failed', 'canceled'].includes(next);
      if (next !== c.status || final) {
        await store.updateCall(c.id, { status: next, durationSeconds: r.durationSeconds, ended: final });
      } else if (ageMin > STALE_CALL_MINUTES) {
        await store.updateCall(c.id, { status: 'failed', error: 'No result from the calling provider', ended: true });
      }
    } catch {
      if (ageMin > STALE_CALL_MINUTES) await store.updateCall(c.id, { status: 'failed', error: 'No result from the calling provider', ended: true });
    }
  }

  // Place queued calls — only inside calling hours.
  if (!isWithinCallWindow(opts.now())) {
    summary.canceledAfterHours = await store.cancelQueued(`Not called: calling hours end at ${CALL_WINDOW_END_HOUR - 12}:00 PM`);
  } else {
    for (let i = 0; i < maxCalls; i++) {
      if (await opts.shouldStop()) break;
      if (!isWithinCallWindow(opts.now())) break;
      const call = await store.claimQueuedCall(opts.now());
      if (!call) break;
      try {
        const { sid } = await provider.placeCall({ to: call.phone, audioUrl: call.audioUrl, audioSeconds: call.audioSeconds });
        await store.updateCall(call.id, { status: 'calling', sid });
        summary.placed++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await store.updateCall(call.id, { status: 'failed', error: msg.slice(0, 300), ended: true });
        summary.placeFailed++;
      }
      await opts.sleep(pace);
    }
  }

  summary.completed = await store.completeFinished(opts.now());
  return summary;
}
