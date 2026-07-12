/**
 * Graph diffing (docs/05-KnowledgeGraph/IncrementalUpdates.md §Delta):
 * the new graph is always the full deterministic rebuild from facts —
 * "incremental == cold" holds by construction — and the store delta is the
 * structural difference against what the store currently holds, so writes
 * stay proportional to the change.
 */
import type { Edge, GraphDelta, GraphStore, Node } from "@priyanshu-dev0104/rie-contracts";

/** key-order-independent serialization for change detection */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export interface GraphSnapshot {
  nodes: Node[];
  edges: Edge[];
}

/**
 * Everything the store currently holds. Uses the optional bulk fast path
 * when the backend provides one; the per-node neighbors() walk is the
 * interface-only fallback (every edge is reached via its src node).
 */
export async function dumpStoreGraph(store: GraphStore): Promise<GraphSnapshot> {
  if (store.dumpAll) {
    return store.dumpAll();
  }
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  for await (const node of store.findNodes({})) {
    nodes.push(node);
    for await (const edge of store.neighbors(node.id, { direction: "out" })) {
      edges.push(edge);
    }
  }
  return { nodes, edges };
}

/**
 * Owner file of a graph item, derived from the canonical id formulas
 * (contracts ids.ts): file-owned items are pure functions of their file's
 * facts, so unchanged files imply byte-identical items (determinism-tested).
 * null = the shared layer (Repository/Directory/Package nodes, dir
 * containment, IMPORTS and semantic edges) — always re-upserted.
 */
export function ownerFileOf(item: Node | Edge): string | null {
  const anchor =
    "type" in item && typeof item.type === "string" ? anchorIdOf(item as Edge) : item.id;
  if (anchor === null) return null;
  if (anchor.startsWith("file:")) return anchor.slice(5);
  if (anchor.startsWith("mod:")) return anchor.slice(4);
  if (anchor.startsWith("sym:")) {
    const hash = anchor.indexOf("#");
    return hash > 4 ? anchor.slice(4, hash) : null;
  }
  return null;
}

/** the endpoint whose file owns a structural edge; null = shared/cross-file */
function anchorIdOf(edge: Edge): string | null {
  switch (edge.type) {
    case "DECLARES":
    case "EXPORTS":
    case "MEMBER_OF":
      return edge.src;
    case "CONTAINS":
      return edge.dst; // dir→file / file→module are file-owned; repo→dir / dir→dir are shared
    default:
      return null; // IMPORTS + semantic edges depend on cross-file resolution
  }
}

/**
 * Incremental delta without content comparison: items owned by unchanged
 * files that already exist in the store are skipped (their content is
 * guaranteed identical by determinism); everything else is upserted
 * idempotently. Deletes come from the id-only snapshot. Locked end-to-end
 * by the incremental-vs-cold store-equivalence property test.
 */
export function incrementalDelta(
  next: GraphSnapshot,
  oldIds: { nodeIds: string[]; edgeIds: string[] },
  unchangedFiles: ReadonlySet<string>,
): GraphDelta {
  const oldNodeIds = new Set(oldIds.nodeIds);
  const oldEdgeIds = new Set(oldIds.edgeIds);

  const skip = (item: Node | Edge, oldSet: Set<string>): boolean => {
    if (!oldSet.has(item.id)) return false;
    const owner = ownerFileOf(item);
    return owner !== null && unchangedFiles.has(owner);
  };

  const upsertNodes = next.nodes.filter((n) => !skip(n, oldNodeIds));
  const upsertEdges = next.edges.filter((e) => !skip(e, oldEdgeIds));
  const nextNodeIds = new Set(next.nodes.map((n) => n.id));
  const nextEdgeIds = new Set(next.edges.map((e) => e.id));
  const deleteNodeIds = oldIds.nodeIds.filter((id) => !nextNodeIds.has(id));
  const deleteEdgeIds = oldIds.edgeIds.filter((id) => !nextEdgeIds.has(id));

  const fileScope = new Set<string>();
  for (const item of [...upsertNodes, ...upsertEdges]) {
    if (item.file_id?.startsWith("file:")) fileScope.add(item.file_id.slice(5));
  }
  for (const id of deleteNodeIds) {
    const owner = ownerFileOf({ id, label: "" });
    if (owner !== null) fileScope.add(owner);
  }

  return {
    upsertNodes,
    upsertEdges,
    deleteNodeIds,
    deleteEdgeIds,
    fileScope: [...fileScope].sort(),
  };
}

export function diffGraphs(old: GraphSnapshot, next: GraphSnapshot): GraphDelta {
  const oldNodes = new Map(old.nodes.map((n) => [n.id, stableStringify(n)]));
  const oldEdges = new Map(old.edges.map((e) => [e.id, stableStringify(e)]));

  const upsertNodes = next.nodes.filter((n) => oldNodes.get(n.id) !== stableStringify(n));
  const upsertEdges = next.edges.filter((e) => oldEdges.get(e.id) !== stableStringify(e));
  const nextNodeIds = new Set(next.nodes.map((n) => n.id));
  const nextEdgeIds = new Set(next.edges.map((e) => e.id));
  const deleteNodeIds = old.nodes.map((n) => n.id).filter((id) => !nextNodeIds.has(id));
  const deleteEdgeIds = old.edges.map((e) => e.id).filter((id) => !nextEdgeIds.has(id));

  // files this delta pertains to — derived from the touched items' provenance
  const oldById = new Map<string, Node | Edge>();
  for (const n of old.nodes) oldById.set(n.id, n);
  for (const e of old.edges) oldById.set(e.id, e);
  const fileScope = new Set<string>();
  for (const item of [...upsertNodes, ...upsertEdges]) {
    if (item.file_id?.startsWith("file:")) fileScope.add(item.file_id.slice(5));
  }
  for (const id of [...deleteNodeIds, ...deleteEdgeIds]) {
    const oldItem = oldById.get(id);
    if (oldItem?.file_id?.startsWith("file:")) fileScope.add(oldItem.file_id.slice(5));
  }

  return {
    upsertNodes,
    upsertEdges,
    deleteNodeIds,
    deleteEdgeIds,
    fileScope: [...fileScope].sort(),
  };
}
