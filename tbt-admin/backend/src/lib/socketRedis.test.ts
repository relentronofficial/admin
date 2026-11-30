import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createSocketRedis, socketRedisKey, socketRedisUrl, socketRetryDelay } from './socketRedis.js';

const bulk = (s: string) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;

/** Just enough Redis for subscribe + publish. */
function startRedis(port = 0): Promise<{ port: number; stop: () => Promise<void> }> {
  const subs = new Map<net.Socket, Set<string>>();
  const server = net.createServer((s) => {
    subs.set(s, new Set());
    s.on('error', () => {});
    s.on('close', () => subs.delete(s));
    s.on('data', (d) => {
      const parts = d.toString().split('\r\n');
      let i = 0;
      while (i < parts.length) {
        const head = parts[i] ?? '';
        if (!head.startsWith('*')) {
          i++;
          continue;
        }
        const n = Number(head.slice(1));
        const start = i;
        const args = Array.from({ length: n }, (_, k) => parts[start + 2 + k * 2] ?? '');
        i += 1 + n * 2;
        const cmd = args[0]!.toLowerCase();
        if (cmd === 'subscribe') {
          const set = subs.get(s)!;
          for (const c of args.slice(1)) {
            set.add(c);
            s.write(`*3\r\n${bulk('subscribe')}${bulk(c)}:${set.size}\r\n`);
          }
        } else if (cmd === 'publish') {
          for (const [sub, set] of subs) {
            if (set.has(args[1]!)) sub.write(`*3\r\n${bulk('message')}${bulk(args[1]!)}${bulk(args[2]!)}`);
          }
          s.write(':1\r\n');
        } else {
          s.write('+OK\r\n');
        }
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({
        port: (server.address() as net.AddressInfo).port,
        stop: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            for (const s of subs.keys()) s.destroy();
          }),
      });
    });
  });
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 300 && !ok(); i++) await pause(10);
  expect(ok()).toBe(true);
};

describe('socket.io redis settings', () => {
  it('corrects only the dead Upstash port', () => {
    const fixed = new URL(socketRedisUrl('rediss://default:p%40ss@x.upstash.io:6380'));
    expect([fixed.port, fixed.password]).toEqual(['6379', 'p%40ss']);
    expect(new URL(socketRedisUrl('rediss://h.example.com:6380')).port).toBe('6380');
    expect(new URL(socketRedisUrl('rediss://x.upstash.io:6379')).port).toBe('6379');
  });

  it('keeps production and staging apart', () => {
    expect(socketRedisKey('tbt-backend')).not.toBe(socketRedisKey('tbt-backend-staging'));
    expect(socketRedisKey('')).toBe('socket.io:local');
  });

  it('never gives up', () => {
    expect([1, 5, 1000].map(socketRetryDelay)).toEqual([1_000, 5_000, 30_000]);
  });
});

describe('socket.io redis connections', () => {
  const cleanup: Array<() => unknown> = [];
  afterEach(async () => {
    for (const c of cleanup.splice(0)) await c();
  });

  it('connects late, and again after an outage', async () => {
    const first = await startRedis();
    const { port } = first;
    await first.stop(); // Redis is unreachable when the instance starts

    const warns: string[] = [];
    const log = { info: () => {}, warn: (_o: unknown, m: string) => void warns.push(m) };
    const r = createSocketRedis(`redis://127.0.0.1:${port}`, log, () => 20);
    cleanup.push(() => r.close());
    const got: string[] = [];
    r.subClient.on('message', (_c: string, m: string) => got.push(m));
    const subscribed = r.subClient.subscribe('room');
    r.connect();
    await pause(200);
    expect(await r.pubClient.publish('room', 'lost')).toBe(0); // no rejection
    expect(warns).toHaveLength(2); // once per connection, not per retry

    let redis = await startRedis(port);
    cleanup.push(() => redis.stop());
    await subscribed;
    await until(() => r.pubClient.status === 'ready');
    await r.pubClient.publish('room', 'one');
    await until(() => got.includes('one'));

    await redis.stop();
    await until(() => r.pubClient.status !== 'ready' && r.subClient.status !== 'ready');
    redis = await startRedis(port);
    await until(() => r.pubClient.status === 'ready' && r.subClient.status === 'ready');
    await pause(50);
    await r.pubClient.publish('room', 'two');
    await until(() => got.includes('two'));
    expect(got).toEqual(['one', 'two']);
    expect(warns).toHaveLength(4);
  });
});
