/**
 * Flattened, storage-oriented node/edge rows — the "wire" shape used by
 * GraphStore/GraphQuery and mirroring the SQLite physical schema
 * (docs/05-KnowledgeGraph/GraphSchema.md). Label-specific fields (see
 * node-types.ts / edge-types.ts) are carried in `props`; a handful of
 * high-traffic fields are lifted out for indexing.
 */
import type { EdgeType } from "./edge-types.js";
import type { NodeLabel } from "./node-types.js";

export interface Node {
  id: string;
  label: NodeLabel | (string & {});
  kind?: string;
  name?: string;
  qname?: string;
  file_id?: string;
  lang?: string;
  start_line?: number;
  end_line?: number;
  props?: Record<string, unknown>;
}

export interface Edge {
  id: string;
  type: EdgeType | (string & {});
  src: string;
  dst: string;
  ordinal?: number;
  file_id?: string;
  props?: Record<string, unknown>;
}

export interface GraphDelta {
  upsertNodes: Node[];
  upsertEdges: Edge[];
  deleteNodeIds: string[];
  deleteEdgeIds: string[];
  /** files this delta pertains to — drives incremental invalidation */
  fileScope: string[];
}

export interface StoreOptions {
  path: string;
  readonly?: boolean;
}
