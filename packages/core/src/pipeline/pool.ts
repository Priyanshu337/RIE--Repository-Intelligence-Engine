/**
 * Bounded async pool. Results are index-addressed, so output order is the
 * input order regardless of completion order — the primitive behind the
 * "parallel == serial" invariant (docs/13-Operations/ConcurrencyAndJobs.md).
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = next++;
      const item = items[index];
      if (index >= items.length || item === undefined) break;
      results[index] = await fn(item, index);
    }
  });
  await Promise.all(workers);
  return results;
}
