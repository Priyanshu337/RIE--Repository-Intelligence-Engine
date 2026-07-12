/**
 * The engine's storage abstraction (docs/05-KnowledgeGraph/GraphSchema.md).
 * SQLite is the default implementation (ADR-007); @priyanshu-dev0104/rie-core depends only on
 * this interface, never a concrete store.
 */
import type { Edge, GraphDelta, Node, StoreOptions } from "./entities.js";
import type { EdgeQuery, NodeQuery, Path, SearchQuery, TraversalQuery } from "./graph-query.js";

export interface GraphStore {
  open(opts: StoreOptions): Promise<void>;
  close(): Promise<void>;
  schemaVersion(): string;

  /** upserts + deletes, transactional */
  applyDelta(delta: GraphDelta): Promise<void>;
  clear(): Promise<void>;

  getNode(id: string): Promise<Node | undefined>;
  findNodes(q: NodeQuery): AsyncIterable<Node>;
  neighbors(id: string, q: EdgeQuery): AsyncIterable<Edge>;
  traverse(seed: string[], q: TraversalQuery): AsyncIterable<Path>;
  search(text: string, q?: SearchQuery): AsyncIterable<Node>;

  /**
   * Optional bulk snapshot (additive, schema-minor): backends that can dump
   * cheaply should implement it — delta computation falls back to per-node
   * neighbors() otherwise.
   */
  dumpAll?(): Promise<{ nodes: Node[]; edges: Edge[] }>;

  /**
   * Optional id-only snapshot (additive, schema-minor) — powers cheap
   * delete detection during incremental persists without materializing
   * row contents.
   */
  dumpIds?(): Promise<{ nodeIds: string[]; edgeIds: string[] }>;
}
