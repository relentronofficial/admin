// Riding out short database outages (Cloud SQL restart / maintenance, ~30–60 s).
//
// - isTransientDbError: "the database is unreachable right now" vs. a real bug.
// - Reads are retried a few times (total well under 5 s) — never writes, which
//   may already have been applied before the connection dropped.
// - Requests that still fail answer 503 + Retry-After instead of 500, so clients
//   and uptime checks see "try again" rather than "server bug".
// /health deliberately does not touch the database: Cloud Run must not restart
// a healthy instance because the database blipped.

/** Prisma error codes meaning "could not reach / lost the database". */
const TRANSIENT_PRISMA_CODES = new Set([
  'P1001', // can't reach database server
  'P1002', // database server timed out
  'P1008', // operations timed out
  'P1017', // server has closed the connection
  'P2024', // timed out fetching a new connection from the pool
]);

/** Postgres SQLSTATEs (seen inside raw-query errors) for a server going away. */
const TRANSIENT_PG_STATES = ['57P01', '57P02', '57P03', '08000', '08003', '08006', '08001', '08004'];

const TRANSIENT_MESSAGES = [
  "can't reach database server",
  'server has closed the connection',
  'connection terminated',
  'connection reset',
  'econnreset',
  'econnrefused',
  'etimedout',
  'timed out fetching a new connection',
  'terminating connection due to administrator command',
  'the database system is starting up',
  'the database system is shutting down',
  'connection pool timeout',
];

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; name?: unknown; message?: unknown; errorCode?: unknown; meta?: any };
  const code = typeof e.code === 'string' ? e.code : typeof e.errorCode === 'string' ? e.errorCode : '';
  if (TRANSIENT_PRISMA_CODES.has(code)) return true;
  if (e.name === 'PrismaClientInitializationError') return true;
  const message = String(e.message ?? '').toLowerCase();
  // Raw queries wrap the Postgres error: "Raw query failed. Code: `57P01`. ..."
  const pgCode = String(e.meta?.code ?? '');
  if (TRANSIENT_PG_STATES.includes(pgCode)) return true;
  if (TRANSIENT_PG_STATES.some((s) => message.includes(s.toLowerCase()))) return true;
  return TRANSIENT_MESSAGES.some((m) => message.includes(m));
}

/** Model operations that only read, so running them twice is harmless. */
const READ_OPERATIONS = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany',
  'count', 'aggregate', 'groupBy',
]);

const WRITE_SQL = /\b(insert|update|delete|merge|upsert|alter|create|drop|truncate|grant|revoke|copy|call|lock|nextval|setval)\b|\bpg_(try_)?advisory\w*/i;

/** A raw SQL statement that only reads: SELECT / WITH … SELECT, no row locks, no writes. */
export function isReadOnlySql(sql: unknown): boolean {
  if (typeof sql !== 'string') return false;
  const s = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  if (!/^(select|with)\b/i.test(s)) return false;
  if (/\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/i.test(s)) return false;
  return !WRITE_SQL.test(s);
}

function rawSqlText(args: unknown): string | null {
  if (Array.isArray(args)) return typeof args[0] === 'string' ? args[0] : null;
  if (args && typeof args === 'object') {
    const a = args as { sql?: unknown; strings?: unknown };
    if (typeof a.sql === 'string') return a.sql;
    if (Array.isArray(a.strings)) return a.strings.join('?');
  }
  return null;
}

/** May this Prisma operation be retried after a transient error? Reads only. */
export function isRetryableOperation(model: string | undefined, operation: string, args: unknown): boolean {
  if (model) return READ_OPERATIONS.has(operation);
  if (operation === '$queryRaw' || operation === '$queryRawUnsafe') return isReadOnlySql(rawSqlText(args));
  return false;
}

/** Waits between attempts: 3 attempts in all, ~1.3 s of waiting at most. */
export const DB_RETRY_DELAYS_MS: readonly number[] = [300, 1_000];

export async function withDbRetry<T>(
  run: () => Promise<T>,
  opts: { delaysMs?: readonly number[]; sleep?: (ms: number) => Promise<void>; onRetry?: (err: unknown, attempt: number) => void } = {},
): Promise<T> {
  const delays = opts.delaysMs ?? DB_RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (attempt >= delays.length || !isTransientDbError(err)) throw err;
      opts.onRetry?.(err, attempt + 1);
      await sleep(delays[attempt]);
    }
  }
}

/** Seconds clients should wait before retrying after a 503. */
export const DB_UNAVAILABLE_RETRY_AFTER_S = 5;

export const DB_UNAVAILABLE_MESSAGE = 'The service is briefly unavailable. Please try again in a few seconds.';
