import crypto from 'node:crypto';

/**
 * Whether a webhook carries the shared secret (the ?secret= query parameter).
 * With no secret configured it is allowed only outside production, so a missing
 * secret never opens a webhook to everyone. Compared in constant time.
 */
export function hasWebhookSecret(given: unknown, secret: string | undefined, nodeEnv = process.env.NODE_ENV): boolean {
  if (!secret) return nodeEnv !== 'production';
  if (typeof given !== 'string' || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
