import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { archivedTaskIds, archiveTasks, restoreTasks } from './taskArchive.js';

// Opt-in and LOCAL ONLY: set TASK_ARCHIVE_PG_TEST_URL to a throwaway local
// database. Runs in its own schema. Skipped in CI.
const RAW_URL = process.env.TASK_ARCHIVE_PG_TEST_URL ?? '';
if (RAW_URL && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(RAW_URL).hostname)) {
  throw new Error('TASK_ARCHIVE_PG_TEST_URL must point at localhost.');
}
const SCHEMA = 'task_archive_it';
const T = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;

describe.skipIf(!RAW_URL)('task archive on Postgres', () => {
  let db: PrismaClient;
  const exec = (sql: string) => db.$executeRawUnsafe(sql);
  const active = async () => Object.fromEntries((await db.$queryRawUnsafe<Array<{ id: string; a: boolean }>>(
    `SELECT id::text AS id, is_active AS a FROM tasks`)).map((r) => [Number(r.id.slice(-1)), r.a]));

  beforeAll(async () => {
    const url = new URL(RAW_URL);
    url.searchParams.set('schema', SCHEMA);
    url.searchParams.set('connection_limit', '1');
    db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await exec(`CREATE SCHEMA ${SCHEMA}`);
    await exec(`SET search_path TO ${SCHEMA}`);
    await exec(`CREATE TABLE tasks (id UUID PRIMARY KEY, is_active BOOLEAN NOT NULL, process_id UUID, deleted_at TIMESTAMPTZ, archived_was_active BOOLEAN, updated_at TIMESTAMPTZ)`);
    await exec(`CREATE TABLE task_submissions (task_id UUID REFERENCES tasks(id) ON DELETE CASCADE)`);
    // 1 active with a submission, 2 inactive, 3 a process stage, 4 archived earlier by the weekly graph.
    await exec(`INSERT INTO tasks (id, is_active, process_id, deleted_at) VALUES
      ('${T(1)}', true, NULL, NULL), ('${T(2)}', false, NULL, NULL), ('${T(3)}', true, '${T(9)}', NULL), ('${T(4)}', false, NULL, NOW())`);
    await exec(`INSERT INTO task_submissions VALUES ('${T(1)}')`);
  });
  afterAll(async () => { await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await db.$disconnect(); });

  it('hides tasks, keeps submissions, and restores the state each task had', async () => {
    const all = [T(1), T(2), T(3), T(4)];
    expect((await archiveTasks(db, all)).sort()).toEqual([T(1), T(2)]);
    expect(await archiveTasks(db, all)).toEqual([]); // a repeat must not overwrite the saved state
    expect((await archivedTaskIds(db)).sort()).toEqual([T(1), T(2), T(4)]);
    expect(await active()).toEqual({ 1: false, 2: false, 3: true, 4: false });

    expect((await restoreTasks(db, all)).sort()).toEqual([T(1), T(2), T(4)]);
    expect(await active()).toEqual({ 1: true, 2: false, 3: true, 4: true });
    expect(await archivedTaskIds(db)).toEqual([]);
    expect(await db.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM task_submissions`)).toEqual([{ n: 1 }]);
  });
});
