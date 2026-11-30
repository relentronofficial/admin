import { Redis as IORedis } from 'ioredis';

type Log = { info: (msg: string) => void; warn: (obj: unknown, msg: string) => void };

/** Upstash serves TLS on 6379; 6380 never answers, so every connect timed out. */
export function socketRedisUrl(url: string): string {
  const u = new URL(url);
  if (u.hostname.endsWith('.upstash.io') && u.port === '6380') u.port = '6379';
  return u.toString();
}

/**
 * Channel prefix per service: production and staging share one Redis, and must
 * never receive each other's events. K_SERVICE is set by Cloud Run.
 */
export function socketRedisKey(service = process.env.K_SERVICE): string {
  return `socket.io:${service || 'local'}`;
}

/** Keep trying for as long as the instance lives, at most every 30 s. */
export const socketRetryDelay = (times: number): number => Math.min(times * 1_000, 30_000);

/**
 * The two Redis connections behind Socket.IO's cross-instance broadcast. They
 * connect in the background and reconnect after any outage. Until then events
 * still reach sockets on this instance.
 */
export function createSocketRedis(rawUrl: string, log: Log, retryDelay = socketRetryDelay) {
  const url = socketRedisUrl(rawUrl);
  const pubClient = new IORedis(url, {
    // While Redis is down an event is dropped for other instances rather than
    // queued and delivered late.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    enableReadyCheck: false,
    lazyConnect: true,
    connectTimeout: 4000,
    retryStrategy: retryDelay,
    ...(url.startsWith('rediss://') ? { tls: {} } : {}),
  });
  // The adapter subscribes once, as soon as it is created. That has to wait for
  // the first connection, however late; ioredis resubscribes after later drops.
  const subClient = pubClient.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null });

  // The adapter ignores what publish() returns, so a failure would surface as
  // an unhandled rejection.
  const publish = pubClient.publish.bind(pubClient);
  pubClient.publish = ((channel: string | Buffer, message: string | Buffer) =>
    publish(channel, message).catch(() => 0)) as typeof pubClient.publish;

  for (const [name, client] of [['pub', pubClient], ['sub', subClient]] as const) {
    let down = false;
    const warnOnce = (err?: unknown) => {
      if (down) return;
      down = true;
      log.warn({ err }, `socket.io ${name} redis down — retrying in the background`);
    };
    client.on('error', warnOnce);
    client.on('close', () => warnOnce());
    client.on('ready', () => {
      down = false;
      log.info(`socket.io ${name} redis connected`);
    });
  }

  return {
    pubClient,
    subClient,
    connect() {
      // subscribe() on the lazy client may have started connecting already.
      if (pubClient.status === 'wait') pubClient.connect().catch(() => {});
      if (subClient.status === 'wait') subClient.connect().catch(() => {});
    },
    close() {
      pubClient.disconnect();
      subClient.disconnect();
    },
  };
}
