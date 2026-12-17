import crypto from 'crypto';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { describe, expect, it } from 'vitest';

// Member tokens: @fastify/jwt 8 on the patched fast-jwt (>= 6.3.8, root
// package.json override). Same registration and calls as plugins/jwt.ts and
// user-auth (sign { memberId, loginId } for 900 s; await verify; sync sign /
// verify for the Instagram OAuth state).
const SECRET = 'test-secret-'.padEnd(64, 'x');

async function app(secret = SECRET) {
  const f = Fastify();
  await f.register(fastifyJwt, { secret });
  await f.ready();
  return f as any;
}
/** verify() throws synchronously or rejects; the app awaits it inside try/catch. */
async function refused(f: any, token: string) {
  let err: unknown = null;
  try { await f.jwt.verify(token); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(Error);
}
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('member JWT', () => {
  it('runs on the patched fast-jwt', async () => {
    const { default: pkg } = await import('fast-jwt/package.json', { with: { type: 'json' } } as any);
    const [major, minor, patch] = String(pkg.version).split('.').map(Number);
    expect(major > 6 || (major === 6 && (minor > 3 || (minor === 3 && patch >= 8)))).toBe(true);
  });

  it('signs and verifies a member token like user-auth does', async () => {
    const f = await app();
    const token: string = await f.jwt.sign({ memberId: 'm1', loginId: 'l1' }, { expiresIn: 900 });
    const decoded = await f.jwt.verify(token);
    expect(decoded).toMatchObject({ memberId: 'm1', loginId: 'l1' });
    expect(decoded.exp - decoded.iat).toBe(900);
  });

  it('sync sign / verify still work (Instagram OAuth state)', async () => {
    const f = await app();
    const state = f.jwt.sign({ memberId: 'm1', purpose: 'ig_oauth' }, { expiresIn: '10m' });
    expect(f.jwt.verify(state)).toMatchObject({ memberId: 'm1', purpose: 'ig_oauth' });
  });

  it('refuses a tampered payload', async () => {
    const f = await app();
    const [h, , s] = (await f.jwt.sign({ memberId: 'm1' })).split('.');
    await refused(f, `${h}.${b64({ memberId: 'admin' })}.${s}`);
  });

  it('refuses a token signed with another secret', async () => {
    const other = await app('another-secret-'.padEnd(64, 'y'));
    const token = await other.jwt.sign({ memberId: 'm1' });
    await refused(await app(), token);
  });

  it('refuses an unsigned (alg none) token', async () => {
    const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ memberId: 'm1', iat: Math.floor(Date.now() / 1000) })}.`;
    await refused(await app(), token);
  });

  it('refuses an expired token', async () => {
    const now = Math.floor(Date.now() / 1000);
    const h = b64({ alg: 'HS256', typ: 'JWT' });
    const p = b64({ memberId: 'm1', iat: now - 1000, exp: now - 10 });
    const sig = crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url');
    await refused(await app(), `${h}.${p}.${sig}`);
  });

  it('refuses a payload that is a JSON array (claim-validator bypass advisory)', async () => {
    const h = b64({ alg: 'HS256', typ: 'JWT' });
    const p = Buffer.from(JSON.stringify([{ memberId: 'm1' }])).toString('base64url');
    const sig = crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url');
    await refused(await app(), `${h}.${p}.${sig}`);
  });
});
