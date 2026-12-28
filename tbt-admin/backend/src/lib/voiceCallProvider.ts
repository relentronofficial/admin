// Outbound voice calls for Voice Broadcasts. Twilio Programmable Voice, using
// the TWILIO_* settings already in config/env.ts. The call carries its TwiML
// inline (play the recording, then hang up), so no public webhook is needed;
// call outcomes are read back by the dispatch job (getCall).
import { env } from '../config/env.js';
import { callTimeLimitSeconds, playAndHangupTwiml } from './voiceBroadcastLogic.js';

export interface VoiceCallProvider {
  name: string;
  placeCall(p: { to: string; audioUrl: string; audioSeconds: number }): Promise<{ sid: string }>;
  getCall(sid: string): Promise<{ status: string; durationSeconds: number | null }>;
}

/** Why calls cannot be placed from this backend, or null when the provider is set up. */
export function voiceProviderProblem(e: Pick<typeof env, 'TWILIO_ACCOUNT_SID' | 'TWILIO_AUTH_TOKEN' | 'TWILIO_PHONE_NUMBER'> = env): string | null {
  if (!e.TWILIO_ACCOUNT_SID || !e.TWILIO_AUTH_TOKEN) return 'Twilio is not set up (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN).';
  if (!e.TWILIO_PHONE_NUMBER) return 'No caller number is set (TWILIO_PHONE_NUMBER).';
  return null;
}

/** Ring for this long before giving up as no answer. */
const RING_TIMEOUT_SECONDS = 30;

let cached: VoiceCallProvider | null = null;

/** The live provider, or null when it is not set up. */
export async function getVoiceProvider(): Promise<VoiceCallProvider | null> {
  if (voiceProviderProblem()) return null;
  if (cached) return cached;
  const client = (await import('twilio')).default(env.TWILIO_ACCOUNT_SID!, env.TWILIO_AUTH_TOKEN!);
  cached = {
    name: 'Twilio',
    async placeCall({ to, audioUrl, audioSeconds }) {
      const call = await client.calls.create({
        to,
        from: env.TWILIO_PHONE_NUMBER!,
        twiml: playAndHangupTwiml(audioUrl),
        timeout: RING_TIMEOUT_SECONDS,
        timeLimit: callTimeLimitSeconds(audioSeconds),
      });
      return { sid: call.sid };
    },
    async getCall(sid) {
      const c = await client.calls(sid).fetch();
      const d = c.duration == null ? null : Number(c.duration);
      return { status: String(c.status), durationSeconds: Number.isFinite(d) ? d : null };
    },
  };
  return cached;
}
