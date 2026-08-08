/**
 * The default GraphStore: SQLite via the built-in node:sqlite driver behind
 * the db.ts seam (ADR-007, docs/05-KnowledgeGraph/GraphSchema.md). Hybrid
 * physical schema — hot, filterable fields are columns; the long tail lives
 * in JSON `props`. The driver is synchronous; the async GraphStore surface
 * wraps it so alternate backends (server stores, WASM) fit the same contract.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  type Edge,
  type EdgeQuery,
  GRAPH_SCHEMA_VERSION,
  type GraphDelta,
  type GraphStore,
  type Node,
  type NodeQuery,
  type Path,
  type SearchQuery,
  type StoreOptions,
  type TraversalQuery,
} from "@ri-engine/rie-contracts";
import { type Db, type DbStatement, openDatabase } from "./db.js";

/** Implementation-specific summary used by `rie graph stats` (beyond the GraphStore contract). */
export interface GraphStats {
  totalNodes: number;
  totalEdges: number;
  nodesByLabel: Record<string, number>;
  edgesByType: Record<string, number>;
  /** highest-degree nodes (in + out), deterministic order */
  topHubs: Array<{ id: string; name?: string; degree: number }>;
}

/** docs/05-KnowledgeGraph/GraphSchema.md §Physical schema */
const DDL = `
CREATE TABLE IF NOT EXISTS nodes (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  kind        TEXT,
  name        TEXT,
  qname       TEXT,
  file_id     TEXT,
  lang        TEXT,
  start_line  INTEGER,
  end_line    INTEGER,
  props       TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_nodes_label_kind ON nodes(label, kind);
CREATE INDEX IF NOT EXISTS idx_nodes_file       ON nodes(file_id);
CREATE INDEX IF NOT EXISTS idx_nodes_qname      ON nodes(qname);
CREATE INDEX IF NOT EXISTS idx_nodes_name       ON nodes(name);

CREATE TABLE IF NOT EXISTS edges (
  id       TEXT PRIMARY KEY,
  type     TEXT NOT NULL,
  src      TEXT NOT NULL,
  dst      TEXT NOT NULL,
  ordinal  INTEGER,
  file_id  TEXT,
  props    TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_edges_src  ON edges(type, src);
CREATE INDEX IF NOT EXISTS idx_edges_dst  ON edges(type, dst);
CREATE INDEX IF NOT EXISTS idx_edges_file ON edges(file_id);

CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(id UNINDEXED, name, qname, doc);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT) STRICT;
`;

interface NodeRow {
  id: string;
  label: string;
  kind: string | null;
  name: string | null;
  qname: string | null;
  file_id: string | null;
  lang: string | null;
  start_line: number | null;
  end_line: number | null;
  props: string | null;
}

interface EdgeRow {
  id: string;
  type: string;
  src: string;
  dst: string;
  ordinal: number | null;
  file_id: string | null;
  props: string | null;
}

function toNode(row: NodeRow): Node {
  return {
    id: row.id,
    label: row.label,
    ...(row.kind !== null ? { kind: row.kind } : {}),
    ...(row.name !== null ? { name: row.name } : {}),
    ...(row.qname !== null ? { qname: row.qname } : {}),
    ...(row.file_id !== null ? { file_id: row.file_id } : {}),
    ...(row.lang !== null ? { lang: row.lang } : {}),
    ...(row.start_line !== null ? { start_line: row.start_line } : {}),
    ...(row.end_line !== null ? { end_line: row.end_line } : {}),
    ...(row.props !== null ? { props: JSON.parse(row.props) as Record<string, unknown> } : {}),
  };
}

function toEdge(row: EdgeRow): Edge {
  return {
    id: row.id,
    type: row.type,
    src: row.src,
    dst: row.dst,
    ...(row.ordinal !== null ? { ordinal: row.ordinal } : {}),
    ...(row.file_id !== null ? { file_id: row.file_id } : {}),
    ...(row.props !== null ? { props: JSON.parse(row.props) as Record<string, unknown> } : {}),
  };
}

function asList<T>(value: T | T[] | undefined): T[] | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value : [value];
}

/** Labels worth full-text indexing — they carry name/qname/doc text (F2). */
const FTS_LABELS = new Set(["Symbol", "File", "Module", "Package"]);

/** FTS5 query characters have meaning; searches are plain words (QueryModel.md). */
function ftsQuery(text: string): string {
  const sanitized = text.replace(/[^\p{L}\p{N}_]+/gu, " ").trim();
  if (sanitized.length === 0) return "";
  return sanitized
    .split(/\s+/)
    .map((word) => `${word}*`)
    .join(" ");
}

export class SqliteGraphStore implements GraphStore {
  #db: Db | undefined;
  /** statement cache — preparing per call dominates query cost on big graphs */
  #statements = new Map<string, DbStatement>();

  #database(): Db {
    if (!this.#db) {
      throw new Error("SqliteGraphStore: not open — call open() first");
    }
    return this.#db;
  }

  #prepare(sql: string): DbStatement {
    let statement = this.#statements.get(sql);
    if (!statement) {
      statement = this.#database().prepare(sql);
      this.#statements.set(sql, statement);
    }
    return statement;
  }

  open(opts: StoreOptions): Promise<void> {
    // readonly consumers must never create directories/files as a side effect
    if (opts.path !== ":memory:" && !opts.readonly) {
      mkdirSync(dirname(opts.path), { recursive: true });
    }
    const db = openDatabase(opts.path, { readonly: opts.readonly ?? false });
    if (!opts.readonly) {
      db.exec("PRAGMA journal_mode = WAL;");
      db.exec("PRAGMA synchronous = NORMAL;");
      db.exec(DDL);

      // Versioned-contract check (GraphSchema.md §Schema versioning): the graph
      // is derived data, so an incompatible on-disk schema triggers a rebuild
      // (drop + recreate), never a silent read.
      const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
        | { value: string }
        | undefined;
      if (row && row.value !== GRAPH_SCHEMA_VERSION) {
        db.exec("DROP TABLE nodes; DROP TABLE edges; DROP TABLE nodes_fts; DROP TABLE meta;");
        db.exec(DDL);
        this.#statements.clear();
      }
      db.prepare(
        "INSERT INTO meta (key, value) VALUES ('schema_version', ?) " +
          "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(GRAPH_SCHEMA_VERSION);
    }
    this.#db = db;
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.#statements.clear();
    this.#db?.close();
    this.#db = undefined;
    return Promise.resolve();
  }

  schemaVersion(): string {
    return GRAPH_SCHEMA_VERSION;
  }

  applyDelta(delta: GraphDelta): Promise<void> {
    const db = this.#database();
    const upsertNode = this.#prepare(
      `INSERT INTO nodes (id, label, kind, name, qname, file_id, lang, start_line, end_line, props)
       VALUES (@id, @label, @kind, @name, @qname, @file_id, @lang, @start_line, @end_line, @props)
       ON CONFLICT(id) DO UPDATE SET
         label = excluded.label, kind = excluded.kind, name = excluded.name,
         qname = excluded.qname, file_id = excluded.file_id, lang = excluded.lang,
         start_line = excluded.start_line, end_line = excluded.end_line, props = excluded.props`,
    );
    const upsertEdge = this.#prepare(
      `INSERT INTO edges (id, type, src, dst, ordinal, file_id, props)
       VALUES (@id, @type, @src, @dst, @ordinal, @file_id, @props)
       ON CONFLICT(id) DO UPDATE SET
         type = excluded.type, src = excluded.src, dst = excluded.dst,
         ordinal = excluded.ordinal, file_id = excluded.file_id, props = excluded.props`,
    );
    const deleteNode = this.#prepare("DELETE FROM nodes WHERE id = ?");
    const deleteEdge = this.#prepare("DELETE FROM edges WHERE id = ?");
    // fts5's id column is UNINDEXED — a per-row `DELETE WHERE id = ?` full-scans
    // the virtual table (O(n) per node → O(n·m) per delta, seconds at scale).
    // One json_each'd DELETE keeps it to a single scan per delta.
    const deleteFtsBatch = this.#prepare(
      "DELETE FROM nodes_fts WHERE id IN (SELECT value FROM json_each(?))",
    );
    const insertFts = this.#prepare(
      "INSERT INTO nodes_fts (id, name, qname, doc) VALUES (?, ?, ?, ?)",
    );
    // meta is STRICT with a TEXT value column, hence the CASTs
    const upsertCounts = this.#prepare(
      `INSERT INTO meta (key, value) VALUES
         ('node_count', CAST((SELECT count(*) FROM nodes) AS TEXT)),
         ('edge_count', CAST((SELECT count(*) FROM edges) AS TEXT))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );

    const d = delta;
    db.transaction(() => {
      const ftsIds = [...d.upsertNodes.map((n) => n.id), ...d.deleteNodeIds];
      if (ftsIds.length > 0) deleteFtsBatch.run(JSON.stringify(ftsIds));

      for (const node of d.upsertNodes) {
        upsertNode.run({
          id: node.id,
          label: node.label,
          kind: node.kind ?? null,
          name: node.name ?? null,
          qname: node.qname ?? null,
          file_id: node.file_id ?? null,
          lang: node.lang ?? null,
          start_line: node.start_line ?? null,
          end_line: node.end_line ?? null,
          props: node.props === undefined ? null : JSON.stringify(node.props),
        });
        // Only index nodes that carry searchable text — Directory/Repository
        // rows have no qname/doc and only dilute ranking (F2 field report).
        if (FTS_LABELS.has(node.label)) {
          const doc = typeof node.props?.docComment === "string" ? node.props.docComment : "";
          insertFts.run(node.id, node.name ?? "", node.qname ?? "", doc);
        }
      }
      for (const edge of d.upsertEdges) {
        upsertEdge.run({
          id: edge.id,
          type: edge.type,
          src: edge.src,
          dst: edge.dst,
          ordinal: edge.ordinal ?? null,
          file_id: edge.file_id ?? null,
          props: edge.props === undefined ? null : JSON.stringify(edge.props),
        });
      }
      for (const id of d.deleteNodeIds) {
        deleteNode.run(id);
      }
      for (const id of d.deleteEdgeIds) {
        deleteEdge.run(id);
      }
      upsertCounts.run();
    });
    return Promise.resolve();
  }

  /**
   * Bulk snapshot for delta computation (two SELECTs instead of one
   * neighbors() query per node) — the optional GraphStore fast path.
   */
  dumpAll(): Promise<{ nodes: Node[]; edges: Edge[] }> {
    const nodes = (this.#prepare("SELECT * FROM nodes ORDER BY id").all() as NodeRow[]).map(toNode);
    const edges = (this.#prepare("SELECT * FROM edges ORDER BY id").all() as EdgeRow[]).map(toEdge);
    return Promise.resolve({ nodes, edges });
  }

  /** Id-only snapshot — delete detection without materializing row contents. */
  dumpIds(): Promise<{ nodeIds: string[]; edgeIds: string[] }> {
    const nodeIds = (
      this.#prepare("SELECT id FROM nodes ORDER BY id").all() as Array<{ id: string }>
    ).map((r) => r.id);
    const edgeIds = (
      this.#prepare("SELECT id FROM edges ORDER BY id").all() as Array<{ id: string }>
    ).map((r) => r.id);
    return Promise.resolve({ nodeIds, edgeIds });
  }

  clear(): Promise<void> {
    const db = this.#database();
    db.transaction(() => {
      db.exec("DELETE FROM nodes; DELETE FROM edges; DELETE FROM nodes_fts;");
    });
    return Promise.resolve();
  }

  getNode(id: string): Promise<Node | undefined> {
    const row = this.#prepare("SELECT * FROM nodes WHERE id = ?").get(id) as NodeRow | undefined;
    return Promise.resolve(row ? toNode(row) : undefined);
  }

  async *findNodes(q: NodeQuery): AsyncIterable<Node> {
    const clauses: string[] = [];
    const params: unknown[] = [];

    const labels = asList(q.label);
    if (labels) {
      clauses.push(`label IN (${labels.map(() => "?").join(", ")})`);
      params.push(...labels);
    }
    const kinds = asList(q.kind);
    if (kinds) {
      clauses.push(`kind IN (${kinds.map(() => "?").join(", ")})`);
      params.push(...kinds);
    }
    if (q.name !== undefined) {
      if (q.match === "prefix") {
        clauses.push("name LIKE ? ESCAPE '\\'");
        params.push(`${q.name.replace(/[\\%_]/g, "\\$&")}%`);
      } else {
        clauses.push("name = ?");
        params.push(q.name);
      }
    }
    if (q.qname !== undefined) {
      clauses.push("qname = ?");
      params.push(q.qname);
    }
    if (q.fileId !== undefined) {
      clauses.push("file_id = ?");
      params.push(q.fileId);
    }
    if (q.where !== undefined) {
      for (const [key, value] of Object.entries(q.where)) {
        clauses.push("json_extract(props, ?) = ?");
        params.push(`$.${key}`, value);
      }
    }

    const where = clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "";
    const limit = q.limit !== undefined ? " LIMIT ?" : "";
    if (q.limit !== undefined) params.push(q.limit);

    const rows = this.#prepare(`SELECT * FROM nodes${where} ORDER BY id${limit}`).all(
      ...params,
    ) as NodeRow[];
    for (const row of rows) {
      yield toNode(row);
    }
  }

  async *neighbors(id: string, q: EdgeQuery): AsyncIterable<Edge> {
    for (const row of this.#edgeRows(id, q)) {
      yield toEdge(row);
    }
  }

  #edgeRows(id: string, q: EdgeQuery): EdgeRow[] {
    const direction = q.direction ?? "both";
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (direction === "out") {
      clauses.push("src = ?");
      params.push(id);
    } else if (direction === "in") {
      clauses.push("dst = ?");
      params.push(id);
    } else {
      clauses.push("(src = ? OR dst = ?)");
      params.push(id, id);
    }
    const types = asList(q.type);
    if (types) {
      clauses.push(`type IN (${types.map(() => "?").join(", ")})`);
      params.push(...types);
    }
    if (q.resolvedOnly) {
      clauses.push(
        "(json_extract(props, '$.resolved') IS NULL OR json_extract(props, '$.resolved') = 1)",
      );
    }
    const limit = q.limit !== undefined ? " LIMIT ?" : "";
    if (q.limit !== undefined) params.push(q.limit);

    return this.#prepare(
      `SELECT * FROM edges WHERE ${clauses.join(" AND ")} ORDER BY id${limit}`,
    ).all(...params) as EdgeRow[];
  }

  /** Bounded BFS (GraphSchema.md §Traversal); deterministic via ordered neighbor expansion. */
  async *traverse(seeds: string[], q: TraversalQuery): AsyncIterable<Path> {
    const uniqueNodes = q.uniqueNodes ?? true;
    const maxNodes = q.maxNodes ?? Number.POSITIVE_INFINITY;
    const visited = new Set<string>(seeds);
    let yielded = 0;

    let frontier: Path[] = [];
    for (const seed of [...seeds].sort()) {
      const node = await this.getNode(seed);
      if (node) frontier.push({ nodes: [node], edges: [] });
    }

    for (let depth = 0; depth < q.maxDepth && frontier.length > 0; depth++) {
      const next: Path[] = [];
      for (const path of frontier) {
        const tail = path.nodes.at(-1);
        if (!tail) continue;
        for (const row of this.#edgeRows(tail.id, {
          type: q.edgeTypes,
          direction: q.direction,
        })) {
          const edge = toEdge(row);
          const targetId =
            q.direction === "in"
              ? edge.src
              : q.direction === "out"
                ? edge.dst
                : edge.src === tail.id
                  ? edge.dst
                  : edge.src;
          if (uniqueNodes && visited.has(targetId)) continue;
          visited.add(targetId);
          const target = await this.getNode(targetId);
          if (!target) continue;
          const extended: Path = {
            nodes: [...path.nodes, target],
            edges: [...path.edges, edge],
          };
          yield extended;
          yielded++;
          if (yielded >= maxNodes) return;
          next.push(extended);
        }
      }
      frontier = next;
    }
  }

  async *search(text: string, q?: SearchQuery): AsyncIterable<Node> {
    const query = ftsQuery(text);
    if (query === "") return;

    const labels = asList(q?.label);
    const labelClause = labels ? ` AND n.label IN (${labels.map(() => "?").join(", ")})` : "";
    const params: unknown[] = [query, ...(labels ?? [])];
    const limit = q?.limit !== undefined ? " LIMIT ?" : "";
    if (q?.limit !== undefined) params.push(q.limit);

    const rows = this.#prepare(
      `SELECT n.* FROM nodes_fts f JOIN nodes n ON n.id = f.id
         WHERE nodes_fts MATCH ?${labelClause}
         ORDER BY rank, n.id${limit}`,
    ).all(...params) as NodeRow[];
    for (const row of rows) {
      yield toNode(row);
    }
  }

  /** Summary counts for `rie graph stats` — not part of the GraphStore contract. */
  stats(): GraphStats {
    const db = this.#database();
    const nodesByLabel: Record<string, number> = {};
    for (const row of db
      .prepare("SELECT label, count(*) AS n FROM nodes GROUP BY label ORDER BY label")
      .all() as Array<{ label: string; n: number }>) {
      nodesByLabel[row.label] = row.n;
    }
    const edgesByType: Record<string, number> = {};
    for (const row of db
      .prepare("SELECT type, count(*) AS n FROM edges GROUP BY type ORDER BY type")
      .all() as Array<{ type: string; n: number }>) {
      edgesByType[row.type] = row.n;
    }
    // Single pass over edges (field report I2/I9): the old per-node correlated
    // subqueries were O(nodes × edges) — the composite (type, src)/(type, dst)
    // indexes cannot serve a src-only predicate, so 20K nodes × 58K edges
    // burned 6+ CPU-minutes. Aggregating once is O(edges). Edge-less nodes
    // can never be hubs, so the inner JOIN also skips them entirely.
    const topHubs = (
      db
        .prepare(
          `WITH deg AS (
             SELECT nid, SUM(c) AS degree FROM (
               SELECT src AS nid, count(*) AS c FROM edges GROUP BY src
               UNION ALL
               SELECT dst AS nid, count(*) AS c FROM edges GROUP BY dst
             ) GROUP BY nid
           )
           SELECT n.id, n.name, d.degree
           FROM deg d JOIN nodes n ON n.id = d.nid
           WHERE n.label != 'Package'
           ORDER BY d.degree DESC, n.id ASC LIMIT 5`,
        )
        .all() as Array<{ id: string; name: string | null; degree: number }>
    ).map((row) => ({
      id: row.id,
      ...(row.name !== null ? { name: row.name } : {}),
      degree: row.degree,
    }));

    return {
      totalNodes: Object.values(nodesByLabel).reduce((a, b) => a + b, 0),
      totalEdges: Object.values(edgesByType).reduce((a, b) => a + b, 0),
      nodesByLabel,
      edgesByType,
      topHubs,
    };
  }

  /**
   * Read/write a `meta` key — used for freshness metadata (scanned_at,
   * head_commit) that isn't graph content, so it never affects the graph hash
   * or the determinism guarantee (F9). Not part of the GraphStore contract.
   */
  getMeta(key: string): string | undefined {
    const row = this.#prepare("SELECT value FROM meta WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  setMeta(key: string, value: string): void {
    this.#prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(key, value);
  }
}
