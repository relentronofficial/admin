import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { isTransientDbError, isReadOnlySql, isRetryableOperation, withDbRetry, DB_UNAVAILABLE_RETRY_AFTER_S } from './dbResilience.js';
import { installDbAwareErrorHandler } from './dbErrorHandler.js';

const prismaErr = (code: string, message = 'x') => Object.assign(new Error(message), { code });

describe('isTransientDbError', () => {
  it('recognises "database unreachable" errors', () => {
    for (const code of ['P1001', 'P1002', 'P1008', 'P1017', 'P2024']) expect(isTransientDbError(prismaErr(code))).toBe(true);
    expect(isTransientDbError(Object.assign(new Error('init'), { name: 'PrismaClientInitializationError' }))).toBe(true);
    expect(isTransientDbError(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isTransientDbError(new Error('read ECONNRESET'))).toBe(true);
    expect(isTransientDbError(prismaErr('P2010', 'Raw query failed. Code: `57P01`. Message: `terminating connection due to administrator command`'))).toBe(true);
    expect(isTransientDbError(Object.assign(new Error('raw'), { code: 'P2010', meta: { code: '57P03' } }))).toBe(true);
  });

  it('leaves real errors alone', () => {
    expect(isTransientDbError(prismaErr('P2002', 'Unique constraint failed'))).toBe(false);
    expect(isTransientDbError(prismaErr('P2025', 'Record not found'))).toBe(false);
    expect(isTransientDbError(prismaErr('P2010', 'Raw query failed. Code: `42P01`. relation does not exist'))).toBe(false);
    expect(isTransientDbError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isTransientDbError(null)).toBe(false);
    expect(isTransientDbError('ECONNRESET')).toBe(false);
  });
});

describe('which operations may be retried (reads only)', () => {
  it('model reads yes, model writes no', () => {
    for (const op of ['findUnique', 'findFirst', 'findMany', 'count', 'aggregate', 'groupBy', 'findUniqueOrThrow']) {
      expect(isRetryableOperation('Member', op, {})).toBe(true);
    }
    for (const op of ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']) {
      expect(isRetryableOperation('Member', op, {})).toBe(false);
    }
  });

  it('raw SQL only when it is a plain SELECT', () => {
    expect(isRetryableOperation(undefined, '$queryRawUnsafe', ['SELECT * FROM members WHERE id = $1', 'x'])).toBe(true);
    expect(isRetryableOperation(undefined, '$queryRawUnsafe', ['  -- list\n with t AS (SELECT 1) SELECT * FROM t'])).toBe(true);
    expect(isRetryableOperation(undefined, '$queryRaw', { sql: 'SELECT updated_at, created_at FROM x' })).toBe(true);
    expect(isRetryableOperation(undefined, '$queryRawUnsafe', ['INSERT INTO x VALUES (1) RETURNING id'])).toBe(false);
    expect(isRetryableOperation(undefined, '$queryRawUnsafe', ['WITH n AS (UPDATE x SET a = 1 RETURNING *) SELECT * FROM n'])).toBe(false);
    expect(isRetryableOperation(undefined, '$queryRawUnsafe', ['SELECT * FROM support_call_sessions WHERE id = $1 FOR UPDATE'])).toBe(false);
    expect(isRetryableOperation(undefined, '$queryRawUnsafe', ['SELECT pg_advisory_xact_lock(1)'])).toBe(false);
    expect(isRetryableOperation(undefined, '$queryRawUnsafe', ['SELECT pg_try_advisory_lock(1)'])).toBe(false);
    expect(isRetryableOperation(undefined, '$executeRawUnsafe', ['SELECT 1'])).toBe(false);
    expect(isRetryableOperation(undefined, '$transaction', [])).toBe(false);
    expect(isReadOnlySql(undefined)).toBe(false);
  });
});

describe('withDbRetry', () => {
  const noSleep = { sleep: async () => {} };

  it('retries a transient failure and returns the result', async () => {
    const run = vi.fn()
      .mockRejectedValueOnce(prismaErr('P1017'))
      .mockRejectedValueOnce(prismaErr('P1001'))
      .mockResolvedValueOnce('rows');
    await expect(withDbRetry(run, noSleep)).resolves.toBe('rows');
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('gives up after 3 attempts', async () => {
    const run = vi.fn().mockRejectedValue(prismaErr('P1001'));
    await expect(withDbRetry(run, noSleep)).rejects.toMatchObject({ code: 'P1001' });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('never retries a real error', async () => {
    const run = vi.fn().mockRejectedValue(prismaErr('P2002'));
    await expect(withDbRetry(run, noSleep)).rejects.toMatchObject({ code: 'P2002' });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('waits well under 5 s in total', async () => {
    const waits: number[] = [];
    const run = vi.fn().mockRejectedValue(prismaErr('P1001'));
    await withDbRetry(run, { sleep: async (ms) => { waits.push(ms); } }).catch(() => {});
    expect(waits.reduce((a, b) => a + b, 0)).toBeLessThan(5_000);
  });
});

describe('error handler', () => {
  const app = () => {
    const f = Fastify();
    installDbAwareErrorHandler(f);
    f.get('/db-down', async () => { throw prismaErr('P1001', "Can't reach database server"); });
    f.get('/bug', async () => { throw new Error('boom'); });
    f.get('/teapot', async () => { throw Object.assign(new Error('nope'), { statusCode: 418 }); });
    f.post('/validated', { schema: { body: { type: 'object', required: ['a'], properties: { a: { type: 'string' } } } } }, async () => ({ ok: true }));
    return f;
  };

  it('answers 503 + Retry-After when the database is unreachable', async () => {
    const res = await app().inject({ method: 'GET', url: '/db-down' });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe(String(DB_UNAVAILABLE_RETRY_AFTER_S));
    expect(res.json()).toMatchObject({ success: false, data: null });
    expect(res.body).not.toContain('database server');
  });

  it('keeps Fastify default handling for every other error', async () => {
    const f = app();
    const bug = await f.inject({ method: 'GET', url: '/bug' });
    expect(bug.statusCode).toBe(500);
    expect(bug.json()).toMatchObject({ statusCode: 500, message: 'boom' });
    expect((await f.inject({ method: 'GET', url: '/teapot' })).statusCode).toBe(418);
    const bad = await f.inject({ method: 'POST', url: '/validated', payload: {} });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toContain("must have required property 'a'");
  });
});
