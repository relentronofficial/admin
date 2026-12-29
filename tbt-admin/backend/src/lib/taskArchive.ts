// Archiving hides a task from members and from the admin task lists without
// touching its submissions, reviews or points, and can be undone. Deleting
// cascades to task_submissions, so archive is the safe way to clear old tasks.
//
// Raw SQL columns: tasks.deleted_at (set = archived) and
// tasks.archived_was_active (is_active before archiving, so restore puts it back).

type Db = { $queryRawUnsafe: (sql: string, ...values: unknown[]) => Promise<any> };

export async function archivedTaskIds(db: Db): Promise<string[]> {
  const rows = (await db.$queryRawUnsafe(`SELECT id::text AS id FROM tasks WHERE deleted_at IS NOT NULL`)) as Array<{ id: string }>;
  return rows.map((r) => r.id);
}

/** Prisma `where` fragment that leaves archived tasks out (deleted_at is not a Prisma field). */
export async function notArchivedWhere(db: Db): Promise<{ id?: { notIn: string[] } }> {
  const ids = await archivedTaskIds(db).catch(() => [] as string[]);
  return ids.length > 0 ? { id: { notIn: ids } } : {};
}

/**
 * Archives the tasks and returns the ids that changed. A stage of a multi-stage
 * process is left alone: the next stage unlocks on it, so hiding it would lock
 * members out of the rest.
 */
export async function archiveTasks(db: Db, ids: string[]): Promise<string[]> {
  const rows = (await db.$queryRawUnsafe(
    `UPDATE tasks SET deleted_at = NOW(), archived_was_active = is_active, is_active = false, updated_at = NOW()
     WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND process_id IS NULL
     RETURNING id::text AS id`, ids)) as Array<{ id: string }>;
  return rows.map((r) => r.id);
}

/** Restores archived tasks to the active/inactive state they had before. */
export async function restoreTasks(db: Db, ids: string[]): Promise<string[]> {
  const rows = (await db.$queryRawUnsafe(
    `UPDATE tasks SET deleted_at = NULL, is_active = COALESCE(archived_was_active, true),
                      archived_was_active = NULL, updated_at = NOW()
     WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL
     RETURNING id::text AS id`, ids)) as Array<{ id: string }>;
  return rows.map((r) => r.id);
}
