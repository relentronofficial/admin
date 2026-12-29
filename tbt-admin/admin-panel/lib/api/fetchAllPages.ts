type Page<T> = { data?: T[]; meta?: { total?: number } };

/**
 * Every row of a paginated list, for screens that filter and group on the client.
 * The first page gives the total; the rest load together. Rows are de-duplicated by
 * id in case one is added while the pages load.
 */
export async function fetchAllPages<T extends { id: string }>(
  getPage: (page: number, limit: number) => Promise<Page<T>>,
  limit = 500,
): Promise<T[]> {
  const first = await getPage(1, limit);
  const pages = Math.ceil((first.meta?.total ?? 0) / limit);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) => getPage(i + 2, limit)),
  );
  const byId = new Map<string, T>();
  for (const p of [first, ...rest]) for (const row of p.data ?? []) byId.set(row.id, row);
  return [...byId.values()];
}
