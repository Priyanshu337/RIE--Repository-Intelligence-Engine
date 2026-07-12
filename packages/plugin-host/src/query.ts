/**
 * The read-only GraphQuery handed to plugins (QueryModel.md), implemented
 * over any GraphStore. No write method is reachable: the store's applyDelta
 * is simply never exposed (type boundary + this wrapper is all a plugin gets).
 * All orderings and truncations are deterministic (rank, then node id).
 */
import type {
  DepthOpts,
  Edge,
  EdgeQuery,
  EdgeType,
  ExpansionQuery,
  GraphQuery,
  GraphStore,
  Node,
  NodeQuery,
  Path,
  RankStrategy,
  SearchQuery,
  Subgraph,
  TraversalQuery,
} from "@priyanshu-dev0104/rie-contracts";

const DEFAULT_DERIVED_DEPTH = 1;
const DEFAULT_DERIVED_MAX_NODES = 200;

interface Candidate {
  node: Node;
  depth: number;
  /** cumulative edge-type weight along the discovery path (pathWeight rank) */
  weight: number;
}

/** edge-type weights for pathWeight ranking — call flow beats generic references */
const EDGE_WEIGHTS: Partial<Record<string, number>> = {
  CALLS: 1,
  INSTANTIATES: 1,
  IMPORTS: 2,
  DECLARES: 2,
  EXPORTS: 2,
  EXTENDS: 2,
  IMPLEMENTS: 2,
  MEMBER_OF: 2,
  REFERENCES: 3,
  CONTAINS: 3,
};

class StoreGraphQuery implements GraphQuery {
  readonly #store: GraphStore;

  constructor(store: GraphStore) {
    this.#store = store;
  }

  getNode(id: string): Promise<Node | undefined> {
    return this.#store.getNode(id);
  }

  async getNodes(ids: string[]): Promise<Node[]> {
    const nodes: Node[] = [];
    for (const id of ids) {
      const node = await this.#store.getNode(id);
      if (node) nodes.push(node);
    }
    return nodes;
  }

  findNodes(q: NodeQuery): AsyncIterable<Node> {
    return this.#store.findNodes(q);
  }

  async *neighbors(id: string, q: EdgeQuery): AsyncIterable<{ edge: Edge; node: Node }> {
    for await (const edge of this.#store.neighbors(id, q)) {
      const otherId = edge.src === id ? edge.dst : edge.src;
      const node = await this.#store.getNode(otherId);
      if (node) yield { edge, node };
    }
  }

  traverse(seeds: string[], q: TraversalQuery): AsyncIterable<Path> {
    return this.#store.traverse(seeds, q);
  }

  async subgraph(seeds: string[], q: ExpansionQuery): Promise<Subgraph> {
    const candidates = new Map<string, Candidate>();
    const collectedEdges = new Map<string, Edge>();
    // collection is bounded beyond the budget so ranking has real choices,
    // while staying deterministic (BFS order over sorted seeds/ids)
    const collectionCap = Math.max(q.budget.maxNodes * 4, q.budget.maxNodes + 32);

    let frontier: string[] = [];
    for (const seed of [...new Set(seeds)].sort()) {
      const node = await this.#store.getNode(seed);
      if (node && !candidates.has(seed)) {
        candidates.set(seed, { node, depth: 0, weight: 0 });
        frontier.push(seed);
      }
    }
    const seedIds = new Set(frontier);

    for (let depth = 0; depth < q.maxDepth && frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        if (candidates.size >= collectionCap) break;
        const from = candidates.get(id);
        if (!from) continue;
        for await (const edge of this.#store.neighbors(id, {
          type: q.edgeTypes,
          direction: "both",
        })) {
          if (!collectedEdges.has(edge.id)) collectedEdges.set(edge.id, edge);
          const otherId = edge.src === id ? edge.dst : edge.src;
          if (candidates.has(otherId)) continue;
          if (candidates.size >= collectionCap) break;
          const node = await this.#store.getNode(otherId);
          if (!node) continue;
          candidates.set(otherId, {
            node,
            depth: depth + 1,
            weight: from.weight + (EDGE_WEIGHTS[edge.type] ?? 3),
          });
          next.push(otherId);
        }
      }
      frontier = next;
    }

    const ranked = rankCandidates([...candidates.values()], q.rank, seedIds, collectedEdges);
    const keptNodes = ranked.slice(0, q.budget.maxNodes).map((c) => c.node);
    const keptIds = new Set(keptNodes.map((n) => n.id));

    let edges = [...collectedEdges.values()]
      .filter((e) => keptIds.has(e.src) && keptIds.has(e.dst))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const edgesTruncated = edges.length > q.budget.maxEdges;
    if (edgesTruncated) edges = edges.slice(0, q.budget.maxEdges);

    return {
      nodes: keptNodes,
      edges,
      truncated: ranked.length > q.budget.maxNodes || edgesTruncated,
    };
  }

  search(text: string, q?: SearchQuery): AsyncIterable<Node> {
    return this.#store.search(text, q);
  }

  callers(symbolId: string, opts?: DepthOpts): AsyncIterable<Node> {
    return this.#walk(symbolId, ["CALLS"], "in", opts);
  }

  callees(symbolId: string, opts?: DepthOpts): AsyncIterable<Node> {
    return this.#walk(symbolId, ["CALLS"], "out", opts);
  }

  importers(moduleId: string): AsyncIterable<Node> {
    return this.#walk(moduleId, ["IMPORTS"], "in", { maxDepth: 1 });
  }

  dependencies(moduleId: string): AsyncIterable<Node> {
    return this.#walk(moduleId, ["IMPORTS"], "out", { maxDepth: 1 });
  }

  async *#walk(
    startId: string,
    edgeTypes: EdgeType[],
    direction: "in" | "out",
    opts?: DepthOpts,
  ): AsyncIterable<Node> {
    const maxDepth = opts?.maxDepth ?? DEFAULT_DERIVED_DEPTH;
    const maxNodes = opts?.maxNodes ?? DEFAULT_DERIVED_MAX_NODES;
    const visited = new Set<string>([startId]);
    let frontier = [startId];
    let yielded = 0;

    for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        for await (const edge of this.#store.neighbors(id, { type: edgeTypes, direction })) {
          const otherId = direction === "out" ? edge.dst : edge.src;
          if (visited.has(otherId)) continue;
          visited.add(otherId);
          const node = await this.#store.getNode(otherId);
          if (!node) continue;
          yield node;
          if (++yielded >= maxNodes) return;
          next.push(otherId);
        }
      }
      frontier = next;
    }
  }
}

function rankCandidates(
  candidates: Candidate[],
  strategy: RankStrategy | undefined,
  seedIds: ReadonlySet<string>,
  edges: ReadonlyMap<string, Edge>,
): Candidate[] {
  // seeds always survive truncation, ahead of everything else
  const seedRank = (c: Candidate): number => (seedIds.has(c.node.id) ? 0 : 1);

  let key: (c: Candidate) => number;
  switch (strategy) {
    case "degree": {
      const degree = new Map<string, number>();
      for (const edge of edges.values()) {
        degree.set(edge.src, (degree.get(edge.src) ?? 0) + 1);
        degree.set(edge.dst, (degree.get(edge.dst) ?? 0) + 1);
      }
      key = (c) => -(degree.get(c.node.id) ?? 0);
      break;
    }
    case "proximity": {
      const seedFiles = new Set(
        candidates
          .filter((c) => seedIds.has(c.node.id))
          .map((c) => c.node.file_id)
          .filter((f): f is string => f !== undefined),
      );
      key = (c) =>
        (c.node.file_id !== undefined && seedFiles.has(c.node.file_id) ? 0 : 100) + c.depth;
      break;
    }
    case "pathWeight":
      key = (c) => c.weight;
      break;
    default:
      key = (c) => c.depth;
      break;
  }

  return candidates.sort((a, b) => {
    const bySeed = seedRank(a) - seedRank(b);
    if (bySeed !== 0) return bySeed;
    const byKey = key(a) - key(b);
    if (byKey !== 0) return byKey;
    return a.node.id < b.node.id ? -1 : 1;
  });
}

export function createGraphQuery(store: GraphStore): GraphQuery {
  return new StoreGraphQuery(store);
}

/** BFS-shortest path between two nodes over any edge types, direction-agnostic. */
export async function shortestPath(
  query: GraphQuery,
  srcId: string,
  dstId: string,
  opts?: { maxDepth?: number; edgeTypes?: EdgeType[] },
): Promise<Path | undefined> {
  const maxDepth = opts?.maxDepth ?? 8;
  const src = await query.getNode(srcId);
  const dst = await query.getNode(dstId);
  if (!src || !dst) return undefined;
  if (srcId === dstId) return { nodes: [src], edges: [] };

  const parents = new Map<string, { prev: string; edge: Edge; node: Node }>();
  const visited = new Set<string>([srcId]);
  let frontier = [srcId];

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for await (const { edge, node } of query.neighbors(id, {
        direction: "out",
        ...(opts?.edgeTypes !== undefined ? { type: opts.edgeTypes } : {}),
      })) {
        if (visited.has(node.id)) continue;
        visited.add(node.id);
        parents.set(node.id, { prev: id, edge, node });
        if (node.id === dstId) {
          // reconstruct
          const nodes: Node[] = [dst];
          const edges: Edge[] = [];
          let current = dstId;
          while (current !== srcId) {
            const step = parents.get(current);
            if (!step) return undefined;
            edges.unshift(step.edge);
            current = step.prev;
            const stepNode = current === srcId ? src : parents.get(current)?.node;
            if (stepNode) nodes.unshift(stepNode);
          }
          return { nodes, edges };
        }
        next.push(node.id);
      }
    }
    frontier = next;
  }
  return undefined;
}
