// A dead Redis socket can reject after it was abandoned. Those rejections must
// not take the process down; anything else is re-thrown.
let installed = false;

export function installStrayRedisRejectionGuard(log: { warn: (msg: string) => void }): void {
  if (installed) return;
  installed = true;
  process.on('unhandledRejection', (reason) => {
    const err = reason as { message?: unknown; code?: unknown; stack?: unknown } | null;
    const message = typeof err?.message === 'string' ? err.message : String(reason);
    const stack = typeof err?.stack === 'string' ? err.stack : '';
    const code = typeof err?.code === 'string' ? err.code : '';
    const looksLikeIoredis =
      stack.includes('ioredis') ||
      code === 'ETIMEDOUT' ||
      code === 'ECONNREFUSED' ||
      code === 'ENOTFOUND' ||
      message.includes('connect ETIMEDOUT') ||
      message.includes('Command timed out');
    if (looksLikeIoredis) {
      log.warn(`[redis] Ignored stray ioredis rejection — ${message}`);
      return;
    }
    throw reason;
  });
}
