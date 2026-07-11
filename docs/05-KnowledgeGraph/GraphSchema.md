# Graph Schema & Storage Mapping

The concrete, versioned schema and how it maps onto the default SQLite `GraphStore`. This is the contract implementers and plugin authors rely on. Node/edge catalogs: `NodeTypes.md`, `EdgeTypes.md`. Engine decision: `10-ADR/ADR-007-GraphStorage-SQLite-Default.md`.

## The `GraphStore` abstraction

The schema is defined **logically** (property graph) and realized by a pluggable backend. The core depends only on this interface (`03-Architecture/ModuleBoundaries.md`):

```ts
interface GraphStore {
  // lifecycle
  open(opts: StoreOptions): Promise<void>;
  close(): Promise<void>;
  schemaVersion(): string;

  // write (used by the graph builder only)
  applyDelta(delta: GraphDelta): Promise<void>;   // upserts + deletes, transactional
  clear(): Promise<void>;

  // read (exposed read-only to plugins via GraphQuery)
  getNode(id: string): Promise<Node | undefined>;
  findNodes(q: NodeQuery): AsyncIterable<Node>;
  neighbors(id: string, q: EdgeQuery): AsyncIterable<Edge>;
  traverse(seed: string[], q: TraversalQuery): AsyncIterable<Path>;
  search(text: string, q?: SearchQuery): AsyncIterable<Node>;
}

interface GraphDelta {
  upsertNodes: Node[];
  upsertEdges: Edge[];
  deleteNodeIds: string[];
  deleteEdgeIds: string[];
  fileScope: string[];   // files this delta pertains to (for incremental correctness)
}
```

Query semantics: `QueryModel.md`. Delta application: `IncrementalUpdates.md`.

## Why SQLite as the default (short version)

Portable, embeddable, ACID, zero-infrastructure, native (`better-sqlite3`) **and** WASM (`wa-sqlite`) builds — so the *same schema* runs in the CLI, the VS Code extension (V4), and the browser. It sidesteps vendor lock-in after an incumbent embedded graph DB (Kùzu) was archived. Full rationale, alternatives, and evolution: `ADR-007`.

## Physical schema (SQLite)

A **hybrid** design: hot, filterable fields are columns; the long tail is JSON. This keeps common queries index-friendly while staying schema-flexible.

```sql
-- Nodes -------------------------------------------------------------
CREATE TABLE nodes (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,             -- Repository|Directory|File|Module|Package|Symbol
  kind        TEXT,                      -- Symbol.kind, File.kind, etc.
  name        TEXT,                      -- simple name (for search/filter)
  qname       TEXT,                      -- qualifiedName (symbols)
  file_id     TEXT,                      -- provenance; FK-like (not enforced for speed)
  lang        TEXT,
  start_line  INTEGER,
  end_line    INTEGER,
  props       TEXT                       -- JSON: the long-tail properties
) STRICT;

CREATE INDEX idx_nodes_label_kind ON nodes(label, kind);
CREATE INDEX idx_nodes_file       ON nodes(file_id);
CREATE INDEX idx_nodes_qname      ON nodes(qname);
CREATE INDEX idx_nodes_name       ON nodes(name);

-- Edges -------------------------------------------------------------
CREATE TABLE edges (
  id       TEXT PRIMARY KEY,
  type     TEXT NOT NULL,                -- CONTAINS|IMPORTS|CALLS|...
  src      TEXT NOT NULL,
  dst      TEXT NOT NULL,
  ordinal  INTEGER,                      -- for ordered relations
  file_id  TEXT,                         -- owning file (for incremental delete-by-file)
  props    TEXT                          -- JSON
) STRICT;

CREATE INDEX idx_edges_src  ON edges(type, src);   -- outgoing (callees, imports, members)
CREATE INDEX idx_edges_dst  ON edges(type, dst);   -- incoming (callers, importers, uses)
CREATE INDEX idx_edges_file ON edges(file_id);      -- incremental invalidation by file

-- Full-text search over symbol/file names --------------------------
CREATE VIRTUAL TABLE nodes_fts USING fts5(id UNINDEXED, name, qname, doc);

-- Schema/version metadata ------------------------------------------
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT) STRICT;
-- meta: schema_version, engine_version, built_with, node_count, edge_count
```

Design notes:
- **`file_id` on edges** is what makes incremental invalidation cheap: to remove a changed/deleted file's contributions, delete `WHERE file_id = ?` (see `IncrementalUpdates.md`).
- **`STRICT` tables** enforce column types (SQLite 3.37+), catching schema bugs early.
- **JSON `props`** uses SQLite's JSON1 functions for occasional filtering; hot fields are promoted to columns.
- **FTS5** powers `search()` for symbol/file name lookup used by the AI-context seed step.

## Traversal via recursive CTEs

Graph traversal on SQLite uses recursive common table expressions, bounded by depth:

```sql
-- Callers of a symbol up to depth N (reverse CALLS)
WITH RECURSIVE callers(id, depth) AS (
  SELECT :target, 0
  UNION
  SELECT e.src, c.depth + 1
  FROM edges e JOIN callers c ON e.dst = c.id
  WHERE e.type = 'CALLS' AND c.depth < :maxDepth
)
SELECT DISTINCT id FROM callers WHERE id != :target;
```

The `GraphQuery` API wraps these patterns so plugins never write SQL (`QueryModel.md`). For an alternate backend implementing Cypher, the same `traverse()` maps to `MATCH ... path` queries.

## Schema versioning

The schema is a **versioned contract** (`schema_version` in `meta`, `SemVer`):

- **Patch** — new optional property, new index. No migration needed.
- **Minor** — new Node Kind, new Edge type, new optional column. Backward-compatible; old consumers ignore new data.
- **Major** — new Label, changed identity rule, removed/renamed field. Requires a **migration** and a consumer-visible version bump.

**Migration mechanism:** on `open()`, the store compares `meta.schema_version` to the engine's expected version. If older and migratable, it runs ordered migration steps; if incompatible, it triggers a **full rebuild** from source (always possible — the graph is derived data, never the source of truth). Policy details: `12-Engineering-Standards/VersioningStrategy.md`.

## Storage footprint & tuning

- **Budget:** roughly linear in nodes+edges; CALLS/REFERENCES dominate. Large monorepos may reach multi-GB `.rie/graph.db`; acceptable for on-disk SQLite.
- **PRAGMAs:** `journal_mode=WAL`, `synchronous=NORMAL`, generous `cache_size`, `mmap_size` for read-heavy query workloads; batched inserts inside a single transaction for build throughput.
- **Vacuum/compaction:** periodic `VACUUM` (or rebuild) reclaims space after churn; optional and offline.
Performance methodology and budgets: `13-Operations/Performance.md`.

## Alternate backends (same schema, different engine)

| Backend | When | Notes |
|---|---|---|
| **SQLite** (default) | V1–V4, most cases | Native + WASM; described above. |
| **Embedded property graph** (e.g. LadybugDB / Kùzu successor) | Heavy Cypher/analytics workloads | Ergonomic traversals; behind the same `GraphStore`. Watch maturity (`ADR-007`). |
| **Server graph DB** (Neo4j/Memgraph) | V5 hosted, team-scale | Concurrent multi-user; `15-Platform-Evolution/HostedPlatform.md`. |
| **In-memory** | tests, tiny repos | Fast fakes for unit tests (`09-Implementation/TestingStrategy.md`). |

Because all implement `GraphStore`, switching is a composition-root change, not a core change.

## Reviewer checklist

1. Hot query fields are columns; only the long tail is JSON.
2. Edges carry `file_id` for O(changed) incremental deletes.
3. IDs match the deterministic formulas in `NodeTypes.md`/`EdgeTypes.md`.
4. Schema version is stamped in `meta` and checked on open.
5. The graph is fully rebuildable from source (derived-data invariant).
