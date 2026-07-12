/**
 * Canonical, order-independent graph hash — the determinism signal surfaced
 * as `RunReport.graph.hash` and asserted by golden/property tests
 * (docs/09-Implementation/TestingStrategy.md). A single formula shared by
 * `@priyanshu-dev0104/rie-core` (production) and `@priyanshu-dev0104/rie-testkit` (assertions) avoids the two
 * implementations drifting apart.
 *
 * The formula is a versioned contract:
 *   sha256( JSON.stringify({ nodes: sortedById, edges: sortedById }) )
 * The implementation streams the same bytes without materializing the
 * multi-megabyte canonical string, and skips re-sorting already-sorted
 * input (the graph builder emits sorted arrays) — byte-equivalence to the
 * naive formula is locked by contracts' graph-hash test.
 */
import { createHash } from "node:crypto";
import type { Edge, Node } from "./entities.js";

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function isSortedById(items: readonly { id: string }[]): boolean {
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1];
    const current = items[i];
    if (prev !== undefined && current !== undefined && prev.id > current.id) return false;
  }
  return true;
}

function sortedById<T extends { id: string }>(items: readonly T[]): readonly T[] {
  return isSortedById(items) ? items : [...items].sort(byId);
}

export function computeGraphHash(nodes: readonly Node[], edges: readonly Edge[]): string {
  const hash = createHash("sha256");
  hash.update('{"nodes":[');
  const sortedNodes = sortedById(nodes);
  for (let i = 0; i < sortedNodes.length; i++) {
    if (i > 0) hash.update(",");
    hash.update(JSON.stringify(sortedNodes[i]));
  }
  hash.update('],"edges":[');
  const sortedEdges = sortedById(edges);
  for (let i = 0; i < sortedEdges.length; i++) {
    if (i > 0) hash.update(",");
    hash.update(JSON.stringify(sortedEdges[i]));
  }
  hash.update("]}");
  return hash.digest("hex");
}
