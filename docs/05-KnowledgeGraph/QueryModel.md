# Query Model

How the Knowledge Graph is read. This defines the **read-only** `GraphQuery` API handed to plugins and used internally by outputs. It is the safe, stable surface over whatever `GraphStore` backend is active (`GraphSchema.md`).

## Design goals

1. **Safe** — read-only; plugins cannot mutate the graph (Principle P6/P9).
2. **Backend-agnostic** — the same API works over SQLite (CTEs) or a Cypher engine.
3. **Bounded** — traversals are depth/edge/count-limited by default to prevent pathological queries on huge graphs.
4. **Streaming** — results are async-iterable so large result sets don't force full materialization.
5. **Typed** — nodes/edges are typed per `@priyanshu-dev0104/rie-contracts`; no stringly-typed rows leak out.

## The API surface

```ts
interface GraphQuery {
  // point lookups
  getNode(id: string): Promise<Node | undefined>;
  getNodes(ids: string[]): Promise<Node[]>;

  // filtered scans
  findNodes(q: NodeQuery): AsyncIterable<Node>;

  // adjacency
  neighbors(id: string, q: EdgeQuery): AsyncIterable<{ edge: Edge; node: Node }>;

  // bounded traversal
  traverse(seeds: string[], q: TraversalQuery): AsyncIterable<Path>;

  // neighborhood extraction (the AI-context workhorse)
  subgraph(seeds: string[], q: ExpansionQuery): Promise<Subgraph>;

  // text search (FTS over names/qnames/docs)
  search(text: string, q?: SearchQuery): AsyncIterable<Node>;

  // convenience derived queries
  callers(symbolId: string, opts?: DepthOpts): AsyncIterable<Node>;
  callees(symbolId: string, opts?: DepthOpts): AsyncIterable<Node>;
  importers(moduleId: string): AsyncIterable<Node>;   // used for dependents
  dependencies(moduleId: string): AsyncIterable<Node>;
}
```

### Query descriptors

```ts
interface NodeQuery {
  label?: NodeLabel | NodeLabel[];
  kind?: string | string[];
  name?: string;                 // exact or prefix (see match)
  match?: "exact" | "prefix";
  fileId?: string;
  where?: PropFilter;            // narrow JSON props (indexed fields preferred)
  limit?: number;                // default applied if omitted
}

interface EdgeQuery {
  type?: EdgeType | EdgeType[];
  direction?: "out" | "in" | "both";   // default "out"
  resolvedOnly?: boolean;
  limit?: number;
}

interface TraversalQuery {
  edgeTypes: EdgeType[];
  direction: "out" | "in" | "both";
  maxDepth: number;              // REQUIRED — no unbounded traversals
  maxNodes?: number;             // hard budget; default enforced
  uniqueNodes?: boolean;         // dedupe (default true)
}

interface ExpansionQuery {
  edgeTypes: EdgeType[];
  maxDepth: number;
  budget: { maxNodes: number; maxEdges: number };
  rank?: RankStrategy;           // ordering when budget forces truncation
}
```

## Traversal semantics

- **Depth is mandatory.** `traverse`/`subgraph` require `maxDepth`; there is no "traverse everything." This is a determinism and safety guardrail on graphs with 10⁷–10⁸ edges.
- **Budgets are enforced.** When a budget is hit, results are truncated **deterministically** by the `rank` strategy (default: BFS order, then stable node ID), and the result is marked `truncated: true`.
- **Direction:** `out` follows edges src→dst (callees, imports, members); `in` follows dst→src (callers, importers, uses); `both` for undirected neighborhoods.
- **Cycles** are handled by `uniqueNodes` visited-set dedup.

## Ranking (for budgeted neighborhoods)

When a neighborhood exceeds budget (common for the AI-context plugin), candidates are ranked so the *most relevant* survive. Ranking is **deterministic** and computed from graph structure only (no AI in the query layer):

| Strategy | Signal | Use |
|---|---|---|
| `bfs` (default) | distance from seed | general |
| `degree` | node connectivity | find hubs/central symbols |
| `pathWeight` | edge-type weights along the path (e.g. CALLS > REFERENCES) | call-flow-oriented context |
| `proximity` | same-file / same-module bonus | localized context |

The AI Context plugin composes these to fill a token budget with the highest-value subgraph (`07-Plugins/AIContextPlugin.md`).

## Example queries (what plugins actually write)

```ts
// "What does this function call, 2 hops out, capped at 200 nodes?"
const g = await q.subgraph([symId], {
  edgeTypes: ["CALLS"], maxDepth: 2, budget: { maxNodes: 200, maxEdges: 400 },
});

// "Everything exported by modules under src/auth"
for await (const m of q.findNodes({ label: "Module", where: { pathPrefix: "src/auth" } })) {
  for await (const { node } of q.neighbors(m.id, { type: ["EXPORTS"] })) { /* ... */ }
}

// "Who imports this module?" (dependents)
for await (const dep of q.importers(moduleId)) { /* ... */ }

// "Find symbols matching an intent string" (AI-context seed)
for await (const n of q.search("authenticate login session", { label: "Symbol", limit: 25 })) { /* ... */ }
```

Plugins never write SQL or Cypher — the API encapsulates the backend (`GraphSchema.md`).

## Performance model

| Operation | SQLite realization | Complexity |
|---|---|---|
| `getNode` | PK lookup | O(1) |
| `findNodes` | index scan on `(label,kind)`/`name`/`file_id` | O(matches) |
| `neighbors` | index scan on `(type,src)` or `(type,dst)` | O(degree) |
| `traverse`/`subgraph` | recursive CTE, depth+budget bounded | O(visited) ≤ budget |
| `search` | FTS5 | O(log n) index |

Guidance: prefer indexed filters; avoid deep unbounded expansions; use `subgraph` with a budget rather than manual multi-level `neighbors` loops. See `13-Operations/Performance.md`.

## Read-only enforcement

The object handed to plugins is a `GraphQuery`, which exposes **no write methods**. The `GraphStore.applyDelta` write path is available only to the graph builder in `@priyanshu-dev0104/rie-core`, never through the plugin host (`07-Plugins/PluginArchitecture.md`). This is enforced by type boundaries *and* by the host wrapping the store in a read-only proxy.

## Evolution

- **V1:** the API above, over SQLite.
- **V3:** derived-query helpers for intelligence outputs (e.g. `unusedSymbols()`, `impactOf(symbolId)`) built *on* the same primitives.
- **V5:** the same `GraphQuery` served remotely (the hosted API mirrors it); large-scale backends implement it via Cypher. See `15-Platform-Evolution/APIDesign.md`.

The primitive set (lookup, filter, adjacency, bounded traversal, subgraph, search) is intended to be **stable**; higher-level queries are composed from it rather than added to the core surface.
