/**
 * The read-only query surface handed to plugins (docs/05-KnowledgeGraph/QueryModel.md).
 * Every implementation is backed by a GraphStore.
 */

import type { EdgeType } from "./edge-types.js";
import type { Edge, Node } from "./entities.js";
import type { NodeLabel } from "./node-types.js";

export type PropFilter = Record<string, unknown>;

export interface NodeQuery {
  label?: NodeLabel | NodeLabel[];
  kind?: string | string[];
  name?: string;
  /** qualifiedName (symbols) — exact match on the indexed column */
  qname?: string;
  match?: "exact" | "prefix";
  fileId?: string;
  where?: PropFilter;
  limit?: number;
}

export interface EdgeQuery {
  type?: EdgeType | EdgeType[];
  direction?: "out" | "in" | "both";
  resolvedOnly?: boolean;
  limit?: number;
}

export interface TraversalQuery {
  edgeTypes: EdgeType[];
  direction: "out" | "in" | "both";
  maxDepth: number;
  maxNodes?: number;
  /** default true */
  uniqueNodes?: boolean;
}

export interface ExpansionBudget {
  maxNodes: number;
  maxEdges: number;
}

export type RankStrategy = "bfs" | "degree" | "pathWeight" | "proximity";

export interface ExpansionQuery {
  edgeTypes: EdgeType[];
  maxDepth: number;
  budget: ExpansionBudget;
  rank?: RankStrategy;
}

export interface SearchQuery {
  label?: NodeLabel | NodeLabel[];
  limit?: number;
}

export interface Path {
  nodes: Node[];
  edges: Edge[];
}

export interface Subgraph {
  nodes: Node[];
  edges: Edge[];
  truncated: boolean;
}

export interface DepthOpts {
  maxDepth?: number;
  maxNodes?: number;
}

export interface GraphQuery {
  getNode(id: string): Promise<Node | undefined>;
  getNodes(ids: string[]): Promise<Node[]>;

  findNodes(q: NodeQuery): AsyncIterable<Node>;

  neighbors(id: string, q: EdgeQuery): AsyncIterable<{ edge: Edge; node: Node }>;

  traverse(seeds: string[], q: TraversalQuery): AsyncIterable<Path>;

  subgraph(seeds: string[], q: ExpansionQuery): Promise<Subgraph>;

  search(text: string, q?: SearchQuery): AsyncIterable<Node>;

  callers(symbolId: string, opts?: DepthOpts): AsyncIterable<Node>;
  callees(symbolId: string, opts?: DepthOpts): AsyncIterable<Node>;
  importers(moduleId: string): AsyncIterable<Node>;
  dependencies(moduleId: string): AsyncIterable<Node>;
}
