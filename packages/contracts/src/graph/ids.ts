/**
 * Canonical node/edge ID derivation. This is the single source of truth
 * every producer (pipeline stages, language adapters) must call instead of
 * deriving an ID by hand — stable IDs are what make the graph deterministic
 * and cacheable, and a single formula per label is the structural fix for
 * the "ghost node" bug class (ID drift between producers) called out in
 * docs/09-Implementation/TestingStrategy.md.
 */
import type { EdgeType } from "./edge-types.js";
import type { SymbolKind } from "./node-types.js";

export type NodeIdInput =
  | { label: "Repository"; name: string }
  | { label: "Directory"; path: string }
  | { label: "File"; path: string }
  | { label: "Module"; moduleId?: string; filePath: string }
  | { label: "Package"; name: string; external: boolean; version?: string }
  | {
      label: "Symbol";
      moduleId: string;
      qualifiedName: string;
      kind: SymbolKind;
      /** ordinal deterministically separating overloads */
      disambiguator?: number;
    };

/** ID formulas: docs/05-KnowledgeGraph/NodeTypes.md */
export function deriveNodeId(input: NodeIdInput): string {
  switch (input.label) {
    case "Repository":
      return `repo:${input.name}`;
    case "Directory":
      return `dir:${input.path}`;
    case "File":
      return `file:${input.path}`;
    case "Module":
      // falls back to the backing file path when no module specifier resolved
      return `mod:${input.moduleId ?? input.filePath}`;
    case "Package":
      if (input.external) {
        if (!input.version) {
          throw new Error(`deriveNodeId: external Package "${input.name}" requires a version`);
        }
        return `pkg:${input.name}@${input.version}`;
      }
      return `pkg:${input.name}`;
    case "Symbol": {
      const base = `sym:${input.moduleId}#${input.qualifiedName}:${input.kind}`;
      return input.disambiguator === undefined ? base : `${base}:${input.disambiguator}`;
    }
    default: {
      const exhaustive: never = input;
      throw new Error(`deriveNodeId: unhandled input ${JSON.stringify(exhaustive)}`);
    }
  }
}

export interface EdgeIdInput {
  type: EdgeType;
  src: string;
  dst: string;
  ordinal?: number;
}

/** ID formula: "<TYPE>:<srcId>->:<dstId>[:<ordinal>]" — docs/05-KnowledgeGraph/EdgeTypes.md */
export function deriveEdgeId({ type, src, dst, ordinal }: EdgeIdInput): string {
  const base = `${type}:${src}->:${dst}`;
  return ordinal === undefined ? base : `${base}:${ordinal}`;
}
