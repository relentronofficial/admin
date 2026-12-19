// Who a WhatsApp / SMS may be sent to.
//
// Staging holds production's WhatsApp and SMS credentials, so only the
// production backend may message anyone. Every other service (and a local run,
// where K_SERVICE is unset) may message only the test phones listed in
// STAGING_MESSAGE_ALLOWLIST. Unset or empty = nobody.
//
// Every function that calls a messaging provider must ask here first. The check
// reads nothing but the environment: no Redis, no database, no request data.

import { env } from '../config/env.js';
import { normalizePhone, phoneDigitsForMessaging } from './phoneNumber.js';
import { canMessageMembers } from './scheduledJobLogic.js';

export type BlockReason = 'allowlist_empty' | 'invalid_recipient' | 'not_allowlisted' | 'check_failed';

/** `to`: production gets the phone exactly as given; elsewhere, the approved E.164 number. */
export type RecipientVerdict = { allowed: true; to: string } | { allowed: false; reason: BlockReason };

export const MESSAGE_BLOCKED = 'Blocked: this environment only messages approved test phones.';

/** The valid E.164 entries of the comma-separated list. Anything else is ignored, never guessed at. */
export function parseAllowlist(raw: string | undefined): Set<string> {
  const phones = new Set<string>();
  for (const entry of (raw ?? '').split(',')) {
    const text = entry.trim().replace(/[\s().-]/g, '');
    if (!/^\+[1-9]\d{6,14}$/.test(text)) continue;
    const n = normalizePhone(text);
    if (n.ok) phones.add(n.e164);
  }
  return phones;
}

/** Pure rule. `service` is Cloud Run's own K_SERVICE, which a client can't influence. */
export function recipientVerdict(
  phone: string,
  service: string | undefined,
  allowlist: string | undefined,
): RecipientVerdict {
  if (canMessageMembers(service)) return { allowed: true, to: phone };
  const approved = parseAllowlist(allowlist);
  if (approved.size === 0) return { allowed: false, reason: 'allowlist_empty' };
  // Compare the number the provider would really be given, not the text typed.
  const n = normalizePhone(`+${phoneDigitsForMessaging(phone)}`);
  if (!n.ok || n.e164 !== `+${phoneDigitsForMessaging(phone)}`) return { allowed: false, reason: 'invalid_recipient' };
  return approved.has(n.e164) ? { allowed: true, to: n.e164 } : { allowed: false, reason: 'not_allowlisted' };
}

/** The verdict for this running service. Any error blocks. Logs no phone number. */
export function checkRecipient(phone: string): RecipientVerdict {
  const service = process.env.K_SERVICE;
  let verdict: RecipientVerdict;
  try {
    verdict = recipientVerdict(phone, service, env.STAGING_MESSAGE_ALLOWLIST);
  } catch {
    verdict = { allowed: false, reason: 'check_failed' };
  }
  if (!verdict.allowed) {
    console.warn('[messaging] message blocked', { reason: verdict.reason, service: service || 'unset' });
  }
  return verdict;
}
